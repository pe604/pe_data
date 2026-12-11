import { protectedResourceMetadata } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { requestOrigin } from "@/lib/oauth/origin";
import { json, notFound } from "../../http";

// RFC 9728 protected resource metadata for /api/mcp (SPEC §18.4.1), served at /.well-known/oauth-protected-resource
// and /.well-known/oauth-protected-resource/api/mcp (rewrites in next.config.ts). Public: it holds no secret.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  if (fundingOnly) return notFound();
  return json(protectedResourceMetadata(requestOrigin(req)));
}
