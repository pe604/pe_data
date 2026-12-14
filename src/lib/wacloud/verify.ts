import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

// Webhook checks (SPEC §15.25): every POST is signed with the app secret (X-Hub-Signature-256); the GET handshake
// echoes Meta's challenge only for our verify token. Both compare in constant time.

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Whether the raw body was signed with WA_APP_SECRET. Unsigned or malformed = false. */
export function signedByMeta(raw: Buffer, header: string | null, secret = env.WA_APP_SECRET): boolean {
  if (!secret || !header) return false;
  const m = /^sha256=([a-f0-9]{64})$/.exec(header.trim());
  if (!m?.[1]) return false;
  return same(m[1], createHmac("sha256", secret).update(raw).digest("hex"));
}

/** The challenge to echo for a valid subscribe handshake, else null. */
export function handshake(params: URLSearchParams, token = env.WA_VERIFY_TOKEN): string | null {
  const challenge = params.get("hub.challenge");
  if (!token || params.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 200) return null;
  return same(params.get("hub.verify_token") ?? "", token) ? challenge : null;
}
