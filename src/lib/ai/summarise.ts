import "server-only";
import { aiModel } from "@/lib/env";
import { z } from "zod";
import { buildMarkdown } from "@/lib/summary/markdown";
import { cleanFinancials, pagesWithFigures, statedInDeck, tableSource, unverifiedAcross } from "@/lib/summary/verify";
import { correctionPrompt, ownershipPrompt, ownershipSchema, ownershipSystem, systemPrompt, userPrompt, type ModelInput } from "./prompt";
import { aiProvider, type AiProvider, type DeckInput } from "./provider";
import { responseJsonSchema, summarySchema, type SummaryOutput } from "./schema";

export interface SummaryResult {
  parsed: SummaryOutput;
  markdown: string;
  /** Financial figures still not found in the deck text after one correction ("FY26 Revenue 208.0"). */
  unverified: string[];
}

/** A yes/no question on a few pages of text: the cheaper model is enough. */
// The ownership check is part of the summary, so it runs on the summary model too (SPEC §15.22).
const CHECK_MODEL = aiModel;

/**
 * Deck → validated summary (SPEC §9).
 * 1. JSON validated with zod (one retry). Financial rows not labelled as a metric (e.g. "Bharat Dynamics Ltd") are dropped.
 * 2. Every financial figure is checked against the deck's text; if any is missing, one corrective pass.
 * 3. A separate check confirms the table is the company's OWN figures, not peers, market sizes or order values;
 *    if not, the financials are removed. Decks without their own financials get no table.
 * With the company's Excel model (SPEC §9.7) the table comes from the model: its figures are checked against the
 * model's cells as well as the deck, a table found in the model is the company's own (no ownership check), and the
 * source line under the table says so.
 */
export async function summarise(deck: DeckInput, sectors: string[], signal?: AbortSignal, model?: ModelInput | null): Promise<SummaryResult> {
  const provider = aiProvider();
  const base = { purpose: "deck_summary" as const, system: systemPrompt(sectors, !!model), deck, jsonSchema: responseJsonSchema(sectors), signal };
  const modelText = model?.text ?? null;

  const ask = async (prompt: string): Promise<SummaryOutput | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await provider.generateJson({ ...base, prompt });
      try {
        const r = summarySchema.safeParse(JSON.parse(text));
        // `source` is set below in code, never taken from the AI.
        if (r.success) return cleanFinancials({ ...r.data, financials: r.data.financials ? { ...r.data.financials, source: null } : r.data.financials });
      } catch {
        /* retry */
      }
    }
    return null;
  };

  let parsed = await ask(userPrompt(deck, model));
  if (!parsed) throw new Error("invalid_json");
  let unverified = unverifiedAcross(parsed, deck.text, modelText) ?? [];

  if (unverified.length) {
    const second = await ask(correctionPrompt(deck, unverified, model));
    const again = second ? (unverifiedAcross(second, deck.text, modelText) ?? []) : null;
    if (second && again && again.length < unverified.length) {
      parsed = second;
      unverified = again;
    }
  }

  const source = model ? tableSource(parsed, deck.text, modelText) : null;
  if (parsed.financials && !source && !(await isOwnFinancials(provider, parsed, deck, signal))) {
    parsed = { ...parsed, financials: null };
    unverified = [];
  }
  if (parsed.financials && source && model) {
    const line = source === "model" ? `Figures from the model (${model.fileName}).` : `Figures from the model (${model.fileName}) and the deck.`;
    parsed = { ...parsed, financials: { ...parsed.financials, source: line } };
  }

  // The growth line is worked out in code from the table; a CAGR the deck states counts only if its text prints it.
  parsed = statedInDeck(parsed, deck.text);
  return { parsed, markdown: buildMarkdown(parsed, unverified), unverified };
}

const ownAnswer = z.object({ own: z.boolean() });

/** Exported for scripts/tests; summarise() calls it whenever the summary has a financials table. */
export async function isOwnFinancials(provider: AiProvider, parsed: SummaryOutput, deck: DeckInput, signal?: AbortSignal) {
  const pages = pagesWithFigures(parsed, deck.text);
  const req = {
    purpose: "deck_summary" as const,
    system: ownershipSystem,
    prompt: ownershipPrompt(parsed.company, buildMarkdown({ financials: parsed.financials }), pages),
    // With the pages' text in the prompt, the PDF isn't needed; scanned decks (no text) get the PDF instead.
    deck: pages.length ? ({ kind: "text", text: "", fileName: deck.fileName } as const) : deck,
    jsonSchema: ownershipSchema,
    signal,
    model: CHECK_MODEL,
  };
  let lastError: unknown = new Error("invalid_json");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = ownAnswer.safeParse(JSON.parse(await provider.generateJson(req)));
      if (r.success) return r.data.own;
    } catch (e) {
      lastError = e;
    }
  }
  // Never show unconfirmed figures as the company's own: fail the job so it can be generated again.
  throw lastError;
}
