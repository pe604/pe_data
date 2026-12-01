import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { env, fundingOnly } from "@/lib/env";
import { SESSION_COOKIE, SESSION_MS } from "@/lib/domain/login";
import type { Me } from "@/lib/domain/types";

export type AppRole = "ADMIN" | "EDITOR";

export class AuthError extends Error {
  constructor(
    public status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

// Login by emailed code (SPEC §3.1). A browser is signed in by a random token in an httpOnly cookie; only its SHA-256
// is stored (Session), for 10 days from sign-in. Every route and action calls requireRole(); pages redirect to /login.

/** The shared "Team" user: background jobs and scripts act as it. It is never on the allow list. */
const TEAM_EMAIL = "team@portal.invalid";
let teamUser: Promise<Me> | null = null;

async function loadTeamUser(): Promise<Me> {
  const u = await db.user.upsert({
    where: { email: TEAM_EMAIL },
    create: { email: TEAM_EMAIL, name: "Team", role: "EDITOR" },
    update: {},
  });
  return { id: u.id, name: u.name, email: u.email, role: "EDITOR" };
}

/** The shared Team user, for background jobs and scripts (no browser, no session). */
export async function systemUser(): Promise<Me> {
  teamUser ??= loadTeamUser().catch((err) => {
    teamUser = null; // retry next time (e.g. the DB was briefly unreachable)
    throw err;
  });
  return teamUser;
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The person signed in on this request, or null (no cookie, unknown or expired session, or removed from the list). */
export async function currentUser(): Promise<Me | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 200) return null;
  const s = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { expiresAt: true, user: { select: { id: true, name: true, email: true, role: true, canLogin: true } } },
  });
  if (!s || s.expiresAt.getTime() <= Date.now() || !s.user.canLogin) return null;
  return { id: s.user.id, name: s.user.name, email: s.user.email, role: s.user.role };
}

/** Starts a 10-day session for a user and sets its cookie. Only called after a correct code. */
export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/** Ends this browser's session at once (Sign out). */
export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

/** Every route handler and server action calls this first. Refused outright in the funding-only deployment. */
export async function requireRole(min: AppRole = "EDITOR"): Promise<Me> {
  if (fundingOnly) throw new AuthError(403, "This page only shows the funding tracker.");
  const me = await currentUser();
  if (!me) throw new AuthError(401, "Your session has ended. Reload the page to sign in again.");
  if (min === "ADMIN" && me.role !== "ADMIN") throw new AuthError(403, "Only an admin can do that.");
  return me;
}

/**
 * Reading the funding tracker (SPEC §15.16): allowed in both deployments. `shareable` is true in the funding-only one:
 * the caller must then leave out anything private (our own pipeline) and allow no changes.
 */
export async function requireFundingViewer(): Promise<{ shareable: boolean }> {
  if (fundingOnly) return { shareable: true };
  await requireRole();
  return { shareable: false };
}
