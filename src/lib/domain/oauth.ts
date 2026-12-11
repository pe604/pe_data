import { z } from "zod";

// The connector's sign-in (SPEC §18.4.1): OAuth 2.1 with PKCE, as the MCP authorization spec and Claude's connector docs
// ask. Pure and client-safe: lifetimes, the redirect and client-document allow-lists, PKCE, scope and the metadata.

export const OAUTH_SCOPE = "pe";
export const ACCESS_TTL_MS = 60 * 60 * 1000; // 1 hour
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, sliding
export const REQUEST_TTL_MS = 10 * 60 * 1000; // an authorize request waits 10 minutes for sign-in
export const CODE_TTL_MS = 60 * 1000; // a code is used within 60 seconds
/** A refresh token presented again within this window (a lost response, a retry) is not taken for theft. */
export const REFRESH_GRACE_MS = 60 * 1000;
/** Access use moves the grant's 30-day end at most this often (one write an hour, not one per call). */
export const SLIDE_EVERY_MS = 60 * 60 * 1000;

/** Claude's hosted callback (claude.ai web, Desktop, mobile), from claude.com/docs/connectors/building/authentication. */
export const CLAUDE_CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"] as const;
/** Hosts a Client ID Metadata Document may be fetched from (Claude's). Nothing else is ever fetched. */
export const CIMD_HOSTS = ["claude.ai", "claude.com"] as const;

const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback$/;

/** True for a redirect URI the connector will send a code to: Claude's callback, or a loopback /callback (Claude Code). */
export function redirectAllowed(uri: string): boolean {
  return (CLAUDE_CALLBACKS as readonly string[]).includes(uri) || LOOPBACK.test(uri);
}

/** The loopback URI without its port (RFC 8252 §7.3: any port matches), else the URI itself. */
const portless = (uri: string) => (LOOPBACK.test(uri) ? uri.replace(/:\d{1,5}\/callback$/, "/callback") : uri);

/** True when the authorize request's redirect URI is one the client registered (exact; a loopback's port may differ). */
export function redirectMatches(registered: readonly string[], uri: string): boolean {
  if (!redirectAllowed(uri)) return false;
  return registered.some((r) => r === uri || (LOOPBACK.test(r) && portless(r) === portless(uri)));
}

/** True for a client id that is a Client ID Metadata Document URL on one of Claude's hosts (https, with a path). */
export function cimdUrlAllowed(id: string): boolean {
  let u: URL;
  try {
    u = new URL(id);
  } catch {
    return false;
  }
  return u.protocol === "https:" && (CIMD_HOSTS as readonly string[]).includes(u.hostname) && !u.port && u.pathname.length > 1 && !u.username && !u.password && !u.hash && u.href === id;
}

const b64url = (buf: Uint8Array) => btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The S256 code challenge of a verifier (RFC 7636). */
export async function s256(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

/** RFC 7636 §4.1: 43–128 characters of [A-Z a-z 0-9 - . _ ~]. */
export const verifierZ = z.string().regex(/^[A-Za-z0-9\-._~]{43,128}$/);
/** An S256 challenge: 43 base64url characters. */
export const challengeZ = z.string().regex(/^[A-Za-z0-9\-_]{43}$/);

/** The scope granted: always "pe". Unknown scopes are refused; offline_access is accepted and ignored. */
export function grantedScope(asked: string | null | undefined): string | null {
  const parts = (asked ?? "").split(/\s+/).filter(Boolean);
  return parts.every((p) => p === OAUTH_SCOPE || p === "offline_access") ? OAUTH_SCOPE : null;
}

/** The MCP endpoint's canonical URL (RFC 8707 resource): the public origin plus /api/mcp. */
export const resourceOf = (origin: string) => `${origin}/api/mcp`;

/** True when a `resource` parameter names this connector (absent is allowed; a trailing slash is the same URL). */
export function resourceOk(asked: string | null | undefined, resource: string): boolean {
  if (!asked) return true;
  return asked.replace(/\/+$/, "") === resource;
}

/** RFC 9728 protected resource metadata. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: resourceOf(origin),
    authorization_servers: [origin],
    scopes_supported: [OAUTH_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Niveshaay PE Desk",
  };
}

/** RFC 8414 authorization server metadata (the issuer is the origin, no path). */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/api/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    scopes_supported: [OAUTH_SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** The 401 challenge on /api/mcp (RFC 6750 + RFC 9728): where to find the metadata, and the scope to ask for. */
export function bearerChallenge(origin: string, error?: "invalid_token"): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="${OAUTH_SCOPE}"${error ? `, error="${error}"` : ""}`;
}

/** The public origin from forwarded headers (behind the proxy), else the Host header; APP_URL wins when set. */
export function originFrom(h: { get(name: string): string | null }, appUrl: string | null, fallback: string): string {
  if (appUrl) return appUrl;
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0]?.trim();
  if (!host || !/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return fallback;
  const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0]?.trim();
  const p = proto === "http" || proto === "https" ? proto : fallback.startsWith("https:") ? "https" : "http";
  return `${p}://${host}`;
}

/** A DCR request (RFC 7591), JSON. Only public clients (no secret) with allowed redirect URIs. */
export const registerZ = z.object({
  redirect_uris: z.array(z.string().max(300)).min(1).max(10),
  client_name: z.string().max(120).optional(),
  token_endpoint_auth_method: z.string().max(40).optional(),
  grant_types: z.array(z.string().max(40)).max(5).optional(),
  response_types: z.array(z.string().max(40)).max(5).optional(),
  application_type: z.string().max(20).optional(),
  scope: z.string().max(200).optional(),
  client_uri: z.string().max(300).optional(),
});

/** A Client ID Metadata Document: its client_id must be its own URL. */
export const cimdZ = z.object({
  client_id: z.string().max(300),
  client_name: z.string().max(120),
  redirect_uris: z.array(z.string().max(300)).min(1).max(20),
  token_endpoint_auth_method: z.string().max(40).optional(),
});

/** The authorize request's query (RFC 6749 §4.1.1 + PKCE + RFC 8707). */
export const authorizeZ = z.object({
  response_type: z.string().max(20),
  client_id: z.string().min(1).max(300),
  redirect_uri: z.string().min(1).max(300),
  code_challenge: z.string().max(200),
  code_challenge_method: z.string().max(10),
  state: z.string().max(500).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(300).optional(),
});

/** The token request (form-urlencoded): one of the two grants. */
export const tokenZ = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(300),
    client_id: z.string().min(1).max(300),
    code_verifier: z.string().max(200),
    resource: z.string().max(300).optional(),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: z.string().min(1).max(200),
    client_id: z.string().min(1).max(300).optional(),
    scope: z.string().max(200).optional(),
    resource: z.string().max(300).optional(),
  }),
]);

/** The consent page's id in a sign-in `next` link: 32 base64url characters. */
export const requestIdZ = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
