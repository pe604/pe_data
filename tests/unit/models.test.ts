import { describe, expect, it } from "vitest";
import { fallbacksFor, MIS_PDF_MODEL, MODELS, reasoningParam, thinkingFor } from "@/lib/ai/models";

// Model tiers (SPEC §15.22).
describe("model tiers", () => {
  it("falls back within its price range, never to its own model", () => {
    expect(fallbacksFor(MODELS.basic)).toEqual([MODELS.reader]);
    expect(fallbacksFor(MODELS.reader)).toEqual(["google/gemini-3-flash-preview"]);
    expect(fallbacksFor(MIS_PDF_MODEL)).toEqual([MODELS.reader]);
    expect(fallbacksFor(MODELS.top)).toEqual(["google/gemini-3.1-pro-preview"]);
    expect(fallbacksFor("google/gemini-3.1-pro-preview")).toEqual([MODELS.top]);
  });

  it("turns thinking off for sorting, low for MIS, and leaves the top tier alone", () => {
    expect(reasoningParam(thinkingFor("funding_news"))).toEqual({ reasoning: { enabled: false } });
    expect(reasoningParam(thinkingFor("events"))).toEqual({ reasoning: { enabled: false } });
    expect(reasoningParam(thinkingFor("mis_read"))).toEqual({ reasoning: { effort: "low" } });
    expect(reasoningParam(thinkingFor("deck_summary"))).toEqual({});
    expect(reasoningParam(thinkingFor("ask"))).toEqual({});
  });
});
