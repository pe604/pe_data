import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, timingSafeEqual } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { connectorUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { isOwner, isWriteTool, READ_ONLY_MESSAGE } from "@/lib/domain/mcpWrite";
import { mcpToken, mcpWriteOwners } from "@/lib/env";
import { inputJsonSchema, runTool, ToolInputError, TOOLS, type ToolDef, type ToolImage, type ToolResult } from "./tools";
import { WRITE_TOOLS } from "./writeTools";

// The Claude connector (SPEC §18.4): every tool of the registry served over MCP (Streamable HTTP, stateless). The route
// finds who is calling (an OAuth sign-in, SPEC §18.4.1, or the shared token when that is on) and runs the handler inside
// withCaller, so every tool runs as that person. Every tool call goes through one wrapper: the rate limit, then one
// ConnectorCall row (tool, company id, person, size, time, ok or an error code; no inputs, no outputs). Never logs a
// token, an input or a result.
// Write tools (SPEC §18.4.2) are for owners only (MCP_WRITE_OWNERS, matched against the signed-in person's email on the
// server): listed only for an owner, refused for anyone else before the MCP server sees the call (refuseWrite), and
// checked again against the database when one runs. The shared token is never an owner.

/** Tool calls a minute across the connector, counted from ConnectorCall. */
export const CONNECTOR_PER_MINUTE = 120;
/** The largest request the route accepts (a read is at most 96 KB; this leaves room). */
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

/** Who the current request runs as: a signed-in person (an owner or not), or the shared token's connector user. */
type Caller = { kind: "person"; userId: string; owner: boolean } | { kind: "shared" };
const callerStore = new AsyncLocalStorage<Caller>();

/**
 * Runs `fn` (the MCP handler) as this caller: a person's id, or "shared" for the shared token ("Claude (connector)").
 * `owner` comes from ownerOf on the server, never from the request.
 */
export const withCaller = <T>(who: string | "shared", fn: () => Promise<T>, owner = false) =>
  callerStore.run(who === "shared" ? { kind: "shared" } : { kind: "person", userId: who, owner }, fn);

/** True when this user may use the write tools: on the sign-in list and on MCP_WRITE_OWNERS, read from the database. */
export async function ownerOf(userId: string, owners: ReadonlySet<string> = mcpWriteOwners): Promise<boolean> {
  if (!owners.size) return false;
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true, canLogin: true } });
  return isOwner(owners, u);
}

/** Every tool the connector serves: the registry and the write tools. */
export const CONNECTOR_TOOLS: readonly ToolDef[] = [...TOOLS, ...WRITE_TOOLS];

/** The tools listed for this caller: write tools for an owner only. */
export const toolsFor = (owner: boolean) => CONNECTOR_TOOLS.filter((t) => owner || !t.ownerOnly);

/** Records a call that never ran (refused): one ConnectorCall row, no inputs. */
async function recordRefused(tool: string, userId: string | null, errorCode: string, message: string) {
  try {
    await db.connectorCall.create({ data: { tool: tool.slice(0, 40), companyId: null, bytes: Buffer.byteLength(message, "utf8"), ms: 0, ok: false, errorCode, userId } });
  } catch (e) {
    console.error("[mcp] record failed", (e as { code?: string })?.code ?? (e as Error)?.name);
  }
}

/**
 * For a caller who is not an owner: a tools/call to a write tool is answered here with READ_ONLY_MESSAGE (a tool error
 * result, as JSON-RPC) and nothing runs. Anything else (and any body that is not one JSON-RPC call) returns null, so the
 * request goes on to the MCP handler, which does not list or know the write tools for this caller.
 */
export async function refuseWrite(req: Request, userId: string | null): Promise<Response | null> {
  if (req.method !== "POST") return null;
  let msg: unknown;
  try {
    const body = await req.clone().text();
    if (body.length > MCP_MAX_BODY) return null;
    msg = JSON.parse(body);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
  const m = msg as { method?: unknown; id?: unknown; params?: { name?: unknown } };
  if (m.method !== "tools/call" || !isWriteTool(m.params?.name)) return null;
  await recordRefused(m.params.name, userId, "read_only", READ_ONLY_MESSAGE);
  const id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  return Response.json({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: READ_ONLY_MESSAGE }], isError: true } }, { headers: { "Cache-Control": "no-store" } });
}

/** The caller's user id. No caller (the route did not set one) is an error, never a fallback to the shared user. */
async function callerId(): Promise<string> {
  const c = callerStore.getStore();
  if (!c) throw new Error("no connector caller");
  return c.kind === "person" ? c.userId : (await connectorUser()).id;
}

/** What a call sends back: the JSON text, then any page images (get_page_images). */
type Content = { type: "text"; text: string } | ({ type: "image" } & ToolImage);

/** Runs one tool for the connector: rate limit, run, record. Returns the MCP result; never throws. */
export async function connectorCall(t: ToolDef, input: unknown): Promise<{ content: Content[]; isError?: boolean }> {
  const recent = await db.connectorCall.count({ where: { createdAt: { gte: new Date(Date.now() - 60_000) } } });
  // Over the limit: an error result, no row, no crash.
  if (recent >= CONNECTOR_PER_MINUTE) return { ...text("Too many calls. Wait a minute."), isError: true };
  const started = Date.now();
  let out: ToolResult | null = null;
  let errorCode: string | null = null;
  let message = "";
  let userId: string | null = null;
  try {
    userId = await callerId();
    // An owner-only tool runs only for a person who is an owner now (checked again against the database).
    const c = callerStore.getStore();
    if (t.ownerOnly && !(c?.kind === "person" && c.owner && (await ownerOf(c.userId)))) {
      await recordRefused(t.name, userId, "read_only", READ_ONLY_MESSAGE);
      return { ...text(READ_ONLY_MESSAGE), isError: true };
    }
    out = await runTool(t, input, { userId, via: "connector" });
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
  const images = out?.images ?? [];
  const bytes = images.reduce((n, i) => n + Buffer.byteLength(i.data, "base64"), Buffer.byteLength(body, "utf8"));
  const given = input && typeof input === "object" ? (input as { companyId?: unknown; id?: unknown }) : {};
  const companyId = out?.companies.length === 1 ? (out.companies[0]?.id ?? null) : typeof given.companyId === "string" ? given.companyId : typeof given.id === "string" ? given.id : null;
  try {
    await db.connectorCall.create({
      data: { tool: t.name, companyId: companyId ? companyId.slice(0, 40) : null, bytes, ms: Date.now() - started, ok: !errorCode, errorCode, userId },
    });
  } catch (e) {
    console.error("[mcp] record failed", (e as { code?: string })?.code ?? (e as Error)?.name);
  }
  if (errorCode) return { ...text(message), isError: true };
  return { content: [...text(body).content, ...images.map((i) => ({ type: "image" as const, ...i }))] };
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

/**
 * The MCP handler: a fresh server per request, the caller's tools with their title, description and hints. Write tools
 * only when the route found the caller to be an owner.
 */
export const mcpHandler = createMcpHandler(
  () => {
    const server = new McpServer({ name: "niveshaay-pe-desk", version: "1.0.0" });
    const c = callerStore.getStore();
    for (const t of toolsFor(c?.kind === "person" && c.owner)) {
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
