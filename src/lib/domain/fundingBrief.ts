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

export type FundingBrief = { money: BriefMoney; sources: { outlet: string; url: string }[]; card?: DealCard } & Partial<Record<BriefField, string>>;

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
  const card = asCard(o);
  if (card) out.card = card;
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

// ─── The deal card (SPEC §15.16.3, letters v3): replaces the brief for rounds read from v3 on ───

export const CARD_INSTRUMENTS = ["equity", "convertible", "debt", "not stated"] as const;
export type CardInstrument = (typeof CARD_INSTRUMENTS)[number];

const s = z.string().nullable();
/** The units a card figure may be in (Prompt 19.1): anything else is not kept. */
export const FACT_UNITS = ["Rs crore", "Rs lakh", "USD million", "USD billion", "other"] as const;
export type FactUnit = (typeof FACT_UNITS)[number];
/**
 * One figure as an article states it, split into parts (Prompt 19.1), so a letter inserts the formatted value
 * ("Rs 44 Cr, FY26") and never the article's sentence. `loss` marks a loss; `growthPct` a stated growth rate.
 */
const factAnswer = z
  .object({ value: z.number(), unit: z.enum(FACT_UNITS), period: s, basis: s, source: s, estimate: z.boolean(), loss: z.boolean(), growthPct: z.number().nullable() })
  .nullable();
export type FactAnswer = z.infer<typeof factAnswer>;
export interface CardFact {
  value: number;
  unit: Exclude<FactUnit, "other">;
  /** "FY26", "H1 FY27", "2025" */
  period?: string;
  /** "consolidated operating revenue", "post-money", "net loss" */
  basis?: string;
  /** Who stated it when not the company ("Example Daily") */
  source?: string;
  estimate: boolean;
  loss: boolean;
  growthPct?: number;
}
/** What the model returns: every field copied from the articles, or null. Figures come as parts (CardFact). */
export const cardAnswer = z.object({
  amount: s,
  round: s,
  valuation: factAnswer,
  revenue: factAnswer,
  profit: factAnswer,
  secondary: factAnswer,
  leadIsNew: z.boolean().nullable(),
  useOfFunds: s,
  earlier: s,
  investors: z.array(z.string()),
  lead: s,
  what: s,
  website: s,
  quote: s,
  previousRound: z.object({ date: s, round: s, amount: factAnswer, lead: s, valuation: factAnswer }).nullable(),
  recipient: s,
  instrument: z.enum(CARD_INSTRUMENTS),
  money: z.enum(BRIEF_MONEY),
});
export type CardAnswer = z.infer<typeof cardAnswer>;

const ns = { type: ["string", "null"] };
const factSchema = {
  type: ["object", "null"],
  additionalProperties: false,
  required: ["value", "unit", "period", "basis", "source", "estimate", "loss", "growthPct"],
  properties: { value: { type: "number" }, unit: { type: "string", enum: [...FACT_UNITS] }, period: ns, basis: ns, source: ns, estimate: { type: "boolean" }, loss: { type: "boolean" }, growthPct: { type: ["number", "null"] } },
};
export const cardSchema = {
  type: "object",
  additionalProperties: false,
  required: ["amount", "round", "valuation", "revenue", "profit", "secondary", "leadIsNew", "useOfFunds", "earlier", "investors", "lead", "what", "website", "quote", "previousRound", "recipient", "instrument", "money"],
  properties: {
    amount: ns,
    round: ns,
    valuation: factSchema,
    revenue: factSchema,
    profit: factSchema,
    secondary: factSchema,
    leadIsNew: { type: ["boolean", "null"] },
    useOfFunds: ns,
    earlier: ns,
    investors: { type: "array", items: { type: "string" } },
    lead: ns,
    what: ns,
    website: ns,
    quote: ns,
    previousRound: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["date", "round", "amount", "lead", "valuation"],
      properties: { date: ns, round: ns, amount: factSchema, lead: ns, valuation: factSchema },
    },
    recipient: ns,
    instrument: { type: "string", enum: [...CARD_INSTRUMENTS] },
    money: { type: "string", enum: [...BRIEF_MONEY] },
  },
};

/** A card as stored (inside `brief.card`): checked lines only. */
export interface DealCard {
  amount?: string;
  round?: string;
  valuation?: string;
  revenue?: string;
  profit?: string;
  primarySecondary?: string;
  leadIsNew: boolean | null;
  useOfFunds?: string;
  earlier?: string;
  investors: string[];
  lead?: string;
  what?: string;
  website?: string;
  quote?: string;
  previousRound?: { date?: string; round?: string; amount?: string; lead?: string; valuation?: string; amountF?: CardFact; valuationF?: CardFact };
  instrument: CardInstrument;
  /** The subsidiary or unit that got the money, when the articles say it was not the named company (Prompt 19.1) */
  recipient?: string | null;
  /** Figures as parts (Prompt 19.1); cards read before it carry the text fields only */
  facts?: { valuation?: CardFact; revenue?: CardFact; profit?: CardFact; secondary?: CardFact };
}
export const FACT_FIELDS = ["valuation", "revenue", "profit", "secondary"] as const;
export type FactField = (typeof FACT_FIELDS)[number];

// ─── Formatting a figure (Prompt 19.1): code writes every figure a letter shows ───

const num = (v: number) => (Math.abs(v) >= 10 ? Math.round(v).toLocaleString("en-IN") : String(Math.round(v * 10) / 10));
/** "Rs 38 Cr", "Rs 40 lakh", "$9.1M", "$1.6bn" */
export function fmtAmount(f: Pick<CardFact, "value" | "unit">): string {
  const v = Math.abs(f.value);
  if (f.unit === "Rs crore") return `Rs ${num(v)} Cr`;
  if (f.unit === "Rs lakh") return v >= 100 ? `Rs ${num(v / 100)} Cr` : `Rs ${num(v)} lakh`;
  if (f.unit === "USD billion") return `$${num(v)}bn`;
  return `$${num(v)}M`;
}
/**
 * The value a letter's placeholder inserts, written to sit inside a sentence: "Rs 38 Cr (FY26)", an estimate
 * "~Rs 640 Cr (FY26, Example Daily est.)". A loss carries no "loss" word: its placeholder is named .loss, so the sentence
 * says it ("a loss of {card:x.loss}"), never twice (Prompt 19.1).
 */
export function fmtFact(f: CardFact): string {
  const notes = [f.period, f.estimate ? `${f.source ? `${f.source} ` : ""}est.` : ""].filter(Boolean);
  return `${f.estimate ? "~" : ""}${fmtAmount(f)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}
/** The placeholder name for a card fact: a profit that is a loss is `.loss`. */
export const factKey = (k: string, f: CardFact): string => (k === "profit" && f.loss ? "loss" : k);
/** A fact from the model, kept only when its number is written in the articles (growth dropped when it is not). */
function checkFact(a: FactAnswer, have: Set<number>): CardFact | undefined {
  if (!a || a.unit === "other" || !Number.isFinite(a.value) || a.value <= 0) return undefined;
  if (!have.has(Math.abs(a.value))) return undefined;
  const t = (x: string | null) => (x ? x.replace(/\s+/g, " ").trim().slice(0, 60) || undefined : undefined);
  const f: CardFact = { value: a.value, unit: a.unit, estimate: a.estimate, loss: a.loss };
  const period = t(a.period);
  const basis = t(a.basis);
  const source = t(a.source);
  if (period) f.period = period;
  if (basis) f.basis = basis;
  if (source) f.source = source;
  if (a.growthPct != null && have.has(Math.abs(a.growthPct))) f.growthPct = a.growthPct;
  return f;
}
/** "2026-03" or "March 2026" as "Mar 2026"; anything else as written, or undefined. */
export function monYear(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const iso = /^(\d{4})-(\d{2})/.exec(raw);
  if (iso) return `${MON[Number(iso[2]) - 1] ?? ""} ${iso[1]}`.trim();
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i.exec(raw);
  if (m?.[1] && m[2]) return `${m[1][0]?.toUpperCase()}${m[1].slice(1, 3).toLowerCase()} ${m[2]}`;
  return /\d{4}/.test(raw) ? raw : undefined;
}
export const CARD_TEXT_FIELDS = ["amount", "round", "valuation", "revenue", "profit", "primarySecondary", "useOfFunds", "earlier", "lead", "what", "quote"] as const;
/** The text fields the model still returns as text (the figures come as parts). */
const ANSWER_TEXT_FIELDS = ["amount", "round", "useOfFunds", "earlier", "lead", "what", "quote"] as const;
export type CardField = (typeof CARD_TEXT_FIELDS)[number];

const words = (t: string, n: number) => t.split(/\s+/).filter(Boolean).slice(0, n).join(" ");
/** A domain as the article wrote it ("www.acme.in/about" → "acme.in"), or null. */
export function cleanDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0] ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d.length <= 80 ? d : null;
}

/**
 * The card as stored: a line is kept only when every number in it is written in the articles (as for the brief);
 * `what` at most 12 words and `quote` at most 25. The old brief fields are filled from it too, so older readers work.
 */
export function checkCard(a: CardAnswer, articles: string, sources: FundingBrief["sources"]): { brief: FundingBrief & { card: DealCard }; dropped: number } {
  const have = new Set(numbersIn(articles));
  const ok = (t: string | null | undefined) => {
    const line = (t ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    return line && numbersIn(line).every((n) => have.has(n)) ? line : undefined;
  };
  let dropped = 0;
  const card: DealCard = { leadIsNew: a.leadIsNew, investors: [...new Set(a.investors.map((i) => i.trim()).filter(Boolean))].slice(0, 15), instrument: a.instrument };
  for (const f of ANSWER_TEXT_FIELDS) {
    const raw = a[f];
    if (!raw) continue;
    const v = ok(f === "what" ? words(raw, 12) : f === "quote" ? words(raw, 25) : raw);
    if (v) card[f] = v;
    else dropped++;
  }
  const site = cleanDomain(a.website);
  if (site) card.website = site;
  // Always written (null when the company itself raised it), so a card in the new shape can be told apart.
  card.recipient = ok(a.recipient)?.slice(0, 80) ?? null;
  const facts: NonNullable<DealCard["facts"]> = {};
  for (const k of FACT_FIELDS) {
    const f = checkFact(a[k], have);
    if (f) facts[k] = f;
    else if (a[k]) dropped++;
  }
  if (Object.keys(facts).length) card.facts = facts;
  // The text fields older readers use (the tab), written from the parts by code.
  if (facts.valuation) card.valuation = `${fmtFact(facts.valuation)}${facts.valuation.basis ? ` ${facts.valuation.basis}` : ""}`;
  if (facts.revenue) card.revenue = `revenue ${fmtFact(facts.revenue)}${facts.revenue.growthPct != null ? `, ${facts.revenue.growthPct >= 0 ? "+" : ""}${facts.revenue.growthPct}%` : ""}`;
  if (facts.profit) card.profit = `${facts.profit.loss ? "loss" : "profit"} ${fmtFact({ ...facts.profit, loss: false })}`;
  if (facts.secondary) card.primarySecondary = `${fmtAmount(facts.secondary)} secondary`;
  if (a.previousRound) {
    const p: NonNullable<DealCard["previousRound"]> = {};
    const date = monYear(ok(a.previousRound.date));
    const round = ok(a.previousRound.round);
    const lead = ok(a.previousRound.lead);
    if (date) p.date = date;
    if (round) p.round = round;
    if (lead) p.lead = lead;
    const amountF = checkFact(a.previousRound.amount, have);
    const valuationF = checkFact(a.previousRound.valuation, have);
    if (amountF) {
      p.amountF = amountF;
      p.amount = fmtAmount(amountF);
    }
    if (valuationF) {
      p.valuationF = valuationF;
      p.valuation = fmtFact(valuationF);
    }
    if (Object.keys(p).length) card.previousRound = p;
  }
  const brief: FundingBrief & { card: DealCard } = { money: a.money, sources, card };
  if (card.what) brief.business = card.what;
  if (card.revenue || card.profit) brief.traction = [card.revenue, card.profit].filter(Boolean).join("; ");
  if (card.useOfFunds) brief.useOfFunds = card.useOfFunds;
  if (card.valuation) brief.valuation = card.valuation;
  if (card.earlier) brief.earlier = card.earlier;
  if (card.quote) brief.investorView = card.quote;
  return { brief, dropped };
}

/** The card stored on a brief, or null (rounds read before v3 have none). */
export function asCard(b: unknown): DealCard | null {
  const c = (b as { card?: unknown } | null)?.card;
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const card: DealCard = {
    leadIsNew: typeof o.leadIsNew === "boolean" ? o.leadIsNew : null,
    investors: Array.isArray(o.investors) ? o.investors.filter((x): x is string => typeof x === "string") : [],
    instrument: CARD_INSTRUMENTS.includes(o.instrument as CardInstrument) ? (o.instrument as CardInstrument) : "not stated",
  };
  for (const f of CARD_TEXT_FIELDS) if (str(o[f])) card[f] = str(o[f]);
  if (str(o.website)) card.website = str(o.website);
  if ("recipient" in o) card.recipient = str(o.recipient) ?? null;
  if (o.previousRound && typeof o.previousRound === "object") {
    const p = o.previousRound as Record<string, unknown>;
    card.previousRound = { date: str(p.date), round: str(p.round), amount: str(p.amount), lead: str(p.lead), valuation: str(p.valuation) };
    const af = asFact(p.amountF);
    const vf = asFact(p.valuationF);
    if (af) card.previousRound.amountF = af;
    if (vf) card.previousRound.valuationF = vf;
  }
  if (o.facts && typeof o.facts === "object") {
    const fs: NonNullable<DealCard["facts"]> = {};
    for (const k of FACT_FIELDS) {
      const f = asFact((o.facts as Record<string, unknown>)[k]);
      if (f) fs[k] = f;
    }
    if (Object.keys(fs).length) card.facts = fs;
  }
  return card;
}

/** A stored fact, or undefined. */
function asFact(v: unknown): CardFact | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.value !== "number" || !["Rs crore", "Rs lakh", "USD million", "USD billion"].includes(o.unit as string)) return undefined;
  const f: CardFact = { value: o.value, unit: o.unit as CardFact["unit"], estimate: o.estimate === true, loss: o.loss === true };
  for (const k of ["period", "basis", "source"] as const) if (typeof o[k] === "string" && o[k]) f[k] = o[k] as string;
  if (typeof o.growthPct === "number") f.growthPct = o.growthPct;
  return f;
}
