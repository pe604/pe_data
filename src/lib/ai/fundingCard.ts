import "server-only";
import { cardAnswer, cardSchema, type CardAnswer } from "@/lib/domain/fundingBrief";
import { MODELS } from "./models";
import { aiProvider } from "./provider";

// A round's deal card from its news articles (SPEC §15.16.3, letters v3). The cheap model, thinking off,
// data_collection deny. Every field is copied from the articles or null. Never logs the articles or the answer.

export const FUNDING_CARD_MODEL = MODELS.basic;

const system = [
  "You fill a fixed card about one startup funding round from news articles, for a private equity team.",
  "Copy only what the articles state. Every field is either copied from the text or null. Never add a fact, a number or a reason they do not give. Write figures exactly as the articles write them (Rs 1,259 crore, 71%, $12 million): never convert, add up or work out a figure.",
  "British spelling, no em dashes.",
].join("\n");

const ask = (company: string) =>
  [
    `The round: ${company}. Fields:`,
    "amount: the amount raised in this round, as stated (e.g. \"$66.7 million\", \"Rs 600 crore\"); null if not stated. Never a valuation, a target or a fund size.",
    "round: the round as stated (Seed, Series A, Series E2, bridge); null if not stated. Never infer it.",
    "valuation: the valuation, pre or post as stated, with who stated it; null if not stated.",
    "revenue: revenue or traction with its period (\"FY26 revenue Rs 659 crore, up 34.5%\"); null if not stated.",
    "profit: profit or loss with its period; null if not stated.",
    "primarySecondary: the split between new money and shares sold by existing holders, if the article says part of the round was secondary; null otherwise.",
    "leadIsNew: true if the lead investor is new to the company, false if it is an existing investor, null if not stated.",
    "useOfFunds: what the money will be spent on; null if not stated.",
    "earlier: earlier funding and total raised to date; null if not stated.",
    "investors: every investor named in this round. lead: the lead investor; null if not stated.",
    "what: what the company does, at most 12 words.",
    "website: the company's own web domain, only if an article states it or links to it (\"acme.in\"); else null. Never guess it from the name.",
    "quote: one line from an investor or founder, at most 25 words, as reported; null if none.",
    "previousRound: the company's last round before this one, as an article states it (date, round, amount, lead, valuation, each null when not stated); null if no article mentions one.",
    "instrument: equity, convertible (CCDs, notes, SAFEs), debt, or \"not stated\".",
    "money: new when the company gets fresh capital; secondary when only existing shareholders sell; mixed when both; unclear when the articles do not say.",
  ].join("\n");

export async function readCard(company: string, articles: { outlet: string; text: string }[]): Promise<CardAnswer> {
  const prompt = `${ask(company)}\n\n${articles.map((a, i) => `ARTICLE ${i + 1} (${a.outlet}):\n${a.text}`).join("\n\n")}`;
  const raw = await aiProvider().generateJson({ purpose: "funding_brief", system, prompt, jsonSchema: cardSchema, model: FUNDING_CARD_MODEL, maxTokens: 2000, signal: AbortSignal.timeout(120_000) });
  return cardAnswer.parse(JSON.parse(raw));
}
