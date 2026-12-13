import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { env, fundingOnly } from "@/lib/env";
import { COOKIE_DAYS, SESSION_COOKIE, SESSION_MS, touchedEnd } from "@/lib/domain/login";
import type { AppRole } from "@/lib/domain/access";
import type { Me } from "@/lib/domain/types";

export type { AppRole };

export class AuthError extends Error {
  constructor(
    public status: 401 | 403 | 404,
    message: string,
  ) {
    super(message);
  }
}

// Login by emailed code (SPEC §3.1). A browser is signed in by a random token in an httpOnly cookie; only its SHA-256
// is stored (Session). It ends after 10 days without use: each use moves the stored end to 10 days later (at most
// once every 10 minutes). Every route and action calls requireRole(); pages redirect to /login.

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

/** The shared-token connector user (SPEC §18.4): Editor, never on the allow list, so History shows those changes. */
const CONNECTOR_EMAIL = "connector@portal.invalid";
let connector: Promise<Me> | null = null;

/** "Claude (connector)": calls on the shared-token path act as it (SPEC §18.4; OAuth calls act as the person). Created on first use. */
export async function connectorUser(): Promise<Me> {
  connector ??= db.user
    .upsert({ where: { email: CONNECTOR_EMAIL }, create: { email: CONNECTOR_EMAIL, name: "Claude (connector)", role: "EDITOR", canLogin: false }, update: {} })
    .then((u): Me => ({ id: u.id, name: u.name, email: u.email, role: "EDITOR" }))
    .catch((err: unknown) => {
      connector = null; // retry next time (e.g. the DB was briefly unreachable)
      throw err;
    });
  return connector;
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The person signed in on this request, or null (no cookie, unknown or expired session, or removed from the list). */
export async function currentUser(): Promise<Me | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 200) return null;
  const tokenHash = hashToken(token);
  const s = await db.session.findUnique({
    where: { tokenHash },
    select: { id: true, expiresAt: true, user: { select: { id: true, name: true, email: true, role: true, canLogin: true } } },
  });
  if (!s) return null;
  const now = Date.now();
  if (s.expiresAt.getTime() <= now || !s.user.canLogin) {
    // 10 days without use, or taken off the list: the session is over for good.
    await db.session.deleteMany({ where: { id: s.id } });
    return null;
  }
  // A use: the end moves to 10 days from now (at most once every 10 minutes).
  const end = touchedEnd(s.expiresAt.getTime(), now);
  if (end !== null) await db.session.updateMany({ where: { id: s.id }, data: { expiresAt: new Date(end) } });
  return { id: s.user.id, name: s.user.name, email: s.user.email, role: s.user.role };
}

/** Starts a session (ends after 10 days without use) and sets its cookie. Only called after a correct code. */
export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  await db.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt: new Date(now + SESSION_MS) } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    // The browser keeps it long; the stored end (10 days after the last use) decides when it stops working.
    maxAge: COOKIE_DAYS * 24 * 60 * 60,
  });
}

/** Ends this browser's session at once (Sign out). */
export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

/**
 * Every route handler and server action calls this first. Refused outright in the funding-only deployment.
 * "EDITOR" (the default) admits Admins and Editors only: a Research login (SPEC §3.2) is refused unless the caller
 * asks for "RESEARCH" and then checks the company itself (`requireCompany` in src/lib/server/access.ts).
 */
export async function requireRole(min: AppRole = "EDITOR"): Promise<Me> {
  if (fundingOnly) throw new AuthError(403, "This page only shows the funding tracker.");
  const me = await currentUser();
  if (!me) throw new AuthError(401, "Your session has ended. Reload the page to sign in again.");
  if (min === "ADMIN" && me.role !== "ADMIN") throw new AuthError(403, "Only an admin can do that.");
  if (min === "EDITOR" && me.role === "RESEARCH") throw new AuthError(403, "Your login can't do that.");
  return me;
}

/**
 * Reading the funding tracker (SPEC §15.16): allowed in both deployments. `shareable` is true in the funding-only one
 * and for a Research login:
 * the caller must then leave out anything private (our own pipeline) and allow no changes.
 */
export async function requireFundingViewer(): Promise<{ shareable: boolean }> {
  if (fundingOnly) return { shareable: true };
  // Research logins (SPEC §3.2) read Funding too, as the shareable view: read only, no link to our own companies.
  const me = await requireRole("RESEARCH");
  return { shareable: me.role === "RESEARCH" };
}
