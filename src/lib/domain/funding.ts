// Funding tracker (SPEC §15.16): pure helpers shared by the collector, the AI writer, WhatsApp and the Funding tab.
// No React or Prisma here, so it can be unit-tested. Sectors live in the database (§15.16.1, domain/fundingTaxonomy.ts).
import type { FundingBrief } from "./fundingBrief";
import type { LetterTheme, RoundPick } from "./fundingLetter";
import { LEGACY_SECTORS, OTHER, SEED_TAXONOMY, type Region } from "./fundingTaxonomy";

/** Rupees per US dollar for converting crore figures. Stated on the page. */
export const INR_PER_USD = 90;

/** A sector's colour token and icon, as the client sees it. */
export interface SectorLook {
  name: string;
  slug: string;
  icon: string;
}
/**
 * The look of a sector: from the given list (the database's), else the seed list (old names map), else "Other".
 * `slug` picks the colour (globals.css .fd-c-<slug>).
 */
export function sectorInfo(name: string, list: SectorLook[] = []): SectorLook {
  const seed = (n: string) => SEED_TAXONOMY.find((s) => s.name === n);
  const other = seed(OTHER) ?? { name: OTHER, slug: "oth", icon: "" };
  const hit = list.find((s) => s.name === name) ?? seed(name) ?? seed(LEGACY_SECTORS[name] ?? "");
  return hit ? { name, slug: hit.slug, icon: hit.icon } : { name, slug: other.slug, icon: other.icon };
}

export const DEAL_KINDS = ["EQUITY", "DEBT", "ACQUISITION"] as const;
export type DealKind = (typeof DEAL_KINDS)[number];

export const STAGES = ["SEED", "EARLY", "GROWTH", "LATE", "OTHER"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Record<Stage, string> = {
  SEED: "Seed",
  EARLY: "Early (Series A)",
  GROWTH: "Growth (Series B, C)",
  LATE: "Late (D and pre-IPO)",
  OTHER: "Not stated",
};

/** The stage of a round from how it was reported. */
export function stageFor(round: string): Stage {
  const r = round.toLowerCase();
  if (/pre[- ]?ipo|late[- ]stage|series [d-j]\b/.test(r)) return "LATE";
  if (/series [bc]\b|growth/.test(r)) return "GROWTH";
  if (/series a\b|pre[- ]?series[- ]a|pre[- ]?a\b|bridge/.test(r)) return "EARLY";
  if (/seed|angel/.test(r)) return "SEED";
  return "OTHER";
}

/** "Series A" style label, or "Undisclosed round". */
export function cleanRound(round: string): string {
  const r = round.trim().replace(/\s+/g, " ");
  if (!r || /^(unspecified|undisclosed|unknown|n\/?a|none|funding|round)$/i.test(r)) return "Undisclosed round";
  return r.slice(0, 40);
}

export type Currency = "USD" | "INR_CR" | "EUR" | "NONE";
/** US$ millions from a reported figure (dollars in millions, rupees in crore), rounded to 0.1. */
export function toUsdM(amount: number | null, currency: Currency): number | null {
  if (amount == null || !Number.isFinite(amount) || amount <= 0 || currency === "NONE") return null;
  const m = currency === "USD" ? amount : currency === "INR_CR" ? (amount * 10) / INR_PER_USD : amount * 1.1;
  return Math.round(m * 10) / 10;
}

const SUFFIX = /\b(private|pvt|limited|ltd|llp|inc|india|the|technologies|technology|tech|labs|solutions|ai|global|ventures)\b/g;
/** What merges the same company reported under slightly different names ("Tessolve Semiconductor" and "Tessolve"). */
export function fundingKey(company: string): string {
  const k = company
    .toLowerCase()
    .replace(/\.(ai|com|in|io|co)\b/g, " ")
    .replace(SUFFIX, " ")
    .replace(/[^a-z0-9]/g, "");
  return k || company.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** A name's distinctive words: lower case, punctuation off its ends, hyphenated words kept whole, suffix words dropped. */
export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/\.(ai|com|in|io|co)\b/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
    .filter((w) => w.length >= 2 && !/^(private|pvt|limited|ltd|llp|inc|india|the|technologies|technology|tech|labs|solutions|ai|global|ventures|and|&)$/.test(w));
}

/**
 * Same company (SPEC §15.16.3): the same key, or, when both names are given, every distinctive word of the shorter
 * name is a whole word of the longer ("Tessolve" and "Tessolve Semiconductor"). A key starting another key is no
 * longer enough: "SpaceX" and "SpaceX-inspired heat pump startup" are different companies.
 */
export function sameCompany(a: string, b: string, an?: string, bn?: string): boolean {
  if (a === b) return true;
  if (!an || !bn) return false;
  const [s, l] = nameTokens(an).length <= nameTokens(bn).length ? [nameTokens(an), nameTokens(bn)] : [nameTokens(bn), nameTokens(an)];
  if (!s.length || s.join("").length < 4) return false;
  return s.every((w) => l.includes(w));
}

// ─── Periods: "2026-10" for a month, "2026-W44" for an ISO week (Monday to Sunday) ───

const utc = (iso: string) => new Date(iso + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const monthOf = (dateISO: string) => dateISO.slice(0, 7);
export const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
export const monthLabel = (month: string) => `${monthName(month)} ${month.slice(0, 4)}`;
export function addMonths(month: string, n: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return iso(d).slice(0, 7);
}
/** First day and the day after the last. */
export const monthRange = (month: string): [string, string] => [`${month}-01`, `${addMonths(month, 1)}-01`];

export function weekOf(dateISO: string): string {
  const d = utc(dateISO);
  const day = (d.getUTCDay() + 6) % 7; // Monday 0
  d.setUTCDate(d.getUTCDate() - day + 3); // the week's Thursday decides its year
  const year = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((d.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}
/** Monday and the following Monday. */
export function weekRange(week: string): [string, string] {
  const year = Number(week.slice(0, 4));
  const n = Number(week.slice(6));
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000 + (n - 1) * 7 * 86_400_000);
  return [iso(monday), iso(new Date(monday.getTime() + 7 * 86_400_000))];
}
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (d: string) => `${Number(d.slice(8))} ${SHORT[Number(d.slice(5, 7)) - 1]}`;
export function weekLabel(week: string): string {
  const [a, b] = weekRange(week);
  const last = iso(new Date(utc(b).getTime() - 86_400_000));
  return a.slice(5, 7) === last.slice(5, 7) ? `${Number(a.slice(8))}–${dm(last)}` : `${dm(a)} – ${dm(last)}`;
}
export const shortDate = dm;
/** The last full week (Monday to Sunday) before today. */
export const lastFullWeek = (todayISO: string) => weekOf(iso(new Date(utc(weekRange(weekOf(todayISO))[0]).getTime() - 86_400_000)));
/** The `n` full weeks before today, newest first (the US backfill window, SPEC §15.16.1). */
export function weeksBack(todayISO: string, n: number): string[] {
  const out: string[] = [];
  let w = lastFullWeek(todayISO);
  while (out.length < n) {
    out.push(w);
    w = weekOf(iso(new Date(utc(weekRange(w)[0]).getTime() - 86_400_000)));
  }
  return out;
}
/** The days from yesterday back to `n` days ago, newest first (the Form D window). */
export function daysBack(todayISO: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 1; i <= n; i++) out.push(iso(new Date(utc(todayISO).getTime() - i * 86_400_000)));
  return out;
}
export const periodRange = (p: string) => (p.includes("W") ? weekRange(p) : monthRange(p));
export const periodLabel = (p: string) => (p.includes("W") ? `Week of ${weekLabel(p)}` : monthLabel(p));

// ─── Deals and figures ───

export interface FundingSource {
  outlet: string;
  url: string;
  title?: string;
  /** The RSS description, without HTML, at most 300 characters (from v3, SPEC §15.16.3) */
  snippet?: string;
  /** What this source reported, for the majority vote in mergeDeal (from v3) */
  amountUsdM?: number | null;
  round?: string;
}
export interface FundingDealItem {
  id: string;
  company: string;
  amountUsdM: number | null;
  round: string;
  stage: Stage;
  kind: DealKind;
  /** The current sector name (old and merged names already mapped) */
  sector: string;
  /** The current sub-sector, null until tagged */
  subSector: string | null;
  businessModel: string | null;
  region: Region;
  indiaPull: string | null;
  indiaNote: string | null;
  hq: string | null;
  /** NEWS, FORM_D or BOTH */
  origin: string;
  edited: boolean;
  /** A re-tag waiting for a person to accept (edited rounds only) */
  suggestion: { sector: string; subSector: string | null; businessModel: string | null } | null;
  what: string | null;
  lead: string | null;
  investors: string[];
  date: string;
  sources: FundingSource[];
  hidden: boolean;
  /** The company is in our own deal list ("deck seen"): its tab, e.g. "Rejected" */
  ours: string | null;
  /** Why the round is held out of the figures (SPEC §15.16.3); hidden is true while it is */
  held?: string | null;
  /** The company's checked web domain, for its logo */
  domain?: string | null;
  /** A person has checked the row (a hold cleared, or "not the same company"): no near-duplicate flag on it */
  checked?: boolean;
  /** Facts from the round's news articles (new India rounds from 2026-12-13); null when not read */
  brief?: FundingBrief | null;
}

/** $66M, $5.6M, $1.16bn, "Undisclosed". */
export function money(u: number | null | undefined): string {
  if (u == null) return "Undisclosed";
  if (u >= 1000) return `$${(u / 1000).toFixed(2).replace(/0$/, "")}bn`;
  if (u >= 100) return `$${Math.round(u)}M`;
  return `$${Math.round(u * 10) / 10}M`;
}

const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
};
const sum = (a: { amountUsdM: number | null }[]) => Math.round(a.reduce((t, d) => t + (d.amountUsdM ?? 0), 0) * 10) / 10;
export const SIZE_BANDS: [string, number, number][] = [
  ["Under $1M", 0, 1],
  ["$1–5M", 1, 5],
  ["$5–10M", 5, 10],
  ["$10–25M", 10, 25],
  ["$25–50M", 25, 50],
  ["$50M+", 50, Infinity],
];

/** Investor names compared loosely ("Accel India" and "Accel"). */
const investorKey = (s: string) => s.toLowerCase().replace(/\b(india|capital|partners|ventures|venture|fund|management|advisors|the)\b/g, "").replace(/[^a-z0-9]/g, "");

export interface SectorStat {
  name: string;
  slug: string;
  amount: number;
  count: number;
  median: number | null;
  share: number;
  deals: FundingDealItem[];
  /** Its sub-sectors by rounds ("Other in" last; untagged rounds as "Not tagged yet") */
  subs: { name: string; count: number; amount: number }[];
}
export const UNTAGGED = "Not tagged yet";
export interface PeriodStats {
  total: number;
  count: number;
  disclosed: number;
  median: number | null;
  largest: FundingDealItem | null;
  growth: { amount: number; count: number; share: number };
  under5: number;
  sectors: SectorStat[];
  stages: { key: Stage; label: string; count: number }[];
  sizes: { label: string; count: number }[];
  /** By money in the rounds they led (the whole round: news rarely gives each investor's share) */
  investors: { name: string; amount: number; count: number }[];
}

/** Figures for a set of deals. Only visible equity counts. `looks` gives each sector its colour (the database's list). */
export function periodStats(all: FundingDealItem[], looks: SectorLook[] = []): PeriodStats {
  const deals = all.filter((d) => d.kind === "EQUITY" && !d.hidden);
  const known = deals.flatMap((d) => (d.amountUsdM == null ? [] : [d.amountUsdM]));
  const total = sum(deals);
  const share = (u: number) => (total ? Math.round((u / total) * 1000) / 10 : 0);
  const names = [...new Set(deals.map((d) => d.sector))];
  const sectors = names
    .map((name): SectorStat => {
      const ds = deals.filter((d) => d.sector === name).sort((a, b) => (b.amountUsdM ?? -1) - (a.amountUsdM ?? -1) || a.company.localeCompare(b.company));
      const amount = sum(ds);
      const subs = new Map<string, { name: string; count: number; amount: number }>();
      for (const d of ds) {
        const n = d.subSector ?? UNTAGGED;
        const e = subs.get(n) ?? { name: n, count: 0, amount: 0 };
        e.count++;
        e.amount = Math.round((e.amount + (d.amountUsdM ?? 0)) * 10) / 10;
        subs.set(n, e);
      }
      const late = (n: string) => Number(n === UNTAGGED) * 2 + Number(n === OTHER || n.startsWith("Other in "));
      return {
        name,
        slug: sectorInfo(name, looks).slug,
        amount,
        count: ds.length,
        median: median(ds.flatMap((d) => (d.amountUsdM == null ? [] : [d.amountUsdM]))),
        share: share(amount),
        deals: ds,
        subs: [...subs.values()].sort((a, b) => late(a.name) - late(b.name) || b.count - a.count || b.amount - a.amount),
      };
    })
    .sort((a, b) => Number(a.name === OTHER) - Number(b.name === OTHER) || b.amount - a.amount || b.count - a.count);
  const growth = deals.filter((d) => d.stage === "GROWTH" || d.stage === "LATE");
  const inv = new Map<string, { name: string; amount: number; count: number }>();
  for (const d of deals) {
    const lead = d.lead?.trim();
    if (!lead) continue;
    const k = investorKey(lead) || lead.toLowerCase();
    const e = inv.get(k) ?? { name: lead, amount: 0, count: 0 };
    e.amount = Math.round((e.amount + (d.amountUsdM ?? 0)) * 10) / 10;
    e.count++;
    if (lead.length < e.name.length) e.name = lead;
    inv.set(k, e);
  }
  const largest = deals.reduce<FundingDealItem | null>((m, d) => (d.amountUsdM != null && (!m || d.amountUsdM > (m.amountUsdM ?? 0)) ? d : m), null);
  return {
    total,
    count: deals.length,
    disclosed: known.length,
    median: median(known),
    largest,
    growth: { amount: sum(growth), count: growth.length, share: share(sum(growth)) },
    under5: known.filter((u) => u < 5).length,
    sectors,
    stages: STAGES.map((k) => ({ key: k, label: STAGE_LABELS[k], count: deals.filter((d) => d.stage === k).length })),
    sizes: SIZE_BANDS.map(([label, lo, hi]) => ({ label, count: known.filter((u) => u >= lo && u < hi).length })),
    investors: [...inv.values()].filter((i) => i.amount > 0).sort((a, b) => b.amount - a.amount || b.count - a.count).slice(0, 8),
  };
}

/** Percentage change, one decimal, or null when there's nothing to compare. */
export const change = (now: number, before: number | null | undefined) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);

// ─── The column ───

export interface SectorTake {
  name: string;
  headline: string;
  text: string;
}
export interface FundingColumn {
  headline: string;
  standfirst: string;
  body: string[];
  takeaways: string[];
  watch: string[];
  sectors: SectorTake[];
  /** Rounds to know, from the article briefs (notes written from 2026-12-14; older notes have none) */
  picks?: RoundPick[];
  /** What investors are betting on (notes written from 2026-12-14) */
  themes?: LetterTheme[];
  /** A short take on the US rounds of the same period, tied back to India (notes written from 2026-12-14) */
  us?: string;
}
export interface FundingWeekNote {
  headline: string;
  body: string[];
  highlights: string[];
  picks?: RoundPick[];
  us?: string;
}
/** Another outlet's monthly total, for comparison (Entrackr's report headline). */
export interface Benchmark {
  outlet: string;
  totalUsdM: number;
  changePct: number | null;
  url: string;
}

/** Text with [[Company]] markers as pieces; a piece with `href` is a link to that deal's first source. */
export function linkPieces(text: string, urlFor: (name: string) => string | null): { t: string; href: string | null }[] {
  return text
    .split(/(\[\[[^\]]+\]\])/)
    .filter(Boolean)
    .map((p) => {
      const m = /^\[\[([^\]]+)\]\]$/.exec(p);
      return m ? { t: m[1], href: urlFor(m[1]) } : { t: p, href: null };
    });
}
export const plain = (text: string) => text.replace(/\[\[([^\]]+)\]\]/g, "$1");

/** Dollar figures in a text, in US$ millions. */
export function dollarFigures(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\$\s?(\d+(?:,\d{3})*(?:\.\d+)?)\s?(bn|billion|b\b|mn|million|m\b)?/gi)) {
    const n = Number(m[1].replace(/,/g, ""));
    const unit = (m[2] ?? "m").toLowerCase();
    out.push(unit.startsWith("b") ? n * 1000 : n);
  }
  return out;
}
/** Rupee figures in a text, in crore ("Rs 1,259 crore", "₹70 cr", "INR 50 lakh" → 1259, 70, 0.5). */
export function rupeeFigures(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(?:₹|\bRs\.?|\bINR)\s?(\d+(?:,\d+)*(?:\.\d+)?)\s?(crore|cr\b|lakh|lac\b)?/gi)) {
    const n = Number(m[1].replace(/,/g, ""));
    out.push(/^la/i.test(m[2] ?? "") ? n / 100 : n);
  }
  return out;
}
export const percentFigures = (text: string) => [...text.matchAll(/(\d+(?:\.\d+)?)\s?(?:%|per ?cent)/gi)].map((m) => Number(m[1]));

/** Round thresholds a writer may use without them being in the data ("under $5M", "above $100M"). */
const THRESHOLDS = [1, 2, 2.5, 3, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 500, 1000, 2000];

/** Every figure the column may state: deal sizes, sector and kind totals, sums within a sector, and the benchmark. */
export function allowedFigures(deals: FundingDealItem[], stats: PeriodStats, prevTotal: number | null, bench: Benchmark | null): { dollars: number[]; percents: number[] } {
  const dollars = new Set<number>([...THRESHOLDS, stats.total, stats.growth.amount]);
  const percents = new Set<number>([stats.growth.share]);
  if (stats.median != null) dollars.add(stats.median);
  if (prevTotal) {
    dollars.add(prevTotal);
    const c = change(stats.total, prevTotal);
    if (c != null) percents.add(Math.abs(c));
  }
  if (bench) {
    dollars.add(bench.totalUsdM);
    if (bench.changePct != null) {
      percents.add(Math.abs(bench.changePct));
      dollars.add(Math.round((bench.totalUsdM / (1 + bench.changePct / 100)) * 10) / 10);
    }
  }
  const visible = deals.filter((d) => !d.hidden);
  for (const d of visible) if (d.amountUsdM != null) dollars.add(d.amountUsdM);
  for (const s of stats.sectors) {
    dollars.add(s.amount);
    if (s.median != null) dollars.add(s.median);
    percents.add(s.share);
    for (const d of s.deals) if (d.amountUsdM && s.amount) percents.add(Math.round((d.amountUsdM / s.amount) * 1000) / 10);
  }
  for (const d of visible) if (d.amountUsdM && stats.total) percents.add(Math.round((d.amountUsdM / stats.total) * 1000) / 10);
  // Totals by sector and kind, and every sum of two deals in the same sector and kind.
  const groups = new Map<string, number[]>();
  for (const d of visible) if (d.amountUsdM != null) groups.set(`${d.sector}|${d.kind}`, [...(groups.get(`${d.sector}|${d.kind}`) ?? []), d.amountUsdM]);
  for (const [, a] of groups) {
    dollars.add(a.reduce((x, y) => x + y, 0));
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) dollars.add(a[i] + a[j]);
  }
  for (const k of DEAL_KINDS) dollars.add(visible.filter((d) => d.kind === k).reduce((t, d) => t + (d.amountUsdM ?? 0), 0));
  return { dollars: [...dollars], percents: [...percents] };
}

/**
 * Figures in the texts that match nothing allowed (within rounding: 3% for money, one point for percentages). Rupee
 * figures are checked too when `rupees` is given (they come only from the articles).
 */
export function uncheckedFigures(texts: string[], allowed: { dollars: number[]; percents: number[]; rupees?: number[] }): string[] {
  const bad = new Set<string>();
  for (const t of texts) {
    for (const v of dollarFigures(t)) if (!allowed.dollars.some((a) => Math.abs(a - v) <= Math.max(0.6, a * 0.03))) bad.add(money(v));
    for (const v of percentFigures(t)) if (!allowed.percents.some((a) => Math.abs(a - v) <= 1)) bad.add(`${v}%`);
    if (allowed.rupees) for (const v of rupeeFigures(t)) if (!allowed.rupees.some((a) => Math.abs(a - v) <= a * 0.03)) bad.add(`Rs ${v} crore`);
  }
  return [...bad];
}
export const columnTexts = (c: FundingColumn) => [
  c.headline,
  c.standfirst,
  ...c.body,
  ...c.takeaways,
  ...c.watch,
  ...c.sectors.flatMap((s) => [s.headline, s.text]),
  ...(c.picks ?? []).map((p) => p.why),
  ...(c.themes ?? []).flatMap((t) => [t.name, t.text]),
];
export const weekTexts = (n: FundingWeekNote) => [n.headline, ...n.body, ...n.highlights, ...(n.picks ?? []).map((p) => p.why)];

// ─── Reading the news ───

/** Outlets searched on Google News (each with the search words below). */
export const FUNDING_SITES = ["entrackr.com", "inc42.com", "vccircle.com", "livemint.com", "yourstory.com", "economictimes.indiatimes.com"];
export const FUNDING_TERMS = ["raises", "funding round", "secures OR bags Series", "acquires stake PE"];
/** US outlets and words (SPEC §15.16.1). */
export const US_FUNDING_SITES = ["axios.com", "news.crunchbase.com", "techcrunch.com", "fortune.com", "finsmes.com", "businesswire.com", "prnewswire.com", "geekwire.com"];
export const US_FUNDING_TERMS = ["raises", "funding round", '"Series A" OR "Series B" OR "seed round"', "growth equity"];

/**
 * Whether a US headline could report a round, checked in code before the model reads it (SPEC §15.16.1): about four
 * in five of the headlines the searches return are not rounds. Wide on purpose: a miss loses a round, a false hit
 * only costs a few tokens.
 */
const ROUND_WORDS =
  /\b(rais(e|es|ed|ing)|fund(ing|ed|s)?|financ(ing|ed)|series\s+[a-h]\b|(pre-?)?seed|round|invest(s|ed|ment|ments|or|ors)?|back(s|ed|ing)?|led\s+by|secur(e|es|ed)|clos(e|es|ed|ing)|lands?|nabs?|bags?|snags?|grabs?|scores?|pulls?\s+in|valuation|valued|venture|capital|growth\s+equity|debt|acquir(e|es|ed)|stake)\b|[$€£]\s?\d/i;
export function looksLikeRound(title: string): boolean {
  return ROUND_WORDS.test(title);
}

const NEWS_LOCALE: Record<Region, string> = { IN: "hl=en-IN&gl=IN&ceid=IN:en", US: "hl=en-US&gl=US&ceid=US:en" };
/** Google News search for one outlet and term, either the last `days` or a date window. */
export function fundingNewsUrl(site: string, term: string, w: { days: number } | { after: string; before: string }, region: Region = "IN"): string {
  const when = "days" in w ? `when:${w.days}d` : `after:${w.after} before:${w.before}`;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${site} ${term} ${when}`)}&${NEWS_LOCALE[region]}`;
}

/** What the model read from a headline. */
export interface ExtractedDeal {
  key: string;
  company: string;
  amount: number | null;
  currency: Currency;
  round: string;
  kind: DealKind;
  status: "DONE" | "TALKS";
  indian: boolean;
  listed: boolean;
  /** A startup or private growth company (not a large corporate, joint venture, bank or PSU) */
  startup: boolean;
  investors: string[];
  lead: string | null;
  sector: string;
  what: string;
  /** §15.16.1: checked by cleanTags before a row is built */
  subSector?: string | null;
  businessModel?: string | null;
  /** US run only: US-headquartered */
  us?: boolean;
  hq?: string | null;
  indiaPull?: string | null;
  indiaNote?: string | null;
}

const NOT_A_ROUND = /\b(in talks|talks to|plans to raise|planning to raise|set to raise|looks to raise|eyes|seeks|to raise|mulls|in discussions|ipo|anchor|block deal|qip|stake sale|offer for sale|listing|files drhp|rights issue|preferential issue)\b/i;

/**
 * New-age companies already listed in India: money into them is a share trade, not a startup round, even when a
 * headline calls it funding. The model often misses this, so code decides. Extend as more list.
 */
export const LISTED_COMPANIES = new Set(
  [
    "Swiggy", "Zomato", "Eternal", "Blinkit", "Paytm", "One97 Communications", "Nykaa", "FSN E-Commerce", "Ola Electric", "Lenskart", "Meesho",
    "Pine Labs", "Groww", "Billionbrains Garage Ventures", "Urban Company", "PhysicsWallah", "BlueStone", "Ather Energy", "MobiKwik", "Policybazaar",
    "PB Fintech", "Delhivery", "CarTrade", "Honasa Consumer", "Mamaearth", "IndiaMART", "Nazara", "ixigo", "Le Travenues", "Awfis", "Go Digit",
    "FirstCry", "Brainbees Solutions", "EaseMyTrip", "RateGain", "Zaggle", "Yatra", "ideaForge", "TBO Tek", "Unicommerce", "Wakefit", "Shadowfax",
  ].map(fundingKey),
);

/**
 * Why an extracted deal is left out, or null to keep it. The checks found by hand on October's tape: talks and plans,
 * IPOs and listed-share trades, non-Indian companies, corporates and joint ventures, roundups, and implausible sizes.
 * Acquisitions are kept (for the column's contrast only).
 */
export function rejectReason(x: ExtractedDeal, headline: string, region: Region = "IN"): string | null {
  if (!x.company.trim() || x.company.length > 80) return "no_company";
  if (x.status !== "DONE") return "not_done";
  if (region === "IN" && !x.indian) return "not_indian";
  if (region === "US" && !x.us) return "not_us";
  // The other region's flag (SPEC §15.16.3): an Indian company in a US run, or a US company in an India run.
  if (region === "US" && x.indian) return "wrong_region";
  if (region === "IN" && x.us) return "wrong_region";
  if (x.listed || (region === "IN" && LISTED_COMPANIES.has(fundingKey(x.company)))) return "listed";
  if (x.kind === "EQUITY" && !x.startup) return "not_startup";
  if (x.kind !== "ACQUISITION" && NOT_A_ROUND.test(headline)) return "not_a_round";
  if (/\b(weekly|this week|funding roundup|startups raised|monthly funding|funding report)\b/i.test(headline)) return "roundup";
  if (/\b(order|orders|contract|valuation of|revenue)\b/i.test(headline) && !/\b(raise|raises|raised|funding|round|series)\b/i.test(headline)) return "not_a_round";
  // A startup round this large always names its investors; without one it's an order, a valuation or a misread.
  const usd = toUsdM(x.amount, x.currency);
  if (x.kind === "EQUITY" && usd != null && usd > 400 && !x.investors.length && !x.lead) return "implausible";
  return null;
}

export interface DealRowData {
  company: string;
  key: string;
  amountUsdM: number | null;
  round: string;
  stage: Stage;
  kind: DealKind;
  sector: string;
  subSector?: string | null;
  businessModel?: string | null;
  region?: Region;
  hq?: string | null;
  indiaPull?: string | null;
  indiaNote?: string | null;
  what: string | null;
  lead: string | null;
  investors: string[];
  date: string;
  sources: FundingSource[];
}

/** A stored deal row from what the model read (its tags already checked by cleanTags). */
export function toDealRow(x: ExtractedDeal, src: { url: string; outlet: string | null; title: string; date: string; snippet?: string }, region: Region = "IN"): DealRowData {
  const round = x.kind === "DEBT" ? "Debt" : x.kind === "ACQUISITION" ? "Acquisition" : cleanRound(x.round);
  const investors = [...new Set(x.investors.map((i) => i.trim()).filter(Boolean))].slice(0, 12);
  return {
    company: x.company.trim().slice(0, 80),
    key: fundingKey(x.company),
    amountUsdM: toUsdM(x.amount, x.currency),
    round,
    stage: x.kind === "EQUITY" ? stageFor(round) : "OTHER",
    kind: x.kind,
    sector: x.sector.trim() || OTHER,
    subSector: x.subSector ?? null,
    businessModel: x.businessModel ?? null,
    region,
    hq: region === "US" ? (x.hq ?? null) : null,
    indiaPull: region === "US" ? (x.indiaPull ?? null) : null,
    indiaNote: region === "US" ? (x.indiaNote ?? null) : null,
    what: x.what.trim().slice(0, 120) || null,
    lead: x.lead?.trim().slice(0, 80) || investors[0] || null,
    investors,
    date: src.date,
    sources: [{ outlet: shortOutlet(src.outlet), url: src.url, title: src.title.slice(0, 200), ...(src.snippet ? { snippet: src.snippet.slice(0, 300) } : {}), amountUsdM: toUsdM(x.amount, x.currency), round }],
  };
}

export function shortOutlet(o: string | null): string {
  const s = (o ?? "").replace(/^The /, "").replace(/\.(com|in)$/, "").trim();
  if (/economic ?times|^ET\b|indiatimes/i.test(s)) return "ET";
  if (/^livemint|^mint$/i.test(s)) return "Mint";
  return s.slice(0, 40) || "News";
}

/** Days between two ISO dates. */
const gap = (a: string, b: string) => Math.abs(utc(a).getTime() - utc(b).getTime()) / 86_400_000;
type RoundId = { key: string; company?: string; kind: string; date: string; amountUsdM: number | null; sector: string; sources?: FundingSource[] };
/** A headline naming two or more companies before the verb ("X, Y and Z pocket early-stage funding"): a roundup. */
const ROUNDUP_HEAD = /^[^:]*?(,|\band\b|&)[^:]*?\b(raise|raises|raised|pocket|pockets|bag|bags|secure|secures|get|gets|draw|draws)\b/i;
/** One of a's headlines, about one company only, names both companies ("X parent Y raises Rs 27 Cr"). */
const headlineLinks = (a: RoundId, b: RoundId) =>
  !!a.company && !!b.company && (a.sources ?? []).some((s) => !!s.title && !ROUNDUP_HEAD.test(s.title) && namesCompany(s.title, a.company as string) && namesCompany(s.title, b.company as string));
/** The first word of one name sits inside the other's key ("Acme Mobility Solutions" and "myAcme"). */
const firstWord = (name?: string) => (name ?? "").toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length >= 3) ?? "";
const nameLinks = (a: RoundId, b: RoundId) => {
  const fa = firstWord(a.company), fb = firstWord(b.company);
  return (!!fa && b.key.includes(fa)) || (!!fb && a.key.includes(fb));
};
/**
 * The same round (SPEC §15.16):
 * - same company and kind within 30 days;
 * - same company and kind with the same disclosed amount within 180 days (a later story about the same round, "Fund
 *   invests in X" two months after "X raises $85M");
 * - same company within 10 days with the same disclosed amount, or both undisclosed, filed under two kinds (one outlet
 *   calls it debt, another equity; a majority stake read as both an acquisition and a round);
 * - outlets naming the company differently, same kind and disclosed amount: within 10 days in the same sector when the
 *   names are linked ("myAcme" and "Acme Mobility Solutions"), or within 30 days when one headline names both ("X
 *   parent Y raises Rs 27 Cr"). The same amount alone is not enough: $10M or $20M rounds are common.
 */
export function sameRound(a: RoundId, b: RoundId): boolean {
  const g = gap(a.date, b.date);
  const company = sameCompany(a.key, b.key, a.company, b.company);
  const sameAmount = a.amountUsdM != null && a.amountUsdM === b.amountUsdM;
  // Two real rounds of one company within 30 days stay apart when both amounts are known and differ by more than 10%.
  const close = a.amountUsdM == null || b.amountUsdM == null || Math.abs(a.amountUsdM - b.amountUsdM) <= 0.1 * Math.max(a.amountUsdM, b.amountUsdM);
  if (a.kind === b.kind) {
    if (company && ((g <= 30 && close) || (sameAmount && g <= 180))) return true;
    if (sameAmount && a.sector === b.sector && g <= 10 && nameLinks(a, b)) return true;
    return sameAmount && g <= 30 && (headlineLinks(a, b) || headlineLinks(b, a));
  }
  return company && g <= 10 && (sameAmount || (a.amountUsdM == null && b.amountUsdM == null));
}

/** Which reading wins when outlets disagree on the kind: a named equity round, then debt or an acquisition, then an equity round with no name. */
const kindRank = (d: Pick<DealRowData, "kind" | "round">) => (d.kind === "EQUITY" ? (d.round === "Undisclosed round" ? 0 : 2) : 1);

/**
 * Folds a new report into an existing deal: sources added, blanks filled, earliest date kept. A deal the team has
 * edited only gains sources. The amount most outlets agree on wins; ties keep the existing one.
 */
export function mergeDeal(
  cur: DealRowData & { edited: boolean; amounts?: number[] },
  add: DealRowData,
): Partial<DealRowData> {
  const sources = [...cur.sources];
  for (const s of add.sources) if (sources.length < 6 && !sources.some((x) => x.url === s.url || (x.outlet === s.outlet && x.title === s.title))) sources.push(s);
  if (cur.edited) return { sources };
  const out: Partial<DealRowData> = { sources };
  // The amount and the round most sources agree on win (each source carries what it reported); ties keep the existing.
  const amount = majority(sources.map((s) => s.amountUsdM ?? null), cur.amountUsdM, (x, y) => Math.abs(x - y) <= 0.02 * Math.max(x, y));
  if (cur.amountUsdM == null && add.amountUsdM != null && amount == null) out.amountUsdM = add.amountUsdM;
  else if (amount != null && amount !== cur.amountUsdM) out.amountUsdM = amount;
  if (add.kind !== cur.kind) {
    // One round filed under two kinds: the stronger reading wins (kindRank).
    if (kindRank(add) > kindRank(cur)) Object.assign(out, { kind: add.kind, round: add.round, stage: add.stage });
  } else if (cur.round === "Undisclosed round" && add.round !== "Undisclosed round") {
    out.round = add.round;
    out.stage = add.stage;
  } else if (cur.kind === "EQUITY") {
    const round = majority(sources.map((s) => (s.round && s.round !== "Undisclosed round" ? s.round : null)), cur.round, (x, y) => x.toLowerCase() === y.toLowerCase());
    if (round && round !== cur.round) {
      out.round = round;
      out.stage = stageFor(round);
    }
  }
  if (!cur.lead && add.lead) out.lead = add.lead;
  if (!cur.what && add.what) out.what = add.what;
  if (cur.sector === OTHER && add.sector !== OTHER) {
    out.sector = add.sector;
    out.subSector = add.subSector ?? null;
  } else if (!cur.subSector && add.subSector && add.sector === cur.sector) out.subSector = add.subSector;
  if (!cur.businessModel && add.businessModel) out.businessModel = add.businessModel;
  if (!cur.hq && add.hq) out.hq = add.hq;
  if (!cur.indiaPull && add.indiaPull) {
    out.indiaPull = add.indiaPull;
    out.indiaNote = add.indiaNote ?? null;
  }
  const inv = [...new Set([...cur.investors, ...add.investors])].slice(0, 12);
  if (inv.length !== cur.investors.length) out.investors = inv;
  if (add.date < cur.date) out.date = add.date;
  if (add.company.length < cur.company.length && sameCompany(fundingKey(add.company), cur.key, add.company, cur.company)) out.company = add.company;
  return out;
}

/**
 * The value most sources agree on (`same` groups near values), or null when no value has a strict majority over the
 * current one. Ties and too few votes keep `cur`.
 */
export function majority<T>(votes: (T | null)[], cur: T | null, same: (a: T, b: T) => boolean): T | null {
  const groups: { v: T; n: number }[] = [];
  for (const v of votes) {
    if (v == null) continue;
    const g = groups.find((x) => same(x.v, v));
    if (g) g.n++;
    else groups.push({ v, n: 1 });
  }
  if (!groups.length) return null;
  groups.sort((a, b) => b.n - a.n);
  const top = groups[0] as { v: T; n: number }; // non-empty
  // The stored value counts as one vote even when its sources predate per-source amounts: one new source never overrides it.
  const curN = cur == null ? 0 : Math.max(1, groups.find((g) => same(g.v, cur))?.n ?? 0);
  if (top.n <= curN || (groups[1] && groups[1].n === top.n)) return cur;
  return top.v;
}

export type StoredRound = DealRowData & { id: string; edited: boolean; hidden: boolean; origin: string; createdAt: string };
/**
 * Rows already stored twice for one round (sameRound), each folded into the row that stays: the visible one, then the
 * one the team edited, then the earlier one. Never removes a visible row the team edited, so two edited visible rows
 * are left alone, and never touches Form D rows (one filing is one row). Rows are taken oldest first, so a chain of
 * three folds into one.
 */
export function duplicateRounds(rows: StoredRound[]): { keep: StoredRound; drop: StoredRound; patch: Partial<DealRowData> }[] {
  const order = (r: StoredRound) => [Number(r.hidden), Number(!r.edited), r.date, r.createdAt].join("|");
  const list = rows.filter((r) => r.origin !== "FORM_D").sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const gone = new Set<string>();
  const out: { keep: StoredRound; drop: StoredRound; patch: Partial<DealRowData> }[] = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i] as StoredRound; // i < length
    if (gone.has(a.id)) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j] as StoredRound; // j < length
      if (gap(a.date, b.date) > 180) break; // sorted by date: nothing later can match
      if (gone.has(b.id) || (a.region ?? "IN") !== (b.region ?? "IN") || !sameRound(a, b)) continue;
      const [keep, drop] = order(a) <= order(b) ? [a, b] : [b, a];
      if (drop.edited && !drop.hidden) continue;
      const patch = mergeDeal(keep, drop);
      Object.assign(keep, patch);
      gone.add(drop.id);
      out.push({ keep, drop, patch });
      if (drop === a) break;
    }
  }
  return out;
}

// ─── Filling gaps from a web search (SPEC §15.16) ───

export type FillField = "company" | "amount" | "round" | "lead" | "what";

const PLACE_WORDS = new Set(["indian", "india", "india-based", "homegrown", "domestic", "a", "an", "the", "us-based", "global", "bengaluru-based", "mumbai-based", "delhi-based", "gurugram-based", "pune-based", "chennai-based", "hyderabad-based", "noida-based"]);
const GENERIC_NOUNS = /(firm|company|startup|start-up|platform|player|maker|brand|business|unit|entity|provider|operator|manufacturer|chain|group|venture|outfit)s?$/i;
/** Words that only describe ("Unspecified", "Former SpaceX welder", "SpaceX-inspired heat pump startup"). */
const NO_NAME = /^(unspecified|undisclosed|unnamed|unknown|stealth|n\/a|an?\s+unnamed)\b|^former\b|^(a|an)\s/i;
const DESCRIBING = /-(inspired|based|backed|focused|founded|led|owned|born)\b|\b(stealth|former)\b/i;
/**
 * A "company" the headline only described (SPEC §15.16.3): "Indian consumer-focused firm", "SpaceX-inspired heat pump
 * startup", "Former SpaceX welder", "Unspecified". Case is ignored: a name is unnamed when it starts with a describing
 * word, or ends in a generic noun ("startup", "company") and either every word is lower case (place words aside) or it
 * carries a describing word ("-inspired", "-based"). "Bombay Shaving Company" stays a name.
 */
export function unnamedCompany(name: string): boolean {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  if (NO_NAME.test(name.trim())) return true;
  if (!GENERIC_NOUNS.test(words[words.length - 1] ?? "")) return false;
  if (DESCRIBING.test(name)) return true;
  return words.every((w) => PLACE_WORDS.has(w.toLowerCase()) || w === w.toLowerCase());
}

/** What a round is missing that a search can fill; empty when nothing. */
export function gapsOf(d: Pick<DealRowData, "company" | "amountUsdM" | "round" | "lead" | "what">): FillField[] {
  const out: FillField[] = [];
  if (unnamedCompany(d.company)) out.push("company");
  if (d.amountUsdM == null) out.push("amount");
  if (d.round === "Undisclosed round") out.push("round");
  if (!d.lead) out.push("lead");
  if (!d.what) out.push("what");
  return out;
}

/** One search result as the model saw it. */
/** A date written in a link ("/2021/10/27/", "-2021-10-27"), or null. Prompt 19.1: old stories must not feed a new round. */
export function urlDate(url: string): string | null {
  const u = url.match(/[/_-](20\d{2})[/_-](\d{2})[/_-](\d{2})(?=[/_.-]|$)/);
  return u ? `${u[1]}-${u[2]}-${u[3]}` : null;
}

/** True when a dated link is over 60 days before the round or 45 days after it. Undated links pass. */
export function staleUrl(url: string, roundDate: string | Date | undefined): boolean {
  const d = urlDate(url);
  if (!d || !roundDate) return false;
  const r = typeof roundDate === "string" ? Date.parse(roundDate) : roundDate.getTime();
  const days = (Date.parse(d) - r) / 86_400_000;
  return days < -60 || days > 45;
}

export interface FillResult {
  url: string;
  title: string;
  content: string;
}

/** What the model read from the search results for one round. */
export interface FillAnswer {
  /** The company's name, when the headline only described it; else empty */
  company: string;
  /** The exact words in a result that name the company with an investor */
  companyQuote: string;
  what: string;
  amount: number | null;
  currency: Currency;
  /** The exact words in a result that state the amount */
  amountQuote: string;
  round: string;
  lead: string | null;
}

const OUTLETS: [RegExp, string][] = [
  [/economictimes|indiatimes/, "ET"],
  [/livemint/, "Mint"],
  [/vccircle/, "VCCircle"],
  [/entrackr/, "Entrackr"],
  [/inc42/, "Inc42"],
  [/yourstory/, "YourStory"],
  [/thehindubusinessline/, "BusinessLine"],
  [/thehindu\./, "The Hindu"],
  [/moneycontrol/, "Moneycontrol"],
  [/business-standard/, "Business Standard"],
  [/financialexpress/, "Financial Express"],
  [/dealstreetasia/, "DealStreetAsia"],
  [/techcrunch/, "TechCrunch"],
  [/businesstoday/, "Business Today"],
];

/** A short outlet name from a web address: "https://www.vccircle.com/x" → "VCCircle". */
export function outletFromUrl(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "Web";
  }
  const known = OUTLETS.find(([re]) => re.test(host));
  if (known) return known[1];
  const label = host.split(".")[0] ?? "";
  return label ? label.charAt(0).toUpperCase() + label.slice(1, 40) : "Web";
}

/** Lower case, rupee signs as "rs", no commas, single spaces: so a quote matches however the page wrote it. */
export const normFill = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/₹|\brs\.?|\binr\b/g, " rs ")
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(/[^\p{L}\p{N}$%.' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Does this text name the company? Its distinctive name, as a whole word ("TASE Global" → "tase"). */
export function namesCompany(text: string, company: string): boolean {
  const core = normFill(company.replace(/\.(ai|com|in|io|co)\b/gi, " ").replace(SUFFIX_WORDS, " "));
  const name = core || normFill(company);
  if (!name) return false;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u").test(normFill(text));
}
const SUFFIX_WORDS = /\b(private|pvt|limited|ltd|llp|inc|technologies|technology|labs|solutions|ventures)\b\.?/gi;

/** The numbers written in a quote ("Rs 300 crore ($31.9 million)" → [300, 31.9]). */
const numbersIn = (s: string) => [...normFill(s).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

/**
 * The fields a search may fill, checked against the results (SPEC §15.16). Never overwrites a value the round has.
 * - amount: the quote must appear word for word in a result that names the company and one of the round's investors
 *   (or the lead the search found), state the number given, and use the currency given;
 * - round and lead: the result text must name them; what: kept when given (at most 8 words);
 * - sources: results that name the company, added after the existing ones (up to 6).
 */
export function fillPatch(
  d: Pick<DealRowData, "company" | "amountUsdM" | "round" | "lead" | "what" | "investors" | "sources">,
  a: FillAnswer,
  allResults: FillResult[],
  roundDate?: string,
): { patch: Partial<DealRowData>; filled: FillField[] } {
  const results = allResults.filter((r) => !staleUrl(r.url, roundDate));
  const patch: Partial<DealRowData> = {};
  const filled: FillField[] = [];
  const investorsOf = (extra: string[] = []) => [...d.investors, d.lead ?? "", ...extra].map((n) => normFill(n)).filter((n) => n.length >= 3);

  // A described-only company gets its name when a result's own words name it together with one of the investors.
  let name = d.company;
  if (unnamedCompany(d.company)) {
    const c = a.company.trim();
    const q = normFill(a.companyQuote);
    const inv = investorsOf();
    // The quote, the full name and an investor all on one page (the quote may use a short form: "EuroKids operator Lighthouse").
    const backed = results.some((r) => {
      const raw = `${r.title} ${r.content}`;
      const t = normFill(raw);
      return !!q && t.includes(q) && namesCompany(raw, c) && inv.some((n) => t.includes(n));
    });
    if (c && c.length <= 80 && !unnamedCompany(c) && backed) {
      name = c.replace(/\s+(private|pvt\.?)\s+(limited|ltd\.?)$/i, "").trim();
      patch.company = name;
      patch.key = fundingKey(name);
      filled.push("company");
    }
  }

  const about = results.filter((r) => namesCompany(`${r.title} ${r.content}`, name));
  const texts = about.map((r) => normFill(`${r.title} ${r.content}`));
  const inAny = (s: string) => !!s.trim() && texts.some((t) => t.includes(normFill(s)));

  if (!d.lead && a.lead && a.lead.trim().length <= 80 && inAny(a.lead)) {
    patch.lead = a.lead.trim();
    filled.push("lead");
  }
  const names = investorsOf([patch.lead ?? ""]);
  if (d.amountUsdM == null && a.amount != null && a.currency !== "NONE" && a.amountQuote.trim()) {
    const q = normFill(a.amountQuote);
    const unitOk = a.currency === "INR_CR" ? /\b(crore|cr)\b/.test(q) : a.currency === "USD" ? /\$|\b(usd|dollars?)\b/.test(q) && /\b(million|mn|m|billion|bn)\b/.test(q) : /€|\beur|euros?\b/.test(q);
    const numOk = numbersIn(a.amountQuote).some((n) => Math.abs(n - (a.amount ?? NaN)) < 0.051);
    const backed = texts.some((t) => t.includes(q) && (!names.length || names.some((n) => t.includes(n))));
    const usd = toUsdM(a.amount, a.currency);
    if (unitOk && numOk && backed && usd != null) {
      patch.amountUsdM = usd;
      filled.push("amount");
    }
  }
  if (d.round === "Undisclosed round") {
    const raw = cleanRound(a.round);
    const r = raw.charAt(0).toUpperCase() + raw.slice(1); // sentence case: "growth equity" → "Growth equity"
    if (r !== "Undisclosed round" && inAny(r)) {
      patch.round = r;
      patch.stage = stageFor(r);
      filled.push("round");
    }
  }
  // A described-only company's "what" was only the description: replace it once the name is found.
  if (!d.what || (filled.includes("company") && normFill(d.what) !== "" && normFill(d.company).includes(normFill(d.what)))) {
    const w = a.what.trim().split(/\s+/).filter(Boolean).slice(0, 8).join(" ").slice(0, 120);
    if (w) {
      patch.what = w;
      filled.push("what");
    }
  }
  if (filled.length) {
    const sources = [...d.sources];
    for (const r of about) {
      if (sources.length >= 6) break;
      const outlet = outletFromUrl(r.url);
      // One link per outlet: the round may already carry that outlet's story from the news read.
      if (!sources.some((s) => s.url === r.url || s.outlet === outlet)) sources.push({ outlet, url: r.url, title: r.title.slice(0, 200) });
    }
    if (sources.length !== d.sources.length) patch.sources = sources;
  }
  return { patch, filled };
}

/** Another outlet's monthly total from its report headline: "Indian startup funding nosedives 47.5% to $678 Mn in October". */
export function parseBenchmark(title: string, month: string): { totalUsdM: number; changePct: number | null } | null {
  if (!new RegExp(`\\b${monthName(month)}\\b`, "i").test(title)) return null;
  const amt = /\$\s?(\d+(?:\.\d+)?)\s?(bn|billion|b|mn|million|m)\b/i.exec(title);
  if (!amt) return null;
  const totalUsdM = Number(amt[1]) * (/^b/i.test(amt[2]) ? 1000 : 1);
  const pct = /(\d+(?:\.\d+)?)\s?%/.exec(title);
  const down = /\b(drop|dips?|falls?|fell|declin|nosedive|slump|plunge|down|slide|slips?|plummet)/i.test(title);
  return { totalUsdM, changePct: pct ? Number(pct[1]) * (down ? -1 : 1) : null };
}

// ─── WhatsApp ───

/** The rounds to know as WhatsApp lines: the company, its key facts and why it matters. */
export function pickLines(picks: RoundPick[] | undefined, max: number): string[] {
  const ps = (picks ?? []).slice(0, max);
  if (!ps.length) return [];
  return ["", ps.length === 1 ? "*Round to know*" : "*Rounds to know*", ...ps.map((p) => `🔎 *${p.company}*${p.facts.length ? ` (${p.facts.map((f) => `${f.label}: ${f.value}`).join(", ")})` : ""}: ${plain(p.why)}`)];
}

const pctText = (p: number | null) => (p == null ? "" : `${p > 0 ? "+" : "−"}${Math.abs(p)}%`);

export function monthWhatsapp(label: string, c: FundingColumn, s: PeriodStats, prevTotal: number | null, link: string | null): string {
  const ch = change(s.total, prevTotal);
  const lines = [
    `📊 *Funding in ${label}*`,
    "",
    `*${plain(c.headline)}*`,
    plain(c.standfirst),
    "",
    `💰 ${money(s.total)} across ${s.count} equity rounds${ch == null ? "" : ` (${pctText(ch)} on last month)`}`,
    `📈 Median round ${money(s.median)} · growth stage ${money(s.growth.amount)}`,
    ...pickLines(c.picks, 3),
    "",
    "*Where the money went*",
    ...s.sectors.filter((x) => x.amount > 0).slice(0, 5).map((x, i) => `${i + 1}. ${x.name}: ${money(x.amount)} (${x.count} deals)`),
    "",
    "*What it means for us*",
    ...c.takeaways.map((t) => `• ${plain(t)}`),
  ];
  if (link) lines.push("", `🔗 ${link}`);
  return lines.join("\n");
}

export function weekWhatsapp(label: string, n: FundingWeekNote, s: PeriodStats, top: FundingDealItem[], ours: FundingDealItem[], link: string | null): string {
  const lines = [
    `🗞️ *Funding this week* (${label})`,
    "",
    `*${plain(n.headline)}*`,
    plain(n.body[0] ?? ""),
    "",
    `💰 ${money(s.total)} across ${s.count} equity rounds`,
    ...pickLines(n.picks, 2),
    "",
    "*Biggest rounds*",
    ...top.map((d) => `• ${d.company}: ${money(d.amountUsdM)}, ${d.round}${d.lead ? `, led by ${d.lead}` : ""}`),
  ];
  if (ours.length) lines.push("", "*Companies we have seen*", ...ours.map((d) => `• ${d.company} (${d.ours}): ${money(d.amountUsdM)}`));
  if (n.highlights.length) lines.push("", ...n.highlights.map((h) => `👉 ${plain(h)}`));
  if (link) lines.push("", `🔗 ${link}`);
  return lines.join("\n");
}
