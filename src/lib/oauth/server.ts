import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { AppRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import {
  ACCESS_TTL_MS,
  cimdUrlAllowed,
  cimdZ,
  CODE_TTL_MS,
  redirectAllowed,
  REFRESH_GRACE_MS,
  REFRESH_TTL_MS,
  REQUEST_TTL_MS,
  s256,
  SLIDE_EVERY_MS,
} from "@/lib/domain/oauth";

// The connector's sign-in (SPEC §18.4.1), server side: clients (DCR or a Client ID Metadata Document from Claude's
// hosts), authorize requests and their one-time codes, and the tokens. Every secret is random (32 bytes) and only its
// SHA-256 is stored. Never logs a token, a code, a verifier or an address; errors log a code only.

export const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
/** A random id of 32 base64url characters (an authorize request, in the consent page's URL). */
export const requestId = () => randomBytes(24).toString("base64url");

/** An OAuth error for the client (RFC 6749 §5.2): never holds a secret. */
export class OAuthError extends Error {
  constructor(
    public code: "invalid_request" | "invalid_client" | "invalid_grant" | "unauthorized_client" | "unsupported_grant_type" | "invalid_scope" | "invalid_redirect_uri" | "invalid_client_metadata" | "access_denied" | "temporarily_unavailable",
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ─── Clients ─────────────────────────────────────────────────────────────────

/** Registers a public client (RFC 7591). Every redirect URI must be Claude's callback or a loopback /callback. */
export async function registerClient(input: { redirect_uris: string[]; client_name?: string; token_endpoint_auth_method?: string; grant_types?: string[] }) {
  if (input.token_endpoint_auth_method && input.token_endpoint_auth_method !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) are accepted.");
  if (input.grant_types?.some((g) => g !== "authorization_code" && g !== "refresh_token")) throw new OAuthError("invalid_client_metadata", "Only the authorization_code and refresh_token grants are accepted.");
  const bad = input.redirect_uris.find((u) => !redirectAllowed(u));
  if (bad !== undefined) throw new OAuthError("invalid_redirect_uri", "Only Claude's callback or a loopback /callback is accepted.");
  // Registered clients nobody signed in with, and with no sign-in request, go after 30 days (no job needed).
  await db.oAuthClient.deleteMany({ where: { kind: "DCR", createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) }, grants: { none: {} }, requests: { none: {} } } });
  const c = await db.oAuthClient.create({
    data: { id: `dcr_${randomBytes(18).toString("base64url")}`, kind: "DCR", name: (input.client_name ?? "Claude").slice(0, 120), redirectUris: input.redirect_uris },
  });
  return {
    client_id: c.id,
    client_id_issued_at: Math.floor(c.createdAt.getTime() / 1000),
    client_name: c.name,
    redirect_uris: c.redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

const CIMD_REFRESH_MS = 24 * 60 * 60 * 1000;
const CIMD_MAX_BYTES = 16 * 1024;

/** Fetches a Client ID Metadata Document from one of Claude's hosts: 5 seconds, 16 KB, no redirects, its own URL as id. */
async function fetchCimd(url: string): Promise<{ name: string; redirectUris: string[] }> {
  let res: Response;
  try {
    res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  } catch {
    throw new OAuthError("invalid_client", "The client's metadata document could not be fetched.");
  }
  if (!res.ok || !res.body) throw new OAuthError("invalid_client", "The client's metadata document could not be fetched.");
  // Read at most 16 KB: a larger document is refused without reading the rest.
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > CIMD_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new OAuthError("invalid_client", "The client's metadata document is too large.");
    }
    chunks.push(value);
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new OAuthError("invalid_client", "The client's metadata document is not JSON.");
  }
  const doc = cimdZ.safeParse(parsed);
  if (!doc.success || doc.data.client_id !== url) throw new OAuthError("invalid_client", "The client's metadata document does not name itself.");
  if (doc.data.token_endpoint_auth_method && doc.data.token_endpoint_auth_method !== "none") throw new OAuthError("invalid_client", "Only public clients are accepted.");
  const uris = doc.data.redirect_uris.filter(redirectAllowed);
  if (!uris.length) throw new OAuthError("invalid_client", "The client's redirect URIs are not accepted.");
  return { name: doc.data.client_name, redirectUris: uris };
}

/** The client of an id: a registered one, or a metadata document from Claude's hosts (fetched, kept a day). */
export async function clientOf(id: string): Promise<{ id: string; name: string; redirectUris: string[] }> {
  const known = await db.oAuthClient.findUnique({ where: { id } });
  if (known && (known.kind === "DCR" || Date.now() - known.fetchedAt.getTime() < CIMD_REFRESH_MS)) return known;
  if (!cimdUrlAllowed(id)) throw new OAuthError("invalid_client", "Unknown client.");
  const doc = await fetchCimd(id);
  const data = { kind: "CIMD", name: doc.name.slice(0, 120), redirectUris: doc.redirectUris, fetchedAt: new Date() };
  return db.oAuthClient.upsert({ where: { id }, create: { id, ...data }, update: data });
}

// ─── Authorize requests and codes ────────────────────────────────────────────

/** The cookie that ties an authorize request to the browser that started it (`__Host-` on https). */
export const bindCookie = (id: string, https: boolean) => `${https ? "__Host-" : ""}pe_oauth_${id.slice(0, 8)}`;

/**
 * Keeps a checked authorize request for the consent page. Returns its id and a nonce for a cookie in the browser that
 * started it: only that browser can answer, so a consent link sent to someone else is refused.
 */
export async function openRequest(r: { clientId: string; redirectUri: string; state?: string; codeChallenge: string; scope: string; resource: string; issuer: string }): Promise<{ id: string; nonce: string }> {
  const id = requestId();
  const nonce = randomBytes(24).toString("base64url");
  await db.oAuthRequest.create({ data: { id, ...r, state: r.state ?? null, bindHash: sha(nonce), expiresAt: new Date(Date.now() + REQUEST_TTL_MS) } });
  // Old requests go when new ones come (no job needed).
  await db.oAuthRequest.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
  return { id, nonce };
}

const bound = (r: { bindHash: string }, nonce: string | undefined) => !!nonce && sha(nonce) === r.bindHash;

/** An open authorize request (not expired, not answered, started in this browser), with its client's name. */
export async function pendingRequest(id: string, nonce: string | undefined) {
  const r = await db.oAuthRequest.findUnique({ where: { id }, include: { client: { select: { name: true } } } });
  if (!r || r.usedAt || r.codeHash || r.expiresAt.getTime() < Date.now() || !bound(r, nonce)) return null;
  return r;
}

/** The URL the browser goes back to: the client's redirect URI with the code (or an error), the state and the issuer. */
function backTo(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}

/** The person allowed it: a one-time code (60 seconds) for that person. Returns where to send the browser. */
export async function approveRequest(id: string, userId: string, nonce: string | undefined): Promise<string> {
  const code = secret("pec");
  const now = Date.now();
  const open = await db.oAuthRequest.findUnique({ where: { id }, select: { bindHash: true } });
  if (!open || !bound(open, nonce)) throw new OAuthError("invalid_request", "This sign-in request was started in another browser. Start again from Claude.");
  const done = await db.oAuthRequest.updateMany({
    where: { id, usedAt: null, codeHash: null, expiresAt: { gt: new Date(now) } },
    data: { userId, codeHash: sha(code), codeExpiresAt: new Date(now + CODE_TTL_MS) },
  });
  if (done.count !== 1) throw new OAuthError("invalid_request", "This sign-in request has expired. Start again from Claude.");
  const r = await db.oAuthRequest.findUniqueOrThrow({ where: { id } });
  return backTo(r.redirectUri, { code, state: r.state, iss: r.issuer });
}

/** The person said no: the request is closed and the client told access_denied. */
export async function denyRequest(id: string, nonce: string | undefined): Promise<string> {
  const r = await db.oAuthRequest.findUnique({ where: { id } });
  if (!r || !bound(r, nonce)) throw new OAuthError("invalid_request", "This sign-in request was started in another browser. Start again from Claude.");
  if (r.usedAt || r.codeHash) throw new OAuthError("invalid_request", "This sign-in request has already been answered.");
  await db.oAuthRequest.update({ where: { id }, data: { usedAt: new Date() } });
  return backTo(r.redirectUri, { error: "access_denied", state: r.state, iss: r.issuer });
}

// ─── Tokens ──────────────────────────────────────────────────────────────────

export interface TokenSet {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

async function issue(tx: Tx, grantId: string, scope: string): Promise<TokenSet> {
  const access = secret("pea");
  const refresh = secret("per");
  const now = Date.now();
  await tx.oAuthToken.createMany({
    data: [
      { hash: sha(access), grantId, kind: "ACCESS", expiresAt: new Date(now + ACCESS_TTL_MS) },
      { hash: sha(refresh), grantId, kind: "REFRESH", expiresAt: new Date(now + REFRESH_TTL_MS) },
    ],
  });
  return { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refresh, scope };
}

/**
 * authorization_code: every input is checked first (client, redirect URI, resource, PKCE verifier, the person still
 * allowed); only then is the code claimed, once. A code presented again ends the sign-in it made (RFC 6749 §4.1.2).
 */
export async function exchangeCode(i: { code: string; clientId: string; redirectUri: string; verifier: string; resource: string }): Promise<TokenSet> {
  const out = await db.$transaction(async (tx) => {
    const r = await tx.oAuthRequest.findUnique({ where: { codeHash: sha(i.code) } });
    if (!r || !r.userId || !r.codeExpiresAt) throw new OAuthError("invalid_grant", "Unknown or expired code.");
    if (r.usedAt) {
      if (r.grantId) await tx.oAuthGrant.updateMany({ where: { id: r.grantId, revokedAt: null }, data: { revokedAt: new Date() } });
      return { replayed: true as const };
    }
    if (r.codeExpiresAt.getTime() < Date.now()) throw new OAuthError("invalid_grant", "Unknown or expired code.");
    if (r.clientId !== i.clientId || r.redirectUri !== i.redirectUri) throw new OAuthError("invalid_grant", "The code was issued to another client or redirect URI.");
    if (r.resource !== i.resource) throw new OAuthError("invalid_grant", "The code was issued for another resource.");
    if ((await s256(i.verifier)) !== r.codeChallenge) throw new OAuthError("invalid_grant", "The code verifier does not match.");
    const user = await tx.user.findUnique({ where: { id: r.userId }, select: { canLogin: true } });
    if (!user?.canLogin) throw new OAuthError("invalid_grant", "This person can no longer sign in.");
    const grant = await tx.oAuthGrant.create({
      data: { userId: r.userId, clientId: r.clientId, scope: r.scope, resource: r.resource, refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    // Claimed once (the row lock serialises two exchanges racing for the same code).
    const claimed = await tx.oAuthRequest.updateMany({ where: { id: r.id, usedAt: null }, data: { usedAt: new Date(), grantId: grant.id } });
    if (claimed.count !== 1) throw new OAuthError("invalid_grant", "This code has already been used.");
    return { tokens: await issue(tx, grant.id, r.scope) };
  });
  // Outside the transaction, so a replay's revocation sticks; then the client is told invalid_grant.
  if ("replayed" in out) throw new OAuthError("invalid_grant", "This code has already been used.");
  return out.tokens;
}

/**
 * refresh_token: rotated on every use; the grant's 30-day end moves. A refresh token used again after the grace window
 * is taken for a stolen one and ends the whole grant; within it (a lost response) the grant's other refresh tokens are
 * closed and a new pair issued, so only one stays live. Trade-offs, accepted: two refreshes racing with the same fresh
 * token get one pair and one invalid_grant; and a client that kept the first response's refresh token after a grace
 * re-issue, and uses it more than a minute later, ends the grant (it signs in again).
 */
export async function refreshTokens(i: { refreshToken: string; clientId?: string; resource: string }): Promise<TokenSet> {
  const out = await db.$transaction(async (tx) => {
    const t = await tx.oAuthToken.findUnique({ where: { hash: sha(i.refreshToken) }, include: { grant: { include: { user: { select: { canLogin: true } } } } } });
    const now = Date.now();
    if (!t || t.kind !== "REFRESH") throw new OAuthError("invalid_grant", "Unknown refresh token.");
    const g = t.grant;
    if (g.revokedAt || g.refreshExpiresAt.getTime() < now || !g.user.canLogin) throw new OAuthError("invalid_grant", "This sign-in has ended. Sign in again.");
    if (i.clientId && i.clientId !== g.clientId) throw new OAuthError("invalid_grant", "The refresh token was issued to another client.");
    if (g.resource !== i.resource) throw new OAuthError("invalid_grant", "The refresh token was issued for another resource.");
    if (t.usedAt) {
      if (now - t.usedAt.getTime() > REFRESH_GRACE_MS) {
        await tx.oAuthGrant.update({ where: { id: g.id }, data: { revokedAt: new Date(now) } });
        return { reused: true as const };
      }
      await tx.oAuthToken.updateMany({ where: { grantId: g.id, kind: "REFRESH", usedAt: null }, data: { usedAt: new Date(now) } });
    } else {
      const claimed = await tx.oAuthToken.updateMany({ where: { hash: t.hash, usedAt: null }, data: { usedAt: new Date(now) } });
      if (claimed.count !== 1) throw new OAuthError("invalid_grant", "This refresh token has just been used.");
    }
    await tx.oAuthGrant.update({ where: { id: g.id }, data: { lastUsedAt: new Date(now), refreshExpiresAt: new Date(now + REFRESH_TTL_MS) } });
    // Spent tokens of this grant older than a day go (no job needed).
    await tx.oAuthToken.deleteMany({ where: { grantId: g.id, OR: [{ usedAt: { lt: new Date(now - 86_400_000) } }, { expiresAt: { lt: new Date(now - 86_400_000) } }] } });
    return { tokens: await issue(tx, g.id, g.scope) };
  });
  // Written outside the failed path: a reused token's revocation must stick, then the client is told invalid_grant.
  if ("reused" in out) throw new OAuthError("invalid_grant", "This refresh token was already used. Sign in again.");
  return out.tokens;
}

/** RFC 7009: revokes the grant of an access or refresh token. Unknown tokens are not an error. */
export async function revokeToken(token: string): Promise<void> {
  const t = await db.oAuthToken.findUnique({ where: { hash: sha(token) }, select: { grantId: true } });
  if (t) await db.oAuthGrant.updateMany({ where: { id: t.grantId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export interface OAuthCaller {
  userId: string;
  name: string;
  role: AppRole;
}

/**
 * The person behind an access token on /api/mcp: a live token for this resource, a grant not revoked or ended, and a
 * person still on the sign-in list. Use moves the grant's 30-day end, at most once an hour.
 */
export async function personOf(token: string, resource: string): Promise<OAuthCaller | null> {
  if (!/^pea_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const t = await db.oAuthToken.findUnique({ where: { hash: sha(token) }, include: { grant: { include: { user: { select: { id: true, name: true, role: true, canLogin: true } } } } } });
  const now = Date.now();
  if (!t || t.kind !== "ACCESS" || t.expiresAt.getTime() <= now) return null;
  const g = t.grant;
  if (g.revokedAt || g.refreshExpiresAt.getTime() <= now || g.resource !== resource || !g.user.canLogin) return null;
  if (g.user.role === "RESEARCH") return null; // no connector for Research logins (SPEC §3.2)
  if (now - g.lastUsedAt.getTime() > SLIDE_EVERY_MS) {
    await db.oAuthGrant.update({ where: { id: g.id }, data: { lastUsedAt: new Date(now), refreshExpiresAt: new Date(now + REFRESH_TTL_MS) } }).catch(() => undefined);
  }
  return { userId: g.user.id, name: g.user.name, role: g.user.role };
}

// ─── Rate limit ──────────────────────────────────────────────────────────────

const hits = new Map<string, number[]>();
const MAX_KEYS = 5000;
/** A per-minute limit per key (the client address), kept in memory: enough for one container. */
export function limited(key: string, perMinute: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.delete(key);
  hits.set(key, list); // most recent last
  // Over the cap the least recently seen keys go, not everyone's counts.
  for (const k of hits.keys()) {
    if (hits.size <= MAX_KEYS) break;
    hits.delete(k);
  }
  return list.length > perMinute;
}

/** The client address the proxy saw: the last X-Forwarded-For entry (the one the proxy appends), not the first. */
export const clientAddress = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",").pop()?.trim() || "local";
