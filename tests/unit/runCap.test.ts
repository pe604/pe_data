import { afterEach, describe, expect, it, vi } from "vitest";

// A script run's AI spending limit (SPEC §15.21) and the cached text layer for MIS reads (SPEC §15.22). No model is called.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { OPENROUTER_API_KEY: "test-key", NODE_ENV: "test" },
  aiConfigured: true,
  aiModel: "test/model",
  aiRunCapUsd: 1,
}));
vi.mock("@/lib/ai/costLog", () => ({ logAiCall: async () => {} }));

import { aiProvider, aiUsage, AiError } from "@/lib/ai/provider";

const answer = () =>
  new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.001 } }), { status: 200 });
const req = { purpose: "mis_read" as const, system: "s", prompt: "p", jsonSchema: {} };

afterEach(() => {
  vi.unstubAllGlobals();
  aiUsage.costUsd = 0;
});

describe("run spending limit", () => {
  it("lets calls through below the limit", async () => {
    const fetch = vi.fn(async () => answer());
    vi.stubGlobal("fetch", fetch);
    aiUsage.costUsd = 0.5;
    await expect(aiProvider().generateJson(req)).resolves.toBe('{"ok":true}');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("stops before the call once the run has spent its limit", async () => {
    const fetch = vi.fn(async () => answer());
    vi.stubGlobal("fetch", fetch);
    aiUsage.costUsd = 1.2;
    const err = await aiProvider().generateJson(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe("no_credits");
    expect((err as AiError).message).toContain("AI_RUN_CAP_USD");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("shared text", () => {
  it("goes after the file and before the prompt, marked for caching", async () => {
    let sent = "";
    vi.stubGlobal("fetch", async (...args: [string, { body: string }]) => {
      sent = args[1].body;
      return answer();
    });
    await aiProvider().generateJson({ ...req, shared: "TEXT LAYER", deck: { kind: "pdf", data: Buffer.from("%PDF-1.4"), fileName: "a.pdf", text: "" } });
    const body = JSON.parse(sent) as { messages: { content: unknown }[] };
    const parts = body.messages[1]!.content as { type: string; text?: string; cache_control?: unknown }[];
    expect(parts.map((p) => p.type)).toEqual(["file", "text", "text"]);
    expect(parts[1]).toEqual({ type: "text", text: "TEXT LAYER", cache_control: { type: "ephemeral" } });
    expect(parts[2]!.text).toBe("p");
  });
});
