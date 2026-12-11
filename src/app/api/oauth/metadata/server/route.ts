import { authorizationServerMetadata } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { requestOrigin } from "@/lib/oauth/origin";
import { json, notFound } from "../../http";

// RFC 8414 authorization server metadata (SPEC §18.4.1), served at /.well-known/oauth-authorization-server (a rewrite
// in next.config.ts). Public: it holds no secret.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  if (fundingOnly) return notFound();
  return json(authorizationServerMetadata(requestOrigin(req)));
}
