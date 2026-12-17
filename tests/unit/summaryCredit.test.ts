import { afterEach, describe, expect, it, vi } from "vitest";

// Out of credit says so (SPEC §9.8): from OpenRouter's reply to the message a person sees. No request leaves.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { OPENROUTER_API_KEY: "made-up" }, aiModel: "anthropic/claude-sonnet-5.5", aiRunCapUsd: null, aiConfigured: true, runsJobs: () => false }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/storage", () => ({ storage: () => ({}), withTempDir: async () => undefined }));
vi.mock("@/lib/server/company", () => ({ audit: async () => undefined }));

const { aiProvider } = await import("@/lib/ai/provider");
const { friendly } = await import("@/lib/ai/jobs");

const messageFor = async (status: number, body: unknown) => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status }));
  try {
    await aiProvider().generateJson({ purpose: "deck_summary", system: "s", prompt: "p", jsonSchema: {} });
    return "no error";
  } catch (e) {
    return friendly(e);
  }
};
afterEach(() => vi.unstubAllGlobals());

describe("a summary that fails for lack of credit", () => {
  const out = "The AI account is out of credit. Top up OpenRouter and generate again.";
  it("says the account is out of credit, whether OpenRouter answers 402 or puts it in the body", async () => {
    expect(await messageFor(402, { error: { code: 402 } })).toBe(out);
    expect(await messageFor(200, { error: { code: 402 } })).toBe(out);
  });
  it("says when the key's own limit is reached, and keeps the general message for anything else", async () => {
    expect(await messageFor(403, { error: { code: 403, metadata: { scope: "key_limit" } } })).toMatch(/monthly spending limit/);
    expect(await messageFor(500, { error: { code: 500 } })).toBe("The summary could not be written. Try generating it again.");
  });
});
