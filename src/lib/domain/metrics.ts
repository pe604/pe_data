// The metric list and Compare (SPEC §15.18, 2026-12-04): every line as a metric, with what it is, its unit, its type
// and its parent in the business map; and the figures for comparing a few of them over time on one period grid. Pure
// and client-safe. Unit-tested in tests/unit/metrics.test.ts.
import { breakdowns, groupLinks, sumTies, lineCountScale, type LinkItem } from "./lineLinks";
import { figure, type StatementLine } from "./statements";

export const METRIC_WHATS = ["Revenue", "Segment revenue", "Cost", "Marketing", "EBITDA", "Profit", "Volume", "Base", "Price", "Users", "Balance", "Ratio", "Other"] as const;
export type MetricWhat = (typeof METRIC_WHATS)[number];
export type MetricType = "Flow" | "Balance" | "Ratio";

export interface Metric {
  id: string;
  label: string;
  section: string;
  what: MetricWhat;
  unit: StatementLine["unit"];
  /** "₹ Cr", "%", or the count's own ("# lakhs") */
  unitText: string;
  type: MetricType;
  /** The line it is a part of (its breakup's parent), by name and id */
  parent: string | null;
  parentId: string | null;
}

const COST_STD = new Set(["COGS", "EMPLOYEE", "OTHER_EXP", "TOTAL_EXP", "DEPRECIATION", "FINANCE_COST", "TAX"]);
const PROFIT_STD = new Set(["GROSS_PROFIT", "PBT", "PAT", "EBIT"]);
const BALANCE_STD = new Set(["NET_WORTH", "DEBT", "CASH", "TOTAL_ASSETS", "FIXED_ASSETS", "RECEIVABLES", "INVENTORY", "PAYABLES"]);

const MARKETING = /\b(marketing|advertis\w*|brand\w*|promotion\w*|customer acquisition|cac|performance marketing)\b/i;
const EBITDA = /\bebitda\b/i;
const PROFIT = /\b(profit|pat|pbt|ebit|net income|earnings|cm\s*\d|contribution)\b/i;
const REVENUE = /\b(revenues?|income|sales|turnover|gmv|gross merchandise|topline)\b/i;
const COST = /\b(costs?|expenses?|expenditure|salar\w*|employee|payouts?|rent|cogs|purchases?|materials?|commission\w*|opex|overheads?)\b/i;
const USERS = /\b(users?|customers?|subscribers?|investors?|accounts?|clients?|members?|merchants?|sellers?|buyers?|mau|dau|students?|patients?)\b/i;
const VOLUME = /\b(orders?|transactions?|volumes?|units?|shipments?|bookings?|tickets?|disbursals?|disbursements?|trades?|count|visits?)\b/i;
const PRICE = /\b(aov|asp|arpu|arpa|price|per\s|average (order|ticket|selling)|realisation|realization|yield|take rate)\b/i;

/** What a line is, from its standard code, its place in the business map, its unit and its name. */
function whatOf(l: StatementLine, driverKind: string | null, segment: boolean): MetricWhat {
  if (l.kind === "RATIO" || l.unit === "PCT") return "Ratio";
  if (l.std === "REV_OPS") return "Revenue";
  if (l.std === "EBITDA") return "EBITDA";
  if (l.std && PROFIT_STD.has(l.std)) return "Profit";
  if (l.std && COST_STD.has(l.std)) return "Cost";
  if (MARKETING.test(l.label)) return "Marketing";
  if (EBITDA.test(l.label)) return "EBITDA";
  if (driverKind === "VOLUME") return "Volume";
  if (driverKind === "BASE") return l.unit === "INR_CR" ? "Base" : USERS.test(l.label) ? "Users" : "Base";
  if (driverKind === "PRICE") return "Price";
  if (l.unit === "INR_CR") {
    if (PROFIT.test(l.label)) return "Profit";
    if (COST.test(l.label)) return "Cost";
    if (REVENUE.test(l.label)) return segment ? "Segment revenue" : "Revenue";
    if (segment) return "Segment revenue";
    if (l.kind === "STOCK" || (l.std && BALANCE_STD.has(l.std))) return "Balance";
    return "Other";
  }
  if (PRICE.test(l.label)) return "Price";
  if (USERS.test(l.label)) return "Users";
  if (VOLUME.test(l.label)) return "Volume";
  return "Other";
}

export const unitText = (l: Pick<StatementLine, "unit" | "unitLabel">): string => (l.unit === "INR_CR" ? "₹ Cr" : l.unit === "PCT" ? "%" : l.unitLabel?.trim() || "Number");
const typeOf = (l: Pick<StatementLine, "kind">): MetricType => (l.kind === "FLOW" ? "Flow" : l.kind === "STOCK" ? "Balance" : "Ratio");

/**
 * Every line as a metric (SPEC §15.18, the metric list): what it is, its unit, flow / balance / ratio, and the line its
 * breakup puts it under. A line in a revenue's breakup is a segment's revenue. Ordered by what it is, then the files'.
 */
export function metricCatalog(lines: readonly StatementLine[], links: readonly LinkItem[]): Metric[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const parentOf = new Map<string, string>();
  // The main breakup first (the + shows it), then the other breakups for lines the main ones leave out.
  const bd = breakdowns(links, byId);
  for (const b of bd.values()) for (const c of b.main?.op === "SUM" ? b.main.children : []) if (!parentOf.has(c.id) && byId.has(b.main?.parentId ?? "")) parentOf.set(c.id, b.main?.parentId ?? "");
  const adds = (g: Parameters<typeof sumTies>[0]) => {
    const t = sumTies(g, byId);
    return !(t.shared >= 2 && t.ties / t.shared < 0.75);
  };
  for (const g of groupLinks(links)) if (g.op === "SUM" && byId.has(g.parentId) && adds(g)) for (const c of g.children) if (!parentOf.has(c.id)) parentOf.set(c.id, g.parentId);
  const driverKind = new Map<string, string>();
  for (const g of groupLinks(links)) if (g.op === "DRIVER" && g.driverKind) for (const c of g.children) if (!driverKind.has(c.id)) driverKind.set(c.id, g.driverKind);
  const revenueLike = (id: string | undefined): boolean => {
    const p = id ? byId.get(id) : undefined;
    return !!p && (p.std === "REV_OPS" || (p.unit === "INR_CR" && REVENUE.test(p.label) && !COST.test(p.label) && !PROFIT.test(p.label)));
  };
  const order = new Map(METRIC_WHATS.map((w, i) => [w, i]));
  return lines
    .map((l): Metric => {
      const pid = parentOf.get(l.id) ?? null;
      const p = pid ? byId.get(pid) : undefined;
      return {
        id: l.id,
        label: l.label,
        section: l.section,
        what: whatOf(l, driverKind.get(l.id) ?? null, revenueLike(pid ?? undefined)),
        unit: l.unit,
        unitText: unitText(l),
        type: typeOf(l),
        parent: p?.label ?? null,
        parentId: p ? p.id : null,
      };
    })
    .sort((a, b) => (order.get(a.what) ?? 99) - (order.get(b.what) ?? 99) || (byId.get(a.id)?.sortOrder ?? 0) - (byId.get(b.id)?.sortOrder ?? 0));
}

// ─── Compare ────────────────────────────────────────────────────────────────

export interface CompareIn {
  label: string;
  /** Series with the same unit key share an axis as they are; different ones are indexed */
  unitKey: string;
  values: (number | null)[];
}

export interface CompareOut {
  /** The series were indexed to 100 (their units differ) */
  indexed: boolean;
  /** The period index they were indexed at (the first where every series has a figure other than zero), or null */
  base: number | null;
  series: { label: string; values: (number | null)[] }[];
}

/**
 * The figures to chart a few metrics on one axis (dataviz: one y-axis, always). The same unit: as they are. Units that
 * differ: each indexed to 100 at the first period where all have a figure other than zero; with no such period, each at
 * its own first figure other than zero (and base is null, so the page can say so).
 */
export function compareSeries(input: readonly CompareIn[]): CompareOut {
  const units = new Set(input.map((s) => s.unitKey));
  if (units.size <= 1) return { indexed: false, base: null, series: input.map((s) => ({ label: s.label, values: [...s.values] })) };
  const n = Math.max(0, ...input.map((s) => s.values.length));
  let base: number | null = null;
  for (let i = 0; i < n; i++)
    if (input.every((s) => { const v = s.values[i]; return v != null && v !== 0 && Number.isFinite(v); })) {
      base = i;
      break;
    }
  const series = input.map((s) => {
    const at = base ?? s.values.findIndex((v) => v != null && v !== 0 && Number.isFinite(v));
    const b = at >= 0 ? s.values[at] : null;
    return { label: s.label, values: s.values.map((v) => (v == null || b == null || b === 0 ? null : (v / Math.abs(b)) * 100)) };
  });
  return { indexed: true, base, series };
}

export interface RatioOut {
  label: string;
  unit: "PCT" | "INR" | "TIMES";
  values: (number | null)[];
}

/**
 * A ratio of two metrics at each period (marketing as % of revenue; revenue per order): money over money as a
 * percentage; money over a count in rupees per unit (₹ Cr × 1e7 over the count, its thousands or lakhs scaled back);
 * anything else as times. Null where either has no figure or the denominator is zero.
 */
export function ratioSeries(
  num: { label: string; unit: StatementLine["unit"]; unitLabel?: string | null; values: (number | null)[] },
  den: { label: string; unit: StatementLine["unit"]; unitLabel?: string | null; values: (number | null)[] },
): RatioOut {
  const scaleOf = (x: typeof num) => (x.unit === "NUM" ? lineCountScale({ label: x.label, unitLabel: x.unitLabel ?? null }) : 1);
  const money = (x: typeof num) => x.unit === "INR_CR";
  let unit: RatioOut["unit"] = "TIMES";
  let k = scaleOf(num) / scaleOf(den);
  if (money(num) && money(den)) {
    unit = "PCT";
    k = 100;
  } else if (money(num) && den.unit === "NUM") {
    unit = "INR";
    k = 1e7 / scaleOf(den);
  } else if (num.unit === "PCT" || den.unit === "PCT") k = 1;
  const strip = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, "").trim() || s;
  const label = unit === "PCT" ? `${strip(num.label)} as % of ${strip(den.label)}` : unit === "INR" ? `${strip(num.label)} per ${strip(den.label).toLowerCase()}` : `${strip(num.label)} to ${strip(den.label)}`;
  const n = Math.max(num.values.length, den.values.length);
  const values: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    const a = num.values[i];
    const b = den.values[i];
    values.push(a == null || b == null || b === 0 || !Number.isFinite(a) || !Number.isFinite(b) ? null : (a / b) * k);
  }
  return { label, unit, values };
}

/** A metric's unit key for Compare: money, percent, or a count at its scale ("NUM:100000"). */
export const compareUnitKey = (l: Pick<StatementLine, "unit" | "unitLabel" | "label">): string => (l.unit === "NUM" ? `NUM:${lineCountScale(l)}` : l.unit);

/** One metric chosen in Compare: a line, or a ratio of two lines. */
export type ComparePick = { kind: "line"; id: string } | { kind: "ratio"; num: string; den: string };
export const comparePickKey = (p: ComparePick) => (p.kind === "line" ? p.id : `${p.num}/${p.den}`);

export interface CompareBuilt {
  key: string;
  label: string;
  /** The unit the figures are in: a line's own, or the ratio's (PCT, INR, TIMES) */
  unit: string;
  unitKey: string;
  values: (number | null)[];
}

/**
 * The series Compare shows for the chosen metrics over `periods` (the view's figure for each period). Used by the
 * Compare view and by the connector's compare_metrics tool (SPEC §18.2), so both show the same figures. A pick whose
 * line is missing is left out.
 */
export function compareBuild(picks: readonly ComparePick[], byId: ReadonlyMap<string, StatementLine>, periods: readonly string[]): CompareBuilt[] {
  const valuesOf = (l: StatementLine) => periods.map((p) => figure(l, p)?.value ?? null);
  return picks.flatMap((p): CompareBuilt[] => {
    if (p.kind === "line") {
      const l = byId.get(p.id);
      return l ? [{ key: comparePickKey(p), label: l.label, unit: l.unit as string, unitKey: compareUnitKey(l), values: valuesOf(l) }] : [];
    }
    const a = byId.get(p.num);
    const b = byId.get(p.den);
    if (!a || !b) return [];
    const r = ratioSeries({ ...a, values: valuesOf(a) }, { ...b, values: valuesOf(b) });
    return [{ key: comparePickKey(p), label: r.label, unit: r.unit as string, unitKey: r.unit, values: r.values }];
  });
}
