import { bearerChallenge, resourceOf } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { MCP_MAX_BODY, mcpHandler, tokenOk, withCaller } from "@/lib/ask/connector";
import { requestOrigin } from "@/lib/oauth/origin";
import { personOf } from "@/lib/oauth/server";

// The Claude connector (SPEC §18.4, §18.4.1). Claude calls it with a person's OAuth access token (the dashboard's
// email-code sign-in, people on the sign-in list only); every tool then runs as that person. The shared MCP_TOKEN is
// accepted only when MCP_TOKEN_ENABLED=true (Claude Code), as "Claude (connector)". Checks, in order: funding-only
// deployment 404; over 600 KB 413; no or a bad token 401 with the WWW-Authenticate challenge that starts sign-in.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request): Promise<Response> {
  if (fundingOnly) return Response.json({ error: "Not found." }, { status: 404 });
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MCP_MAX_BODY) return Response.json({ error: "That request is too large." }, { status: 413 });
  const origin = requestOrigin(req);
  const m = /^Bearer\s+(\S+)$/i.exec((req.headers.get("authorization") ?? "").trim());
  const token = m?.[1] ?? null;
  if (token) {
    const person = await personOf(token, resourceOf(origin));
    if (person) return withCaller(person.userId, () => mcpHandler.fetch(req));
    if (tokenOk(req)) return withCaller("shared", () => mcpHandler.fetch(req));
  }
  return Response.json(
    { error: token ? "invalid_token" : "Sign in to use the PE Desk connector." },
    { status: 401, headers: { "WWW-Authenticate": bearerChallenge(origin, token ? "invalid_token" : undefined), "Cache-Control": "no-store" } },
  );
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
