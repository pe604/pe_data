import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodType } from "zod";

// The connector (SPEC §18.4): the token check, the rate limit and the ConnectorCall row, with the database faked.

const db = vi.hoisted(() => ({ connectorCall: { count: vi.fn(async () => 0), create: vi.fn(async () => ({})) } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/env", () => ({ env: { NODE_ENV: "test" }, mcpToken: "made-up-token-for-unit-tests-0000000000", fundingOnly: false, aiConfigured: false }));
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
      return { result: { note: "n", data: { tool: t.name } }, companies: input?.companyId ? [{ id: input.companyId, name: "Aster Ceramics" }] : [] };
    },
  };
});

import { CONNECTOR_PER_MINUTE, connectorCall, listedSchema, mcpHandler, tokenOk, withCaller } from "@/lib/ask/connector";
import { TOOLS } from "@/lib/ask/tools";

const req = (auth?: string, url = "http://x/api/mcp") => new Request(url, { method: "POST", headers: auth ? { authorization: auth } : {} });
const tool = { name: "overview", title: "Overview", description: "d", input: {} as never, readOnly: true, run: async () => ({ data: null }) };

beforeEach(() => {
  db.connectorCall.count.mockReset().mockResolvedValue(0);
  db.connectorCall.create.mockReset().mockResolvedValue({});
});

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
    expect(data.bytes).toBe(Buffer.byteLength(r.content[0]?.text ?? ""));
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
    expect(boom.content[0]?.text).not.toMatch(/db down/);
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
