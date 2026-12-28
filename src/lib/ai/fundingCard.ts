import "server-only";
import { cardAnswer, cardSchema, type CardAnswer } from "@/lib/domain/fundingBrief";
import { MODELS } from "./models";
import { aiProvider } from "./provider";

// A round's deal card from its news articles (SPEC §15.16.3, letters v3). The cheap model, thinking off,
// data_collection deny. Every field is copied from the articles or null. Never logs the articles or the answer.

export const FUNDING_CARD_MODEL = MODELS.basic;

const system = [
  "You fill a fixed card about one startup funding round from news articles, for a private equity team.",
  "Copy only what the articles state. Every field is either copied from the text or null. Never add a fact, a number or a reason they do not give. Never convert, add up or work out a figure.",
  "A FIGURE (valuation, revenue, profit, secondary, and the previous round's amount and valuation) is an object, never a sentence: value is the number exactly as written (Rs 38.25 crore gives 38.25; $1.2 billion gives 1.2), unit is \"Rs crore\", \"Rs lakh\", \"USD million\", \"USD billion\" or \"other\", period as stated (\"FY26\", \"H1 FY27\") or null, basis in at most 4 words (\"consolidated operating revenue\", \"post-money\", \"net loss\") or null, source is who estimated it when not the company (\"Example Daily\") or null, estimate true when the article calls it an estimate or cites people aware, loss true for a loss, growthPct the growth rate only if written (47.2) else null. A figure the articles do not state is null.",
  "British spelling, no em dashes.",
].join("\n");

const ask = (company: string) =>
  [
    `The round: ${company}. Fields:`,
    "amount: the amount raised in this round, as stated (e.g. \"$66.7 million\", \"Rs 600 crore\"); null if not stated. Never a valuation, a target or a fund size.",
    "round: the round as stated (Seed, Series A, Series E2, bridge); null if not stated. Never infer it.",
    "valuation: a FIGURE, the company's valuation in this round (basis pre-money or post-money as stated); null if not stated.",
    "revenue: a FIGURE, the latest revenue with its period and growth if stated; null if not stated.",
    "profit: a FIGURE, the latest profit or loss (loss true for a loss) with its period; null if not stated.",
    "secondary: a FIGURE, the part of the round that was shares sold by existing holders, only if the amount is stated; null otherwise (say mixed under money when the split is not given).",
    "leadIsNew: true if the lead investor is new to the company, false if it is an existing investor, null if not stated.",
    "useOfFunds: what the money will be spent on; null if not stated.",
    "earlier: earlier funding and total raised to date; null if not stated.",
    "investors: every investor named in this round. lead: the lead investor; null if not stated.",
    "what: what the company does, at most 12 words.",
    "website: the company's own web domain, only if an article states it or links to it (\"acme.in\"); else null. Never guess it from the name.",
    "quote: one line from an investor or founder, at most 25 words, as reported; null if none.",
    "previousRound: the company's last round before this one, as an article states it: date as YYYY-MM (or YYYY) when stated, round, amount (a FIGURE), lead, valuation (a FIGURE, post-money unless stated), each null when not stated; null if no article mentions one.",
    "recipient: when the articles say the money went to a subsidiary, unit, venture or division of the named company rather than the company itself, that entity's name as written (\"Brandco Components\", or \"a joint venture with Otherco\" gives the venture's name if stated); null when the company itself raised it or the articles do not say.",
    "instrument: equity, convertible (CCDs, notes, SAFEs), debt, or \"not stated\".",
    "money: new when the company gets fresh capital; secondary when only existing shareholders sell; mixed when both; unclear when the articles do not say.",
  ].join("\n");

export async function readCard(company: string, articles: { outlet: string; text: string }[]): Promise<CardAnswer> {
  const prompt = `${ask(company)}\n\n${articles.map((a, i) => `ARTICLE ${i + 1} (${a.outlet}):\n${a.text}`).join("\n\n")}`;
  const raw = await aiProvider().generateJson({ purpose: "funding_brief", system, prompt, jsonSchema: cardSchema, model: FUNDING_CARD_MODEL, maxTokens: 2000, signal: AbortSignal.timeout(120_000) });
  return cardAnswer.parse(JSON.parse(raw));
}
