// Numbers → Money flow (2026-12-11): one period's revenue flowing through each cost block to EBITDA, rebuilt from PE
// Desk's own lines through the company's map (moneyFlowMaps.ts) and checked against its EBITDA line every period.
// Other income, interest, depreciation and tax are never in it. Pure: no React, no Prisma. Behaviour follows the
// handoff prototype (reference/app.js flowData/flow, finance.js insights).

import { figure, periodsFor, type Grain, type StatementLine } from "./statements";
import { specRows, specValue, type PnlSpec, type PnlSpecRow } from "./pnlSpec";
import { headlineLines, type Headline } from "./headline";
import { applyOneSource, type OneSourcePlan } from "./oneSource";
import { isQuarterKey, quarterLabel, quarterRange } from "./quarters";
import { flowMapFor, normName, SEASONAL, STANDARD_MAP, type BusinessModel, type CostRole, type FlowMap, type FlowPartMap, type FlowSplitMap } from "./moneyFlowMaps";

export type Getter = (period: string) => number | null;

/**
 * Finds a name among the company's P&L rows (the team's layout) and then its lines: money lines first, those in a
 * P&L section first. "line:Label" skips the rows; "Parent › Label" is the row under that parent, else the line in that
 * section. "std:CODE" is the line with that standard code; "headline:revenue" / "headline:ebitda" the page's own.
 * "ind:PURCHASES" / "ind:STOCK_CHANGE" / "ind:DIRECT" are the rows "Purchases of stock-in-trade", "Changes in
 * inventories of finished goods, work-in-progress and stock-in-trade" (and its other wordings) and "Direct expenses",
 * found by name among the P&L's money lines that carry no standard code of their own (a line read as std COGS is that
 * line, never these).
 * Null when nothing has that name.
 */
/** The three month keys of a quarter key ("FY26-Q2" → 2025-07, 2025-08, 2025-09). */
function monthsOf(q: string): string[] {
  const [y, m] = quarterRange(q).start.split("-").map(Number);
  return [0, 1, 2].map((i) => {
    const k = (m ?? 1) - 1 + i;
    return `${(y ?? 0) + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
  });
}

/**
 * One basis per quarter (a map's monthsOverResults): a result note's quarter figure is rounded (₹45.6 Cr) while the
 * MIS months beside it are exact (₹45.61 Cr). Where a line's quarter came from a result note and the line has all
 * three months, the months stand. Returns the lines and the quarters where that happened.
 */
export function monthsOverResults(lines: readonly StatementLine[]): { lines: StatementLine[]; quarters: Set<string> } {
  const quarters = new Set<string>();
  const out = lines.map((l) => {
    if (l.kind !== "FLOW" || !l.sources) return l;
    const drop = Object.keys(l.values).filter((k) => isQuarterKey(k) && l.sources?.[k] === "RESULT" && monthsOf(k).every((m) => typeof l.values[m] === "number"));
    if (drop.length === 0) return l;
    const values = { ...l.values };
    const sources = { ...l.sources };
    for (const k of drop) {
      delete values[k];
      delete sources[k];
      quarters.add(k);
    }
    return { ...l, values, sources };
  });
  return { lines: out, quarters };
}

/** Finds a name (see makeResolver); monthsFor: the quarters read from the MIS months instead of a result note. */
export type Resolver = ((name: string) => Getter | null) & {
  monthsFor?: ReadonlySet<string>;
  /** "std:" / "ind:" / "line:" names: the source (MIS, RESULT, STATEMENT…) of the period's own saved figure; null when it is worked out or absent */
  ownSource?: (name: string, period: string) => string | null;
  /** The lines behind any name (a P&L row the team set: every line it adds up), for the data issue's wording */
  linesFor?: (name: string) => StatementLine[];
  /** Every line the resolver reads */
  all?: readonly StatementLine[];
};

/**
 * The expense rows the standard map nets into Materials, by their normalised name (normName) and, where brackets carry
 * the sign, their label as written. The stock change is matched only in its expense-side wording ("(Increase)/decrease",
 * "Decrease/(increase)", "Change in …"), where a positive figure is stock run down; "Increase/(decrease) in stock" is
 * the income-side sign and isn't matched.
 */
const IND_ROWS: Record<string, (n: string, label: string) => boolean> = {
  // "Purchases of stock-in-trade" (also misspelt "Purchsae"), or a line called just "Purchases"
  PURCHASES: (n) => (/^purch(ase|sae)/.test(n) && /stockintrade|tradedgoods|tradinggoods/.test(n)) || /^purchases?$/.test(n),
  STOCK_CHANGE: (n, label) =>
    /^changes?in(inventor|stock|finishedgoods)/.test(n) ||
    /^\s*\(\s*increase\s*\)\s*\/?\s*decrease\s+in\s+(inventor|stock|finished goods)/i.test(label) ||
    /^\s*decrease\s*\/?\s*\(\s*increase\s*\)\s+in\s+(inventor|stock|finished goods)/i.test(label),
  DIRECT: (n) => /^(less)?(other)?direct(expense|cost)s?$/.test(n),
};

export function makeResolver(source: readonly StatementLine[], spec: PnlSpec | null, headline?: Headline | null, opts?: { monthsOverResults?: boolean }): Resolver {
  const swapped = opts?.monthsOverResults ? monthsOverResults(source) : null;
  const lines = swapped ? swapped.lines : [...source];
  const swap = new Map(lines.map((l) => [l.id, l]));
  const rows = spec ? specRows(spec.rows) : [];
  const byRow = new Map<string, PnlSpecRow>(rows.map((r) => [r.id, r]));
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const parent = new Map<string, PnlSpecRow>();
  const link = (rs: readonly PnlSpecRow[], up: PnlSpecRow | null) => {
    for (const r of rs) {
      if (up) parent.set(r.id, up);
      link([...(r.children ?? []), ...(r.other ?? [])], r);
    }
  };
  if (spec) link(spec.rows, null);
  const under = (r: PnlSpecRow, a: string) => {
    for (let u = parent.get(r.id); u; u = parent.get(u.id)) if (normName(u.label) === a) return true;
    return false;
  };
  const money = rows.filter((r) => !r.ratio);
  const rank = (l: StatementLine) => (l.unit === "INR_CR" ? 0 : 4) + (normName(l.section) === "pandl" ? 0 : 2) + (l.kind === "RATIO" ? 8 : 0);
  const sorted = [...lines].sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder);
  const ofLine = (l: StatementLine | undefined): Getter | null => (l ? (p) => figure(l, p)?.value ?? null : null);
  // Lines sharing a label (an older MIS's section and the current one's): the first, in rank, with a figure.
  const ofLines = (ls: StatementLine[]): Getter | null => (ls.length ? (p) => ls.reduce<number | null>((v, l) => v ?? figure(l, p)?.value ?? null, null) : null);
  const ofRow = (r: PnlSpecRow | undefined): Getter | null => (r ? (p) => specValue(r.id, p, byRow, byLine)?.value ?? null : null);
  const indLines = (code: string) => {
    const is = IND_ROWS[code];
    return is ? sorted.filter((l) => !l.std && l.kind === "FLOW" && l.unit === "INR_CR" && normName(l.section) === "pandl" && is(normName(l.label), l.label)) : [];
  };
  const resolve: Resolver = (name) => {
    if (name.startsWith("std:")) return ofLine(lines.find((l) => l.std === name.slice(4) && l.kind !== "RATIO"));
    if (name.startsWith("ind:")) return ofLines(indLines(name.slice(4)));
    if (name === "headline:revenue") return ofLine(headline?.revenue && (swap.get(headline.revenue.id) ?? headline.revenue));
    if (name === "headline:ebitda") return ofLine(headline?.ebitda && (swap.get(headline.ebitda.id) ?? headline.ebitda));
    if (name.startsWith("line:")) {
      const k = normName(name.slice(5));
      return ofLines(sorted.filter((l) => normName(l.label) === k));
    }
    const q = name.split(" › ");
    if (q.length === 2) {
      const a = normName(q[0] ?? "");
      const k = normName(q[1] ?? "");
      return ofRow(money.find((r) => normName(r.label) === k && under(r, a))) ?? ofLines(sorted.filter((l) => normName(l.section) === a && normName(l.label) === k));
    }
    const k = normName(name);
    return ofRow(money.find((r) => normName(r.label) === k)) ?? ofLines(sorted.filter((l) => normName(l.label) === k));
  };
  if (swapped) resolve.monthsFor = swapped.quarters;
  const linesOf = (name: string): StatementLine[] => {
    if (name.startsWith("std:")) return lines.filter((l) => l.std === name.slice(4) && l.kind !== "RATIO").slice(0, 1);
    if (name.startsWith("ind:")) return indLines(name.slice(4));
    if (name.startsWith("line:")) return sorted.filter((l) => normName(l.label) === normName(name.slice(5)));
    return [];
  };
  const rowLines = (r: PnlSpecRow | undefined, seen: Set<string>): StatementLine[] => {
    if (!r || seen.has(r.id)) return [];
    seen.add(r.id);
    const own = r.line ? byLine.get(r.line) : undefined;
    return [...(own ? [own] : []), ...(r.sum ?? []).flatMap((x) => rowLines(byRow.get(x.id), seen))];
  };
  resolve.linesFor = (name) => {
    if (name === "headline:revenue" || name === "headline:ebitda") {
      const h = name === "headline:revenue" ? headline?.revenue : headline?.ebitda;
      return h ? [swap.get(h.id) ?? h] : [];
    }
    if (name.startsWith("std:") || name.startsWith("ind:") || name.startsWith("line:")) return linesOf(name);
    const q = name.split(" › ");
    if (q.length === 2) {
      const a = normName(q[0] ?? "");
      const k = normName(q[1] ?? "");
      const row = money.find((r) => normName(r.label) === k && under(r, a));
      return row ? rowLines(row, new Set()) : sorted.filter((l) => normName(l.section) === a && normName(l.label) === k);
    }
    const k = normName(name);
    const row = money.find((r) => normName(r.label) === k);
    return row ? rowLines(row, new Set()) : sorted.filter((l) => normName(l.label) === k);
  };
  resolve.all = lines;
  resolve.ownSource = (name, period) => {
    if (/^(std|ind|line):/.test(name)) {
      const l = linesOf(name).find((x) => figure(x, period) !== null);
      if (!l || figure(l, period)?.how) return null;
      return l.sources?.[period] ?? "SAVED";
    }
    // A plain name ("COGS", "Section › Label") may be a P&L row adding up several lines: it has one kind of source
    // only where every line with a figure is a saved one of the same kind.
    const ls = (resolve.linesFor?.(name) ?? []).filter((x) => figure(x, period) !== null);
    if (!ls.length || ls.some((x) => figure(x, period)?.how)) return null;
    const kinds = new Set(ls.map((x) => x.sources?.[period] ?? "SAVED"));
    return kinds.size === 1 ? ([...kinds][0] ?? null) : null;
  };
  return resolve;
}

export interface FlowPart {
  name: string;
  value: number;
  /** Worked out (a rest, a difference or a gap), not a line's own figure */
  worked: boolean;
}
export interface FlowStep {
  block: string;
  after: string;
  role: CostRole;
  parts: FlowPart[];
  total: number;
  /** What is left after this block */
  sub: number;
}
/**
 * The way to open revenue a reader sees first: by category where the period has that (2026-12-12, the team's choice for
 * consumer companies), else the map's first. Then the rest in the map's order, for the choice.
 */
export function splitChoices(f: Pick<Flow, "splits">): FlowSplit[] {
  const first = f.splits.find((x) => x.kind === "category") ?? f.splits[0];
  return first ? [first, ...f.splits.filter((x) => x !== first)] : [];
}
/** A way's name in the choice: "Revenue by channel" → "By channel". */
export const splitChoiceName = (label: string) => {
  const t = label.replace(/^revenue\s+/i, "").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : label;
};

export interface FlowSplit {
  kind: "category" | "line" | "mix";
  label: string;
  parts: { name: string; value: number }[];
}
/**
 * ok: the lines alone tie. worked: a worked-out line closes a small gap (amber). unchecked: the map says the period has
 * no EBITDA line to check against. issue: anything else (coral).
 */
export type TieStatus = "ok" | "worked" | "unchecked" | "issue";
export interface Tie {
  status: TieStatus;
  /** The EBITDA line's own figure, null when it has none for the period */
  reported: number | null;
  /** The flow's EBITDA less the EBITDA line's, before any gap worked out by the map */
  miss: number;
  /** How far the flow may miss for a tick */
  tolerance: number;
  /** A gap the map works out to EBITDA ("Stock change and other, worked out"), 0 without one */
  worked: number;
  workedName: string | null;
  /** Every source figure of the period is a whole crore, so a small miss is rounding */
  rounded: boolean;
  /** No reported EBITDA by design (the map's noEbitdaLine): EBITDA is the flow's own, and the headline may say so */
  byDesign: boolean;
  /** Why an unchecked period has nothing to check against */
  note: string | null;
  /** What the flow is checked against: the map's EBITDA label, or Numbers' Operating profit for a year read from one file */
  against: string;
}
export interface Flow {
  period: string;
  /** A year: the sum of its four quarters, or the year's own figures (where the quarters aren't all there) */
  basis: "period" | "quarters" | "year";
  revenue: number;
  /** The first way to open revenue that works for the period, in the map's order */
  split: FlowSplit | null;
  /** Every way to open revenue that works for the period, in the map's order (the page lets the reader choose) */
  splits: FlowSplit[];
  steps: FlowStep[];
  /** The flow's EBITDA (with any worked-out gap) */
  ebitda: number;
  tie: Tie;
  /** What the map could not find or fill this period (a data issue, never a blank page) */
  issues: string[];
  /** Context, not a problem ("FY24 isn't four quarters in PE Desk, …") */
  notes: string[];
  /** EBITDA on to PAT, where the period has a PAT line and its depreciation, interest or tax (2026-12-15) */
  below?: BelowFlow | null;
}

/** A figure between EBITDA and PAT: other income in, or a cost out */
export interface BelowItem {
  name: string;
  value: number;
  /** Worked out (what is left between the lines and the PAT line), not a line's own figure */
  worked: boolean;
}
export interface BelowFlow {
  /** Other income (and a worked-out gain), coming in after EBITDA */
  income: BelowItem[];
  /** Depreciation, finance cost, exceptional and other items, tax: going out */
  costs: BelowItem[];
  /** The PAT line's own figure */
  pat: number;
}
/** The closed box of the costs between EBITDA and PAT */
export const BELOW_NAME = "Depreciation, interest and tax";

/**
 * EBITDA on to PAT (2026-12-15): other income in; depreciation, finance cost and tax out, from the standard lines; what
 * the lines leave between the flow's EBITDA and the PAT line (exceptional items, a share of associates, a different
 * EBITDA basis) as one worked-out item, so the flow ends at the PAT line's own figure. An EBITDA line that already holds
 * other income (the lines miss PAT by just that) leaves other income out. Null without a PAT figure, or without any of
 * depreciation, finance cost and tax (no breakup to show).
 */
function belowEbitda(get: Resolver, at: (g: Getter) => number | null, ebitda: number, tol: number): { below: BelowFlow; note: string | null } | null {
  const q = (n: string) => {
    const g = get(n);
    return g ? at(g) : null;
  };
  const pat = q("std:PAT");
  if (pat === null) return null;
  const dep = q("std:DEP");
  const fin = q("std:FIN_COST");
  const tax = q("std:TAX");
  if (dep === null && fin === null && tax === null) return null;
  let oi = q("std:OTHER_INC");
  const exc = q("std:EXCEPTIONAL");
  // What the lines leave unexplained: above zero, more went out than the lines say.
  let rest = ebitda + (oi ?? 0) - (dep ?? 0) - (fin ?? 0) - (tax ?? 0) - pat;
  if (oi !== null && Math.abs(oi) > tol && Math.abs(rest - oi) <= tol) {
    rest -= oi;
    oi = null;
  }
  const income: BelowItem[] = [];
  const costs: BelowItem[] = [];
  // A cost below zero (a tax credit) comes in; income below zero goes out.
  const add = (name: string, cost: number | null, worked = false, flipped = name) => {
    if (cost === null || Math.abs(cost) <= SPECK) return;
    (cost > 0 ? costs : income).push({ name: (cost > 0) === (name !== "Other income") ? name : flipped, value: Math.abs(cost), worked });
  };
  add("Other income", oi === null ? null : -oi, false, "Other income, negative");
  add("Depreciation", dep);
  add("Finance cost", fin);
  const worked = Math.abs(rest) > tol;
  const wName = exc !== null && Math.abs(exc) > SPECK ? "Exceptional and other items" : "Other items, worked out";
  if (worked) add(wName, rest, true);
  add("Tax", tax, false, "Tax credit");
  return { below: { income, costs, pat }, note: worked ? `${signedCr(rest)} between EBITDA and PAT is worked out from the PAT line ("${wName}")` : null };
}

/** The tie tolerance: ₹0.06 Cr, or 0.2% of revenue where that is more. */
export const tieTolerance = (revenue: number) => Math.max(0.06, Math.abs(revenue) * 0.002);
/** How far a worked-out line may close the gap and still tie (amber): ₹0.5 Cr, or 1% of revenue where that is more. */
export const workedTolerance = (revenue: number) => Math.max(0.5, Math.abs(revenue) * 0.01);
const SPECK = 0.004;
/**
 * What a part is called given the names of its netted lines that have a figure: where each starts with the part's own
 * name, the endings join ("Materials" + " and direct expenses" + ", net of stock change"); otherwise the last one.
 */
const netName = (base: string, named: readonly string[]): string =>
  named.every((x) => x.startsWith(base)) ? base + named.map((x) => x.slice(base.length)).join("") : (named.at(-1) ?? base);
/** A part's names (each mix of its netted lines' names, in order) and its fallbacks' names. */
const namesOf = (x: FlowPartMap): string[] => {
  const ns = (x.netOf ?? []).flatMap((n) => (n.name ? [n.name] : []));
  const mixes = Array.from({ length: 2 ** Math.min(ns.length, 6) }, (_, m) => netName(x.name, ns.filter((_n, i) => m & (1 << i))));
  return [...new Set(mixes), ...(x.orElse ? namesOf(x.orElse) : [])];
};
const quartersOf = (fy: string) => [1, 2, 3, 4].map((q) => `${fy}-Q${q}`);

/** What a figure's source is called in a data issue */
const SOURCE_WORDS: Record<string, string> = { STATEMENT: "the financial statements", MIS: "the MIS", RESULT: "a result note", MANUAL: "figures typed in", IMPORT: "an import" };
/** Lines that are never "left out" of a flow: totals, profits and what sits below EBITDA */
const NOT_LEFT_OUT = new Set(["REV_OPS", "TOTAL_INC", "OTHER_INC", "GROSS_PROFIT", "EBITDA", "EBIT", "PBT", "PAT", "TOTAL_EXP", "DEP", "FIN_COST", "TAX", "EXCEPTIONAL"]);
const TOTAL_LIKE = /^total|profit|ebitda|ebit$|margin|beforetax|tax$|depreciation|amorti|financecost|interest|otherincome|revenue|^income|sales$/;

/** Every name a map part reads, fallbacks included */
const partNames = (x: FlowPartMap): string[] => [
  ...(x.lines ?? []),
  ...(x.onlyWithout ?? []),
  ...(x.restOf === undefined ? [] : Array.isArray(x.restOf) ? x.restOf : [x.restOf]),
  ...(x.diff ?? []),
  ...(x.netOf ?? []).map((n) => n.line),
  ...(x.orElse ? partNames(x.orElse) : []),
];

/**
 * Why a flow misses its EBITDA line, where the lines say (a data issue's wording): the costs and EBITDA from different
 * kinds of source ("Costs from the financial statements, EBITDA from the MIS: different bases. "), and a single line the
 * flow doesn't use whose figure is the miss. Worked-out figures (DERIVED, or a quarter from a half year) say nothing.
 */
function missWhy(map: FlowMap, get: Resolver, periods: string[], miss: number, tol: number): { prefix: string; line: string | null } {
  const linesFor = get.linesFor;
  if (!linesFor) return { prefix: "", line: null };
  const kinds = (names: string[]) => {
    const ks = new Set<string>();
    for (const l of new Set(names.flatMap(linesFor)))
      for (const p of periods) {
        const f = figure(l, p);
        if (f && !f.how && l.sources?.[p] && l.sources[p] !== "DERIVED") ks.add(l.sources[p]);
      }
    return ks;
  };
  const costNames = map.steps.flatMap((s) => s.parts.flatMap(partNames));
  const costs = kinds(costNames);
  const ebitda = kinds([map.ebitda]);
  const word = (k: string) => SOURCE_WORDS[k] ?? null;
  const cw = [...costs].map(word);
  const ew = [...ebitda].map(word);
  const mismatch = costs.size > 0 && ebitda.size === 1 && !(costs.size === 1 && [...costs][0] === [...ebitda][0]) && cw.every(Boolean) && ew.every(Boolean);
  const prefix = mismatch ? `Costs from ${cw.join(" and ")}, ${map.ebitdaLabel} from ${ew[0]}: different bases. ` : "";
  // A single P&L money line the flow doesn't read whose figure is the miss.
  const used = new Set([...map.revenue, map.ebitda, ...(map.below ?? []), ...map.splits.flatMap((x) => x.parts.flatMap((y) => y.lines)), ...costNames].flatMap(linesFor).map((l) => l.id));
  const entity = linesFor(map.ebitda)[0]?.entity ?? "";
  const hits = new Map<string, string>(); // normalised name → label shown
  for (const l of get.all ?? []) {
    if (used.has(l.id) || l.entity !== entity || l.kind !== "FLOW" || l.unit !== "INR_CR" || normName(l.section) !== "pandl") continue;
    if ((l.std && NOT_LEFT_OUT.has(l.std)) || TOTAL_LIKE.test(normName(l.label))) continue;
    const vs = periods.map((p) => figure(l, p)?.value ?? null);
    if (vs.some((v) => v === null)) continue;
    const v = vs.reduce<number>((a, x) => a + (x ?? 0), 0);
    if (Math.abs(v) > SPECK && Math.abs(v - miss) <= tol && !hits.has(normName(l.label))) hits.set(normName(l.label), l.label);
  }
  const line = hits.size === 1 ? ([...hits.values()][0] ?? null) : null;
  return { prefix, line };
}

/**
 * The flow for one period, or null when the period has no revenue. check: the figure to tie to in place of the map's
 * EBITDA line (a year Numbers reads from one file is checked against its own Operating profit for that column).
 */
export function buildFlow(map: FlowMap, get: Resolver, period: string, check?: { value: number | null; label: string }): Flow | null {
  const issues: string[] = [];
  const missing = new Set<string>();
  const seen: number[] = [];
  // A year from its four quarters, every line on the one basis, where revenue and EBITDA have all four.
  const yearly = /^FY\d{2}$/.test(period);
  const all4 = (n: string) => {
    const g = get(n);
    return !!g && quartersOf(period).every((q) => g(q) !== null);
  };
  // A year checked against Numbers' one-file column is that file's year, never its quarters (other files).
  const fromQuarters = yearly && !check && map.yearsFromQuarters !== false && map.revenue.every(all4) && all4(map.ebitda);
  const basis: Flow["basis"] = !yearly ? "period" : fromQuarters ? "quarters" : "year";
  const at = (g: Getter): number | null => {
    if (!fromQuarters) return g(period);
    const xs = quartersOf(period).map(g);
    return xs.some((x) => x === null) ? null : xs.reduce<number>((a, x) => a + (x ?? 0), 0);
  };
  const val = (name: string): number | null => {
    const g = get(name);
    if (!g) {
      missing.add(name);
      return null;
    }
    const v = at(g);
    if (v !== null) seen.push(v);
    return v;
  };
  /** A line used only where the company has it (a part's netOf): not having it is no issue. */
  const optional = (name: string): number | null => {
    const g = get(name);
    const v = g ? at(g) : null;
    if (v !== null) seen.push(v);
    return v;
  };
  const revParts = map.revenue.map(val);
  if (revParts.every((v) => v === null)) return null;
  if (revParts.some((v) => v === null)) issues.push(`Revenue is missing ${map.revenue.filter((_, i) => revParts[i] === null).join(", ")}`);
  const revenue = revParts.reduce<number>((s, v) => s + (v ?? 0), 0);
  if (Math.abs(revenue) < SPECK) return null; // a revenue of 0 is no period to draw
  const tol = tieTolerance(revenue);
  const notes: string[] = [];
  if (basis === "quarters") notes.push(`${period} is the sum of its four quarters`);
  if (basis === "period" && get.monthsFor?.has(period)) notes.push(`${quarterLabel(period)} adds up the MIS months; Profit & loss shows the result note's rounded quarter`);
  if (basis === "year" && map.yearsFromQuarters !== false) notes.push(`${period} isn't four quarters in PE Desk, so it uses the year's own figures`);

  // Revenue splits: each way whose parts all have a figure and add up to revenue (or leave a rest it names); the first
  // is the flow's own.
  const splits: FlowSplit[] = [];
  for (const s of map.splits) {
    const vs = s.parts.map((p) => {
      const xs = p.lines.map(val);
      return xs.some((x) => x === null) ? null : xs.reduce<number>((a, x) => a + (x ?? 0), 0);
    });
    if (vs.some((v) => v === null)) continue;
    const parts = s.parts.map((p, i) => ({ name: p.name, value: vs[i] ?? 0 }));
    const rest = revenue - parts.reduce((a, p) => a + p.value, 0);
    if (rest < -tol || (!s.rest && Math.abs(rest) > tol)) continue;
    if (s.rest && rest > tol) parts.push({ name: s.rest, value: rest });
    splits.push({ kind: s.kind, label: s.label, parts: parts.filter((p) => Math.abs(p.value) > SPECK) });
  }
  const split = splits[0] ?? null;

  const has = (names: readonly string[]) => names.some((n) => val(n) !== null);
  const total = (t: string | string[]) => {
    const [first, ...less] = (Array.isArray(t) ? t : [t]).map(val);
    return first === null || first === undefined || less.some((x) => x === null) ? null : first - less.reduce<number>((a, x) => a + (x ?? 0), 0);
  };
  let gapAt: { step: number; name: string } | null = null;
  const steps: FlowStep[] = [];
  map.steps.forEach((s, si) => {
    const parts: FlowPart[] = [];
    const names = (upTo: number) => new Set(s.parts.slice(0, upTo).flatMap(namesOf));
    // A part's figure, its fallback's where it can't be worked out; a rest waits for the parts before it.
    const evaluate = (p: FlowPartMap, idx: number, late: boolean): FlowPart | "late" | null => {
      const fallback = () => (p.orElse ? evaluate(p.orElse, idx, late) : null);
      if (p.onlyIn && (p.onlyIn === "years") !== (basis === "year")) return fallback();
      if (p.restOf !== undefined) {
        if (!late) return "late";
        const t = total(p.restOf);
        if (t === null) return fallback();
        const before = names(idx);
        return { name: p.name, value: t - parts.filter((x) => before.has(x.name)).reduce((a, x) => a + x.value, 0), worked: true };
      }
      if (p.diff) {
        const v = total(p.diff);
        return v === null ? fallback() : { name: p.name, value: v, worked: true };
      }
      const xs = (p.lines ?? []).map(val);
      const present = xs.filter((x): x is number => x !== null);
      if (present.length < xs.length && p.orElse) return fallback();
      if (!present.length) return null;
      if (present.length < xs.length) issues.push(`${p.name}: part of it has no figure`);
      let value = present.reduce((a, x) => a + x, 0);
      const named: string[] = [];
      // A netted line counts only where it has its own saved figure from the same kind of source as the part's own line
      // (a result note's COGS is often already net of the stock change; a quarter worked out from a half year isn't).
      const base = p.lines?.[0];
      const sameBasis = (line: string) =>
        !!base && (fromQuarters ? quartersOf(period) : [period]).every((q) => {
          const a = get.ownSource?.(line, q) ?? null;
          return a !== null && a === (get.ownSource?.(base, q) ?? null);
        });
      const nets: [string | undefined, number][] = [];
      for (const n of p.netOf ?? []) {
        if (!sameBasis(n.line)) continue;
        const v = optional(n.line);
        if (v !== null) nets.push([n.name, v]);
      }
      // Lines that add up to the part's own line (purchases and direct expenses under a cost of goods that already
      // holds them) are its breakdown, not costs on top: within ₹0.50 Cr or 1% of it, nothing is netted.
      const sum = nets.reduce((a, [, v]) => a + v, 0);
      const breakdown = nets.length > 0 && Math.abs(sum - value) <= Math.max(0.5, Math.abs(value) * 0.01);
      if (!breakdown)
        for (const [nm, v] of nets) {
          value += v;
          if (nm && Math.abs(v) > SPECK) named.push(nm);
        }
      return { name: netName(p.name, named), value, worked: false };
    };
    const late: [FlowPartMap, number][] = [];
    s.parts.forEach((p, idx) => {
      if (p.gap) {
        gapAt = { step: si, name: p.name };
        return;
      }
      if (p.onlyWithout && has(p.onlyWithout)) return;
      if (p.onlyIn && !p.orElse && (p.onlyIn === "years") !== (basis === "year")) return;
      const r = evaluate(p, idx, false);
      if (r === "late") late.push([p, idx]);
      else if (r) parts.push(r);
    });
    for (const [p, idx] of late) {
      const r = evaluate(p, idx, true);
      if (r && r !== "late") parts.push(r);
      else if (!r) issues.push(`${p.name}: its total has no figure`);
    }
    steps.push({ block: s.block, after: s.after, role: s.role, parts, total: parts.reduce((a, x) => a + x.value, 0), sub: 0 });
  });

  const before = revenue - steps.reduce((a, s) => a + s.total, 0);
  const reported = check ? check.value : val(map.ebitda);
  const label = check?.label ?? map.ebitdaLabel;
  const miss = reported === null ? 0 : before - reported;
  let worked = 0;
  const gap = gapAt as { step: number; name: string } | null;
  if (gap && reported !== null && Math.abs(miss) > SPECK) {
    const st = steps[gap.step];
    if (st) {
      st.parts.push({ name: gap.name, value: miss, worked: true });
      st.total += miss;
      worked = miss;
    }
  }
  let run = revenue;
  for (const s of steps) {
    run -= s.total;
    s.sub = run;
  }
  const kept = steps.filter((s) => s.parts.length > 0);
  // The last block's subtotal is EBITDA whatever blocks are empty this period.
  if (kept.length && map.steps.length) {
    const last = kept[kept.length - 1];
    const lastMap = map.steps[map.steps.length - 1];
    if (last && lastMap) last.after = lastMap.after;
  }
  const low = belowEbitda(get, at, run, tol);
  if (low?.note) notes.push(low.note);
  const rounded = seen.length > 0 && seen.every((v) => Math.abs(v - Math.round(v)) < 1e-6);
  // No reported EBITDA for the period (the line exists, or the MIS has none) is not a data issue: the flow draws,
  // with a grey "not checked" note. A map naming an EBITDA line PE Desk doesn't hold is one.
  const unchecked = reported === null && (!!check || !missing.has(map.ebitda) || !!map.noEbitdaLine);
  if (!kept.length) (unchecked ? notes : issues).push(unchecked ? "No cost lines have a figure for this period, so only revenue is shown" : "No cost lines have a figure for this period");
  for (const n of missing) issues.push(`No line called "${n.replace(/^line:/, "")}"`);
  if (reported === null && !unchecked) issues.push(`${map.ebitdaLabel} has no figure, so the flow can't be checked`);
  // The tick is earned by the mapped lines alone. A worked-out line may close a small gap (amber); beyond that the
  // flow still draws, the gap named, but it is a data issue, never hidden behind the tick.
  const status: TieStatus = reported === null ? (unchecked ? "unchecked" : "issue") : Math.abs(miss) <= tol ? "ok" : worked && Math.abs(miss) <= workedTolerance(revenue) ? "worked" : "issue";
  const why = rounded ? "; source figures rounded to whole crores" : "";
  if (reported !== null && status === "issue") {
    const why0 = missWhy(map, get, fromQuarters ? quartersOf(period) : [period], miss, tol);
    // Checked against Numbers' column, the EBITDA line's basis says nothing about the miss.
    const told = check ? { prefix: "", line: why0.line } : why0;
    issues.push(told.prefix + (worked
      ? `The lines miss ${label} by ${signedCr(miss)}, carried as "${gap?.name ?? ""}". That is more than the ${signedCr(workedTolerance(revenue))} a worked-out line may close (the larger of ₹0.50 Cr or 1% of revenue), so it stays a data issue`
      : `The flow misses ${label} by ${signedCr(miss)}${told.line ? `, the size of "${told.line}", which the flow doesn't use` : ""}`) + why);
  }
  return { period, basis, revenue, split, splits, steps: kept, ebitda: run, tie: { status, reported, miss, tolerance: tol, worked, workedName: gap?.name ?? null, rounded, byDesign: reported === null && !check && !!map.noEbitdaLine, note: status === "unchecked" ? (check ? `Not checked: ${check.label} has no figure for this period` : ["Not checked: no reported EBITDA for this period", map.noEbitdaLine].filter(Boolean).join(". ")) : null, against: label }, issues, notes, below: low?.below ?? null };
}

/** The tie line's text after its mark: "Ties to EBITDA (MIS), −₹1.23 Cr, within ₹0.00 Cr." and the amber form. */
export function tieText(t: Tie, label: string): string {
  if (t.status === "ok") return `Ties to ${label}, ${signedCr(t.reported ?? 0)}, within ${signedCr(Math.abs(t.miss))}.`;
  if (t.status === "worked") return `Ties to ${label}, ${signedCr(t.reported ?? 0)}, with a ${signedCr(Math.abs(t.worked))} worked-out line${t.rounded ? "; source figures rounded to whole crores" : ""}.`;
  if (t.status === "unchecked") return `${t.note ?? "Nothing to check against"}.`;
  return "Data issue";
}

/** The period to compare with: the same quarter last year for a seasonal business, else the one before. */
export function comparePeriod(periods: readonly string[], at: string, model: BusinessModel): string | null {
  const i = periods.indexOf(at);
  if (i < 0) return null;
  const q = /^FY(\d{2})-Q([1-4])$/.exec(at);
  if (q && SEASONAL.has(model)) {
    const ly = `FY${String(Number(q[1]) - 1).padStart(2, "0")}-Q${q[2]}`;
    if (periods.includes(ly)) return ly;
  }
  return i > 0 ? (periods[i - 1] ?? null) : null;
}

// ─── "What it means": the prototype's finance reads (finance.js insights), on two flows ─────────────────────────

const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(0)}%`;
const pts = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)} pts`;
const cr = (x: number) => `${x >= 0 ? "+" : "−"}₹${Math.abs(x).toFixed(1)} Cr`;
const p1 = (x: number) => `${x.toFixed(1)}%`;
const gr = (x: number) => `${x >= 0 ? "grew " : "fell "}${Math.abs(x * 100).toFixed(0)}%`;

export type Concept = "acquisition" | "variable" | "fixed" | "revenue_share" | "margin_pct" | "ebitda";
export const CONCEPT_NAMES: Record<Concept, string> = {
  acquisition: "Customer acquisition spend",
  variable: "Variable cost",
  fixed: "Fixed cost (overheads)",
  revenue_share: "Revenue share paid out",
  margin_pct: "Margin",
  ebitda: "EBITDA",
};

/** Up to five plain reads of what moved between two periods (a → b). */
export function insights(a: Flow, b: Flow, labels: { a: string; b: string }, company: string): { c: Concept; t: string }[] {
  const out: { c: Concept; t: string }[] = [];
  const g = b.revenue / a.revenue - 1;
  const lbl = `${labels.a} to ${labels.b}`;
  const blocks = (f: Flow, role: CostRole) => f.steps.filter((s) => s.role === role);
  const total = (f: Flow, block: string) => f.steps.find((s) => s.block === block)?.total ?? 0;
  const share = (v: number, f: Flow) => (v / f.revenue) * 100;
  const lower = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  if (a.revenue <= 0 || b.revenue <= 0) return out;

  for (const s of blocks(b, "acquisition")) {
    const ta = total(a, s.block);
    if (ta <= 0) continue;
    const ga = s.total / ta - 1;
    if (ga > g + 0.1) out.push({ c: "acquisition", t: `${s.block} ${gr(ga)} while revenue ${gr(g)} (${lbl}): growth is being bought. That is fine only if the customers it buys keep paying; watch revenue per user and repeat behaviour next.` });
    else if (ga < g - 0.1) out.push({ c: "acquisition", t: `Revenue ${gr(g)} with ${s.block.toLowerCase()} up only ${Math.abs(ga * 100).toFixed(0)}%: more growth per rupee of acquisition spend.` });
  }
  for (const s of blocks(b, "variable")) {
    const sa = share(total(a, s.block), a);
    const sb = share(s.total, b);
    const d = sb - sa;
    if (Math.abs(d) < 1) continue;
    const partA = new Map(a.steps.find((x) => x.block === s.block)?.parts.map((p) => [p.name, p.value]) ?? []);
    const top = s.parts.map((p) => [p.name, share(p.value, b) - share(partA.get(p.name) ?? 0, a)] as const).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0];
    out.push({ c: "variable", t: `${s.block} went from ${p1(sa)} to ${p1(sb)} of revenue: each rupee of revenue now costs ${d > 0 ? "more" : "less"} to serve` + (s.parts.length > 1 && top ? `, mostly ${lower(top[0])} (${pts(top[1])}).` : ".") });
  }
  {
    const fx = (f: Flow) => f.steps.filter((s) => s.role === "fixed" || s.role === "semi_fixed").reduce((t, s) => t + s.total, 0);
    if (b.steps.some((s) => s.role === "fixed" || s.role === "semi_fixed")) {
      const fa = fx(a);
      const fb = fx(b);
      const sa = share(fa, a);
      const sb = share(fb, b);
      const gf = fa ? fb / fa - 1 : 0;
      out.push({
        c: "fixed",
        t: sb < sa - 1 ? `Overheads fell from ${p1(sa)} to ${p1(sb)} of revenue (revenue ${pct(g)}, overheads ${pct(gf)}): operating leverage is starting to show.` : sb > sa + 1 ? `Overheads rose from ${p1(sa)} to ${p1(sb)} of revenue (overheads ${pct(gf)} vs revenue ${pct(g)}): no operating leverage yet.` : `Overheads held at about ${p1(sb)} of revenue: no operating leverage yet, and none lost.`,
      });
    }
  }
  for (const s of blocks(b, "revenue_share")) {
    const ka = 100 - share(total(a, s.block), a);
    const kb = 100 - share(s.total, b);
    if (Math.abs(kb - ka) >= 0.8) out.push({ c: "revenue_share", t: `${company} kept ${p1(kb)} of booking value in ${labels.b} against ${p1(ka)} in ${labels.a} (${pts(kb - ka)}). On ₹${b.revenue.toFixed(1)} Cr of bookings that is worth ${cr(((kb - ka) / 100) * b.revenue)}.` });
  }
  {
    const em = (f: Flow) => (f.ebitda / f.revenue) * 100;
    const d = em(b) - em(a);
    const fxShare = (f: Flow) => f.steps.filter((s) => s.role === "fixed" || s.role === "semi_fixed").reduce((t, s) => t + share(s.total, f), 0);
    const fxd = -(fxShare(b) - fxShare(a));
    const cd = d - fxd;
    if (Math.abs(d) >= 1) out.push({ c: "margin_pct", t: `Net effect: EBITDA margin ${d > 0 ? "improved" : "fell"} ${Math.abs(d).toFixed(1)} pts. Costs that move with sales ${cd >= 0 ? "added" : "took away"} ${pts(cd).replace(/^[+−]/, "")}, overheads ${fxd >= 0 ? "gave back" : "took away"} ${pts(fxd).replace(/^[+−]/, "")}.` });
  }
  out.push({ c: "ebitda", t: "EBITDA here is before depreciation, interest and tax. It is not cash: capital spending, working capital and lease payments sit outside it." });
  return out.slice(0, 5);
}

// ─── The Sankey's nodes and links (prototype flowData), colours left to the component ──────────────────────────

export type NodeKind = "revenue" | "split" | "cost" | "part" | "sub" | "ebitda" | "loss" | "income" | "below" | "pat";
export interface FlowNode {
  name: string;
  depth: number;
  kind: NodeKind;
  /** The block a cost or part belongs to; the split part's place */
  index?: number;
  value: number;
}
export interface FlowLink {
  source: string;
  target: string;
  value: number;
}
export const LOSS_NAME = "Loss, funded by investors";
/** What is left of other income after the costs below EBITDA, when EBITDA itself is a loss: it narrows the loss, it is not PAT. */
export const OFFSET_NAME = "Narrows the loss";

/**
 * Revenue on the left (opened into its split when "rev" is open), each block peeling off (opened into its parts when
 * "s<k>" is open), the subtotal after each block flowing on, and a loss node feeding the costs revenue couldn't cover.
 * A part below zero (stock built) is netted: the block's other parts are drawn scaled to the block's total.
 */
export function flowGraph(f: Flow, open: ReadonlySet<string>): { nodes: FlowNode[]; links: FlowLink[] } {
  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  const used = new Set<string>();
  const uniq = (n: string) => {
    let s = n;
    while (used.has(s)) s += "​";
    used.add(s);
    return s;
  };
  const link = (source: string, target: string, value: number) => {
    if (value > SPECK) links.push({ source, target, value: Math.round(value * 1000) / 1000 });
  };
  const d0 = open.has("rev") && f.split ? 1 : 0;
  const rev = uniq("Revenue");
  if (d0 && f.split) f.split.parts.forEach((p, k) => {
    if (p.value <= SPECK) return;
    const n = uniq(p.name);
    nodes.push({ name: n, depth: 0, kind: "split", index: k, value: p.value });
    link(n, rev, p.value);
  });
  nodes.push({ name: rev, depth: d0, kind: "revenue", value: f.revenue });
  let avail = f.revenue;
  let src = rev;
  let loss = 0;
  let lossDepth: number | null = null;
  const lossName = uniq(LOSS_NAME);
  f.steps.forEach((s, k) => {
    const depth = d0 + k + 1;
    const cost = s.total;
    const fromAvail = Math.min(Math.max(avail, 0), Math.max(cost, 0));
    const deficit = Math.max(cost, 0) - fromAvail;
    const exp = open.has(`s${k}`) && s.parts.length > 1;
    const positive = s.parts.filter((p) => p.value > SPECK);
    const posSum = positive.reduce((a, p) => a + p.value, 0);
    const targets = exp ? positive.map((p) => ({ name: p.name, v: p.value, draw: posSum > 0 ? (p.value / posSum) * Math.max(cost, 0) : 0 })) : [{ name: s.block, v: cost, draw: Math.max(cost, 0) }];
    for (const t of targets) {
      if (t.draw <= SPECK) continue;
      const n = uniq(t.name);
      nodes.push({ name: n, depth, kind: exp ? "part" : "cost", index: k, value: t.v });
      const sh = cost > 0 ? t.draw / cost : 0;
      if (fromAvail > 0) link(src, n, fromAvail * sh);
      if (deficit > SPECK) link(lossName, n, deficit * sh);
    }
    if (deficit > SPECK) {
      loss += deficit;
      if (lossDepth === null) lossDepth = depth - 1;
    }
    const sub = avail - cost;
    if (sub > SPECK) {
      const last = k === f.steps.length - 1;
      const n = uniq(s.after);
      nodes.push({ name: n, depth, kind: last ? "ebitda" : "sub", index: k, value: sub });
      link(src, n, sub);
      src = n;
    }
    avail = sub;
  });
  // EBITDA on to PAT: EBITDA and other income in, the costs below EBITDA out (one box, or each where "pat" is open), PAT
  // what is left; a shortfall comes from the loss node, as above.
  const b = f.below;
  if (b) {
    const depth = d0 + f.steps.length + 1;
    const ins: { name: string; v: number }[] = [];
    if (avail > SPECK) ins.push({ name: src, v: avail });
    for (const i of b.income) {
      const n = uniq(i.name);
      nodes.push({ name: n, depth: depth - 1, kind: "income", value: i.value });
      ins.push({ name: n, v: i.value });
    }
    const A = ins.reduce((a, x) => a + x.v, 0);
    const C = b.costs.reduce((a, x) => a + x.value, 0);
    const fromAvail = Math.min(A, C);
    const deficit = C - fromAvail;
    const exp = open.has("pat") && b.costs.length > 1;
    const targets = exp ? b.costs.map((x) => ({ name: x.name, v: x.value })) : C > SPECK ? [{ name: b.costs.length === 1 ? (b.costs[0]?.name ?? BELOW_NAME) : BELOW_NAME, v: C }] : [];
    for (const t of targets) {
      const n = uniq(t.name);
      nodes.push({ name: n, depth, kind: "below", value: t.v });
      const fromT = C > 0 ? (t.v / C) * fromAvail : 0;
      for (const s of ins) link(s.name, n, A > 0 ? (s.v / A) * fromT : 0);
      if (deficit > SPECK) link(lossName, n, (t.v / C) * deficit);
    }
    if (deficit > SPECK) {
      loss += deficit;
      if (lossDepth === null) lossDepth = depth - 1;
    }
    const profit = A - C;
    if (profit > SPECK) {
      const n = uniq(avail < -SPECK ? OFFSET_NAME : "PAT");
      nodes.push({ name: n, depth, kind: "pat", value: profit });
      for (const s of ins) link(s.name, n, (s.v / A) * profit);
    }
  }
  if (loss > SPECK) nodes.push({ name: lossName, depth: lossDepth ?? d0, kind: "loss", value: loss });
  return { nodes, links };
}

/** The flow's headline: "Q2 FY27: ₹123.4 Cr in, ₹5.6 Cr of it lost" or "…, ₹7.8 Cr EBITDA". */
export function flowHeadline(f: Flow, label: string): string {
  // The EBITDA line's own figure where it has one (the same as the flow's when it ties), never a flow that missed it.
  // EBITDA only from the EBITDA line, or where the map says it is worked out by design; else nothing to claim.
  if (f.tie.reported === null && !f.tie.byDesign) return `${label}: ${fCr(f.revenue)} in`;
  const e = f.tie.reported ?? f.ebitda;
  const pat = f.below ? `, PAT ${fCr(f.below.pat)}` : "";
  return `${label}: ${fCr(f.revenue)} in, ${e < 0 ? `${fCr(-e)} of it lost` : `${fCr(e)} EBITDA`}${pat}`;
}

/** "−₹1.23 Cr": two decimals with a sign, for the tie line. */
export const signedCr = (v: number) => `${v < -0.0049 ? "−" : ""}₹${Math.abs(v).toFixed(2)} Cr`;

/** ₹ Cr as the prototype writes it: one decimal (two under ₹1 Cr), Indian grouping from 1,000, negatives in brackets. */
export function fCr(v: number, d = 1): string {
  const a = Math.abs(v);
  const s = a >= 1000 ? Math.round(a).toLocaleString("en-IN") : a.toFixed(a < 1 && d < 2 ? 2 : d);
  return `${v < 0 ? "(" : ""}₹${s} Cr${v < 0 ? ")" : ""}`;
}

/**
 * A company's flows, as Numbers draws them: quarters (years on Annual, or where it has only years) through its own
 * map; a map whose lines PE Desk doesn't hold yet falls back to the standard lines, so every company gets one.
 */
const STATES = /\b(andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|karnataka|kerala|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|orissa|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal|delhi|daman|diu|puducherry|chandigarh|jammu|kashmir|ladakh|andaman|lakshadweep|dadra)\b/i;
const COMPANY_WORDS = /\b(limited|ltd|llp|pvt|private|inc|corporation|corp|resources|global|industries|enterprises)\b/i;
/** A line that is a total, a margin, a cost or a reconciling figure, never a part of revenue. */
const NOT_A_PART = /^total\b|\btotal$|unreconciled|^less\b|margin|\bcost|expense|profit|ebitda|^net revenue$|^revenue$|^gross|^sales$|discount|return/i;
/** Sections whose lines may open revenue; the statements themselves and notes on other things are left out. */
const REVENUE_SECTION = /revenue|sales|sale of|segment|turnover|income from operations/i;
const SEP = /[\s\-–—:,(]+$/;

/** The words every label starts with, and ends with, cut at a word or a separator. */
function common(labels: string[]): { head: string; tail: string } {
  const first = labels[0] ?? "";
  let h = first.length;
  for (const l of labels) {
    let i = 0;
    while (i < h && i < l.length && l[i]?.toLowerCase() === first[i]?.toLowerCase()) i++;
    h = i;
  }
  let head = first.slice(0, h);
  if (!/[\s\-–—:(]$/.test(head)) head = head.replace(/\S*$/, "");
  let t = first.length;
  for (const l of labels) {
    let i = 0;
    while (i < t && i < l.length && l[l.length - 1 - i]?.toLowerCase() === first[first.length - 1 - i]?.toLowerCase()) i++;
    t = i;
  }
  const tail = t && /^[)\]]/.test(first.slice(first.length - t)) ? first.slice(first.length - t) : "";
  return { head, tail };
}
const tidy = (s: string) => {
  const t = s.replace(SEP, "").replace(/^[\s\-–—:]+/, "").trim();
  return t === t.toUpperCase() && /[A-Z]{3}/.test(t) ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t;
};

/**
 * The ways a company on the standard map can open revenue, found among its own lines (2026-12-12): a section of revenue
 * parts ("Revenue from operations", "Segment summary"), or P&L lines sharing a "Revenue from …" start. Each is named by
 * what it is (by segment, channel, category, customer, state, market, else stream); a period offers one only where its
 * parts all have figures and add up to revenue (buildFlow's own check).
 */
export function standardSplits(lines: readonly StatementLine[]): FlowSplitMap[] {
  const parts = lines.filter((l) => !l.std && !l.entity && l.kind === "FLOW" && l.unit === "INR_CR" && !NOT_A_PART.test(l.label.trim()));
  const groups: { section: string; ls: StatementLine[]; prefixed: boolean }[] = [];
  const bySection = new Map<string, StatementLine[]>();
  for (const l of parts) if (normName(l.section) !== "pandl" && REVENUE_SECTION.test(l.section)) bySection.set(l.section, [...(bySection.get(l.section) ?? []), l]);
  for (const [section, ls] of bySection) groups.push({ section, ls, prefixed: false });
  // P&L (or any) lines starting "Revenue from …" / "Revenue – …" / "Sales – …", two or more with the same start
  const pre = new Map<string, StatementLine[]>();
  for (const l of parts) {
    const m = /^(revenue from operations|revenue from|revenue|sales?)\s*[–\-—:]\s*\S|^(revenue from)\s+\S/i.exec(l.label.trim());
    if (!m) continue;
    const k = `${l.section}|${(m[1] ?? m[2] ?? "").toLowerCase()}`;
    pre.set(k, [...(pre.get(k) ?? []), l]);
  }
  for (const [k, ls] of pre) groups.push({ section: k.split("|")[0] ?? "", ls, prefixed: true });
  const out: FlowSplitMap[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    const ls = [...new Map(g.ls.map((l) => [normName(l.label), l])).values()].sort((a, b) => a.sortOrder - b.sortOrder);
    if (ls.length < 2 || ls.length > 40) continue;
    const key = ls.map((l) => l.id).sort().join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const labels = ls.map((l) => l.label.trim());
    // Cut a shared start only where it ends at a separator ("Works income (Gujarat)", "Sale of products - Alpha") or is
    // the "Revenue from" that made the group; "Sale of goods" keeps its words.
    const { head: h0, tail } = common(labels);
    const head = g.prefixed ? "" : /[\-–—:(]\s*$/.test(h0) ? h0 : "";
    const cut = (l: string) => (g.prefixed ? l.replace(/^(revenue from operations|revenue from|revenue|sales?)\s*[–\-—:]?\s*/i, "") : l.slice(head.length, l.length - (head ? tail.length : 0)));
    const names = labels.map((l) => tidy(cut(l)) || tidy(l));
    const [kind, by]: [FlowSplitMap["kind"], string] = /segment/i.test(g.section)
      ? ["line", "segment"]
      : /channel/i.test(g.section)
        ? ["mix", "channel"]
        : /categor/i.test(g.section)
          ? ["category", "category"]
          : /product/i.test(g.section) && !/sale of products?$/i.test(g.section.trim())
            ? ["category", "product"]
            : /customer|client/i.test(g.section)
              ? ["line", "customer"]
              : labels.filter((l) => STATES.test(l)).length >= Math.max(2, labels.length - 1)
                ? ["mix", "state"]
                : labels.some((l) => /\bdomestic\b/i.test(l)) && labels.some((l) => /\bexport/i.test(l))
                  ? ["mix", "market"]
                  : labels.filter((l) => COMPANY_WORDS.test(l)).length >= Math.max(2, labels.length - 1)
                    ? ["line", "customer"]
                    : ["line", "stream"];
    const named = (l: StatementLine, i: number) => (by === "market" && /\bdomestic\b/i.test(l.label) ? "Domestic" : by === "market" && /\bexport/i.test(l.label) ? "Exports" : (names[i] ?? l.label));
    out.push({ kind, label: `Revenue by ${by}`, parts: ls.map((l, i) => ({ name: named(l, i), lines: [`${l.section} › ${l.label}`] })) });
  }
  // Two ways with the same name are told apart by where their lines are
  return out.map((x, i) => (out.some((y, j) => j !== i && y.label === x.label) ? { ...x, label: `${x.label} (${tidy(x.parts[0]?.lines[0]?.split(" › ")[0] ?? "")})` } : x));
}

/** The year and quarter columns Numbers reads from one file (SPEC §15.20) and its Operating profit for each, for the group view. */
export interface OneSourceColumns {
  plan: OneSourcePlan;
  op: Readonly<Record<string, number | null>>;
  /** Its Sales, likewise (the page's headline revenue follows it, G20) */
  sales?: Readonly<Record<string, number | null>>;
}

export function companyFlows(
  own: FlowMap | null,
  lines: readonly StatementLine[],
  spec: PnlSpec | null,
  headline: Headline | null,
  grain: Grain,
  upTo: string,
  oneFile?: OneSourceColumns,
): { flows: Flow[]; map: FlowMap; standard: boolean; unmapped: boolean } {
  const plan: OneSourcePlan = Object.fromEntries(Object.entries(oneFile?.plan ?? {}).filter(([p]) => /^FY\d{2}(-Q[1-4])?$/.test(p)));
  const one = Object.keys(plan).length > 0 ? applyOneSource(lines, plan) : null;
  const run = (m: FlowMap) => {
    // With a one-file plan every period reads the planned lines: a planned column is that file's; a year built from its
    // quarters adds up the quarters Numbers shows; an unplanned column is as before.
    const oneGet = one ? makeResolver(one, spec, headlineLines(one, spec, ""), { monthsOverResults: m.monthsOverResults }) : null;
    const get = oneGet ?? makeResolver(lines, spec, headline, { monthsOverResults: m.monthsOverResults });
    // A year or quarter Numbers reads from one file: the flow from that file's lines, checked against Numbers' Operating
    // profit for the column. A column Numbers leaves mixed is read as before.
    const flowAt = (p: string) => (oneGet && plan[p] ? buildFlow(m, oneGet, p, { value: oneFile?.op[p] ?? null, label: "Operating profit (Numbers)" }) : buildFlow(m, get, p));
    const build = (ps: string[]) => ps.map(flowAt).filter((f): f is Flow => f !== null);
    const q = grain === "Y" ? [] : build(periodsFor("Q", [...lines], upTo));
    return q.length ? q : build(periodsFor("Y", [...lines], upTo));
  };
  // The standard map opens revenue the ways the company's own lines allow
  const std = (): FlowMap => ({ ...STANDARD_MAP, splits: standardSplits(lines) });
  const m = flowMapFor(own);
  const map = m.standard ? std() : m.map;
  const fs = run(map);
  if (fs.length || m.standard) return { flows: fs, map, standard: m.standard, unmapped: false };
  const sm = std();
  return { flows: run(sm), map: sm, standard: true, unmapped: true };
}
