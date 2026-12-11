import "server-only";
import { OAuthError } from "@/lib/oauth/server";

// Shared replies for the connector's sign-in routes (SPEC §18.4.1). These routes are the sign-in itself, so they run
// before any session exists and have no requireRole(): each checks its input with zod and is rate-limited per address.

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...extra } });

export const notFound = () => json({ error: "Not found." }, 404);

/** An OAuth error reply (RFC 6749 §5.2). Anything else is logged by name only and answered as a server error. */
export function oauthError(e: unknown, where: string): Response {
  if (e instanceof OAuthError) return json({ error: e.code, error_description: e.message }, e.status);
  console.error(`[oauth] ${where} failed`, (e as { code?: string })?.code ?? (e as Error)?.name);
  return json({ error: "temporarily_unavailable", error_description: "Try again." }, 503);
}

export const tooMany = () => json({ error: "temporarily_unavailable", error_description: "Too many requests. Wait a minute." }, 429, { "Retry-After": "60" });
