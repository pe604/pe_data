// Letters v3 (SPEC §15.16.3, part B): the pure parts. Code writes every number: the writer returns placeholders that
// fillNote() resolves from one FIGURES map. Also the link candidates, the previous round, our own history with a
// company, who wrote cheques and the signals. No React, no Prisma.
import { change, fundingKey, money, periodStats, sameCompany, type FundingDealItem, type PeriodStats } from "./funding";
import { asCard, factKey, fmtAmount, fmtFact, type CardFact, type DealCard } from "./fundingBrief";
import { identicalAmounts } from "./fundingChecks";

// ─── The FIGURES map ───

export type Figures = Record<string, string>;
const pctText = (n: number) => `${Math.round(n)}%`;
/** A change as words the prose can carry: "up 12%", "down 3%", "flat". */
const upDown = (n: number | null) => (n == null ? "–" : Math.round(n) === 0 ? "flat" : `${n > 0 ? "up" : "down"} ${Math.abs(Math.round(n))}%`);
/** Against an average: "30% above", "12% below", "level with". */
const aboveBelow = (n: number | null) => (n == null ? "–" : Math.round(n) === 0 ? "level with" : `${Math.abs(Math.round(n))}% ${n > 0 ? "above" : "below"}`);

/** A period's tape for the trend baseline: oldest first, this period last. */
export interface TrendPoint {
  label: string;
  total: number;
  count: number;
  /** Rounds of $10M or more */
  bigTotal: number;
  bigCount: number;
}

export interface FigureInput {
  india: PeriodStats;
  indiaDeals: FundingDealItem[];
  prev: PeriodStats | null;
  /** Oldest first, this period last (12 weeks, or the months on record) */
  trend: TrendPoint[];
  us: PeriodStats | null;
  usDeals: FundingDealItem[];
  formD: { count: number; total: number };
  /** Short ids the writer sees ("D12") for every deal it may name, both regions and earlier rounds */
  ids: Map<string, FundingDealItem>;
}

/** Equity rounds of $10M or more. */
export const big = (d: FundingDealItem) => d.kind === "EQUITY" && !d.hidden && (d.amountUsdM ?? 0) >= 10;

/**
 * Every figure a letter may state, by placeholder name (without braces). Money as $66.7M, shares as 32%, changes
 * signed. Built once per letter and stored with it, so the words and the numbers never drift apart.
 */
export function buildFigures(f: FigureInput): Figures {
  const out: Figures = {};
  const s = f.india;
  out["in.total"] = money(s.total);
  out["in.count"] = String(s.count);
  out["in.median"] = money(s.median);
  out["in.disclosed"] = String(s.disclosed);
  out["in.growth"] = money(s.growth.amount);
  out["in.growthShare"] = pctText(s.growth.share);
  if (f.prev) {
    out["in.prevTotal"] = money(f.prev.total);
    out["in.prevCount"] = String(f.prev.count);
    out["in.change"] = upDown(change(s.total, f.prev.total));
  }
  const before = f.trend.slice(0, -1).slice(-4);
  const window = f.trend.slice(-12);
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  const put = (prefix: string, now: number, series: number[], last4: number[]) => {
    const a4 = avg(last4);
    if (a4 != null) {
      out[`${prefix}.avg4`] = money(a4);
      out[`${prefix}.vsAvg4`] = aboveBelow(change(now, a4));
    }
    if (series.length) {
      out[`${prefix}.lo12`] = money(Math.min(...series));
      out[`${prefix}.hi12`] = money(Math.max(...series));
      out[`${prefix}.weeks`] = String(series.length);
    }
  };
  put("in", s.total, window.map((t) => t.total), before.map((t) => t.total));
  const bigNow = f.indiaDeals.filter(big);
  const bigTotal = Math.round(bigNow.reduce((t, d) => t + (d.amountUsdM ?? 0), 0) * 10) / 10;
  out["in.big.total"] = money(bigTotal);
  out["in.big.count"] = String(bigNow.length);
  put("in.big", bigTotal, window.map((t) => t.bigTotal), before.map((t) => t.bigTotal));
  for (const x of s.sectors) {
    // An undisclosed amount is never "$0" (Prompt 19.1).
    out[`sector:${x.name}.amount`] = x.amount > 0 ? money(x.amount) : "an undisclosed amount";
    out[`sector:${x.name}.share`] = pctText(x.share);
    out[`sector:${x.name}.count`] = String(x.count);
  }
  if (f.us) {
    const u = f.us;
    out["us.total"] = money(u.total);
    out["us.count"] = String(u.count);
    out["us.median"] = money(u.median);
    if (u.largest?.amountUsdM != null && u.total) {
      out["us.top"] = money(u.largest.amountUsdM);
      out["us.topShare"] = pctText((u.largest.amountUsdM / u.total) * 100);
      out["us.exTop"] = money(Math.round((u.total - u.largest.amountUsdM) * 10) / 10);
    }
    for (const x of u.sectors) {
      out[`ussector:${x.name}.amount`] = x.amount > 0 ? money(x.amount) : "an undisclosed amount";
      out[`ussector:${x.name}.share`] = pctText(x.share);
      out[`ussector:${x.name}.count`] = String(x.count);
    }
  }
  out["formd.count"] = String(f.formD.count);
  out["formd.total"] = money(f.formD.total);
  for (const [id, d] of f.ids) {
    if (d.amountUsdM != null) out[`deal:${id}.amount`] = money(d.amountUsdM);
    // Card figures go in formatted by code ("Rs 44 Cr, FY26"), never as the article's sentence (Prompt 19.1).
    const c = asCard(d.brief);
    for (const [k, f] of Object.entries(c?.facts ?? {})) if (f) out[`card:${id}.${factKey(k, f)}`] = fmtFact(f);
    if (c?.what) out[`card:${id}.what`] = c.what;
    const g = c?.facts?.revenue?.growthPct;
    if (g != null) out[`card:${id}.growth`] = `${Math.round(Math.abs(g))}%`;
  }
  return out;
}

// ─── Placeholders ───

const PLACEHOLDER = /\{([a-z]+(?::[^{}.]+)?\.[A-Za-z0-9.]+|[a-z]+\.[A-Za-z0-9.]+)\}/g;
/** Money, a percentage or a crore figure the writer typed itself instead of a placeholder. */
const STRAY = /[$₹€]\s?\d|\bUS\$|\b(?:Rs|INR)\.?\s?\d|\d[\d,.]*\s?(?:%|per ?cent\b|bn\b|billion\b|million\b|mn\b|crore\b|cr\b|lakh\b|M\b)/i;

/** A text with its placeholders filled, and what could not be (unknown placeholders, typed figures). */
export function fillText(template: string, figs: Figures): { text: string; missing: string[]; stray: boolean } {
  const missing: string[] = [];
  const text = template.replace(PLACEHOLDER, (m, name: string) => {
    const v = figs[name];
    if (v == null) missing.push(m);
    return v ?? m;
  });
  const bare = template.replace(PLACEHOLDER, "");
  // A stray "{" left after filling is a placeholder the pattern didn't recognise.
  if (/\{[^}]*\}/.test(bare)) missing.push(...(bare.match(/\{[^}]*\}/g) ?? []));
  return { text, missing, stray: STRAY.test(bare) };
}

const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z[{“"'(])/).filter((x) => x.trim());

/** Problems in one text, sentence by sentence, as the writer will be told on the retry. */
export function textProblems(template: string, figs: Figures): string[] {
  const out: string[] = [];
  for (const s of sentences(template)) {
    const f = fillText(s, figs);
    if (f.missing.length) out.push(`"${s.slice(0, 120)}": unknown placeholder ${f.missing.join(", ")}`);
    else if (f.stray) out.push(`"${s.slice(0, 120)}": a figure typed instead of a placeholder`);
  }
  return out;
}

/** Fills a text; sentences that still fail are dropped and returned (the second, final pass). */
export function fillOrDrop(template: string, figs: Figures): { text: string; dropped: string[] } {
  const keep: string[] = [];
  const dropped: string[] = [];
  for (const s of sentences(template)) {
    const f = fillText(s, figs);
    if (f.missing.length || f.stray) dropped.push(s.slice(0, 160));
    else keep.push(f.text);
  }
  return { text: keep.join(" "), dropped };
}

/** Keys that hold ids or tags, never prose: not filled, not checked. */
const NOT_PROSE = new Set(["id", "ids", "relevance", "key", "companies", "indiaEcho", "earlier", "kind", "label"]);
/** Applies `f` to every prose string in a value (ids and tags left alone), so a whole note is checked and filled field by field. */
export function mapStrings<T>(v: T, f: (s: string, path: string) => string, path = ""): T {
  if (typeof v === "string") return f(v, path) as T;
  if (Array.isArray(v)) return v.map((x, i) => mapStrings(x, f, `${path}[${i}]`)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, NOT_PROSE.has(k) ? x : mapStrings(x, f, path ? `${path}.${k}` : k)])) as T;
  return v;
}

// ─── Link candidates ───

export interface Candidate {
  id: string;
  date: string;
  company: string;
  amount: string;
  round: string;
  what: string;
  why: string;
}
const DAY = 86_400_000;
const ago = (from: string, days: number) => new Date(Date.parse(from + "T00:00:00Z") - days * DAY).toISOString().slice(0, 10);

/**
 * Earlier rounds that may change how this period reads (SPEC §15.16.3, B2): the same company's earlier rounds, the
 * same lead, the same sub-sector, from the 6 months before the period. At most 8, in that order, biggest first.
 */
export function linkCandidates(now: FundingDealItem[], pool: FundingDealItem[], periodStart: string, idOf: (d: FundingDealItem) => string, max = 8): Candidate[] {
  const since = ago(periodStart, 183);
  const earlier = pool.filter((d) => d.date < periodStart && d.date >= since && !d.hidden && !now.some((n) => n.id === d.id));
  const subs = new Set(now.flatMap((d) => (d.subSector && !/^Other in /.test(d.subSector) ? [d.subSector] : [])));
  const leads = new Set(now.flatMap((d) => (d.lead ? [d.lead.toLowerCase()] : [])));
  const score = (d: FundingDealItem): [number, string] | null => {
    if (now.some((n) => sameCompany(fundingKey(n.company), fundingKey(d.company), n.company, d.company))) return [0, "same company, earlier round"];
    if (d.lead && leads.has(d.lead.toLowerCase())) return [1, `same lead (${d.lead})`];
    if (d.subSector && subs.has(d.subSector)) return [2, `same sub-sector (${d.subSector})`];
    return null;
  };
  return earlier
    .flatMap((d) => {
      const s = score(d);
      return s ? [{ d, rank: s[0], why: s[1] }] : [];
    })
    .sort((a, b) => a.rank - b.rank || (b.d.amountUsdM ?? 0) - (a.d.amountUsdM ?? 0))
    .slice(0, max)
    .map(({ d, why }) => ({ id: idOf(d), date: d.date, company: d.company, amount: money(d.amountUsdM), round: d.kind === "EQUITY" ? d.round : d.kind === "ACQUISITION" ? `acquisition${d.lead ? ` by ${d.lead}` : ""}` : "debt", what: d.what ?? "", why }));
}

// ─── The previous round, always shown (B2a) ───

export interface PreviousRound {
  text: string;
  source: "tape" | "articles" | "none";
}
/**
 * The company's last round before this one: our own tape first (same company, earlier date, equity), then what the
 * articles said (the card's previousRound), else "none on record". Estimates keep their own wording ("est.").
 */
export function previousRound(d: FundingDealItem, tape: FundingDealItem[]): PreviousRound {
  const earlier = tape
    .filter((x) => x.id !== d.id && x.kind === "EQUITY" && x.date < d.date && sameCompany(fundingKey(x.company), fundingKey(d.company), x.company, d.company))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (earlier)
    return { text: lastRoundLine({ round: earlier.round === "Undisclosed round" ? undefined : earlier.round, date: monthYear(earlier.date), amount: earlier.amountUsdM != null ? money(earlier.amountUsdM) : undefined, lead: earlier.lead ?? undefined }), source: "tape" };
  const p = asCard(d.brief)?.previousRound;
  // Only parts (Prompt 19.1): an older card's free text is not pasted in.
  if (p && (p.round || p.amountF || p.date))
    return { text: lastRoundLine({ round: p.round, date: p.date, amount: p.amountF ? fmtAmount(p.amountF) : undefined, lead: p.lead, valuation: p.valuationF }), source: "articles" };
  return { text: "none on record", source: "none" };
}
/**
 * The last-round line, every number labelled (Prompt 19.1): "<Round>, <Mon YYYY>: <amount>[, led by <lead>]
 * [, <valuation> post (<source>)]". A missing round or date is said, never left blank.
 */
export function lastRoundLine(p: { round?: string; date?: string; amount?: string; lead?: string; valuation?: CardFact }): string {
  const head = `${p.round || "Earlier round"}, ${p.date || "date not stated"}`;
  const val = p.valuation ? `${p.valuation.estimate ? "~" : ""}${fmtAmount(p.valuation)} ${/pre/i.test(p.valuation.basis ?? "") ? "pre" : "post"}${p.valuation.source ? ` (${p.valuation.source}${p.valuation.estimate ? " est." : ""})` : p.valuation.estimate ? " (est.)" : ""}` : null;
  const line = (lead?: string) => `${head}: ${[p.amount ?? "amount not stated", lead ? `led by ${lead}` : null, val].filter(Boolean).join(", ")}`;
  // Fits two card lines without the PDF squeezing it (Prompt 19.1): the first lead only, then no lead, then a word cut.
  const first = p.lead?.split(/,| and | & /)[0]?.trim();
  for (const s of [line(p.lead), line(first), line()]) if (s.length <= LAST_MAX) return s;
  const s = line();
  return `${s.slice(0, s.lastIndexOf(" ", LAST_MAX - 1))}…`;
}
export const LAST_MAX = 60;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const dayMonthYear = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export const PRICE_MAX = 70;
/**
 * The price line on a round-to-know card (Prompt 19.1): at most two facts and 70 characters, built by code from the
 * card's figures. Valuation when known (with revenue, or else profit, beside it); otherwise revenue with growth and
 * period; otherwise profit or loss. "Rev Rs 180 Cr FY26, +47%; val ~Rs 640 Cr (Example Daily est.)"
 */
export function priceLine(d: FundingDealItem): string {
  const f = asCard(d.brief)?.facts ?? {};
  const per = (x: CardFact) => (x.period ? ` ${x.period}` : "");
  const rev = f.revenue ? `Rev ${fmtAmount(f.revenue)}${per(f.revenue)}${f.revenue.growthPct != null ? `, ${f.revenue.growthPct >= 0 ? "+" : "−"}${Math.round(Math.abs(f.revenue.growthPct))}%` : ""}` : null;
  const pl = f.profit ? `${f.profit.loss ? "Loss" : "Profit"} ${fmtAmount(f.profit)}${per(f.profit)}` : null;
  const val = f.valuation
    ? `val ${f.valuation.estimate ? "~" : ""}${fmtAmount(f.valuation)}${f.valuation.estimate ? ` (${f.valuation.source ? `${f.valuation.source} ` : ""}est.)` : /pre/i.test(f.valuation.basis ?? "") ? " pre" : " post"}`
    : null;
  const parts = (val ? [rev ?? pl, val] : [rev, pl]).filter((x): x is string => !!x);
  if (!parts.length) return d.kind === "ACQUISITION" ? "Price not disclosed" : "Valuation not disclosed";
  let line = parts.join("; ");
  if (line.length > PRICE_MAX && parts.length > 1) line = parts[parts.length - 1] as string;
  return line.length > PRICE_MAX ? `${line.slice(0, PRICE_MAX - 1)}…` : line;
}

// ─── Our own history with a company (B2a, team version only) ───

export interface OurCompany {
  name: string;
  status: "PIPELINE" | "REJECTED" | "INVESTED" | "LISTED";
  /** The stage label at rejection, or now */
  stage: string | null;
  dateReceived: string | null;
  exitAt: string | null;
  rejectReason: string | null;
}
const HONORIFIC = "(?:sir|ma'?am|mam|madam|bhai|ji|team)";
/**
 * A recorded rejection reason without people's names: "Sir said too early for us" → "too early for us". Removes a
 * leading "<name or honorific> said/felt/thinks (that)", and any team member's name left in it.
 */
export function cleanReason(reason: string, people: string[]): string {
  let r = reason.replace(/\s+/g, " ").trim();
  const names = people.flatMap((p) => p.split(/\s+/)).filter((w) => w.length >= 3).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const who = `(?:${[HONORIFIC, ...names].join("|")})`;
  r = r.replace(new RegExp(`^(?:${who}\\s+)+(?:said|says|felt|feels|thinks|thought|mentioned|noted|believes)\\s+(?:that\\s+)?`, "i"), "");
  r = r.replace(new RegExp(`\\b(?:as\\s+)?${who}\\s+(?:said|says|felt|feels|thinks|thought|mentioned)\\b,?\\s*`, "gi"), "");
  if (names.length) r = r.replace(new RegExp(`\\b(?:${names.join("|")})\\b('s)?`, "gi"), "").replace(/\s{2,}/g, " ");
  r = r.replace(/^[\s,:;-]+|[\s,;-]+$/g, "");
  return r ? r.charAt(0).toLowerCase() + r.slice(1) : r;
}

export interface History {
  dealId: string;
  status: OurCompany["status"];
  line: string;
}
/** One line for every round this period whose company is in our deal list. */
export function ourHistory(deals: FundingDealItem[], ours: OurCompany[], people: string[]): History[] {
  const out: History[] = [];
  for (const d of deals) {
    const o = ours.find((c) => sameCompany(fundingKey(c.name), fundingKey(d.company), c.name, d.company));
    if (!o) continue;
    const reason = o.rejectReason ? cleanReason(o.rejectReason, people) : "";
    const line =
      o.status === "REJECTED"
        ? `We rejected it${o.exitAt ? ` on ${dayMonthYear(o.exitAt)}` : ""}${o.stage ? ` at ${o.stage.toLowerCase()}` : ""}${reason ? `: ${reason}` : "."}`
        : o.status === "PIPELINE"
          ? `In our pipeline${o.dateReceived ? ` since ${dayMonthYear(o.dateReceived)}` : ""}${o.stage ? `, at ${o.stage.toLowerCase()}` : ""}.`
          : o.status === "INVESTED"
            ? "In our portfolio."
            : "Was in our pipeline, now listed.";
    out.push({ dealId: d.id, status: o.status, line });
  }
  return out;
}

// ─── Built by code, no AI ───

const invKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const capitals = (s: string) => (s.match(/[A-Z]/g) ?? []).length;
export interface Cheque {
  name: string;
  /** Rounds they were in (ids) */
  rounds: string[];
  /** "2 rounds" or "led" */
  role: "rounds" | "led";
}
/**
 * Who wrote cheques: investors in two or more of the period's India equity rounds (names normalised: "360 One Asset"
 * is "360 ONE Asset"), then the leads of the three largest rounds. At most `max`.
 */
export function chequeWriters(deals: FundingDealItem[], max = 5): Cheque[] {
  const eq = deals.filter((d) => d.kind === "EQUITY" && !d.hidden);
  const by = new Map<string, { names: Map<string, number>; rounds: Set<string> }>();
  for (const d of eq)
    for (const n of new Set([d.lead ?? "", ...d.investors].map((x) => x.trim()).filter(Boolean))) {
      const k = invKey(n);
      if (k.length < 3) continue;
      const e = by.get(k) ?? { names: new Map<string, number>(), rounds: new Set<string>() };
      e.names.set(n, (e.names.get(n) ?? 0) + 1);
      e.rounds.add(d.id);
      by.set(k, e);
    }
  const display = (names: Map<string, number>) => [...names.entries()].sort((a, b) => b[1] - a[1] || capitals(b[0]) - capitals(a[0]))[0]?.[0] ?? "";
  const multi: Cheque[] = [...by.values()].filter((e) => e.rounds.size >= 2).map((e) => ({ name: display(e.names), rounds: [...e.rounds], role: "rounds" as const }));
  multi.sort((a, b) => b.rounds.length - a.rounds.length || a.name.localeCompare(b.name));
  const out = [...multi];
  const largest = [...eq].filter((d) => d.amountUsdM != null && d.lead).sort((a, b) => (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0)).slice(0, 3);
  for (const d of largest) {
    const lead = d.lead as string; // filtered above
    if (out.some((c) => invKey(c.name) === invKey(lead))) continue;
    out.push({ name: lead, rounds: [d.id], role: "led" });
  }
  return out.slice(0, max);
}

export type SignalKind = "extension" | "convertible" | "secondary" | "insider" | "debt" | "identical";
export interface Signal {
  key: string;
  kind: SignalKind;
  label: string;
  /** Deals it is about (ids) */
  deals: string[];
  /** What code found, for the writer and the page when the writer writes nothing */
  fact: string;
}
export const SIGNAL_TAGS: Record<SignalKind, string> = { extension: "Extension", convertible: "No price yet", secondary: "Secondary", insider: "Insider-led", debt: "Debt over equity", identical: "Check" };

/**
 * The signals code finds in a period's rounds (SPEC §15.16.3): extension rounds, convertibles ahead of a priced round,
 * rounds with a secondary part, insider-led rounds, sectors where debt beat equity, identical amounts.
 */
export function findSignals(deals: FundingDealItem[], cardOf: (d: FundingDealItem) => DealCard | null = (d) => asCard(d.brief)): Signal[] {
  const eq = deals.filter((d) => d.kind === "EQUITY" && !d.hidden);
  const out: Signal[] = [];
  const ext = eq.filter((d) => /\b(series\s+[a-h][1-9]|[a-h][1-9]\b|extension|bridge)\b/i.test(d.round));
  if (ext.length) out.push({ key: "extension", kind: "extension", label: SIGNAL_TAGS.extension, deals: ext.map((d) => d.id), fact: ext.map((d) => `${d.company}: ${d.round}${d.amountUsdM != null ? `, ${money(d.amountUsdM)}` : ""}`).join("; ") });
  const conv = eq.filter((d) => cardOf(d)?.instrument === "convertible");
  if (conv.length) out.push({ key: "convertible", kind: "convertible", label: SIGNAL_TAGS.convertible, deals: conv.map((d) => d.id), fact: conv.map((d) => `${d.company}: a convertible${cardOf(d)?.previousRound?.valuationF ? `; last priced round ${fmtFact(cardOf(d)?.previousRound?.valuationF as CardFact)}` : ""}`).join("; ") });
  const sec = eq.filter((d) => !!cardOf(d)?.facts?.secondary || d.brief?.money === "mixed");
  if (sec.length) out.push({ key: "secondary", kind: "secondary", label: SIGNAL_TAGS.secondary, deals: sec.map((d) => d.id), fact: sec.map((d) => `${d.company}: part of the round was existing shares sold`).join("; ") });
  const ins = eq.filter((d) => cardOf(d)?.leadIsNew === false);
  if (ins.length) out.push({ key: "insider", kind: "insider", label: SIGNAL_TAGS.insider, deals: ins.map((d) => d.id), fact: ins.map((d) => `${d.company}: led by an existing investor${d.lead ? ` (${d.lead})` : ""}`).join("; ") });
  const sectors = [...new Set(deals.filter((d) => !d.hidden).map((d) => d.sector))];
  for (const s of sectors) {
    const sumOf = (k: string) => deals.filter((d) => !d.hidden && d.sector === s && d.kind === k).reduce((t, d) => t + (d.amountUsdM ?? 0), 0);
    const debt = sumOf("DEBT"), equity = sumOf("EQUITY");
    if (debt > 0 && debt > equity) {
      const ids = deals.filter((d) => !d.hidden && d.sector === s && (d.kind === "DEBT" || d.kind === "EQUITY")).map((d) => d.id);
      out.push({ key: `debt:${s}`, kind: "debt", label: SIGNAL_TAGS.debt, deals: ids, fact: `${s}: ${money(Math.round(debt * 10) / 10)} of debt against ${money(Math.round(equity * 10) / 10)} of equity` });
    }
  }
  for (const c of identicalAmounts(eq)) {
    const ids = eq.filter((d) => d.amountUsdM === c.amount).map((d) => d.id);
    out.push({ key: `identical:${c.amount}`, kind: "identical", label: SIGNAL_TAGS.identical, deals: ids, fact: `${c.companies.join(" and ")} both show ${money(c.amount)}: confirm` });
  }
  return out;
}

/** Sectors folded into "Everything else": one round and under 2% of the money (code writes that block, no AI). */
/**
 * Sectors folded into "Everything else" (Prompt 19.1): a sector keeps its own section only with at least 5% of the
 * money and at least 2 rounds with a disclosed amount. (A folded sector whose round the writer picks for Rounds to
 * know gets its section back when the letter is put together.)
 */
export function foldedSectors(s: PeriodStats, deals: FundingDealItem[]): string[] {
  const disclosed = (name: string) => deals.filter((d) => d.sector === name && d.kind === "EQUITY" && !d.hidden && d.amountUsdM != null).length;
  return s.sectors.filter((x) => !(x.share >= 5 && disclosed(x.name) >= 2)).map((x) => x.name);
}

/** Short ids the writer sees ("D1", "D2" …), stable within one letter. */
export function idMap(deals: FundingDealItem[]): { idOf: (d: FundingDealItem) => string; byId: Map<string, FundingDealItem> } {
  const byId = new Map<string, FundingDealItem>();
  const of = new Map<string, string>();
  for (const d of deals) {
    if (of.has(d.id)) continue;
    const id = `D${of.size + 1}`;
    of.set(d.id, id);
    byId.set(id, d);
  }
  return { idOf: (d) => of.get(d.id) ?? "", byId };
}

/** Stats on a list, with periodStats' rules (visible equity only). Re-exported so the writer and views share it. */
export const statsOf = periodStats;
