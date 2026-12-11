import { authorizeZ, challengeZ, grantedScope, redirectMatches, resourceOf, resourceOk } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { requestOrigin } from "@/lib/oauth/origin";
import { bindCookie, clientAddress, clientOf, limited, OAuthError, openRequest } from "@/lib/oauth/server";
import { notFound } from "../http";

// The authorize endpoint (SPEC §18.4.1): checks the request, keeps it, and sends the browser to the consent page, which
// asks for the dashboard's email-code sign-in first. A bad client or redirect URI is shown here and never redirected
// to; any other problem goes back to the client's redirect URI as an OAuth error.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const page = (msg: string, status = 400) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Sign-in request refused</title><p style="font:16px system-ui;margin:2rem">${msg}</p>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'" },
  });

export async function GET(req: Request) {
  if (fundingOnly) return notFound();
  if (limited(`auth:${clientAddress(req)}`, 30)) return page("Too many sign-in requests. Wait a minute, then start again from Claude.", 429);
  const origin = requestOrigin(req);
  const q = Object.fromEntries(new URL(req.url).searchParams);
  const p = authorizeZ.safeParse(q);
  if (!p.success) return page("This sign-in request is incomplete. Start again from Claude.");
  const a = p.data;
  let client: Awaited<ReturnType<typeof clientOf>>;
  try {
    client = await clientOf(a.client_id);
  } catch (e) {
    if (e instanceof OAuthError) return page("This app is not known to the PE Desk. Start again from Claude.");
    console.error("[oauth] authorize client failed", (e as Error)?.name);
    return page("The PE Desk could not check this sign-in request. Try again.", 503);
  }
  if (!redirectMatches(client.redirectUris, a.redirect_uri)) return page("This sign-in request names a return address the PE Desk does not accept.");
  const back = (error: string, description: string) => {
    const u = new URL(a.redirect_uri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (a.state) u.searchParams.set("state", a.state);
    u.searchParams.set("iss", origin);
    return Response.redirect(u.toString(), 302);
  };
  if (a.response_type !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  if (a.code_challenge_method !== "S256" || !challengeZ.safeParse(a.code_challenge).success) return back("invalid_request", "PKCE with S256 is required.");
  const scope = grantedScope(a.scope);
  if (!scope) return back("invalid_scope", "The only scope is pe.");
  const resource = resourceOf(origin);
  if (!resourceOk(a.resource, resource)) return back("invalid_target", "Unknown resource.");
  const { id, nonce } = await openRequest({ clientId: client.id, redirectUri: a.redirect_uri, state: a.state, codeChallenge: a.code_challenge, scope, resource, issuer: origin });
  // The request is tied to this browser by a cookie (10 minutes); the consent page and its buttons need it.
  const https = origin.startsWith("https:");
  const cookie = `${bindCookie(id, https)}=${nonce}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
  // Relative, so the browser stays on the address it came in on.
  return new Response(null, { status: 302, headers: { Location: `/oauth/consent/${id}`, "Cache-Control": "no-store", "Set-Cookie": cookie } });
}
