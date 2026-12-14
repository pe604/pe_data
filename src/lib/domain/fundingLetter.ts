import { z } from "zod";
import { BRIEF_FIELDS, briefHasFacts, numbersIn, type FundingBrief } from "./fundingBrief";
import type { FundingDealItem } from "./funding";

// What the letters highlight from the article briefs (SPEC §15.16, "Highlights from the briefs", 2026-12-14). Pure:
// the shapes the writer returns, the checks that keep every highlighted fact true to its round, and the sections
// code builds on its own (traction, where the money goes, what investors said, secondaries, coverage).

/** A round to know: why it matters and up to 3 key facts, each a figure or fact as the round's articles wrote it. */
export interface RoundPick {
  company: string;
  why: string;
  facts: { label: string; value: string }[];
}
/** A theme the month's money backs, with the rounds in it (monthly letter only). */
export interface LetterTheme {
  name: string;
  text: string;
  companies: string[];
}

export const pickAnswer = z.object({
  company: z.string(),
  why: z.string(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
});
export const themeAnswer = z.object({
  name: z.string(),
  text: z.string(),
  companies: z.array(z.string()),
});

const str = { type: "string" };
export const pickSchema = {
  type: "object",
  additionalProperties: false,
  required: ["company", "why", "facts"],
  properties: {
    company: str,
    why: str,
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "value"],
        properties: { label: str, value: str },
      },
    },
  },
};
export const themeSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "text", "companies"],
  properties: {
    name: str,
    text: str,
    companies: { type: "array", items: str },
  },
};

const visibleEquity = (deals: FundingDealItem[]) => deals.filter((d) => d.kind === "EQUITY" && !d.hidden);
const findDeal = (deals: FundingDealItem[], name: string) => {
  const n = name
    .replace(/\[\[|\]\]/g, "")
    .trim()
    .toLowerCase();
  return deals.find((d) => d.company.toLowerCase() === n) ?? null;
};
const briefText = (b: FundingBrief | null | undefined) => (b ? BRIEF_FIELDS.flatMap((f) => (b[f] ? [b[f] as string] : [])).join(" ") : "");

/**
 * Up to `n` rounds the writer should consider first, ranked by code: size, facts from the articles (traction,
 * valuation, what investors said), growth or late stage, and, in the team version only, a company in our deal list.
 */
export function pickCandidates(deals: FundingDealItem[], n: number, shared?: boolean): FundingDealItem[] {
  const score = (d: FundingDealItem) =>
    Math.log10((d.amountUsdM ?? 0) + 1) * 2 +
    (d.brief?.traction ? 2 : 0) +
    (d.brief?.valuation ? 1.5 : 0) +
    (d.brief?.investorView ? 0.5 : 0) +
    (d.stage === "GROWTH" || d.stage === "LATE" ? 1 : 0) +
    (!shared && d.ours ? 1.5 : 0);
  return visibleEquity(deals)
    .map((d) => ({ d, s: score(d) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.d);
}

/**
 * The writer's picks, kept only when true to the data: the company is a visible equity round (each once), and a
 * fact is kept only when every number in it is written in that round's brief or row (amount, round), so a big
 * figure on a card can never be made up or worked out. At most `max` picks and 3 facts each.
 */
export function checkPicks(raw: RoundPick[], deals: FundingDealItem[], max: number): { picks: RoundPick[]; dropped: number } {
  const eq = visibleEquity(deals);
  const seen = new Set<string>();
  const picks: RoundPick[] = [];
  let dropped = 0;
  for (const p of raw) {
    const d = findDeal(eq, p.company);
    if (!d || seen.has(d.id) || picks.length >= max) {
      dropped++;
      continue;
    }
    seen.add(d.id);
    const amount = d.amountUsdM == null ? [] : [d.amountUsdM, Math.round(d.amountUsdM) / 1000, Math.round(d.amountUsdM / 10) / 100];
    const have = new Set([...numbersIn(`${briefText(d.brief)} ${d.round}`), ...amount]);
    const facts = p.facts
      .map((f) => ({
        label: f.label.replace(/\s+/g, " ").trim().slice(0, 28),
        value: f.value.replace(/\s+/g, " ").trim().slice(0, 48),
      }))
      .filter((f) => f.label && f.value)
      .filter((f) => {
        const ok = numbersIn(`${f.label} ${f.value}`).every((x) => have.has(x));
        if (!ok) dropped++;
        return ok;
      })
      .slice(0, 3);
    picks.push({
      company: d.company,
      why: p.why.replace(/\s+/g, " ").trim().slice(0, 240),
      facts,
    });
  }
  return { picks, dropped };
}

/** The writer's themes, each with only the companies that are visible equity rounds; a theme with none is dropped. */
export function checkThemes(raw: LetterTheme[], deals: FundingDealItem[], max: number): LetterTheme[] {
  const eq = visibleEquity(deals);
  return raw
    .map((t) => ({
      name: t.name.trim().slice(0, 60),
      text: t.text.replace(/\s+/g, " ").trim().slice(0, 320),
      companies: [...new Set(t.companies.flatMap((c) => findDeal(eq, c)?.company ?? []))],
    }))
    .filter((t) => t.name && t.companies.length)
    .slice(0, max);
}

/** A theme's rounds and their total, counted by code. */
export function themeFigures(t: LetterTheme, deals: FundingDealItem[]): { count: number; total: number } {
  const ds = t.companies.flatMap((c) => findDeal(visibleEquity(deals), c) ?? []);
  return {
    count: ds.length,
    total: Math.round(ds.reduce((s, d) => s + (d.amountUsdM ?? 0), 0) * 10) / 10,
  };
}

/** The deal behind a pick or theme company, for its amount, round and link. */
export const dealFor = (deals: FundingDealItem[], name: string) => findDeal(visibleEquity(deals), name);

/** Rounds whose articles gave traction or a valuation, largest first: the "Traction behind the money" table. */
export function tractionRows(deals: FundingDealItem[], max = 12): FundingDealItem[] {
  return visibleEquity(deals)
    .filter((d) => d.brief?.traction || d.brief?.valuation)
    .sort((a, b) => (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0))
    .slice(0, max);
}

/** Where the money goes: use-of-funds lines sorted into a few buckets by keyword. A round may count in several. */
export const FUND_USES: { name: string; re: RegExp }[] = [
  {
    name: "Technology and AI",
    re: /\b(tech|technology|ai|artificial intelligence|platform|product|r&d|research|software|engineering)\b/i,
  },
  {
    name: "Capacity and plants",
    re: /\b(plant|factory|factories|capacity|manufactur\w*|facility|facilities|production|assembly)\b/i,
  },
  {
    name: "Going abroad",
    re: /\b(international|global|overseas|abroad|export\w*|us market|united states|middle east|gcc|europe|southeast asia|uae)\b/i,
  },
  { name: "Hiring", re: /\b(hir\w*|talent|team|headcount)\b/i },
  {
    name: "New cities and stores",
    re: /\b(stores?|cities|city|outlets?|offline|retail|footprint|branches)\b/i,
  },
  {
    name: "Marketing and brand",
    re: /\b(marketing|brand\w*|distribution|customer acquisition)\b/i,
  },
  { name: "Acquisitions", re: /\b(acqui\w*|m&a|inorganic)\b/i },
  {
    name: "Working capital and lending",
    re: /\b(working capital|loan book|lending|debt|book size)\b/i,
  },
];
export function fundUses(deals: FundingDealItem[]): { name: string; count: number; companies: string[] }[] {
  return FUND_USES.map((u) => {
    const companies = visibleEquity(deals).flatMap((d) => (d.brief?.useOfFunds && u.re.test(d.brief.useOfFunds) ? [d.company] : []));
    return { name: u.name, count: companies.length, companies };
  })
    .filter((u) => u.count > 0)
    .sort((a, b) => b.count - a.count);
}

/** What investors said, as the articles reported it: the picked rounds first, then the largest. */
export function investorLines(
  deals: FundingDealItem[],
  picks: RoundPick[],
  max: number,
): {
  company: string;
  text: string;
  outlet: string | null;
  url: string | null;
}[] {
  const eq = visibleEquity(deals).filter((d) => d.brief?.investorView);
  const first = picks.flatMap((p) => eq.find((d) => d.company === p.company) ?? []);
  const rest = eq.filter((d) => !first.includes(d)).sort((a, b) => (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0));
  return [...first, ...rest].slice(0, max).map((d) => ({
    company: d.company,
    text: d.brief?.investorView ?? "",
    outlet: d.brief?.sources[0]?.outlet ?? null,
    url: d.brief?.sources[0]?.url ?? null,
  }));
}

/** Secondary sales left out of the totals (only shares changed hands), with what was disclosed. */
export function secondariesOut(deals: FundingDealItem[]): {
  count: number;
  total: number;
} {
  const ds = deals.filter((d) => d.kind === "EQUITY" && d.hidden && d.brief?.money === "secondary");
  return {
    count: ds.length,
    total: Math.round(ds.reduce((s, d) => s + (d.amountUsdM ?? 0), 0) * 10) / 10,
  };
}

/** How many of the period's rounds had their articles read with facts found. */
export function briefCoverage(deals: FundingDealItem[]): {
  read: number;
  of: number;
} {
  const eq = visibleEquity(deals);
  return {
    read: eq.filter((d) => briefHasFacts(d.brief ?? null)).length,
    of: eq.length,
  };
}
