import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { env, mailConfigured } from "@/lib/env";
import { canSend, CODE_MS, codeEmail, codeUsable, formatCode, isFirmEmail, maySignIn, nameFromEmail, type SendRefusal } from "@/lib/domain/login";
import { sendMail } from "@/lib/mail";

// Sign-in codes (SPEC §3.1). A code is stored only as an HMAC keyed from STORAGE_ENCRYPTION_KEY and is never logged.
// Rows are written for unknown addresses too, so timing and rate limits cannot reveal who may sign in.

const key = createHmac("sha256", Buffer.from(env.STORAGE_ENCRYPTION_KEY, "base64")).update("pe-desk sign-in codes v1").digest();
const codeHash = (email: string, code: string) => createHmac("sha256", key).update(`${email}\n${code}`).digest("hex");

export type RequestResult = "SENT" | SendRefusal | "NO_MAIL";

/** Asks for a code. "SENT" whether or not the address is allowed; only an allowed one gets an email. */
export async function requestCode(email: string, ip: string): Promise<RequestResult> {
  if (!mailConfigured) return "NO_MAIL";
  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000);
  const [sent, ipCount] = await Promise.all([
    db.loginCode.findMany({ where: { email, createdAt: { gt: hourAgo } }, select: { createdAt: true } }),
    db.loginCode.count({ where: { ip, createdAt: { gt: hourAgo } } }),
  ]);
  const refusal = canSend(now, sent.map((s) => s.createdAt.getTime()), ipCount);
  if (refusal) return refusal;

  const code = formatCode(randomInt(0, 1_000_000));
  // A new code replaces any earlier one for this address.
  await db.$transaction([
    db.loginCode.updateMany({ where: { email, usedAt: null }, data: { usedAt: new Date(now) } }),
    db.loginCode.create({ data: { email, codeHash: codeHash(email, code), expiresAt: new Date(now + CODE_MS), ip } }),
  ]);
  const user = isFirmEmail(email) ? await db.user.findUnique({ where: { email }, select: { canLogin: true } }) : null;
  if (maySignIn(email, user)) {
    // Sent in the background: the reply takes the same time for allowed and unknown addresses, so timing cannot
    // reveal who may sign in. A failed send is logged by its code only; the person can ask again after a minute.
    const m = codeEmail(code);
    void sendMail(email, m.subject, m.text).catch((e: unknown) => {
      const err = e as { code?: string; responseCode?: number };
      console.error("[login] code email failed", err?.code ?? err?.responseCode ?? "error");
    });
  }
  return "SENT";
}

/**
 * Checks a code. Returns the user's id when it is right, still valid and the address may sign in; otherwise null (and
 * counts the wrong try). One use: a right code is spent. A firm address with no login yet gets one here, once its
 * mailbox is proven: Events and Funding only (a Research login linked to no one, SPEC §3.2).
 */
export async function checkCode(email: string, code: string): Promise<string | null> {
  const now = Date.now();
  const row = await db.loginCode.findFirst({ where: { email, usedAt: null }, orderBy: { createdAt: "desc" } });
  if (!row || !codeUsable({ expiresAt: row.expiresAt.getTime(), attempts: row.attempts, usedAt: null }, now)) return null;
  const a = Buffer.from(row.codeHash, "hex");
  const b = Buffer.from(codeHash(email, code), "hex");
  const right = a.length === b.length && timingSafeEqual(a, b);
  if (!right) {
    await db.loginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return null;
  }
  // Spend it; a second use (or a race) finds nothing to spend.
  const spent = await db.loginCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date(now) } });
  if (spent.count !== 1) return null;
  const user = await db.user.findUnique({ where: { email }, select: { id: true, canLogin: true } });
  if (!maySignIn(email, user)) return null;
  if (user) return user.id;
  // `update: {}` so a row made meanwhile (by an admin, or a second tab) is never changed; it is then checked as usual.
  const made = await db.user.upsert({
    where: { email },
    create: { email, name: nameFromEmail(email), role: "RESEARCH", canLogin: true, teamMemberId: null },
    update: {},
    select: { id: true, canLogin: true },
  });
  return made.canLogin ? made.id : null;
}
