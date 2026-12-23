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
/** What the model returns: every field copied from the articles, or null. */
export const cardAnswer = z.object({
  amount: s,
  round: s,
  valuation: s,
  revenue: s,
  profit: s,
  primarySecondary: s,
  leadIsNew: z.boolean().nullable(),
  useOfFunds: s,
  earlier: s,
  investors: z.array(z.string()),
  lead: s,
  what: s,
  website: s,
  quote: s,
  previousRound: z.object({ date: s, round: s, amount: s, lead: s, valuation: s }).nullable(),
  instrument: z.enum(CARD_INSTRUMENTS),
  money: z.enum(BRIEF_MONEY),
});
export type CardAnswer = z.infer<typeof cardAnswer>;

const ns = { type: ["string", "null"] };
export const cardSchema = {
  type: "object",
  additionalProperties: false,
  required: ["amount", "round", "valuation", "revenue", "profit", "primarySecondary", "leadIsNew", "useOfFunds", "earlier", "investors", "lead", "what", "website", "quote", "previousRound", "instrument", "money"],
  properties: {
    amount: ns,
    round: ns,
    valuation: ns,
    revenue: ns,
    profit: ns,
    primarySecondary: ns,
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
      properties: { date: ns, round: ns, amount: ns, lead: ns, valuation: ns },
    },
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
  previousRound?: { date?: string; round?: string; amount?: string; lead?: string; valuation?: string };
  instrument: CardInstrument;
}
export const CARD_TEXT_FIELDS = ["amount", "round", "valuation", "revenue", "profit", "primarySecondary", "useOfFunds", "earlier", "lead", "what", "quote"] as const;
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
  for (const f of CARD_TEXT_FIELDS) {
    const raw = a[f];
    if (!raw) continue;
    const v = ok(f === "what" ? words(raw, 12) : f === "quote" ? words(raw, 25) : raw);
    if (v) card[f] = v;
    else dropped++;
  }
  const site = cleanDomain(a.website);
  if (site) card.website = site;
  if (a.previousRound) {
    const p: NonNullable<DealCard["previousRound"]> = {};
    for (const k of ["date", "round", "amount", "lead", "valuation"] as const) {
      const v = ok(a.previousRound[k]);
      if (v) p[k] = v;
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
  if (o.previousRound && typeof o.previousRound === "object") {
    const p = o.previousRound as Record<string, unknown>;
    card.previousRound = { date: str(p.date), round: str(p.round), amount: str(p.amount), lead: str(p.lead), valuation: str(p.valuation) };
  }
  return card;
}
