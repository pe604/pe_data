import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { connectorUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { mcpToken } from "@/lib/env";
import { inputJsonSchema, runTool, ToolInputError, TOOLS, type ToolDef, type ToolResult } from "./tools";

// The Claude connector (SPEC §18.4): every tool of the registry served over MCP (Streamable HTTP, stateless). The token
// check lives in one function (tokenOk) so a per-person sign-in can replace it later without touching the tools. Every
// tool call goes through one wrapper: the rate limit, then one ConnectorCall row (tool, company id, size, time, ok or an
// error code; no inputs, no outputs). Never logs the token, an input or a result.

/** Tool calls a minute across the connector, counted from ConnectorCall. */
export const CONNECTOR_PER_MINUTE = 120;
/** The largest request the route accepts (a read is at most 64 KB; this leaves room). */
export const MCP_MAX_BODY = 600 * 1024;

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** True when the request carries `Authorization: Bearer <MCP_TOKEN>`, compared in constant time. Never from the URL. */
export function tokenOk(req: Request, token: string = mcpToken): boolean {
  if (!token) return false;
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  if (!m?.[1]) return false;
  return timingSafeEqual(sha(m[1].trim()), sha(token));
}

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

/** Runs one tool for the connector: rate limit, run, record. Returns the MCP result; never throws. */
export async function connectorCall(t: ToolDef, input: unknown): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  const recent = await db.connectorCall.count({ where: { createdAt: { gte: new Date(Date.now() - 60_000) } } });
  // Over the limit: an error result, no row, no crash.
  if (recent >= CONNECTOR_PER_MINUTE) return { ...text("Too many calls. Wait a minute."), isError: true };
  const started = Date.now();
  let out: ToolResult | null = null;
  let errorCode: string | null = null;
  let message = "";
  try {
    const me = await connectorUser();
    out = await runTool(t, input, { userId: me.id, via: "connector" });
  } catch (e) {
    if (e instanceof ToolInputError) {
      errorCode = "bad_input";
      message = e.message;
    } else {
      errorCode = "failed";
      message = "The dashboard could not answer that. Try again.";
      console.error("[mcp] tool failed", t.name, (e as { code?: string })?.code ?? (e as Error)?.name);
    }
  }
  const body = out ? JSON.stringify(out.result) : message;
  const given = input && typeof input === "object" ? (input as { companyId?: unknown; id?: unknown }) : {};
  const companyId = out?.companies.length === 1 ? (out.companies[0]?.id ?? null) : typeof given.companyId === "string" ? given.companyId : typeof given.id === "string" ? given.id : null;
  try {
    await db.connectorCall.create({
      data: { tool: t.name, companyId: companyId ? companyId.slice(0, 40) : null, bytes: Buffer.byteLength(body, "utf8"), ms: Date.now() - started, ok: !errorCode, errorCode },
    });
  } catch (e) {
    console.error("[mcp] record failed", (e as { code?: string })?.code ?? (e as Error)?.name);
  }
  return errorCode ? { ...text(message), isError: true } : text(body);
}

/**
 * What the SDK is given as a tool's input schema: tools/list shows the tool's real JSON Schema, but the SDK's own check lets
 * every input through, so each call reaches connectorCall and a bad one is rejected by runTool's zod check and recorded as
 * a ConnectorCall row with errorCode "bad_input" (SPEC §18.4 Record). A Standard Schema (validate + jsonSchema).
 */
export function listedSchema(t: ToolDef) {
  const json = inputJsonSchema(t);
  return {
    "~standard": {
      version: 1 as const,
      vendor: "pe-desk",
      validate: (value: unknown) => ({ value }),
      jsonSchema: { input: () => json, output: () => json },
    },
  };
}

/** The MCP handler: a fresh server per request, every tool of the registry with its title, description and hints. */
export const mcpHandler = createMcpHandler(
  () => {
    const server = new McpServer({ name: "niveshaay-pe-desk", version: "1.0.0" });
    for (const t of TOOLS) {
      server.registerTool(
        t.name,
        {
          title: t.title,
          description: t.description,
          inputSchema: listedSchema(t),
          annotations: t.readOnly ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        },
        async (input: unknown) => connectorCall(t, input),
      );
    }
    return server;
  },
  { maxRequestBodySize: MCP_MAX_BODY, onerror: (e) => console.error("[mcp] request failed", e.name) },
);
