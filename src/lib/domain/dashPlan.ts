// Company numbers, version 2, phase 3 (SPEC §15.17): the dashboard plan. A strong model reads a company's line list
// (names, units, kinds; never figures) and proposes how its numbers should be shown: the business in a sentence, the
// metrics that matter for it and the charts. Code checks every item against the lines that exist and works out every
// figure; the model never supplies one. Pure and client-safe; unit-tested in tests/unit/dashPlan.test.ts.
import { z } from "zod";
import { lineKey, periodMonths, type LineUnit } from "./misHistory";
import { countScale, lineCountScale } from "./lineLinks";
import { growthPct, NM_MARGIN_PCT, NM_MIN_REVENUE } from "./numbersRules";
import type { Headline } from "./headline";
import { basisOf, type BasisSetting } from "./basis";
import { buildRatios, endMonth, figure, grainOf, partsTree, periodBefore, YEAR_BACK, type Grain, type StatementLine, type TableRow } from "./statements";

/** How a metric is worked out: a line as is, or one line over another. */
export const METRIC_AS = ["VALUE", "PCT", "TIMES", "PER_UNIT"] as const;
export type MetricAs = (typeof METRIC_AS)[number];
export const CHART_TYPES = ["TREND", "MIX", "BRIDGE"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

const idZ = z.string().trim().min(1).max(60);
export const metricZ = z.object({
  id: idZ,
  label: z.string().trim().min(1).max(80),
  as: z.enum(METRIC_AS),
  /** VALUE: the line shown */
  line: idZ.nullable(),
  /** PCT, TIMES, PER_UNIT: numerator and denominator lines */
  num: idZ.nullable(),
  den: idZ.nullable(),
  why: z.string().trim().max(300),
  /** The metric this one opens under in Business KPIs (a total under its main part), set by the team; never on a card */
  under: idZ.nullable().optional(),
});
export const chartZ = z.object({
  type: z.enum(CHART_TYPES),
  title: z.string().trim().min(1).max(80),
  /** TREND: the metric charted */
  metric: idZ.nullable(),
  /** MIX: the total line and its parts */
  total: idZ.nullable(),
  parts: z.array(idZ).max(8),
  why: z.string().trim().max(300),
});
export const planZ = z.object({
  business: z.string().trim().max(400),
  metrics: z.array(metricZ).max(12),
  charts: z.array(chartZ).max(12),
  /** Lines that split revenue (by product, segment, channel, geography): shown under Revenue + in the P&L, as Screener */
  segments: z.array(idZ).max(8).default([]),
  /**
   * The P&L between revenue and EBITDA as this kind of business reads it (2026-12-02): consumer brands Direct costs →
   * CM1 → Marketing → CM2 → Fixed costs; a manufacturer Materials → Gross margin → …. In order; a row with a parent
   * shows under it when opened; pct is the row's own margin line, shown under it.
   */
  pnl: z.array(z.object({ line: idZ, parent: idZ.nullable(), pct: idZ.nullable() })).max(40).default([]),
  /** The ratios that fit this business (2026-12-02): the standard ones that apply, and its own (yield on AUM, …) */
  stdRatios: z.array(z.enum(["debtor", "inventory", "payable", "ccc", "leverage", "roce", "roe"])).max(7).default([]),
  ratios: z.array(metricZ).max(6).default([]),
});
/** The standard ratios code works out from the statements (buildRatios). */
export const STD_RATIOS = ["debtor", "inventory", "payable", "ccc", "leverage", "roce", "roe"] as const;
export type PnlItem = DashPlan["pnl"][number];
/**
 * How many business KPIs a company gets: enough to read the business in a minute, not a data dump. SPEC §15.13 allows
 * 3–8; the model is asked for 3–6, and the team may add up to 8 (2026-12-11).
 */
export const MAX_KPIS = 8;
export type Metric = z.infer<typeof metricZ>;
export type PlanChart = z.infer<typeof chartZ>;
export type DashPlan = z.infer<typeof planZ>;
/** A plan as the model or an old stored row gives it (segments may be missing). */
export type DashPlanInput = z.input<typeof planZ>;

/** The JSON schema the model answers in (strict: every field required, nulls where a field doesn't apply). */
export const PLAN_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["business", "metrics", "charts", "segments", "pnl", "stdRatios", "ratios"],
  properties: {
    business: { type: "string", description: "How the company makes money, in one plain sentence" },
    metrics: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "as", "line", "num", "den", "why"],
        properties: {
          id: { type: "string", description: "Short id, e.g. m1" },
          label: { type: "string", description: "Sentence case, e.g. 'Paid AUM' or 'Revenue per subscriber'" },
          as: { type: "string", enum: [...METRIC_AS] },
          line: { type: ["string", "null"], description: "VALUE: the line id" },
          num: { type: ["string", "null"], description: "PCT, TIMES, PER_UNIT: numerator line id" },
          den: { type: ["string", "null"], description: "PCT, TIMES, PER_UNIT: denominator line id" },
          why: { type: "string", description: "Why it matters for this business, a few words" },
        },
      },
    },
    segments: {
      type: "array",
      items: { type: "string" },
      description: "Line ids that split revenue from operations into its parts (product, segment, channel or geography), 2 to 8, ₹ Cr flow lines that together make up revenue; [] when there is no such split",
    },
    stdRatios: {
      type: "array",
      items: { type: "string", enum: ["debtor", "inventory", "payable", "ccc", "leverage", "roce", "roe"] },
      description: "Standard ratios that mean something for this business: debtor, inventory, payable days and cash conversion cycle (ccc) only where goods and credit terms drive cash; leverage (net debt / EBITDA) where it borrows; roce, roe",
    },
    ratios: {
      type: "array",
      description: "0 to 6 ratios of this business's own, built like metrics (PCT, TIMES or PER_UNIT of two lines, or VALUE of a ratio line the files give)",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "as", "line", "num", "den", "why"],
        properties: {
          id: { type: "string" },
          label: { type: "string", description: "e.g. 'Revenue yield on AUM', 'Cost to income', 'Marketing to revenue'" },
          as: { type: "string", enum: [...METRIC_AS] },
          line: { type: ["string", "null"] },
          num: { type: ["string", "null"] },
          den: { type: ["string", "null"] },
          why: { type: "string" },
        },
      },
    },
    pnl: {
      type: "array",
      description: "The P&L rows between revenue and EBITDA, in the order this kind of business reads them",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["line", "parent", "pct"],
        properties: {
          line: { type: "string", description: "A ₹ Cr line id: a cost, a subtotal (CM1, gross profit) or a detail" },
          parent: { type: ["string", "null"], description: "null for a main row; for a detail, the main row's line id it opens under" },
          pct: { type: ["string", "null"], description: "Main rows only: the line id of its own % of revenue (CM1 %), if the files give one" },
        },
      },
    },
    charts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "title", "metric", "total", "parts", "why"],
        properties: {
          type: { type: "string", enum: [...CHART_TYPES] },
          title: { type: "string" },
          metric: { type: ["string", "null"], description: "TREND: a metric id from metrics" },
          total: { type: ["string", "null"], description: "MIX: the total's line id" },
          parts: { type: "array", items: { type: "string" }, description: "MIX: the parts' line ids (2 to 8)" },
          why: { type: "string" },
        },
      },
    },
  },
};

/** A short fingerprint of a line list, so a plan made for other lines shows as out of date. */
export function linesKey(lines: Pick<StatementLine, "id" | "label">[]): string {
  const s = lines
    .map((l) => `${l.id}:${lineKey(l.label)}`)
    .sort()
    .join("|");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${lines.length}-${(h >>> 0).toString(36)}`;
}

/** The unit a metric's figures are in: a line's own unit, %, times, or rupees per unit. */
export type MetricUnit = LineUnit | "TIMES" | "INR";

export function metricUnit(m: Metric, byId: ReadonlyMap<string, StatementLine>): MetricUnit {
  if (m.as === "VALUE") return byId.get(m.line ?? "")?.unit ?? "NUM";
  return m.as === "PCT" ? "PCT" : m.as === "TIMES" ? "TIMES" : "INR";
}

/**
 * Keeps only what can be shown (SPEC §15.17: the plan uses only lines that exist): every line id must be one of the
 * company's lines; a percentage divides like by like; a per-unit figure divides money by a count; a mix's parts share
 * the total's unit; a trend charts a kept metric; one bridge, and only when revenue and PAT exist. At most 8 metrics
 * and 8 charts. Returns null when no metric survives.
 */
export function checkPlan(raw: DashPlanInput, lines: StatementLine[]): { plan: DashPlan; dropped: number } | null {
  const byId = new Map(lines.map((l) => [l.id, l]));
  let dropped = 0;
  const metrics: Metric[] = [];
  const ids = new Set<string>();
  for (const m of raw.metrics) {
    const ok = !ids.has(m.id) && metrics.length < MAX_KPIS && metricFits(m, byId);
    if (!ok) {
      dropped++;
      continue;
    }
    ids.add(m.id);
    // A metric opens under one listed before it, or under none.
    const under = m.under && ids.has(m.under) && m.under !== m.id ? m.under : null;
    metrics.push({ ...(m.as === "VALUE" ? { ...m, num: null, den: null } : { ...m, line: null }), under });
  }
  if (!metrics.length) return null;
  const charts: PlanChart[] = [];
  const hasStd = (code: string) => lines.some((l) => l.std === code);
  for (const c of raw.charts) {
    const ok = (() => {
      if (charts.length >= 8) return false;
      if (c.type === "TREND") return !!c.metric && ids.has(c.metric) && !charts.some((x) => x.type === "TREND" && x.metric === c.metric);
      if (c.type === "BRIDGE") return hasStd("REV_OPS") && hasStd("PAT") && !charts.some((x) => x.type === "BRIDGE");
      const t = byId.get(c.total ?? "");
      const parts = [...new Set(c.parts)].filter((p) => p !== t?.id);
      return !!t && parts.length >= 2 && parts.every((p) => byId.get(p)?.unit === t.unit);
    })();
    if (!ok) {
      dropped++;
      continue;
    }
    charts.push(
      c.type === "TREND"
        ? { ...c, total: null, parts: [] }
        : c.type === "BRIDGE"
          ? { ...c, metric: null, total: null, parts: [] }
          : { ...c, metric: null, parts: [...new Set(c.parts)].filter((p) => p !== c.total) },
    );
  }
  const segments = checkSegments(raw.segments ?? [], lines);
  dropped += (raw.segments ?? []).length - segments.length;
  const pnl = checkPnl(raw.pnl ?? [], lines, segments);
  dropped += (raw.pnl ?? []).length - pnl.length;
  const stdRatios = [...new Set(raw.stdRatios ?? [])];
  const ratioIds = new Set<string>();
  const ratios = (raw.ratios ?? []).filter((m) => {
    if (ratioIds.has(m.id) || ratioIds.size >= 6 || !metricFits(m, byId)) return false;
    ratioIds.add(m.id);
    return true;
  }).map((m) => (m.as === "VALUE" ? { ...m, num: null, den: null } : { ...m, line: null }));
  dropped += (raw.ratios ?? []).length - ratios.length;
  return { plan: { business: raw.business, metrics, charts, segments, pnl, stdRatios, ratios }, dropped };
}

// What a count's unit label multiplies by lives with the business map's rates (one rule for both).
export { countScale };

/** Whether a metric can be worked out: its lines exist; a % divides like by like; a per-unit figure is money over a count. */
export function metricFits(m: Metric, byId: ReadonlyMap<string, StatementLine>): boolean {
  if (m.as === "VALUE") return !!m.line && byId.has(m.line);
  const n = byId.get(m.num ?? "");
  const d = byId.get(m.den ?? "");
  if (!n || !d || n.id === d.id) return false;
  if (n.unit === "PCT" || d.unit === "PCT") return false;
  if (m.as === "PCT") return n.unit === d.unit;
  if (m.as === "PER_UNIT") return n.unit === "INR_CR" && d.unit === "NUM";
  return true;
}

/** Standard lines that sit at or below EBITDA: never part of the operating P&L the plan lays out. */
const BELOW_EBITDA = new Set(["REV_OPS", "EBITDA", "DEP", "FIN_COST", "EXCEPTIONAL", "PBT", "TAX", "PAT", "OTHER_INC", "TOTAL_INC"]);

/**
 * The plan's P&L rows, kept only when they make sense (2026-12-02): a ₹ Cr flow line the company has, not revenue,
 * EBITDA or anything below it, not a revenue segment, each once; a detail's parent is a main row above it; a main row's
 * % is a percentage line. A detail whose parent was dropped goes too.
 */
export function checkPnl(items: PnlItem[], lines: StatementLine[], segments: readonly string[] = []): PnlItem[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out: PnlItem[] = [];
  const seen = new Set<string>(segments);
  const tops = new Set<string>();
  for (const it of items) {
    const l = byId.get(it.line);
    if (!l || seen.has(l.id) || l.unit !== "INR_CR" || l.kind !== "FLOW" || (l.std && BELOW_EBITDA.has(l.std))) continue;
    if (it.parent !== null && !tops.has(it.parent)) continue;
    const pct = it.pct && it.parent === null && byId.get(it.pct)?.unit === "PCT" && !seen.has(it.pct) ? it.pct : null;
    out.push({ line: l.id, parent: it.parent, pct });
    seen.add(l.id);
    if (pct) seen.add(pct);
    if (it.parent === null) tops.add(l.id);
  }
  return out;
}

/**
 * Revenue's parts as the plan names them, kept only when they are ₹ Cr flow lines the company has, are not a standard
 * line, and add up to revenue (within 15%) in the latest period where revenue and at least two parts have figures.
 * Fewer than two parts, or parts that don't add up, give none: a wrong split is worse than no split.
 */
export function checkSegments(ids: string[], lines: StatementLine[]): string[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const rev = lines.find((l) => l.std === "REV_OPS" && l.kind !== "RATIO");
  if (!rev) return [];
  const parts = [...new Set(ids)].map((id) => byId.get(id)).filter((l): l is StatementLine => !!l && l.unit === "INR_CR" && l.kind === "FLOW" && !l.std && l.id !== rev.id);
  if (parts.length < 2) return [];
  const periods = [...new Set(parts.flatMap((l) => Object.keys(l.values)))].sort().reverse();
  for (const p of periods) {
    const r = figure(rev, p)?.value;
    const vs = parts.map((l) => figure(l, p)?.value ?? null).filter((v): v is number => v !== null);
    if (r == null || r <= 0 || vs.length < 2) continue;
    const sum = vs.reduce((a, b) => a + b, 0);
    return sum >= r * 0.85 && sum <= r * 1.15 ? parts.map((l) => l.id) : [];
  }
  return [];
}

/**
 * The plan code makes when there is no model plan yet: revenue, EBITDA and its margin, PAT, gross margin; a trend of
 * each; revenue's parts when it has them; the bridge.
 */
export function defaultPlan(lines: StatementLine[], periods: string[] = []): DashPlan {
  const std = (code: string) => lines.find((l) => l.std === code && l.kind !== "RATIO");
  const rev = std("REV_OPS");
  const metrics: Metric[] = [];
  const add = (code: string, label: string) => {
    const l = std(code);
    if (l) metrics.push({ id: code.toLowerCase(), label, as: "VALUE", line: l.id, num: null, den: null, why: "" });
  };
  const margin = (code: string, label: string) => {
    const l = std(code);
    if (l && rev) metrics.push({ id: `${code.toLowerCase()}_pct`, label, as: "PCT", line: null, num: l.id, den: rev.id, why: "" });
  };
  add("REV_OPS", "Revenue");
  margin("GROSS_PROFIT", "Gross margin");
  add("EBITDA", "EBITDA");
  margin("EBITDA", "EBITDA margin");
  add("PAT", "PAT");
  if (!metrics.length) {
    // No standard lines: the first few money lines that have figures.
    for (const l of lines.filter((x) => x.unit === "INR_CR" && x.kind !== "RATIO").slice(0, 4)) {
      metrics.push({ id: l.id, label: l.label, as: "VALUE", line: l.id, num: null, den: null, why: "" });
    }
  }
  const charts: PlanChart[] = metrics.map((m) => ({ type: "TREND", title: m.label, metric: m.id, total: null, parts: [], why: "" }));
  if (rev) {
    const parts = partsTree(lines, periods).get(rev.id) ?? [];
    if (parts.length >= 2) charts.push({ type: "MIX", title: "Revenue mix", metric: null, total: rev.id, parts: parts.slice(0, 8), why: "" });
  }
  if (rev && std("PAT")) charts.push({ type: "BRIDGE", title: "Revenue to PAT", metric: null, total: null, parts: [], why: "" });
  return { business: "", metrics, charts, segments: [], pnl: [], stdRatios: [], ratios: [] };
}

// ─── Figures ────────────────────────────────────────────────────────────────

/** A metric's figure for a period, worked out from its lines (a ratio from the period's own figures). */
export function metricValue(m: Metric, byId: ReadonlyMap<string, StatementLine>, period: string): number | null {
  if (m.as === "VALUE") {
    const l = byId.get(m.line ?? "");
    return l ? (figure(l, period)?.value ?? null) : null;
  }
  const n = byId.get(m.num ?? "");
  const d = byId.get(m.den ?? "");
  if (!n || !d) return null;
  const raw = figure(n, period)?.value;
  const b = figure(d, period)?.value;
  if (raw == null || b == null || b === 0) return null;
  // A % of a flow over a balance (revenue yield on AUM, PAT over net worth) is a yearly rate: a quarter's flow counts
  // four times. Per-unit figures stay per period (revenue per subscriber in the quarter).
  const months = periodMonths(period).length;
  const a = m.as === "PCT" && n.kind === "FLOW" && d.kind === "STOCK" && months > 0 ? (raw * 12) / months : raw;
  if (m.as === "PCT") return (a / b) * 100;
  // ₹ Cr per unit → ₹ per unit; a count kept in thousands, lakhs or millions is scaled back first (2026-12-02:
  // made-up figures: 2,400 "(000s)" active investors would make revenue per investor ₹62,500 instead of ₹63).
  if (m.as === "PER_UNIT") return (a * 1e7) / (b * lineCountScale(d));
  return a / b;
}

const monthIdx = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return (y ?? 0) * 12 + (mo ?? 1) - 1;
};

export { periodBefore, YEAR_BACK };

// ─── Key figures (Tier 1, the same for every company) ───────────────────────

/** At most this many cards on top of the numbers page. */
export const MAX_KEY_FIGURES = 8;

export interface KeyFigure {
  id: string;
  label: string;
  unit: MetricUnit;
  /** A count's unit as the files name it ("orders", "lakh"), when known */
  unitLabel: string | null;
  /** At the period every card shows; null where this figure has none for it */
  value: number | null;
  period: string;
  /** Where value is null: the last figure in range, and its period (shown small) */
  last: { value: number; period: string } | null;
  /** Change on the same period a year earlier, and on the period before */
  yoy: { text: string; up: boolean; nm?: boolean } | null;
  prev: { text: string; up: boolean; nm?: boolean } | null;
  /** For a sparkline: the figure over the periods in range */
  trend: (number | null)[];
}

/**
 * The key figures at the top of the page (SPEC §15.17, funds' "Tier 1"): revenue, EBITDA, PAT and net debt (or
 * borrowings, or cash), then the company's own business KPIs from the plan, eight cards at most. Every card shows the
 * same period (2026-12-06): the latest in range with revenue (else with any of them); a card with no figure for it shows
 * "–" and its last figure in range, small. Revenue and EBITDA are the P&L's own headline rows where the page has a P&L
 * from the MIS (`headline`: smallcase's Net revenue CASE + AMC and Group EBITDA, Mokobara's Adjusted EBITDA). A figure
 * the company doesn't have in range is left out.
 */
export function keyFigures(
  lines: StatementLine[],
  periods: string[],
  grain: Grain,
  extra: Metric[] = [],
  headline: { revenue?: StatementLine; ebitda?: StatementLine } = {},
  /** The columns' accounting basis: no growth across a basis break (SPEC §15.20, 2026-12-12) */
  basis: BasisSetting | null = null,
): KeyFigure[] {
  const heads = [headline.revenue, headline.ebitda].filter((l): l is StatementLine => !!l);
  lines = [...heads, ...lines];
  const std = (code: string) => heads.find((l) => l.std === code) ?? lines.find((l) => l.std === code && l.kind !== "RATIO");
  const value = (code: string, label: string): Metric | null => {
    const l = std(code);
    return l ? { id: code.toLowerCase(), label, as: "VALUE", line: l.id, num: null, den: null, why: "" } : null;
  };
  const ebitda = std("EBITDA");
  // One row of cards a partner reads in seconds (as funds' "Tier 1"): four financials, then the business's own KPIs,
  // at most eight in all. The rest is in the tables.
  const money = [
    value("REV_OPS", "Revenue"),
    ebitda ? value("EBITDA", "EBITDA") : null,
    value("PAT", "PAT"),
    std("NET_DEBT") ? value("NET_DEBT", "Net debt") : std("DEBT") ? value("DEBT", "Borrowings") : value("CASH", "Cash"),
  ].filter((m): m is Metric => !!m);
  const metrics: Metric[] = [...money, ...extra];
  const byId = new Map(lines.map((l) => [l.id, l]));
  const atOf = (m: Metric) => (p: string | null) => (p ? metricValue(m, byId, p) : null);
  // The one period every card shows.
  const common = (money[0] && lastWith(periods, atOf(money[0]))) ?? metrics.map((m) => lastWith(periods, atOf(m))).filter((p): p is string => !!p).sort((a, b) => periods.indexOf(b) - periods.indexOf(a))[0];
  if (!common) return [];
  const seen = new Set<string>();
  const out: KeyFigure[] = [];
  for (const m of metrics) {
    if (out.length >= MAX_KEY_FIGURES) break;
    // A business KPI that repeats a standard figure above is left out.
    const sig = `${m.as}:${m.line ?? ""}:${m.num ?? ""}:${m.den ?? ""}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const at = atOf(m);
    const v = at(common);
    const lp = v === null ? lastWith(periods, at) : common;
    const lv = at(lp);
    if (!lp || lv === null) continue;
    const unit = metricUnit(m, byId);
    out.push({
      id: m.id,
      label: m.label,
      unit,
      unitLabel: m.as === "VALUE" && unit === "NUM" ? (byId.get(m.line ?? "")?.unitLabel ?? null) : null,
      value: v,
      period: common,
      last: v === null ? { value: lv, period: lp } : null,
      yoy: v === null ? null : sameBasis(basis, common, periodBefore(common, YEAR_BACK[grain])) ? change(v, at(periodBefore(common, YEAR_BACK[grain])), unit) : NM_CHANGE,
      prev: v === null || grain === "Y" ? null : sameBasis(basis, common, periodBefore(common, 1)) ? change(v, at(periodBefore(common, 1)), unit) : NM_CHANGE,
      trend: dropSpikes(periods.map((q) => at(q))),
    });
  }
  return out;
}

/** A change across a basis break means nothing (IGAAP standalone against Ind AS consolidated): shown as n.m. */
const NM_CHANGE = { text: "n.m.", up: false, nm: true } as const;
/** Whether two periods' columns are on one accounting basis (no setting: one basis). */
export function sameBasis(basis: BasisSetting | null, a: string | null, b: string | null): boolean {
  if (!basis || !a || !b) return true;
  return basisOf(basis, a) === basisOf(basis, b);
}

/** Change from b to a: percentage points for percentages, else %; null when it means nothing (from 0 or a sign flip). */
export function change(a: number | null, b: number | null, unit: MetricUnit): { text: string; up: boolean; nm?: boolean } | null {
  if (a == null || b == null) return null;
  if (unit === "PCT") {
    const d = a - b;
    return { text: `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pp`, up: d >= 0 };
  }
  // n.m. where the earlier figure is zero or negative, or the change is beyond 500% (SPEC §15.20).
  const g = growthPct(a, b);
  if (g === "nm" || g === null) return { text: "n.m.", up: false, nm: true };
  const pct = g;
  const n = Math.abs(pct);
  // From a tiny base the change is huge: whole numbers, grouped ("+5,261%").
  const s = n >= 100 ? Math.round(n).toLocaleString("en-IN") : n.toFixed(1);
  return { text: `${pct >= 0 ? "+" : "−"}${s}%`, up: pct >= 0 };
}

/** A metric's figure for display: ₹ Cr with 2 decimals, % to 1, times to 2 ("1.25x"), rupees grouped, counts grouped. */
export function fmtMetric(v: number | null, unit: MetricUnit): string {
  if (v === null || !Number.isFinite(v)) return "–";
  const neg = v < 0;
  const a = Math.abs(v);
  let s: string;
  if (unit === "PCT") s = `${a.toFixed(1)}%`;
  else if (unit === "TIMES") s = `${a.toFixed(2)}x`;
  else if (unit === "INR") s = `₹${a.toLocaleString("en-IN", { maximumFractionDigits: a >= 100 ? 0 : 2 })}`;
  else if (unit === "INR_CR") s = a.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  else s = a.toLocaleString("en-IN", { maximumFractionDigits: a >= 100 ? 0 : 2 });
  return neg ? `(${s})` : s;
}

// ─── Charts ─────────────────────────────────────────────────────────────────

export interface ChartSeries {
  label: string;
  values: (number | null)[];
}
/**
 * A chart of the Charts section (SPEC §15.17, 2026-12-01). pair: an amount as bars (one series, or stacked parts)
 * with, lined up under it, its % as a line; lines: series on one axis; kpi: one business KPI, small.
 */
export type ChartDef =
  | { kind: "pair"; id: string; title: string; unit: MetricUnit; top: ChartSeries[]; stacked: boolean; bottom: ChartSeries[] }
  | { kind: "lines"; id: string; title: string; unit: MetricUnit; series: ChartSeries[] }
  | { kind: "kpi"; id: string; title: string; unit: MetricUnit; series: ChartSeries[] };

const hasData = (s: ChartSeries) => s.values.some((v) => v !== null && v !== 0);
/** A line needs two points to say anything. */
const hasLine = (s: ChartSeries) => s.values.filter((v) => v !== null && v !== 0).length >= 2;

/**
 * The Charts section, worked out by code from the lines (only what a company has): revenue with its YoY growth;
 * EBITDA and PAT with their margins; revenue mix; costs as % of revenue; cash and borrowings; working-capital days;
 * returns; then one small chart per business KPI from the plan. A chart with nothing but zeros or blanks is left out.
 */
export function chartSet(lines: StatementLine[], periods: string[], kpis: Metric[] = [], headline: Headline = {}, basis: BasisSetting | null = null): ChartDef[] {
  const stdLine = (code: string) => lines.find((l) => l.std === code && l.kind !== "RATIO");
  // The one revenue and the one EBITDA of the page (SPEC §15.20): the tile's, the chip's, the P&L's.
  const std = (code: string) => (code === "REV_OPS" ? (headline.revenue ?? stdLine(code)) : code === "EBITDA" ? (headline.ebitda ?? stdLine(code)) : stdLine(code));
  const series = (l: StatementLine | undefined, label?: string): ChartSeries | null =>
    l ? { label: label ?? l.label, values: periods.map((p) => figure(l, p)?.value ?? null) } : null;
  // A margin over the revenue of the same period; n.m. (left out) where it means nothing (SPEC §15.20).
  const ratio = (a: ChartSeries | null, b: ChartSeries | null, label: string, scale = 100): ChartSeries | null =>
    a && b
      ? {
          label,
          values: a.values.map((v, i) => {
            const r = b.values[i];
            if (v === null || !r) return null;
            if (scale === 100 && (Math.abs(r) < NM_MIN_REVENUE || Math.abs((v / r) * 100) > NM_MARGIN_PCT)) return null;
            return (v / r) * scale;
          }),
        }
      : null;
  const out: ChartDef[] = [];
  const rev = series(std("REV_OPS"), "Revenue");
  if (rev && hasData(rev)) {
    const yoy: ChartSeries = {
      label: "YoY growth",
      values: periods.map((p, i) => {
        const g = grainOf(p);
        const b = g ? periodBefore(p, YEAR_BACK[g]) : null;
        const l = std("REV_OPS");
        const prev = b && l ? (figure(l, b)?.value ?? null) : null;
        const v = rev.values[i] ?? null;
        const gr = v !== null && v >= 0 && sameBasis(basis, p, b) ? growthPct(v, prev) : null;
        return gr === "nm" ? null : gr;
      }),
    };
    out.push({ kind: "pair", id: "revenue", title: "Revenue", unit: "INR_CR", top: [rev], stacked: false, bottom: hasLine(yoy) ? [yoy] : [] });
  }
  for (const [code, title, mLabel] of [
    ["EBITDA", "EBITDA", "EBITDA margin"],
    ["PAT", "PAT", "PAT margin"],
  ] as const) {
    const s = series(std(code), title);
    if (!s || !hasData(s)) continue;
    const m = ratio(s, rev, mLabel);
    out.push({ kind: "pair", id: code.toLowerCase(), title, unit: "INR_CR", top: [s], stacked: false, bottom: m && hasLine(m) ? [m] : [] });
  }
  // The mix is the standard revenue line's parts (a spec headline row has no parts tree).
  const revLine = stdLine("REV_OPS");
  if (revLine) {
    const kids = (partsTree(lines, periods).get(revLine.id) ?? []).map((id) => lines.find((l) => l.id === id)).filter((l): l is StatementLine => !!l && l.unit === revLine.unit);
    const parts = kids.map((l) => series(l)).filter((s): s is ChartSeries => !!s && hasData(s));
    // Only a current mix: parts that stopped being reported a while ago would show a stale picture.
    const n = periods.length;
    const current = parts.filter((s) => s.values.slice(Math.max(0, n - 2)).some((v) => v !== null)).length >= 2;
    if (parts.length >= 2 && current) out.push({ kind: "pair", id: "mix", title: "Revenue mix", unit: "INR_CR", top: parts.slice(0, 7), stacked: true, bottom: [] });
  }
  const costs = (
    [
      ["COGS", "Materials"],
      ["EMPLOYEE", "Employee cost"],
      ["OTHER_EXP", "Other expenses"],
    ] as const
  )
    .map(([code, label]) => {
      const s = series(std(code));
      return s ? ratio({ label, values: s.values.map((v) => (v === null ? null : Math.abs(v))) }, rev, label) : null;
    })
    .filter((s): s is ChartSeries => !!s && hasLine(s));
  if (costs.length) out.push({ kind: "lines", id: "costs", title: "Costs, % of revenue", unit: "PCT", series: costs });
  const cash = [series(std("CASH"), "Cash"), series(std("DEBT"), "Borrowings")].filter((s): s is ChartSeries => !!s && hasLine(s));
  if (cash.length) out.push({ kind: "lines", id: "cash", title: "Cash and borrowings", unit: "INR_CR", series: cash });
  const ratios = buildRatios(lines, periods);
  const days = ratios.filter((r) => /days|cycle/i.test(r.label)).map((r) => ({ label: r.label, values: r.cells.map((c) => c.value) }));
  if (days.some(hasLine)) out.push({ kind: "lines", id: "wc", title: "Working capital, days", unit: "NUM", series: days.filter(hasLine) });
  const returns = ratios.filter((r) => r.unit === "PCT").map((r) => ({ label: r.label.replace(" %", ""), values: r.cells.map((c) => c.value) }));
  if (returns.some(hasLine)) out.push({ kind: "lines", id: "returns", title: "Returns, %", unit: "PCT", series: returns.filter(hasLine) });

  const byId = new Map(lines.map((l) => [l.id, l]));
  const shown = new Set([stdLine("REV_OPS")?.id, stdLine("EBITDA")?.id, std("PAT")?.id, std("CASH")?.id, std("DEBT")?.id].filter(Boolean));
  for (const m of kpis) {
    if (m.as === "VALUE" && shown.has(m.line ?? "")) continue;
    const s: ChartSeries = { label: m.label, values: dropSpikes(periods.map((p) => metricValue(m, byId, p))) };
    if (hasData(s)) out.push({ kind: "kpi", id: `kpi:${m.id}`, title: m.label, unit: metricUnit(m, byId), series: [s] });
  }
  return out;
}

/**
 * Whether a business KPI's figures are fit to put on top and in a chart (SPEC §15.17): reported in at least 60% of the
 * periods from its first to its last, no ten-fold jump between neighbouring figures (a unit changed between files),
 * and, for a percentage the plan worked out, nothing above 150% (a ratio of mismatched figures). It stays in the
 * Business KPIs table either way.
 */
export function kpiUsable(m: Metric, byId: ReadonlyMap<string, StatementLine>, periods: string[]): boolean {
  const vs = dropSpikes(periods.map((p) => metricValue(m, byId, p)));
  const idx = vs.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (idx.length < 2) return idx.length === 1 && idx[0] === periods.length - 1;
  const first = idx[0] ?? 0;
  const last = idx[idx.length - 1] ?? 0;
  if (idx.length < 0.6 * (last - first + 1)) return false;
  const known = idx.map((i) => vs[i] as number);
  for (let i = 1; i < known.length; i++) {
    const a = Math.abs(known[i - 1] ?? 0);
    const b = Math.abs(known[i] ?? 0);
    if (a > 0 && b > 0 && (a / b > 10 || b / a > 10)) return false;
  }
  if (m.as === "PCT" && known.some((v) => v > 150)) return false;
  return true;
}

/**
 * A lone figure ten times off both its neighbours (a unit read wrongly in one file: 1,640 thousand, then 25.1, then
 * 1,705; made-up figures) is blanked for cards and charts, so one bad reading doesn't throw out a KPI. The tables still show it.
 */
export function dropSpikes(vs: (number | null)[]): (number | null)[] {
  const known = vs.map((v, i) => (v === null || v === 0 ? -1 : i)).filter((i) => i >= 0);
  const out = [...vs];
  const off = (a: number, b: number) => {
    const r = Math.abs(a) / Math.abs(b);
    return r > 10 || r < 0.1;
  };
  for (let k = 0; k < known.length; k++) {
    const i = known[k] ?? 0;
    const v = vs[i] as number;
    const before = k > 0 ? (vs[known[k - 1] ?? 0] as number) : null;
    const after = k < known.length - 1 ? (vs[known[k + 1] ?? 0] as number) : null;
    // Both neighbours off, and they agree with each other: the middle one is the odd one out.
    if (before !== null && after !== null && off(v, before) && off(v, after) && !off(before, after)) out[i] = null;
  }
  return out;
}

/**
 * The Business KPIs table's rows (SPEC §15.17): the plan's KPIs as the analyst names them, worked out by code from
 * their lines, the first (the North Star) in bold. Hovering a figure says where it came from: its line, or the two
 * lines it divides. A KPI with no figure in range is left out.
 */
export function kpiRows(metrics: Metric[], lines: StatementLine[], periods: string[], issues: ReadonlySet<string> = new Set(), northStar = true): TableRow[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const name = (id: string | null) => byId.get(id ?? "")?.label ?? "?";
  const rows = metrics
    .map((m, i): TableRow => {
      const unit = metricUnit(m, byId);
      const src = m.as === "VALUE" ? `From "${name(m.line)}"` : `"${name(m.num)}" ${m.as === "PCT" ? "as % of" : "over"} "${name(m.den)}"`;
      const lineIds = m.as === "VALUE" ? [m.line] : [m.num, m.den];
      const under = m.under && metrics.some((x) => x.id === m.under) ? `kpi:${m.under}` : null;
      return {
        id: `kpi:${m.id}`,
        label: m.label,
        unit,
        unitLabel: m.as === "VALUE" && unit === "NUM" ? (byId.get(m.line ?? "")?.unitLabel ?? null) : unit === "INR" ? "₹ per unit" : null,
        kind: "FLOW",
        depth: under ? 1 : 0,
        key: northStar && i === 0,
        children: [],
        parent: under,
        group: "",
        cells: periods.map((p) => ({ value: metricValue(m, byId, p), how: m.why ? `${src}. ${m.why}` : src, issue: lineIds.some((id) => id && issues.has(`${id}|${p}`)) })),
        ttm: null,
      };
    })
    .filter((r) => r.cells.some((c) => c.value !== null));
  // A metric set under another opens beneath it (the group's total under the company's own figure).
  const out: TableRow[] = [];
  for (const r of rows.filter((x) => !x.parent || !rows.some((y) => y.id === x.parent))) {
    const kids = rows.filter((x) => x.parent === r.id);
    out.push({ ...r, children: kids.map((k) => k.id) }, ...kids);
  }
  return out.map((r) => (r.parent && !out.some((y) => y.id === r.parent) ? { ...r, parent: null, depth: 0 } : r));
}

/** The plan's metrics that are the company's own (not a standard P&L or balance-sheet figure, which always show). */
export function businessKpis(plan: DashPlan, lines: StatementLine[]): Metric[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const standard = (id: string | null) => !!id && !!byId.get(id)?.std;
  return plan.metrics.filter((m) => (m.as === "VALUE" ? !standard(m.line) : !(standard(m.num) && standard(m.den))));
}

// ─── Bridge ─────────────────────────────────────────────────────────────────

export interface BridgeStep {
  label: string;
  /** For a step, the change (negative for a cost); for a total, the total */
  value: number;
  total: boolean;
}

/**
 * Revenue to PAT for one period, from the standard lines the company has (SPEC §15.17): revenue, less cost of
 * materials, employee cost and other expenses, to EBITDA; plus other income, less depreciation, finance cost and tax,
 * to PAT. Costs count as costs whatever sign the file printed them with. Whatever the listed lines don't explain shows
 * as "Other items", so the bridge always lands on the PAT the files give. Null without revenue and PAT.
 */
export function bridgeSteps(lines: StatementLine[], period: string): BridgeStep[] | null {
  const v = (code: string) => {
    const l = lines.find((x) => x.std === code && x.kind !== "RATIO");
    return l ? (figure(l, period)?.value ?? null) : null;
  };
  const rev = v("REV_OPS");
  const pat = v("PAT");
  if (rev == null || pat == null) return null;
  const steps: BridgeStep[] = [{ label: "Revenue", value: rev, total: true }];
  let run = rev;
  const cost = (code: string, label: string) => {
    const x = v(code);
    if (x == null || x === 0) return;
    steps.push({ label, value: -Math.abs(x), total: false });
    run -= Math.abs(x);
  };
  const other = (label: string, to: number) => {
    const gap = to - run;
    if (Math.abs(gap) > Math.max(0.005, Math.abs(rev) * 0.001)) steps.push({ label, value: gap, total: false });
    run = to;
  };
  // Short names: they sit under narrow bars.
  cost("COGS", "Materials");
  cost("EMPLOYEE", "Employees");
  cost("OTHER_EXP", "Other exp.");
  const ebitda = v("EBITDA");
  if (ebitda != null) {
    other("Other", ebitda);
    steps.push({ label: "EBITDA", value: ebitda, total: true });
  }
  const oi = v("OTHER_INC");
  if (oi != null && oi !== 0) {
    steps.push({ label: "Other inc.", value: oi, total: false });
    run += oi;
  }
  cost("DEP", "D&A");
  cost("FIN_COST", "Finance");
  cost("TAX", "Tax");
  other("Other", pat);
  steps.push({ label: "PAT", value: pat, total: true });
  return steps;
}

// ─── Growth (Screener's "compounded growth") ────────────────────────────────

export interface GrowthRow {
  label: string;
  /** Last four quarters against the four before, % */
  ttm: number | null;
  /** Compounded annual growth over 1, 3 and 5 financial years to the latest full year, % */
  y1: number | null;
  y3: number | null;
  y5: number | null;
  /** The latest full year used */
  year: string | null;
}

const GROWTH_LINES: [string, string][] = [
  ["REV_OPS", "Revenue"],
  ["EBITDA", "EBITDA"],
  ["PAT", "PAT"],
];

/**
 * Compounded growth of revenue, EBITDA and PAT (SPEC §15.17 phase 3), from figures saved or worked out: TTM is the
 * last four quarters against the four before; 1, 3 and 5 years compound from the latest financial year with a full
 * figure. Growth from or to a loss means nothing and shows as none. Rows with no growth at all are left out.
 */
export function growthTable(lines: StatementLine[], quarters: string[], years: string[]): GrowthRow[] {
  const rows: GrowthRow[] = [];
  for (const [code, label] of GROWTH_LINES) {
    const l = lines.find((x) => x.std === code && x.kind === "FLOW");
    if (!l) continue;
    const v = (p: string | null) => (p ? (figure(l, p)?.value ?? null) : null);
    const cagr = (a: number | null, b: number | null, n: number) => (a !== null && b !== null && a > 0 && b > 0 ? (Math.pow(a / b, 1 / n) - 1) * 100 : null);
    const lastQ = lastWith(quarters, v);
    let ttm: number | null = null;
    if (lastQ) {
      const sum = (from: number) => {
        const vs = [0, 1, 2, 3].map((k) => v(periodBefore(lastQ, from + k)));
        return vs.every((x) => x !== null) ? (vs as number[]).reduce((a, b) => a + b, 0) : null;
      };
      ttm = cagr(sum(0), sum(4), 1);
    }
    const year = lastWith(years, v);
    const row: GrowthRow = {
      label,
      ttm,
      y1: year ? cagr(v(year), v(periodBefore(year, 1)), 1) : null,
      y3: year ? cagr(v(year), v(periodBefore(year, 3)), 3) : null,
      y5: year ? cagr(v(year), v(periodBefore(year, 5)), 5) : null,
      year,
    };
    if ([row.ttm, row.y1, row.y3, row.y5].some((x) => x !== null)) rows.push(row);
  }
  return rows;
}

/** The latest month any line has a figure for (how fresh the numbers are). */
export function latestMonth(lines: StatementLine[]): string | null {
  let best: string | null = null;
  for (const l of lines) for (const p of Object.keys(l.values)) {
    const m = endMonth(p);
    if (m && (!best || m > best)) best = m;
  }
  return best;
}

/** The last period in the list where a metric has a figure. */
export function lastWith(periods: string[], f: (p: string) => number | null): string | null {
  for (let i = periods.length - 1; i >= 0; i--) if (f(periods[i] ?? "") !== null) return periods[i] ?? null;
  return null;
}

/** The months under a quarter or year that have figures, so a click can open them (drill to months). */
export function monthsOf(p: string): { from: string; to: string } | null {
  const end = endMonth(p);
  if (!end || /^\d{4}-\d{2}$/.test(p)) return null;
  const n = /^FY\d{2}-Q/.test(p) ? 3 : /^FY\d{2}$/.test(p) ? 12 : 0;
  if (!n) return null;
  const i = monthIdx(end) - (n - 1);
  return { from: `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, to: end };
}
