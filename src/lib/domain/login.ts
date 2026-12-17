// Login by emailed code (SPEC §3.1): the rules, with no database, React or Node crypto, so they can be unit-tested.
import { z } from "zod";

/** Only the firm's own addresses can sign in. */
export const LOGIN_DOMAIN = "niveshaay.com";
/** A session ends after 10 days without use: every use moves its end to 10 days later. */
export const SESSION_DAYS = 10;
export const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
/** The end moves at most once in this long, to save a database write on every request. */
export const SESSION_TOUCH_MS = 10 * 60 * 1000;
/** The browser keeps the cookie this long (the most browsers allow); the stored end decides when it stops working. */
export const COOKIE_DAYS = 400;

/** The session's new end after a use at `now`, or null when it was moved less than SESSION_TOUCH_MS ago. */
export const touchedEnd = (expiresAt: number, now: number): number | null =>
  now + SESSION_MS - expiresAt >= SESSION_TOUCH_MS ? now + SESSION_MS : null;
/** A code works for 10 minutes, once. */
export const CODE_MINUTES = 10;
export const CODE_MS = CODE_MINUTES * 60 * 1000;
export const CODE_LENGTH = 6;
/** Wrong tries before a code stops working. */
export const MAX_ATTEMPTS = 5;
/** Codes per address: one a minute, five an hour. Codes per IP address: 30 an hour. */
export const CODE_GAP_MS = 60 * 1000;
export const CODES_PER_HOUR_EMAIL = 5;
export const CODES_PER_HOUR_IP = 30;
export const SESSION_COOKIE = "pe_session";

/** Lower-case, trimmed. */
export const normEmail = (s: string) => s.trim().toLowerCase();

/** An @niveshaay.com address (exactly that domain, no subdomain). */
export const isFirmEmail = (email: string) => {
  const e = normEmail(email);
  return z.email().safeParse(e).success && e.endsWith(`@${LOGIN_DOMAIN}`) && e.split("@").length === 2;
};

/**
 * May this address sign in (SPEC §3.1)? `user` is its row, or null when it has none. Someone on the list: while they can
 * sign in; someone taken off it: never. A firm address with no row may too, and gets Events and Funding only; not a
 * "+" alias, which could let a removed person back in.
 */
export const maySignIn = (email: string, user: { canLogin: boolean } | null): boolean =>
  isFirmEmail(email) && (user ? user.canLogin : !email.includes("+"));

/** "ajay.surya@…" → "Ajay Surya": the name a login gets when nobody typed one. */
export const nameFromEmail = (email: string) =>
  email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

export const emailZ = z
  .string()
  .max(200)
  .transform(normEmail)
  .refine((e) => z.email().safeParse(e).success, "Enter your work email.");
export const codeZ = z
  .string()
  .transform((s) => s.replace(/\s+/g, ""))
  .refine((s) => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(s), `Enter the ${CODE_LENGTH}-digit code.`);

/** A code as six digits, from 0 to 999999, zero-padded. */
export const formatCode = (n: number) => String(Math.abs(Math.trunc(n)) % 10 ** CODE_LENGTH).padStart(CODE_LENGTH, "0");

export type SendRefusal = "WAIT" | "TOO_MANY";
/**
 * May another code be sent? From the times (ms) of the codes already sent to this address and from this IP address in
 * the last hour. WAIT: under a minute since the last one to this address. TOO_MANY: an hourly limit reached.
 */
export function canSend(now: number, emailSent: number[], ipSentCount: number): SendRefusal | null {
  const hour = now - 60 * 60 * 1000;
  const recent = emailSent.filter((t) => t > hour);
  if (recent.length >= CODES_PER_HOUR_EMAIL || ipSentCount >= CODES_PER_HOUR_IP) return "TOO_MANY";
  if (recent.some((t) => now - t < CODE_GAP_MS)) return "WAIT";
  return null;
}

export type CodeState = { expiresAt: number; attempts: number; usedAt: number | null };
/** Can this code still be tried? */
export const codeUsable = (c: CodeState, now: number) => c.usedAt === null && c.expiresAt > now && c.attempts < MAX_ATTEMPTS;

/** The sign-in email. Plain words; the code on its own line so phones offer to copy it. */
export function codeEmail(code: string): { subject: string; text: string } {
  return {
    subject: `Your PE Desk sign-in code: ${code}`,
    text: [
      `Your sign-in code for Niveshaay PE Desk is:`,
      ``,
      code,
      ``,
      `It works for ${CODE_MINUTES} minutes, once. If you did not ask for it, you can ignore this email: nobody can sign in without the code.`,
    ].join("\n"),
  };
}

/** Messages the sign-in page shows. "SENT" is the same whether or not the address is allowed. */
export const LOGIN_MESSAGES = {
  SENT: "If this address can sign in, a code is on its way. Check your inbox.",
  WAIT: "A code was sent less than a minute ago. Wait a moment, then try again.",
  TOO_MANY: "Too many codes asked for. Try again in an hour.",
  WRONG: "That code is not right, or it has expired. Check it, or ask for a new one.",
  NO_MAIL: "Sign-in email is not set up. Ask the admin to add the mail settings.",
  BAD_EMAIL: "Enter your work email.",
} as const;

/**
 * Where to go after signing in (SPEC §15.10): only a news short link (`/n/<7 characters>`) or the connector's consent
 * page (`/oauth/consent/<32 characters>`, SPEC §18.4.1), else the dashboard. An allow-list, not a check for "starts
 * with /", so the sign-in page can never send anyone to another site.
 */
export const nextZ = z.string().regex(/^\/(n\/[0-9a-zA-Z]{7}|oauth\/consent\/[A-Za-z0-9_-]{32})$/);
export const safeNext = (s: unknown): string => {
  const r = nextZ.safeParse(s);
  return r.success ? r.data : "/";
};

/** The shared "Team" user's address: background jobs and scripts act as it, and so did everyone before logins by name. */
export const TEAM_EMAIL = "team@portal.invalid";

/** Who rejected a company, from its rejections newest first. The shared Team user is nobody in particular (before logins by name), so it reads as null. */
export function rejectedByOf(status: string, rejections: readonly { by: { name: string; email: string } }[]): string | null {
  const by = status === "REJECTED" ? rejections[0]?.by : undefined;
  return by && by.email !== TEAM_EMAIL ? by.name : null;
}
