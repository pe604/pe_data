import { resourceOf, resourceOk, tokenZ, verifierZ } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { requestOrigin } from "@/lib/oauth/origin";
import { clientAddress, exchangeCode, limited, refreshTokens } from "@/lib/oauth/server";
import { json, notFound, oauthError, tooMany } from "../http";

// The token endpoint (SPEC §18.4.1): application/x-www-form-urlencoded, public clients (no secret). authorization_code
// with the PKCE verifier, or refresh_token (rotated on every use). Never logs a code or a token.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (fundingOnly) return notFound();
  if (limited(`tok:${clientAddress(req)}`, 60)) return tooMany();
  if (!(req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) return json({ error: "invalid_request", error_description: "Send the form as application/x-www-form-urlencoded." }, 400);
  if (Number(req.headers.get("content-length")) > 8 * 1024) return json({ error: "invalid_request", error_description: "Too large." }, 400);
  const form = Object.fromEntries(new URLSearchParams(await req.text()));
  const p = tokenZ.safeParse(form);
  if (!p.success) {
    const g = typeof form.grant_type === "string" ? form.grant_type : "";
    return g && g !== "authorization_code" && g !== "refresh_token"
      ? json({ error: "unsupported_grant_type", error_description: "Only authorization_code and refresh_token." }, 400)
      : json({ error: "invalid_request", error_description: "A required field is missing." }, 400);
  }
  const resource = resourceOf(requestOrigin(req));
  if (!resourceOk(p.data.resource, resource)) return json({ error: "invalid_target", error_description: "Unknown resource." }, 400);
  try {
    if (p.data.grant_type === "authorization_code") {
      if (!verifierZ.safeParse(p.data.code_verifier).success) return json({ error: "invalid_grant", error_description: "The code verifier is not valid." }, 400);
      return json(await exchangeCode({ code: p.data.code, clientId: p.data.client_id, redirectUri: p.data.redirect_uri, verifier: p.data.code_verifier, resource }));
    }
    return json(await refreshTokens({ refreshToken: p.data.refresh_token, clientId: p.data.client_id, resource }));
  } catch (e) {
    return oauthError(e, "token");
  }
}
