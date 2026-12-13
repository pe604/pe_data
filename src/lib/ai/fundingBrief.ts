import "server-only";
import { briefAnswer, briefSchema, type BriefAnswer } from "@/lib/domain/fundingBrief";
import { MODELS } from "./models";
import { aiProvider } from "./provider";

// A round's brief from its news articles (SPEC §15.16, 2026-12-13). The cheap model, thinking off, data_collection
// deny. About US$0.0004 a round. Never logs the articles or the answer.

export const FUNDING_BRIEF_MODEL = MODELS.basic;

const system = [
  "You pull facts from news articles about a startup's funding round, for a private equity team.",
  "Use only what the articles state. Never add a fact, a number or a reason they do not give. Write figures exactly as the articles write them (Rs 1,259 crore, 71%, $12 million): never convert, add up or work out a figure.",
  "One short plain line a field, at most 40 words; an empty string when the articles do not say. British spelling, no em dashes.",
].join("\n");

const ask = (company: string) =>
  [
    `The round: ${company}. Fields:`,
    "money: new when the company gets fresh capital (primary); secondary when only existing shareholders sell shares and the company gets no new money; mixed when both; unclear when the articles do not say.",
    "business: what the company does and for whom.",
    "traction: revenue, growth, profit or loss, customers, scale, with the figures as written.",
    "useOfFunds: what the money will be spent on.",
    "whyNow: why it raised now, as the articles put it.",
    "valuation: the valuation if stated, and who stated it.",
    "earlier: earlier rounds and total raised to date.",
    "investorView: why the investors backed it, from their own words.",
    "founderView: what the founders or management said about plans.",
    "market: the market or trend the articles tie it to, and rivals they name.",
    "other: anything else an investor would note (IPO plans, acquisitions, expansion, a second brand, a rename).",
  ].join("\n");

/** The system and user prompts for one round (exported for the trial script). */
export const briefPrompt = (company: string, articles: { outlet: string; text: string }[]) => ({
  system,
  prompt: `${ask(company)}\n\n${articles.map((a, i) => `ARTICLE ${i + 1} (${a.outlet}):\n${a.text}`).join("\n\n")}`,
});

export async function readBrief(company: string, articles: { outlet: string; text: string }[]): Promise<BriefAnswer> {
  const { prompt } = briefPrompt(company, articles);
  const raw = await aiProvider().generateJson({ purpose: "funding_brief", system, prompt, jsonSchema: briefSchema, model: FUNDING_BRIEF_MODEL, maxTokens: 1500, signal: AbortSignal.timeout(120_000) });
  return briefAnswer.parse(JSON.parse(raw));
}
