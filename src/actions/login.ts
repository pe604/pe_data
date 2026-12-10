"use server";

// Sign-in by emailed code (SPEC §3.1). The only server actions without requireRole(): they are how one gets a role.
// Inputs are checked with zod; codes are rate-limited in requestCode/checkCode. Never logs an address or a code.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkCode, requestCode } from "@/lib/auth/otp";
import { endSession, startSession } from "@/lib/auth/session";
import { codeZ, emailZ, LOGIN_MESSAGES, safeNext } from "@/lib/domain/login";

export type LoginStep = { ok: boolean; message: string };

/** The caller's IP address, as the proxy in front of the app reports it. */
async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (fwd || h.get("x-real-ip") || "").slice(0, 64);
}

/** Step 1: send a code. The same reply whether or not the address may sign in. */
export async function sendCode(emailIn: string): Promise<LoginStep> {
  const email = emailZ.safeParse(emailIn);
  if (!email.success) return { ok: false, message: LOGIN_MESSAGES.BAD_EMAIL };
  const r = await requestCode(email.data, await clientIp());
  return { ok: r === "SENT", message: LOGIN_MESSAGES[r] };
}

/** Step 2: check the code; on success, start the 10-day session and go on (the dashboard, or a news short link). */
export async function signIn(emailIn: string, codeIn: string, nextIn?: unknown): Promise<LoginStep> {
  const email = emailZ.safeParse(emailIn);
  const code = codeZ.safeParse(codeIn);
  if (!email.success || !code.success) return { ok: false, message: LOGIN_MESSAGES.WRONG };
  const userId = await checkCode(email.data, code.data);
  if (!userId) return { ok: false, message: LOGIN_MESSAGES.WRONG };
  await startSession(userId);
  redirect(safeNext(nextIn)); // an allow-list: never another site
}

/** Sign out: ends this browser's session at once. */
export async function signOut(): Promise<void> {
  await endSession();
  redirect("/login");
}
