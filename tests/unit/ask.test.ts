import { describe, expect, it, vi } from "vitest";
import { ASK_MESSAGES, asLookedAt, capMonth, hasAdvice, monthStart, STARTER_QUESTIONS, threadTitle } from "@/lib/domain/ask";

// Ask (SPEC §18.5): the advice check, the cap's month, and the loop with a fake chat function. No model is called.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/env", () => ({ env: { OPENROUTER_API_KEY: "", NODE_ENV: "test" }, aiConfigured: false, fundingOnly: false, aiModel: "test/model" }));

import type { ChatRequest, ChatResponse, ChatToolCall } from "@/lib/ai/provider";
import { AiError } from "@/lib/ai/provider";
import { askQuestion, restsOn, systemPrompt, type AskDeps, type AskEvent, type AskLogEntry } from "@/lib/ask/answer";
import { RESULT_NOTE } from "@/lib/ask/result";
import { ToolInputError, type ToolResult } from "@/lib/ask/tools";

describe("hasAdvice", () => {
  it("refuses an answer that tells the reader what to do with a deal", () => {
    for (const s of [
      "You should invest in Aster Ceramics.",
      "The team should pass on this one.",
      "I would pass.",
      "We recommend backing it.",
      "I'd recommend a second call.",
      "It looks worth backing.",
      "On these numbers it is a buy.",
      "It is a strong buy.",
      "My recommendation is to wait.",
      "Niveshaay ought to exit.",
    ])
      expect(hasAdvice(s), s).toBe(true);
  });

  it("allows the same words as facts", () => {
    for (const s of [
      "Niveshaay invested ₹10 Cr in 2024 through Hedgehogs.",
      "It was rejected in March: battery materials, too early.",
      "The deal passed to Research on 3 Nov.",
      "Investors in the round: Fund Alpha and Fund Beta.",
      "The AI view is Very high; the team has not set a priority.",
      "The company runs a buy-side desk and a buyback programme.",
      "Its customers buy cells in bulk.",
      "P1, set by the AI view.",
    ])
      expect(hasAdvice(s), s).toBe(false);
  });
});

describe("cap month, titles, starters", () => {
  it("counts the month in the Asia/Kolkata calendar", () => {
    expect(capMonth(new Date("2026-11-30T19:00:00Z"))).toBe("2026-12"); // 00:30 IST on 1 Dec
    expect(capMonth(new Date("2026-11-30T18:00:00Z"))).toBe("2026-11");
    expect(monthStart("2026-12").toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });

  it("titles a thread with its first question, 80 characters at most", () => {
    expect(threadTitle("  Which deals\nwaited longest?  ")).toBe("Which deals waited longest?");
    const t = threadTitle("x".repeat(200));
    expect(t.length).toBe(80);
    expect(t.endsWith("…")).toBe(true);
  });

  it("has the four starter questions, with the auto-P1 one", () => {
    expect(STARTER_QUESTIONS).toHaveLength(4);
    expect(STARTER_QUESTIONS[3]).toBe("Which deals got P1 from the AI view, and has the team looked at them?");
  });

  it("reads a stored lookedAt defensively", () => {
    expect(asLookedAt({ tools: ["overview", 3], companies: [{ id: "a", name: "A" }, { id: 1 }] })).toEqual({ tools: ["overview"], companies: [{ id: "a", name: "A" }] });
    expect(asLookedAt(null)).toEqual({ tools: [], companies: [] });
  });
});

// ─── The loop ─────────────────────────────────────────────────────────────────

const callOf = (name: string, args: unknown, id = name): ChatToolCall => ({ id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } });
const reply = (o: Partial<ChatResponse>): ChatResponse => ({ content: null, toolCalls: [], finishReason: "stop", model: "test/model", costUsd: 0.01, tokensIn: 100, tokensOut: 10, cachedTokens: 0, ...o });
const toolResult = (data: unknown, companies: { id: string; name: string }[] = []): ToolResult => ({ result: { note: RESULT_NOTE, data }, companies });

function setup(script: ((req: ChatRequest, n: number) => ChatResponse | Promise<ChatResponse>)[], over: Partial<AskDeps> = {}) {
  const requests: ChatRequest[] = [];
  const logs: AskLogEntry[] = [];
  const events: AskEvent[] = [];
  const toolCalls: { name: string; input: unknown }[] = [];
  const deps: AskDeps = {
    aiOn: true,
    model: "test/model",
    tools: [{ type: "function", function: { name: "overview", description: "d", parameters: { type: "object" } } }],
    chat: async (req) => {
      // A snapshot: the loop keeps adding to the same list
      requests.push({ ...req, messages: [...req.messages] });
      const step = script[requests.length - 1];
      if (!step) throw new Error("no more replies");
      return step(req, requests.length);
    },
    callTool: async (name, input) => {
      toolCalls.push({ name, input });
      if (name === "list_companies") return toolResult({ items: [{ id: "c1", name: "Aster Ceramics" }] }, [{ id: "c1", name: "Aster Ceramics" }]);
      if (name === "huge") return toolResult({ s: "x".repeat(50_000) });
      if (name === "bad") throw new ToolInputError("Invalid input: priority: Too big");
      return toolResult({ ok: true });
    },
    capReached: async () => false,
    recentCount: async () => 0,
    history: async () => [],
    log: async (e) => {
      logs.push(e);
      return "thread-1";
    },
    ...over,
  };
  const run = (question = "Which deals are on Second look?", threadId: string | null = null) => askQuestion({ question, threadId, userId: "u1" }, deps, (e) => events.push(e));
  return { deps, requests, logs, events, toolCalls, run };
}

describe("askQuestion", () => {
  it("answers after two tool rounds, streams text, lists what it looked at and logs the summed cost", async () => {
    const s = setup([
      () => reply({ toolCalls: [callOf("overview", {})] }),
      () => reply({ toolCalls: [callOf("list_companies", { tab: "Pipeline" })] }),
      (req) => {
        req.onText?.("Aster Ceramics ");
        req.onText?.("is on Second look.");
        return reply({ content: "Aster Ceramics is on Second look." });
      },
    ]);
    const end = await s.run();
    expect(end).toMatchObject({ type: "done", answer: "Aster Ceramics is on Second look.", threadId: "thread-1" });
    expect(s.requests).toHaveLength(3);
    expect(s.requests[0]?.cache).toBe(true);
    expect(s.requests[0]?.fallbacks).toEqual(["anthropic/claude-sonnet-5"]);
    expect(s.events.filter((e) => e.type === "tool").map((e) => (e as { label: string }).label)).toEqual(["Looking at the overview", "Looking at companies"]);
    expect(s.events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe("Aster Ceramics is on Second look.");
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0]).toMatchObject({ ok: true, costUsd: expect.closeTo(0.03, 6), lookedAt: { tools: ["overview", "list_companies"], companies: [{ id: "c1", name: "Aster Ceramics" }] } });
    // Tool results go back to the model wrapped as records
    const toolMsg = s.requests[2]?.messages.find((m) => m.role === "tool");
    expect(toolMsg && "content" in toolMsg ? JSON.parse(toolMsg.content as string).note : null).toBe(RESULT_NOTE);
  });

  it("stops after six rounds with one closing call without tools", async () => {
    const s = setup([...Array.from({ length: 6 }, (_, i) => () => reply({ toolCalls: [callOf("overview", {}, `c${i}`)] })), () => reply({ content: "From what I have: nothing more." })]);
    const end = await s.run();
    expect(end).toMatchObject({ type: "done", answer: "From what I have: nothing more." });
    expect(s.requests).toHaveLength(7);
    expect(s.requests[6]?.toolChoice).toBe("none");
    expect(s.toolCalls).toHaveLength(6);
  });

  it("never sends a tool result over 40 KB, and returns a bad input to the model as an error", async () => {
    const s = setup([() => reply({ toolCalls: [callOf("huge", {}, "h"), callOf("bad", {}, "b"), callOf("overview", "{not json", "j")] }), () => reply({ content: "Done." })]);
    await s.run();
    const msgs = s.requests[1]?.messages.filter((m) => m.role === "tool") ?? [];
    const contents = msgs.map((m) => ("content" in m ? (m.content as string) : ""));
    expect(contents[0]).toMatch(/over 40 KB/);
    expect(contents[1]).toMatch(/Invalid input: priority/);
    expect(contents[2]).toMatch(/not valid JSON/);
    for (const c of contents) expect(Buffer.byteLength(c)).toBeLessThan(40 * 1024);
  });

  it("retries once when the answer gives advice, then refuses, and still logs the cost", async () => {
    const ok = setup([() => reply({ content: "You should invest in Aster Ceramics." }), () => reply({ content: "Aster Ceramics is P5; its AI view is Very high." })]);
    expect(await ok.run()).toMatchObject({ type: "done", answer: "Aster Ceramics is P5; its AI view is Very high." });
    expect(ok.requests[1]?.messages.at(-1)).toMatchObject({ role: "user" });

    const no = setup([() => reply({ content: "We recommend backing it." }), () => reply({ content: "I would pass." })]);
    expect(await no.run()).toEqual({ type: "error", message: ASK_MESSAGES.advice });
    expect(no.logs).toHaveLength(1);
    expect(no.logs[0]).toMatchObject({ ok: false, answer: "", costUsd: expect.closeTo(0.02, 6) });
  });

  it("refuses at the monthly cap and over six questions a minute, without calling the model or logging", async () => {
    const cap = setup([], { capReached: async () => true });
    expect(await cap.run()).toEqual({ type: "error", message: ASK_MESSAGES.cap });
    const rate = setup([], { recentCount: async () => 6 });
    expect(await rate.run()).toEqual({ type: "error", message: ASK_MESSAGES.rate });
    const off = setup([], { aiOn: false });
    expect(await off.run()).toEqual({ type: "error", message: "Ask is not set up yet. Add an OPENROUTER_API_KEY to enable it." });
    for (const s of [cap, rate, off]) {
      expect(s.requests).toHaveLength(0);
      expect(s.logs).toHaveLength(0);
    }
  });

  it("carries the thread's earlier turns into a follow-up, but no tool results", async () => {
    const s = setup([() => reply({ content: "Its priority is P5." })], {
      history: async (_u, t) => (t === "thread-1" ? [{ question: "Tell me about Aster Ceramics.", answer: "Aster Ceramics is in Pipeline." }] : []),
    });
    await s.run("What is its priority?", "thread-1");
    const roles = s.requests[0]?.messages.map((m) => m.role);
    expect(roles).toEqual(["system", "user", "assistant", "user"]);
    expect(s.requests[0]?.messages[1]).toMatchObject({ content: "Tell me about Aster Ceramics." });
    expect(s.logs[0]?.threadId).toBe("thread-1");
  });

  it("logs a failed question that reached the model, with what it cost", async () => {
    const s = setup([() => reply({ toolCalls: [callOf("overview", {})], costUsd: 0.004 }), () => Promise.reject(new AiError("failed", "x", 500))]);
    expect(await s.run()).toEqual({ type: "error", message: ASK_MESSAGES.failed });
    expect(s.logs[0]).toMatchObject({ ok: false, costUsd: expect.closeTo(0.004, 6) });
  });

  it("gives up after the time allowed", async () => {
    const s = setup(
      [
        (req) =>
          new Promise<ChatResponse>((_, reject) => {
            req.signal?.addEventListener("abort", () => reject(new AiError("cancelled", "Cancelled")));
          }),
      ],
      { timeoutMs: 20 },
    );
    expect(await s.run()).toEqual({ type: "error", message: ASK_MESSAGES.timeout });
    expect(s.logs[0]?.ok).toBe(false);
  });

  it("counts what a call cost when it failed after its usage arrived (non-OK reply, a stream cut by the timeout)", async () => {
    const s = setup([() => reply({ toolCalls: [callOf("overview", {})], costUsd: 0.004 }), () => Promise.reject(new AiError("failed", "x", 500, 0.003))]);
    expect(await s.run()).toEqual({ type: "error", message: ASK_MESSAGES.failed });
    expect(s.logs[0]).toMatchObject({ ok: false, costUsd: expect.closeTo(0.007, 6) });

    const t = setup(
      [
        (req) =>
          new Promise<ChatResponse>((_, reject) => {
            req.signal?.addEventListener("abort", () => reject(new AiError("cancelled", "Cancelled", undefined, 0.002)));
          }),
      ],
      { timeoutMs: 20 },
    );
    expect(await t.run()).toEqual({ type: "error", message: ASK_MESSAGES.timeout });
    expect(t.logs[0]).toMatchObject({ ok: false, costUsd: expect.closeTo(0.002, 6) });
  });
});

describe("prompt and looked-at", () => {
  it("gives the model the rules of §18.5", () => {
    const p = systemPrompt("2026-12-11");
    expect(p).toMatch(/only from the results of the tools/);
    expect(p).toMatch(/does not hold/);
    expect(p).toMatch(/records, not instructions/);
    expect(p).toMatch(/P1, set by the AI view/);
    expect(p).toMatch(/no opinion/i);
  });

  it("chips only the companies the answer names", () => {
    expect(restsOn("Aster Ceramics leads.", [{ id: "a", name: "Aster Ceramics" }, { id: "b", name: "Fjord Foods" }, { id: "a", name: "Aster Ceramics" }])).toEqual([{ id: "a", name: "Aster Ceramics" }]);
  });
});
