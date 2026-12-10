import { connectorOn, fundingOnly } from "@/lib/env";
import { MCP_MAX_BODY, mcpHandler, tokenOk } from "@/lib/ask/connector";

// The Claude connector (SPEC §18.4). The one route without the login of §3.1: Claude's servers call it with the shared
// token. Checks, in order: off (funding-only deployment, or no MCP_TOKEN of 32+ characters) 404; over 600 KB 413; a
// missing or wrong token 401 (JSON, no WWW-Authenticate). Then the MCP handler; every tool input is checked with zod.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function gate(req: Request): Response | null {
  if (fundingOnly || !connectorOn) return Response.json({ error: "Not found." }, { status: 404 });
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MCP_MAX_BODY) return Response.json({ error: "That request is too large." }, { status: 413 });
  if (!tokenOk(req)) return Response.json({ error: "A valid connector token is required." }, { status: 401 });
  return null;
}

async function handle(req: Request): Promise<Response> {
  const refused = gate(req);
  if (refused) return refused;
  return mcpHandler.fetch(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
