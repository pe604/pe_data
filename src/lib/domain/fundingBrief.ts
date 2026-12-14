import { z } from "zod";
import { dollarFigures, normFill, percentFigures, rupeeFigures } from "./funding";

// A round's brief from its news articles (SPEC §15.16, 2026-12-13). Pure: the shape, the check against the article
// text and the short line the notes are given. No React, no Prisma.

/** What the round brought in: new money, only shares changing hands (a secondary), both, or not stated. */
export const BRIEF_MONEY = ["new", "secondary", "mixed", "unclear"] as const;
export type BriefMoney = (typeof BRIEF_MONEY)[number];

/** The facts a brief may carry, in the order the tab shows them. */
export const BRIEF_FIELDS = ["business", "traction", "useOfFunds", "whyNow", "valuation", "earlier", "investorView", "founderView", "market", "other"] as const;
export type BriefField = (typeof BRIEF_FIELDS)[number];

export const BRIEF_LABELS: Record<BriefField, string> = {
  business: "What it does",
  traction: "Traction",
  useOfFunds: "Use of funds",
  whyNow: "Why now",
  valuation: "Valuation",
  earlier: "Earlier funding",
  investorView: "What investors said",
  founderView: "What the founders said",
  market: "Market",
  other: "Also",
};

export type FundingBrief = { money: BriefMoney; sources: { outlet: string; url: string }[] } & Partial<Record<BriefField, string>>;

/** What the model returns: one line a field, "" when the articles don't say. */
export const briefAnswer = z.object({
  money: z.enum(BRIEF_MONEY),
  business: z.string(),
  traction: z.string(),
  useOfFunds: z.string(),
  whyNow: z.string(),
  valuation: z.string(),
  earlier: z.string(),
  investorView: z.string(),
  founderView: z.string(),
  market: z.string(),
  other: z.string(),
});
export type BriefAnswer = z.infer<typeof briefAnswer>;

export const briefSchema = {
  type: "object",
  additionalProperties: false,
  required: ["money", ...BRIEF_FIELDS],
  properties: { money: { type: "string", enum: [...BRIEF_MONEY] }, ...Object.fromEntries(BRIEF_FIELDS.map((f) => [f, { type: "string" }])) },
};

/** The numbers written in a text ("Rs 1,259 crore, up 71%" → [1259, 71]). */
export const numbersIn = (s: string) => [...normFill(s).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

/**
 * Keeps a line only when every number in it is written in the articles, so a figure the model made up or worked out
 * never reaches the tab or the notes. Lines are trimmed to 300 characters; empty ones are dropped.
 */
export function checkBrief(a: BriefAnswer, articles: string, sources: FundingBrief["sources"]): { brief: FundingBrief; dropped: number } {
  const have = new Set(numbersIn(articles));
  const brief: FundingBrief = { money: a.money, sources };
  let dropped = 0;
  for (const f of BRIEF_FIELDS) {
    const line = a[f].replace(/\s+/g, " ").trim().slice(0, 300);
    if (!line) continue;
    if (numbersIn(line).every((n) => have.has(n))) brief[f] = line;
    else dropped++;
  }
  return { brief, dropped };
}

/** A stored brief, or null when the value is not one (older rows, a bad write). */
export function asBrief(v: unknown): FundingBrief | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!BRIEF_MONEY.includes(o.money as BriefMoney)) return null;
  const out: FundingBrief = {
    money: o.money as BriefMoney,
    sources: Array.isArray(o.sources) ? (o.sources as { outlet?: unknown; url?: unknown }[]).flatMap((s) => (typeof s.outlet === "string" && typeof s.url === "string" && /^https?:\/\//.test(s.url) ? [{ outlet: s.outlet, url: s.url }] : [])) : [],
  };
  for (const f of BRIEF_FIELDS) if (typeof o[f] === "string" && o[f]) out[f] = o[f] as string;
  return out;
}

/** True when the brief says anything beyond the kind of money. */
export const briefHasFacts = (b: FundingBrief | null) => !!b && BRIEF_FIELDS.some((f) => !!b[f]);

/** The facts the notes are given for a round, on one line (at most about 700 characters). */
export function briefLine(b: FundingBrief | null): string {
  if (!b) return "";
  const parts = (["traction", "useOfFunds", "valuation", "investorView", "market", "earlier", "whyNow"] as const).flatMap((f) => (b[f] ? [`${BRIEF_LABELS[f].toLowerCase()}: ${(b[f] as string).replace(/[.;]+$/, "")}`] : []));
  const money = b.money === "mixed" ? "part new money, part shares sold by existing holders; " : "";
  return (money + parts.join("; ")).slice(0, 700);
}

/** Dollar figures, percentages and rupee figures the briefs state: a writer may quote them. */
export function briefFigures(briefs: (FundingBrief | null)[]): { dollars: number[]; percents: number[]; rupees: number[] } {
  const texts = briefs.flatMap((b) => (b ? BRIEF_FIELDS.flatMap((f) => (b[f] ? [b[f] as string] : [])) : []));
  return { dollars: texts.flatMap(dollarFigures), percents: texts.flatMap(percentFigures), rupees: texts.flatMap(rupeeFigures) };
}
