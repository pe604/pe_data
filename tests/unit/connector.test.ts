import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodType } from "zod";

// The connector (SPEC §18.4): the token check, the rate limit and the ConnectorCall row, with the database faked.

const db = vi.hoisted(() => ({
  connectorCall: { count: vi.fn(async () => 0), create: vi.fn(async () => ({})) },
  user: { findUnique: vi.fn(async (): Promise<{ email: string; canLogin: boolean } | null> => null) },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/env", () => ({
  env: { NODE_ENV: "test" },
  mcpToken: "made-up-token-for-unit-tests-0000000000",
  mcpWriteOwners: new Set(["owner@made-up.invalid"]),
  fundingOnly: false,
  aiConfigured: false,
}));
vi.mock("@/lib/ask/writeTools", async () => {
  const { z } = await import("zod");
  return { WRITE_TOOLS: [{ name: "set_priority", title: "Set priority", description: "Changes data", input: z.object({ deal: z.string(), priority: z.number() }), readOnly: false, connectorOnly: true, ownerOnly: true }] };
});
vi.mock("@/lib/auth/session", () => ({ connectorUser: async () => ({ id: "u-connector", name: "Claude (connector)", email: "connector@portal.invalid", role: "EDITOR" }) }));
vi.mock("@/lib/ask/tools", async () => {
  const { z } = await import("zod");
  class ToolInputError extends Error {}
  const ok = { name: "list_companies", title: "List", description: "d", input: z.object({ priority: z.number().int().min(1).max(5).optional() }), readOnly: true };
  return {
    ToolInputError,
    TOOLS: [ok],
    inputJsonSchema: (t: { input?: ZodType }) => (t.input ? z.toJSONSchema(t.input) : { type: "object" }),
    runTool: async (t: { name: string; input?: ZodType }, input: { companyId?: string; fail?: string }) => {
      if (input?.fail === "input") throw new ToolInputError("Invalid input: x");
      if (t.input instanceof z.ZodType && !t.input.safeParse(input).success) throw new ToolInputError("Invalid input: priority");
      if (input?.fail === "boom") throw new Error("db down");
      return { result: { note: "n", data: { tool: t.name } }, companies: input?.companyId ? [{ id: input.companyId, name: "Aster Ceramics" }] : [], ...(t.name === "get_page_images" ? { images: [{ data: Buffer.from("jpeg!").toString("base64"), mimeType: "image/jpeg" }] } : {}) };
    },
  };
});

import { CONNECTOR_PER_MINUTE, connectorCall, listedSchema, mcpHandler, ownerOf, refuseWrite, tokenOk, toolsFor, withCaller } from "@/lib/ask/connector";
import { WRITE_TOOLS } from "@/lib/ask/writeTools";
import { READ_ONLY_MESSAGE } from "@/lib/domain/mcpWrite";
import { TOOLS } from "@/lib/ask/tools";

const req = (auth?: string, url = "http://x/api/mcp") => new Request(url, { method: "POST", headers: auth ? { authorization: auth } : {} });
const tool = { name: "overview", title: "Overview", description: "d", input: {} as never, readOnly: true, run: async () => ({ data: null }) };

beforeEach(() => {
  db.connectorCall.count.mockReset().mockResolvedValue(0);
  db.connectorCall.create.mockReset().mockResolvedValue({});
  db.user.findUnique.mockReset().mockResolvedValue(null);
});

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
const rpcReq = (body: object) => new Request("http://x/api/mcp", { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
const textOf = (r: Awaited<ReturnType<typeof connectorCall>>) => (r.content[0]?.type === "text" ? r.content[0].text : "");
const lastRow = () => (db.connectorCall.create.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;

describe("tokenOk", () => {
  it("accepts only Authorization: Bearer <MCP_TOKEN>", () => {
    expect(tokenOk(req("Bearer made-up-token-for-unit-tests-0000000000"))).toBe(true);
    expect(tokenOk(req("bearer made-up-token-for-unit-tests-0000000000"))).toBe(true);
    expect(tokenOk(req("Bearer wrong"))).toBe(false);
    expect(tokenOk(req("made-up-token-for-unit-tests-0000000000"))).toBe(false);
    expect(tokenOk(req())).toBe(false);
    // never from the URL
    expect(tokenOk(req(undefined, "http://x/api/mcp?token=made-up-token-for-unit-tests-0000000000"))).toBe(false);
    // off when no token is set
    expect(tokenOk(req("Bearer "), "")).toBe(false);
  });
});

describe("connectorCall", () => {
  it("writes one row per call: the tool, the company, the size, the time and ok, never the input or output", async () => {
    const r = await withCaller("shared", () => connectorCall(tool, { companyId: "c1" }));
    expect(r.isError).toBeUndefined();
    expect(db.connectorCall.create).toHaveBeenCalledTimes(1);
    const data = (db.connectorCall.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(Object.keys(data).sort()).toEqual(["bytes", "companyId", "errorCode", "ms", "ok", "tool", "userId"]);
    expect(data).toMatchObject({ tool: "overview", companyId: "c1", ok: true, errorCode: null, userId: "u-connector" });
    expect(data.bytes).toBe(Buffer.byteLength(textOf(r)));
    expect(r.content).toHaveLength(1);
  });

  it("sends page images after the text and counts them in the size", async () => {
    const r = await withCaller("shared", () => connectorCall({ ...tool, name: "get_page_images" }, { companyId: "c1" }));
    expect(r.content).toEqual([{ type: "text", text: textOf(r) }, { type: "image", data: "anBlZyE=", mimeType: "image/jpeg" }]);
    expect(JSON.parse(textOf(r))).toEqual({ note: "n", data: { tool: "get_page_images" } });
    expect(lastRow().bytes).toBe(Buffer.byteLength(textOf(r)) + 5);
  });

  it("refuses to run with no caller, never falling back to the shared user", async () => {
    const r = await connectorCall(tool, { companyId: "c1" });
    expect(r.isError).toBe(true);
    const data = (db.connectorCall.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ ok: false, errorCode: "failed", userId: null });
  });

  it("runs as the signed-in person inside withCaller (SPEC 18.4.1)", async () => {
    await withCaller("u-person", () => connectorCall(tool, { companyId: "c1" }));
    const data = (db.connectorCall.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.userId).toBe("u-person");
  });

  it("records a bad input and a failure with an error code and returns an error result", async () => {
    const bad = await withCaller("shared", () => connectorCall(tool, { fail: "input" }));
    expect(bad).toMatchObject({ isError: true, content: [{ text: "Invalid input: x" }] });
    const boom = await withCaller("shared", () => connectorCall(tool, { fail: "boom" }));
    expect(boom.isError).toBe(true);
    expect(textOf(boom)).not.toMatch(/db down/);
    const codes = db.connectorCall.create.mock.calls.map((c) => (c as unknown as [{ data: { errorCode: string } }])[0].data.errorCode);
    expect(codes).toEqual(["bad_input", "failed"]);
  });

  it("over 120 calls a minute: an error result and no row", async () => {
    db.connectorCall.count.mockResolvedValue(CONNECTOR_PER_MINUTE);
    const r = await withCaller("shared", () => connectorCall(tool, {}));
    expect(r).toEqual({ content: [{ type: "text", text: "Too many calls. Wait a minute." }], isError: true });
    expect(db.connectorCall.create).not.toHaveBeenCalled();
  });
});

describe("tool input through the SDK", () => {
  it("lists the real input schema but lets every input reach the wrapper", async () => {
    const t = TOOLS[0] as Parameters<typeof listedSchema>[0];
    const s = listedSchema(t)["~standard"];
    expect(s.validate({ priority: 9 })).toEqual({ value: { priority: 9 } });
    expect(s.jsonSchema.input()).toMatchObject({ type: "object", properties: { priority: { type: "integer" } } });
  });

  it("a bad input rejected by the tool's own check writes one row with ok false and bad_input", async () => {
    const post = (body: object) =>
      withCaller("shared", () => mcpHandler.fetch(
        new Request("http://x/api/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
          body: JSON.stringify(body),
        }),
      ));
    const res = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_companies", arguments: { priority: 9 } } });
    const text = await res.text();
    expect(text).toContain('"isError":true');
    expect(db.connectorCall.create).toHaveBeenCalledTimes(1);
    const data = (db.connectorCall.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ tool: "list_companies", ok: false, errorCode: "bad_input" });
  });
});

describe("owner-only write tools (SPEC 18.4.2)", () => {
  const write = WRITE_TOOLS[0] as Parameters<typeof connectorCall>[0];
  const listed = async (who: string | "shared", owner: boolean) => {
    const res = await withCaller(who, () => mcpHandler.fetch(rpcReq({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })), owner);
    const text = await res.text();
    const data = text.includes("data:") ? (text.split("\n").filter((l) => l.startsWith("data:")).pop() ?? "").slice(5) : text;
    return (JSON.parse(data) as { result: { tools: { name: string; annotations: Record<string, boolean> }[] } }).result.tools;
  };

  it("ownerOf: only a signed-in person whose email is on the list, read from the database", async () => {
    db.user.findUnique.mockResolvedValueOnce({ email: "Owner@Made-Up.invalid", canLogin: true });
    expect(await ownerOf("u-owner")).toBe(true);
    db.user.findUnique.mockResolvedValueOnce({ email: "someone@made-up.invalid", canLogin: true });
    expect(await ownerOf("u-other")).toBe(false);
    db.user.findUnique.mockResolvedValueOnce({ email: "owner@made-up.invalid", canLogin: false });
    expect(await ownerOf("u-off-list")).toBe(false);
    expect(await ownerOf("u-gone")).toBe(false);
    // An empty owner list: nobody, without a database read
    db.user.findUnique.mockClear();
    expect(await ownerOf("u-owner", new Set())).toBe(false);
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it("lists write tools only for an owner, with the write hints; read tools keep readOnlyHint", async () => {
    expect(toolsFor(false).some((t) => t.ownerOnly)).toBe(false);
    expect(toolsFor(true).filter((t) => t.ownerOnly).map((t) => t.name)).toEqual(["set_priority"]);
    const owner = await listed("u-owner", true);
    expect(owner.map((t) => t.name)).toEqual(["list_companies", "set_priority"]);
    expect(owner.find((t) => t.name === "set_priority")?.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(owner.find((t) => t.name === "list_companies")?.annotations).toEqual({ readOnlyHint: true });
    expect((await listed("u-other", false)).map((t) => t.name)).toEqual(["list_companies"]);
    expect((await listed("shared", false)).map((t) => t.name)).toEqual(["list_companies"]);
  });

  it("refuseWrite answers a non-owner's write call with the plain message, records it, and lets everything else through", async () => {
    const res = await refuseWrite(rpcReq({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "set_priority", arguments: { deal: "x", priority: 1 } } }), "u-other");
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: READ_ONLY_MESSAGE }], isError: true } });
    expect(lastRow()).toMatchObject({ tool: "set_priority", ok: false, errorCode: "read_only", userId: "u-other", companyId: null });
    expect(await refuseWrite(rpcReq({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "list_companies", arguments: {} } }), "u-other")).toBeNull();
    expect(await refuseWrite(rpcReq({ jsonrpc: "2.0", id: 9, method: "tools/list", params: {} }), "u-other")).toBeNull();
    expect(await refuseWrite(new Request("http://x/api/mcp", { method: "POST", body: "not json" }), "u-other")).toBeNull();
    expect(await refuseWrite(new Request("http://x/api/mcp", { method: "GET" }), "u-other")).toBeNull();
  });

  it("a write tool run by a non-owner, the shared token or an owner since removed is refused and changes nothing", async () => {
    for (const run of [
      () => withCaller("u-other", () => connectorCall(write, { deal: "x", priority: 1 }), false),
      () => withCaller("shared", () => connectorCall(write, { deal: "x", priority: 1 })),
      // Listed as an owner when the request came in, but no longer on the list in the database
      () => withCaller("u-owner", () => connectorCall(write, { deal: "x", priority: 1 }), true),
    ]) {
      const r = await run();
      expect(r).toEqual({ content: [{ type: "text", text: READ_ONLY_MESSAGE }], isError: true });
      expect(lastRow()).toMatchObject({ tool: "set_priority", ok: false, errorCode: "read_only" });
    }
  });

  it("runs for an owner", async () => {
    db.user.findUnique.mockResolvedValue({ email: "owner@made-up.invalid", canLogin: true });
    const r = await withCaller("u-owner", () => connectorCall(write, { deal: "x", priority: 1 }), true);
    expect(r.isError).toBeUndefined();
    expect(lastRow()).toMatchObject({ tool: "set_priority", ok: true, userId: "u-owner" });
  });
});
