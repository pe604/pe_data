import type { AiPurpose } from "@/lib/domain/costs";

// Which model does what (SPEC §15.22, 2026-12-11): three tiers, cheapest that does the job well.
//   basic  – sorting, tagging, extraction from text: a Chinese open model, served only by hosts that keep no data
//            (every request sends data_collection "deny").
//   reader – reading files (PDF, images): Claude Haiku 5.5, which reads PDFs natively and costs less than any Gemini.
//   top    – writing and judgement on sensitive material: Claude Sonnet 5.5 (deck summaries, numbers plan, funding
//            column, Ask).
// Prices on OpenRouter, US$ per million tokens in / out, 2026-12-11: basic 0.045 / 0.25, reader 0.10 / 0.50,
// top 2 / 10 (Opus 5.5 was 4 / 20, Gemini 3.5 Flash 1.50 / 9).
export const MODELS = {
  basic: "deepseek/deepseek-v4.1-flash-1017",
  reader: "anthropic/claude-haiku-5.5",
  top: "anthropic/claude-sonnet-5.5",
} as const;

/** MIS and results from PDFs and images: Gemini 3 Flash reads more of a table than Haiku (SPEC §15.22). */
export const MIS_PDF_MODEL = "google/gemini-3-flash-preview";

/**
 * Tried in turn when a model is no longer served (404). Each tier falls back within its price range or to the model it
 * replaced, never silently to a dearer tier's top model.
 */
const FALLBACKS: Record<string, string[]> = {
  [MODELS.basic]: [MODELS.reader],
  [MODELS.reader]: ["google/gemini-3-flash-preview"],
  [MIS_PDF_MODEL]: [MODELS.reader],
  [MODELS.top]: ["google/gemini-3.1-pro-preview"],
};
const DEFAULT_FALLBACKS = [MODELS.top, "google/gemini-3.1-pro-preview"];
export const fallbacksFor = (model: string): string[] => (FALLBACKS[model] ?? DEFAULT_FALLBACKS).filter((m) => m !== model);

/**
 * How much hidden thinking a feature may do. It is billed as output: before this, 78% of the funding model's output and
 * 89% of the MIS model's was thinking, and thinking that filled max_tokens cut 99 MIS answers off. "off" for sorting
 * and tagging, "low" for reading a file's layout; the top tier thinks as it needs (omitted).
 */
export type Thinking = "off" | "low";
const THINKING: Partial<Record<AiPurpose, Thinking>> = {
  funding_news: "off",
  funding_sectors: "off",
  funding_check: "off",
  funding_fill: "off",
  funding_brief: "off",
  news: "off",
  events: "off",
  events_vision: "off",
  themes: "off",
  mis_read: "low",
  // The funding letters (SPEC §15.16.3): low, so thinking never eats the answer's room (it did with no limit set).
  funding_column: "low",
};
export const thinkingFor = (purpose: AiPurpose): Thinking | undefined => THINKING[purpose];

/** OpenRouter's `reasoning` field for a thinking level. */
export const reasoningParam = (t: Thinking | undefined) => (t === "off" ? { reasoning: { enabled: false } } : t === "low" ? { reasoning: { effort: "low" } } : {});
