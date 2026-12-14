// Analyse (2026-12-11): the question-led story for a company, one chart per question, ported from the handoff prototype
// (reference/app.js: story(), ok(), SQ/SN/SD, fam(), and each view's headline). Pure: no React, no Prisma.
//
// What it reads, per company: a stored data file (AppSetting "analyse:<companyId>", never in the repo: it carries deck
// and MIS figures) with the story, the words from the documents and the chart data; and the company's own money flow
// (moneyFlow.ts), which gives revenue, every cost block and EBITDA for each quarter, so the profit charts follow the
// same lines as Numbers. Headlines are computed from the numbers, never typed; a tile's answer is its chart's headline.

import { z } from "zod";
import type { Flow } from "./moneyFlow";
import { SEASONAL, type BusinessModel, type CostRole } from "./moneyFlowMaps";

// ─── The stored data file ──────────────────────────────────────────────────────────────────────────────────────

const vals = z.array(z.number().nullable());
const unitZ = z.enum(["cr", "pct", "inr", "n", "lakh", "k", "x"]);
export type Unit = z.infer<typeof unitZ>;
const twinZ = z.object({
  title: z.string(),
  q: z.string().optional(),
  icon: z.string().optional(),
  months: z.array(z.string()),
  top: z.tuple([z.string(), vals, unitZ]),
  bottom: z.tuple([z.string(), vals, unitZ]),
  note: z.string().optional(),
  src: z.string().optional(),
});
const factZ = z.object({ t: z.string(), p: z.union([z.number(), z.string()]).nullable().optional(), k: z.enum(["stated", "derived", "inferred"]).optional() });
const flagZ = z.object({ t: z.string(), p: z.union([z.number(), z.string()]).nullable().optional(), on: z.string().nullable(), two: z.boolean().optional(), data: z.boolean().optional() });

export const analyseFileZ = z.object({
  v: z.literal(1),
  model: z.enum(["wealth_platform", "villa_operator", "d2c_brand", "lender", "b2b_distributor", "manufacturer"]),
  period: z.literal("year").optional(),
  /** The periods the kpis and mix below are given for ("Q2 FY26", "FY25"), oldest first */
  quarters: z.array(z.string()),
  kpis: z.array(z.tuple([z.string(), z.string(), unitZ, vals]).rest(z.union([z.boolean(), z.string(), z.null()]))).default([]),
  paths: z.array(z.object({ story: z.string(), x: z.string(), y: z.string() })).optional(),
  mix: z.object({ label: z.string(), from: z.number().optional(), items: z.array(z.tuple([z.string(), vals])) }).optional(),
  cats: z
    .object({
      names: z.array(z.string()),
      months: z.array(z.string()),
      monthly: z.array(vals),
      msrc: z.string().optional(),
      fromNote: z.boolean().optional(),
      quarters: z.array(z.string()).optional(),
      qvals: z.array(vals).optional(),
      qsrcText: z.string().optional(),
      extra: z.string().optional(),
      missing: z.string().optional(),
      margins: z.object({ quarters: z.array(z.string()), rows: z.array(z.tuple([z.string(), vals])) }).optional(),
    })
    .optional(),
  monthly: z.object({ months: z.array(z.string()), nr: vals, mode: z.string().optional(), peak: z.array(z.string()).optional() }).optional(),
  twin: twinZ.optional(),
  twin2: twinZ.optional(),
  twin3: twinZ.optional(),
  plan: z
    .object({
      years: z.array(z.string()),
      actual: vals,
      plan: vals,
      planLabel: z.string().optional(),
      ytd: z.object({ label: z.string(), value: z.number(), of: z.string() }).nullable().optional(),
      ebitda: z.object({ years: z.array(z.string()), actual: vals, plan: vals, rev: vals }).optional(),
      src: z.string().optional(),
    })
    .optional(),
  chmap: z
    .object({
      period: z.string(),
      src: z.string().optional(),
      rows: z.array(z.object({ name: z.string(), sales: z.number(), left: z.number(), mkt: z.number().nullable().optional(), kind: z.enum(["own", "mkt", "b2b", "store", "qc"]), after: z.string() })),
    })
    .optional(),
  bridge: z
    .object({ a: z.string(), b: z.string(), rows: z.array(z.tuple([z.string(), z.number(), z.number(), z.number(), z.number()])), other: z.tuple([z.number(), z.number()]), src: z.string().optional() })
    .optional(),
  notes: z
    .object({
      src: z.string(),
      thesis: factZ,
      lens: z.record(z.string(), z.number()).optional(),
      facts: z.record(z.string(), z.array(factZ)).default({}),
      flags: z.array(flagZ).default([]),
      asks: z.array(z.string()).default([]),
    })
    .optional(),
  story: z.array(z.object({ k: z.string(), role: z.string() })).optional(),
  /** Ways the company earns, each with the base that drives it (kpi names) and its revenue line (a kpi, or none) */
  engines: z.array(z.object({ n: z.string(), mid: z.string().optional(), base: z.array(z.string()).min(1), revK: z.string().nullable().optional(), rev: z.string().nullable().optional(), yld: z.boolean().optional(), how: z.string() })).optional(),
  /** Units added and lost each quarter (kpi names), with the opening count per quarter */
  supply: z.object({ opening: vals, added: z.string(), churned: z.string(), closing: z.string(), unit: z.string() }).optional(),
  /** Customers by the month they first bought: [month, new customers, % who bought again 0..k months later] */
  cohort: z
    .object({
      rows: z.array(z.tuple([z.string(), z.number(), vals])),
      rev: z.array(vals),
      m12: z.array(z.tuple([z.string(), z.number()]).rest(z.number().nullable())),
      split: z.array(z.tuple([z.string()]).rest(z.number().nullable())),
      src: z.string(),
      /** The two first-purchase groups in split ("Product A", "Product B") */
      splitNames: z.tuple([z.string(), z.string()]).optional(),
    })
    .optional(),
  cohortAsk: z.string().optional(),
  flowAsk: z.string().optional(),
});
export type AnalyseFile = z.infer<typeof analyseFileZ>;
export type Twin = z.infer<typeof twinZ>;
export type Fact = z.infer<typeof factZ>;
export type Kpi = AnalyseFile["kpis"][number];

/** A cost block with its parts, per quarter (the prototype's "steps"). */
export interface CoStep {
  cost: string;
  sub: string;
  role: CostRole;
  parts: [string, number[]][];
}

/** One company as the views read it: the stored file on the money flow's quarters, plus the flow's own blocks. */
export interface AnalyseCo extends Omit<AnalyseFile, "quarters"> {
  id: string;
  name: string;
  quarters: string[];
  revenue: [string, number[]][];
  steps: CoStep[];
  check: { label: string; values: number[] };
  /** The flows behind revenue/steps/check, one per quarter */
  flows: Flow[];
  /** Notes on where the quarters came from ("Q3 FY24 is left out: its money flow doesn't tie") */
  basisNotes: string[];
}

/**
 * The company for the views: the quarters are the money flow's own, the longest run of quarters ending at the latest
 * whose flow isn't a data issue (a flow that misses its EBITDA line would put wrong figures into every profit chart).
 * The stored kpis and mix are matched to those quarters by label; a quarter they don't cover is null.
 */
export function analyseCo(id: string, name: string, file: AnalyseFile, flows: Flow[], labelOf: (p: string) => string, ebitdaLabel: string): AnalyseCo {
  let start = flows.length;
  while (start > 0 && flows[start - 1]?.tie.status !== "issue") start--;
  // The analysis starts where the stored file does: earlier quarters have none of its kpis or mix
  const first = flows.findIndex((f) => labelOf(f.period) === file.quarters[0]);
  if (first > start) start = first;
  const run = flows.slice(start);
  const left = flows.slice(Math.max(0, first), start).filter((f) => f.tie.status === "issue");
  const quarters = run.map((f) => labelOf(f.period));
  const at = new Map(file.quarters.map((q, i) => [q, i]));
  const align = (v: (number | null)[]) => quarters.map((q) => {
    const i = at.get(q);
    return i === undefined ? null : (v[i] ?? null);
  });
  // Blocks and parts in the order they first appear; a part a quarter doesn't have is 0 there (the walk still ties).
  const blocks: CoStep[] = [];
  run.forEach((f, qi) => {
    for (const s of f.steps) {
      let b = blocks.find((x) => x.cost === s.block);
      if (!b) {
        b = { cost: s.block, sub: s.after, role: s.role, parts: [] };
        blocks.push(b);
      }
      b.sub = s.after;
      for (const p of s.parts) {
        let part = b.parts.find((x) => x[0] === p.name);
        if (!part) {
          part = [p.name, quarters.map(() => 0)];
          b.parts.push(part);
        }
        part[1][qi] = (part[1][qi] ?? 0) + p.value;
      }
    }
  });
  const mix = file.mix
    ? (() => {
        const items = file.mix.items.map(([n, v]) => [n, align(v)] as [string, (number | null)[]]);
        const from = quarters.findIndex((_, i) => items.some((it) => it[1][i] !== null));
        return { ...file.mix, from: Math.max(0, from), items };
      })()
    : undefined;
  return {
    ...file,
    id,
    name,
    quarters,
    kpis: file.kpis.map((k) => [k[0], k[1], k[2], align(k[3]), ...k.slice(4)] as Kpi),
    mix,
    revenue: revenueLines(run),
    supply: file.supply ? { ...file.supply, opening: align(file.supply.opening) } : undefined,
    steps: blocks,
    check: { label: ebitdaLabel, values: run.map((f) => f.tie.reported ?? f.ebitda) },
    flows: run,
    basisNotes: left.length ? [`${left.map((f) => labelOf(f.period)).join(", ")} ${left.length === 1 ? "is" : "are"} left out: the money flow doesn't tie to the EBITDA line there`] : [],
  };
}

/** Revenue by line where every quarter's flow splits it by line (the views' mix and engines read these), else one line */
function revenueLines(run: Flow[]): [string, number[]][] {
  if (!run.length || !run.every((f) => f.split?.kind === "line")) return [["Revenue", run.map((f) => f.revenue)]];
  const names: string[] = [];
  for (const f of run) for (const p of f.split?.parts ?? []) if (!names.includes(p.name)) names.push(p.name);
  return names.map((n) => [n, run.map((f) => f.split?.parts.find((p) => p.name === n)?.value ?? 0)]);
}

// ─── Numbers as the prototype writes them ──────────────────────────────────────────────────────────────────────

const minus = (s: string) => s.replace(/^-/, "−");
const num = (x: number, d: number) => (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString("en-IN") : x.toFixed(d));
/** "₹5.6 Cr", "(₹5.6 Cr)" for a negative, "₹1,234 Cr" from a thousand up */
export const fCr = (v: number | null | undefined, d = 1) => (v == null ? "–" : (v < 0 ? "(" : "") + "₹" + num(Math.abs(v), Math.abs(v) < 1 && d < 2 ? 2 : d) + " Cr" + (v < 0 ? ")" : ""));
export const fSign = (v: number) => (v >= 0 ? "+" : "−") + "₹" + Math.abs(v).toFixed(1) + " Cr";
export const fPct = (v: number | null | undefined) => (v == null ? "–" : minus(v.toFixed(1)) + "%");
export const pts2 = (x: number) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(1) + " pts";
export const UNIT_LABEL: Record<string, string> = { cr: "₹ Cr", k: "thousand", lakh: "lakh", n: "", inr: "₹", pct: "%", x: "×" };
export const fU = (v: number | null | undefined, u: string) =>
  v == null
    ? "–"
    : u === "cr"
      ? fCr(v)
      : u === "pct"
        ? fPct(v)
        : u === "inr"
          ? "₹" + Math.round(v).toLocaleString("en-IN")
          : minus((Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-IN") : (+v.toFixed(2)).toLocaleString("en-IN")) + (u === "k" ? "k" : u === "lakh" ? " lakh" : ""));
/** The two-panel charts' units (the prototype's fUnit) */
export const fUnit = (v: number | null | undefined, u: string, short = false) =>
  v == null
    ? "–"
    : u === "cr"
      ? short
        ? minus("₹" + (Math.abs(v) < 10 ? v.toFixed(1) : String(Math.round(v))))
        : fCr(v)
      : u === "pct"
        ? fPct(v)
        : u === "x"
          ? v.toFixed(2) + "×"
          : u === "inr"
            ? "₹" + Math.round(v).toLocaleString("en-IN")
            : u === "lakh"
              ? v.toFixed(1) + (short ? "" : " lakh")
              : Math.abs(v) >= 1e5
                ? (v / 1e5).toFixed(1) + " lakh"
                : Math.round(v).toLocaleString("en-IN");
/** Lower-cases a leading capital word ("Debtor days" → "debtor days"), never an acronym */
const lc = (t: string) => (/^[A-Z][a-z-]+(\s|,|$)/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

// ─── The model every view reads ────────────────────────────────────────────────────────────────────────────────

export interface CoModel {
  n: number;
  R: number[];
  steps: (CoStep & { total: number[]; subVals: number[] })[];
  E: number[];
}
export function model(co: Pick<AnalyseCo, "quarters" | "revenue" | "steps">): CoModel {
  const n = co.quarters.length;
  const sumAt = (rows: [string, (number | null)[]][], i: number) => rows.reduce((s, r) => s + (r[1][i] ?? 0), 0);
  const R = [...Array(n)].map((_, i) => sumAt(co.revenue, i));
  let run = R.slice();
  const steps = co.steps.map((s) => {
    const total = [...Array(n)].map((_, i) => sumAt(s.parts, i));
    run = run.map((v, i) => v - (total[i] ?? 0));
    return { ...s, total, subVals: run.slice() };
  });
  return { n, R, steps, E: run };
}

export const kpi = (co: Pick<AnalyseCo, "kpis">, name: string) => co.kpis.find((k) => k[0] === name);
export const seasonal = (co: Pick<AnalyseCo, "period" | "model">) => co.period !== "year" && SEASONAL.has(co.model as BusinessModel);
/** Seasonal businesses compare a quarter with the same quarter a year earlier */
export const seasonalI0 = (co: Pick<AnalyseCo, "period" | "model">, n: number) => (seasonal(co) && n >= 5 ? n - 5 : 0);

/** The quarters a to b (inclusive) of a company: every per-quarter array cut alike. */
export function sliceCo(co: AnalyseCo, a: number, b: number): AnalyseCo {
  const s = <T>(x: T[]) => x.slice(a, b + 1);
  return {
    ...co,
    quarters: s(co.quarters),
    revenue: co.revenue.map((r) => [r[0], s(r[1])]),
    steps: co.steps.map((st) => ({ ...st, parts: st.parts.map((p) => [p[0], s(p[1])] as [string, number[]]) })),
    kpis: co.kpis.map((k) => [k[0], k[1], k[2], s(k[3]), ...k.slice(4)] as Kpi),
    check: { ...co.check, values: s(co.check.values) },
    flows: s(co.flows),
    supply: co.supply ? { ...co.supply, opening: s(co.supply.opening) } : undefined,
    mix: co.mix ? { ...co.mix, from: Math.max(0, (co.mix.from ?? 0) - a), items: co.mix.items.map((x) => [x[0], s(x[1])] as [string, (number | null)[]]) } : undefined,
  };
}

// ─── The story: which charts, in what order, and their words ───────────────────────────────────────────────────

/** Every chart key the story can name, with the view that draws it */
export const CHARTS = ["plan", "bridge", "chmap", "twin", "twin2", "twin3", "category", "season", "leak", "cohort", "engine", "path0", "path1", "slope", "dumb", "area", "bump", "alluvial"] as const;
export type ChartKey = (typeof CHARTS)[number];
export const isChart = (k: string): k is ChartKey => (CHARTS as readonly string[]).includes(k);

/** Whether the company's data can draw the chart */
export function ok(co: AnalyseCo, k: string): boolean {
  if (!isChart(k)) return false;
  if (k === "bump") return (co.mix ? co.mix.items.length : co.revenue.length) >= 3;
  if (k === "area") return !!co.mix || co.revenue.length > 1;
  if (k === "path1") return !!co.paths?.length && !!kpi(co, co.paths[0]?.x ?? "") && !!kpi(co, co.paths[0]?.y ?? "");
  if (k === "season") return !!co.monthly;
  if (k === "category") return !!co.cats;
  if (k === "bridge") return !!co.bridge;
  if (k === "chmap") return !!co.chmap;
  if (k === "twin" || k === "twin2" || k === "twin3") return !!co[k];
  if (k === "plan") return !!co.plan;
  if (k === "leak") return !!kpi(co, "Discount") && !!kpi(co, "GMV (order value before discount)");
  if (k === "path0" || k === "slope" || k === "dumb") return co.quarters.length >= 2 && co.steps.length > 0;
  if (k === "engine") return !!co.engines?.length && co.engines.every((e) => e.base.every((b) => !!kpi(co, b)) && (!e.revK || !!kpi(co, e.revK)));
  if (k === "alluvial") return !!co.supply && [co.supply.added, co.supply.churned, co.supply.closing].every((x) => !!kpi(co, x));
  if (k === "cohort") return !!co.cohort?.rows.length;
  return false;
}

export interface Story {
  steps: { k: ChartKey; role: string }[];
  /** Charts the data supports that the story doesn't use */
  rest: ChartKey[];
  asks: string[];
}
/**
 * How strong a chart's story is in this company's numbers, 0 to 1 (the prototype's strength()): a chart from the
 * company's own data counts in full; a change chart by how far its measure moved.
 */
export function strength(co0: AnalyseCo, k: ChartKey): number {
  const co = (k === "area" || k === "bump") && co0.mix?.from ? mixSlice(co0) : co0;
  const m = model(co);
  const n = m.n;
  const i0 = seasonalI0(co, n);
  const at = (v: (number | null)[] | undefined, i: number) => v?.[i] ?? 0;
  const R = (i: number) => m.R[i] ?? 0;
  switch (k) {
    case "season":
      return co.monthly ? 1 : 0;
    case "category":
      return co.cats ? 1 : 0;
    case "bridge":
      return co.bridge ? 1 : 0;
    case "chmap":
      return co.chmap ? 1 : 0;
    case "twin":
    case "twin2":
    case "twin3":
    case "plan":
      return co[k] ? 1 : 0;
    case "cohort":
      return co.cohort ? 0.9 : 0;
    case "engine":
      return co.engines ? 1 : 0;
    case "leak": {
      const r = kpi(co, "Return rate % of sales")?.[3];
      return r ? Math.min(1, 0.4 + Math.abs(at(r, n - 1) - at(r, i0)) / 8) : 0;
    }
    case "path0":
      return Math.min(1, Math.abs(((m.E[n - 1] ?? 0) / R(n - 1)) * 100 - ((m.E[0] ?? 0) / R(0)) * 100) / 8);
    case "path1": {
      const p = co.paths?.[0];
      const x = p && kpi(co, p.x)?.[3];
      const y = p && kpi(co, p.y)?.[3];
      if (!x || !y) return 0;
      return Math.min(1, (Math.max(Math.abs(at(x, n - 1) / at(x, 0) - 1), Math.abs(at(y, n - 1) / at(y, 0) - 1)) * 100) / 30);
    }
    case "slope":
    case "dumb": {
      const ch =
        k === "slope"
          ? m.steps.flatMap((st) => st.parts.map((p) => (at(p[1], n - 1) / R(n - 1)) * 100 - (at(p[1], i0) / R(i0)) * 100))
          : m.steps.map((st) => (at(st.subVals, n - 1) / R(n - 1)) * 100 - (at(st.subVals, i0) / R(i0)) * 100);
      return Math.min(1, Math.max(0, ...ch.map(Math.abs)) / (k === "slope" ? 8 : 4));
    }
    case "area":
    case "bump": {
      const items = co.mix ? co.mix.items.filter((x) => x[0] !== "Unallocated") : co.revenue;
      const tot = (i: number) => items.reduce((s, x) => s + at(x[1], i), 0);
      if (k === "area") return Math.min(1, Math.max(0, ...items.map((x) => Math.abs(at(x[1], n - 1) / tot(n - 1) - at(x[1], 0) / tot(0)) * 100)) / 6);
      const rk = (x: (typeof items)[number], i: number) => 1 + items.filter((y) => at(y[1], i) > at(x[1], i)).length;
      const mv = Math.max(0, ...items.map((x) => Math.abs(rk(x, n - 1) - rk(x, 0))));
      return Math.min(1, mv / 4) * (items.length >= 6 ? 1 : 0.4);
    }
    case "alluvial": {
      const S = co.supply;
      if (!S) return 0;
      const v = alluvialView(co);
      const c = kpi(co, S.churned)?.[3];
      // a data problem moves to the front: the rest of the story rests on it
      return Math.min(1, 0.5 + (v && Math.abs(v.gap) >= 1 ? 0.3 : 0) + Math.abs(at(c, n - 1) / at(S.opening, n - 1) - at(c, 0) / at(S.opening, 0)) * 5);
    }
  }
}

/**
 * The story follows the business model, so every part of how the company makes money is covered, in an order that
 * reads: what earns the money, what carries growth, how well it is paid, what growth costs, where profit is heading.
 * Inside each chapter the strongest chart wins; a chapter with no data is skipped.
 */
const CHAPTERS: Record<string, [string, ChartKey[]][]> = {
  wealth_platform: [["What earns the money", ["engine"]], ["What carries growth", ["area", "bump"]], ["How well it is paid", ["path1"]], ["What growth costs", ["slope"]], ["Where profit is heading", ["path0", "dumb"]]],
  villa_operator: [["Supply", ["alluvial"]], ["Demand and price", ["path1"]], ["Where", ["bump", "area"]], ["What it costs", ["slope"]], ["Profit", ["dumb", "path0"]]],
  d2c_brand: [
    ["What earns the money", ["category", "engine"]],
    ["Does it sell all year", ["season"]],
    ["Which channels carry growth", ["area", "bump"]],
    ["How much of each order it keeps", ["leak", "path1"]],
    ["Do customers come back", ["cohort"]],
    ["What growth costs", ["slope"]],
    ["Where profit is heading", ["path0", "dumb"]],
  ],
  _: [["What earns the money", ["engine"]], ["What carries growth", ["area", "bump"]], ["What growth costs", ["slope", "dumb"]], ["Where profit is heading", ["path0", "dumb"]]],
};

/** The company's own story where its file names one (in that order, no cap); else chapters by business model, at most five charts. */
export function story(co: AnalyseCo): Story {
  const used = new Set<string>();
  const steps: (Story["steps"][number] & { s: number })[] = [];
  if (co.story) {
    for (const x of co.story) {
      if (!ok(co, x.k) || used.has(x.k)) continue;
      used.add(x.k);
      steps.push({ k: x.k as ChartKey, role: x.role, s: 1 });
    }
  } else {
    const lens = co.notes?.lens ?? {};
    for (const [role, cands] of CHAPTERS[co.model] ?? CHAPTERS._ ?? []) {
      const best = cands
        .filter((k) => ok(co, k) && !used.has(k))
        .map((k) => ({ k, s: strength(co, k) * (lens[k] ?? 1) }))
        .sort((x, y) => y.s - x.s)[0];
      if (!best || best.s <= 0) continue;
      used.add(best.k);
      steps.push({ k: best.k, role, s: best.s });
    }
    // at most five charts: drop the weakest middle chapter, keep the opening and the profit close
    while (steps.length > 5) {
      const mid = steps.slice(1, -1).sort((x, y) => x.s - y.s)[0];
      if (!mid) break;
      steps.splice(steps.indexOf(mid), 1);
      used.delete(mid.k);
    }
  }
  return { steps: steps.map(({ k, role }) => ({ k, role })), rest: CHARTS.filter((k) => !used.has(k) && ok(co, k)), asks: co.notes?.asks ?? [] };
}

/** The question on a tile and above its chart */
export function question(co: AnalyseCo, k: string): string {
  switch (k) {
    case "season":
      return co.monthly?.mode === "yoy" ? "Is it still growing?" : "Does it sell all year now?";
    case "bridge":
      return "Is growth coming from more units or higher prices?";
    case "chmap":
      return "Which channels make money after their own costs?";
    case "twin":
      return co.twin?.q || "Do the stores work?";
    case "twin2":
      return co.twin2?.q || co.twin2?.title || "";
    case "twin3":
      return co.twin3?.q || co.twin3?.title || "";
    case "plan":
      return "Is it growing as the plan said?";
    case "category":
      return "What does it sell?";
    case "cohort":
      return "Do customers come back?";
    case "engine":
      return "What earns the money, and is it growing?";
    case "alluvial":
      return `Is it keeping its ${co.supply?.unit ?? "units"}?`;
    case "leak":
      return "How much of each order does it keep?";
    case "path0":
      return "Is it getting bigger and more profitable?";
    case "slope":
      return "Which costs are moving?";
    case "dumb":
      return "Are margins improving?";
    case "area":
      return "Where does revenue come from now?";
    case "bump": {
      if (!co.mix) return "Which lines are rising?";
      const w = co.mix.label.replace(/^revenue by /i, "").toLowerCase();
      return `Which ${/s$/.test(w) ? w : w + "s"} are rising?`;
    }
    case "path1":
      return co.paths?.[0]?.story ?? "";
    case "ask":
      return "What can't the numbers answer yet?";
  }
  return "";
}

/** The kind of chart and how to read it (the prototype's VIEWS) */
export function howToRead(k: ChartKey): { name: string; use: string } {
  const two = { name: "Two-panel timeline", use: "Periods run left to right: one measure on top, the one that explains it underneath." };
  switch (k) {
    case "path0":
    case "path1":
      return { name: "Two-panel timeline", use: "Quarters run left to right. The top panel is the size of the business, the bottom panel is how much of it is kept. For seasonal businesses the gold line is the trailing four quarters." };
    case "slope":
      return { name: "Change in cost", use: "How much each cost moved as a share of revenue. Coral: it now takes more of each rupee. Green: less." };
    case "dumb":
      return { name: "Dumbbell", use: "Each margin level then and now; the bar is the change." };
    case "area":
      return { name: "100% stacked area", use: "How the mix changed, with total size taken out." };
    case "bump":
      return { name: "Bump chart", use: "Who rose and who fell in the ranking, quarter by quarter." };
    case "bridge":
      return { name: "Price and volume bridge", use: "Last year's revenue, plus what came from selling more units, minus what lower prices took back, gives this year's revenue." };
    case "chmap":
      return { name: "Channel map", use: "Each bubble is a sales channel, sized by its sales. Further right: a bigger share of sales. Higher up: more of each ₹100 left after that channel's own costs." };
    case "twin":
    case "twin2":
    case "twin3":
      return two;
    case "plan":
      return { name: "Plan against actual", use: "Each year's actual revenue next to what the research note projected for it." };
    case "category":
      return { name: "100% stacked area", use: "Each band is a category's share of net revenue; the total is always 100%, so you see the mix, not the size." };
    case "season":
      return { name: "Year over year by month", use: "One line per financial year, April to March. A flatter line means sales are spread more evenly through the year." };
    case "engine":
      return { name: "Revenue engines", use: "One panel per way the company earns: the base that drives it, how fast that base grew, and what it earned." };
    case "alluvial":
      return { name: "Alluvial", use: "Things moving between states over time: added, kept, lost." };
    case "cohort":
      return { name: "Cohort heatmap", use: "Each row is the customers who first bought in one month; each cell is the share of them who bought again that many months later, or in that calendar month." };
    case "leak":
      return { name: "Where each order goes", use: "Every ₹100 of orders split into what customers got off, sent back, paid as tax, and what was left as revenue." };
  }
}

/** The family of a question: its icon and colour token (DESIGN.md) */
export type Family = "sell" | "grow" | "mix" | "chan" | "cost" | "profit" | "cust" | "plant" | "cash" | "ask" | "own";
export const FAMILY_TOKEN: Record<Family, string> = { sell: "--fs-ai", grow: "--fs-ev", mix: "--fs-dt", chan: "--s4", cost: "--fs-con", profit: "--green", cust: "--fs-hc", plant: "--fs-mfg", cash: "--fs-en", ask: "--muted", own: "--muted" };
export function family(co: AnalyseCo, k: string): Family {
  const F0: Record<string, Family> = { category: "sell", bridge: "sell", engine: "sell", cohort: "cust", alluvial: "cust", plan: "grow", season: "grow", path1: "grow", area: "mix", bump: "mix", chmap: "chan", leak: "chan", slope: "cost", dumb: "cost", path0: "profit", ask: "ask", own: "own" };
  const f = F0[k];
  if (f) return f;
  const T = k === "twin" || k === "twin2" || k === "twin3" ? co[k] : undefined;
  if (!T) return "grow";
  if (T.icon && T.icon in FAMILY_TOKEN) return T.icon as Family;
  const t = (T.title + " " + (T.q ?? "")).toLowerCase();
  return /plant|capacity|factory|production/.test(t) ? "plant" : /customer|business|client/.test(t) ? "cust" : /cash|paid|stock|debt|interest|below ebitda|carry/.test(t) ? "cash" : /store|channel/.test(t) ? "chan" : /profit|margin|month by month|ebitda/.test(t) ? "profit" : "grow";
}

/** "Stated · p.25", "Worked out", "Our reading" */
export const KIND_LABEL: Record<string, string> = { stated: "Stated", derived: "Worked out", inferred: "Our reading" };

// ─── Headlines: computed from the numbers, the same text on the tile and above the chart ──────────────────────

/** The path views' two series (path0: scale against profit; path1: the company's driver pair) */
export function pathSeries(co: AnalyseCo, pi: 0 | 1) {
  const m = model(co);
  if (pi === 0) return { label: "Scale vs profitability", x: m.R as (number | null)[], y: m.E.map((e, i) => (e / (m.R[i] ?? 1)) * 100) as (number | null)[], xn: "Revenue", yn: "EBITDA margin", xu: "cr", yu: "pct", m };
  const p = co.paths?.[0];
  const kx = p ? kpi(co, p.x) : undefined;
  const ky = p ? kpi(co, p.y) : undefined;
  return { label: p?.story ?? "", x: kx?.[3] ?? [], y: ky?.[3] ?? [], xn: p?.x ?? "", yn: p?.y ?? "", xu: kx?.[2] ?? "n", yu: ky?.[2] ?? "n", m };
}
/** Trailing four quarters: sums for ₹ amounts, averages otherwise */
export const roll = (arr: (number | null)[], sum: boolean) =>
  arr.map((_, i) => (i < 3 || arr.slice(i - 3, i + 1).some((v) => v == null) ? null : (sum ? 1 : 0.25) * arr.slice(i - 3, i + 1).reduce<number>((s, x) => s + (x ?? 0), 0)));

export function pathView(co: AnalyseCo, pi: 0 | 1) {
  const o = pathSeries(co, pi);
  const q = co.quarters;
  const n = q.length;
  const sea = seasonal(co) && n >= 5;
  let tx: (number | null)[] | null = null;
  let ty: (number | null)[] | null = null;
  if (sea) {
    tx = roll(o.x, o.xu === "cr");
    const t = tx;
    ty = pi === 0 ? roll(o.m.E, true).map((e, i) => (e == null || !t[i] ? null : (e / (t[i] ?? 1)) * 100)) : roll(o.y, o.yu === "cr");
  }
  const hx = tx ?? o.x;
  const hy = ty ?? o.y;
  const idx = q.map((_, i) => i).filter((i) => hx[i] != null && hy[i] != null);
  const f0 = idx[0] ?? 0;
  const l = n - 1;
  const X0 = hx[f0] ?? 0, X1 = hx[l] ?? 0, Y0 = hy[f0] ?? 0, Y1 = hy[l] ?? 0;
  const dx = (X1 / X0 - 1) * 100;
  const dy = Y1 - Y0;
  const fyv = (v: number, u: string) => (u === "pct" ? minus(Math.abs(v) < 2 ? v.toFixed(2) : v.toFixed(1)) + "%" : fU(v, u));
  const head =
    pi === 0
      ? `${sea ? "Trailing four quarters: revenue " : "Revenue "}${fCr(X0)} to ${fCr(X1)}, EBITDA margin ${fyv(Y0, "pct")} to ${fyv(Y1, "pct")}` +
        (dx >= 0 ? (dy > 0 ? (Y1 < 0 ? ": bigger and less loss-making" : ": bigger and more profitable") : Y1 < 0 ? ": bigger but more loss-making" : ": bigger but thinner") : dy > 0 ? ": smaller but more profitable" : ": smaller and thinner")
      : `${sea ? "Trailing four quarters, " : ""}${q[f0]} to ${q[l]}: ${o.xn} ${fyv(X0, o.xu)} to ${fyv(X1, o.xu)}${o.xu === "pct" ? "" : ` (${dx >= 0 ? "+" : "−"}${Math.abs(dx).toFixed(0)}%)`}; ${o.yn} ${fyv(Y0, o.yu)} to ${fyv(Y1, o.yu)}`;
  return { head, o, sea, tx, ty, f0, l };
}

export function slopeView(co: AnalyseCo) {
  const m = model(co);
  const n = m.n;
  const i0 = seasonalI0(co, n);
  const lines = m.steps
    .flatMap((s) => s.parts.map((p) => ({ name: p[0], a: ((p[1][i0] ?? 0) / (m.R[i0] ?? 1)) * 100, b: ((p[1][n - 1] ?? 0) / (m.R[n - 1] ?? 1)) * 100 })))
    .filter((x) => Math.max(x.a, x.b) >= 1)
    .map((x) => ({ ...x, d: x.b - x.a }))
    .sort((x, y) => y.d - x.d);
  const up = lines[0];
  const dn = lines[lines.length - 1];
  // The prototype's words, except where every cost fell: then nothing "rose most".
  // a sentence names the cost, not how it was found ("Owner share, worked out" → "Owner share"; the chart keeps the full name)
  const nm = (t: string) => t.replace(/,? worked out$/i, "").replace(/\s*\([^)]*\)$/, "");
  const head =
    !up || !dn
      ? "No cost is 1% of revenue or more"
      : up.d <= 0 && lines.length > 1
        ? `No cost rose as a share of revenue; ${lc(nm(dn.name))} fell most (${fPct(dn.a)} → ${fPct(dn.b)})`
        : `${nm(up.name)} rose most (${fPct(up.a)} → ${fPct(up.b)} of revenue); ` + (dn.d < 0 ? `${nm(dn.name).toLowerCase()} fell most (${fPct(dn.a)} → ${fPct(dn.b)})` : lines.length > 1 ? "no cost fell as a share of revenue" : "");
  return { head, lines, i0, m };
}

export function dumbView(co: AnalyseCo) {
  const m = model(co);
  const n = m.n;
  const i0 = seasonalI0(co, n);
  const rows = m.steps.map((s) => ({ name: s.sub, a: ((s.subVals[i0] ?? 0) / (m.R[i0] ?? 1)) * 100, b: ((s.subVals[n - 1] ?? 0) / (m.R[n - 1] ?? 1)) * 100 }));
  const best = [...rows].sort((x, y) => y.b - y.a - (x.b - x.a))[0];
  const worst = [...rows].sort((x, y) => x.b - x.a - (y.b - y.a))[0];
  const head = best && worst ? `${best.name} margin moved most in the right direction (${pts2(best.b - best.a)}); ${worst.name} the least (${pts2(worst.b - worst.a)})` : "";
  return { head, rows, i0 };
}

/** The mix items, the "Unallocated" line out, more than six folded into five and "Other" */
function mixItems(co: AnalyseCo): [string, number[]][] {
  const n = co.quarters.length;
  let items: [string, number[]][] = co.mix ? co.mix.items.filter((x) => x[0] !== "Unallocated").map(([nm, v]) => [nm, v.map((x) => x ?? 0)]) : co.revenue.map((r) => [r[0], r[1]]);
  if (items.length > 6) {
    const ranked = [...items].sort((a, b) => (b[1][n - 1] ?? 0) - (a[1][n - 1] ?? 0));
    const rest = ranked.slice(5);
    items = ranked.slice(0, 5).concat([["Other clusters", co.quarters.map((_, i) => rest.reduce((s, x) => s + (x[1][i] ?? 0), 0))]]);
  }
  return items;
}
/** The area and bump views start where the mix does (a channel split that starts later than the P&L) */
export const mixSlice = (co: AnalyseCo) => (co.mix?.from ? sliceCo(co, Math.min(co.mix.from, co.quarters.length - 2), co.quarters.length - 1) : co);

export function areaView(co0: AnalyseCo, label = "revenue") {
  const co = mixSlice(co0);
  const n = co.quarters.length;
  const items = mixItems(co);
  const tot = (i: number) => items.reduce((s, x) => s + (x[1][i] ?? 0), 0);
  const sh = items.map((x) => ({ name: x[0], v: x[1].map((y, i) => ((y ?? 0) / tot(i)) * 100) }));
  const mv = sh.filter((s) => !/^Other/.test(s.name)).sort((a, b) => Math.abs((b.v[n - 1] ?? 0) - (b.v[0] ?? 0)) - Math.abs((a.v[n - 1] ?? 0) - (a.v[0] ?? 0)))[0];
  const of = co.mix && co.model === "wealth_platform" ? "revenue across clusters" : label;
  const head = mv ? `${mv.name} ${(mv.v[n - 1] ?? 0) > (mv.v[0] ?? 0) ? "grew" : "shrank"} from ${fPct(mv.v[0])} to ${fPct(mv.v[n - 1])} of ${of}, the biggest mix shift` : "";
  return { head, sh, mv: mv?.name ?? "", quarters: co.quarters };
}

export function bumpView(co0: AnalyseCo) {
  const co = mixSlice(co0);
  const q = co.quarters;
  const n = q.length;
  const items = co.mix ? co.mix.items.filter((x) => x[0] !== "Unallocated").map(([nm, v]) => [nm, v.map((x) => x ?? 0)] as [string, number[]]) : co.revenue;
  const ranks = items.map((x) => ({ name: x[0], r: q.map((_, i) => 1 + items.filter((y) => (y[1][i] ?? 0) > (x[1][i] ?? 0)).length) }));
  const d = (x: { r: number[] }) => (x.r[n - 1] ?? 0) - (x.r[0] ?? 0);
  const rise = [...ranks].sort((a, b) => d(a) - d(b))[0];
  const fall = [...ranks].sort((a, b) => d(b) - d(a))[0];
  const head = !rise || !fall ? "" : rise.r[0] === rise.r[n - 1] ? "The ranking held steady across the period" : `${rise.name} climbed from #${rise.r[0]} to #${rise.r[n - 1]}; ${fall.name} slipped from #${fall.r[0]} to #${fall.r[n - 1]} (ranked by revenue)`;
  return { head, ranks, rise: rise?.name ?? "", fall: fall?.name ?? "", quarters: q };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const FY_MONTHS = MON.slice(3).concat(MON.slice(0, 3));
export function seasonView(co: AnalyseCo) {
  const Mo = co.monthly;
  if (!Mo) return { head: "", years: {} as Record<string, (number | null)[]>, fys: [] as string[] };
  const yrs: Record<string, (number | null)[]> = {};
  Mo.months.forEach((m, i) => {
    const [mm = "", y = "0"] = m.split(" ");
    const mi = MON.indexOf(mm) + 1;
    const fy = "FY" + String((mi >= 4 ? +y + 1 : +y) % 100).padStart(2, "0");
    (yrs[fy] ??= Array<number | null>(12).fill(null))[FY_MONTHS.indexOf(mm)] = Mo.nr[i] ?? null;
  });
  const fys = Object.keys(yrs);
  const L = fys.length;
  const sum = (a: (number | null)[] | undefined, f: number, t: number) => (a ?? []).slice(f, t).reduce<number>((s, x) => s + (x ?? 0), 0);
  let head: string;
  if (Mo.mode === "yoy" && L >= 2) {
    const cur = yrs[fys[L - 1] ?? ""] ?? [];
    const k = cur.filter((v) => v != null).length;
    const a = sum(yrs[fys[L - 2] ?? ""], 0, k);
    const b = sum(cur, 0, k);
    const best = Mo.nr.reduce<number>((m, v, i) => ((v ?? -Infinity) > (Mo.nr[m] ?? -Infinity) ? i : m), 0);
    head = `${FY_MONTHS[0]}–${FY_MONTHS[k - 1]} revenue up ${((b / a - 1) * 100).toFixed(0)}% on last year (₹${a.toFixed(0)} Cr to ₹${b.toFixed(0)} Cr); ${Mo.months[best]} was the biggest month yet at ₹${(Mo.nr[best] ?? 0).toFixed(1)} Cr`;
  } else if (L >= 3 && (yrs[fys[L - 1] ?? ""] ?? []).slice(0, 6).every((v) => v != null)) {
    const quiet = (k: number) => sum(yrs[fys[k] ?? ""], 0, 6);
    const winter = (k: number) => sum(yrs[fys[k] ?? ""], 6, 12);
    const now = (quiet(L - 1) / winter(L - 2)) * 100;
    const was = (quiet(L - 2) / winter(L - 3)) * 100;
    head = `Apr–Sep sales were ${now.toFixed(0)}% of the Oct–Mar half before them in ${fys[L - 1]}, up from ${was.toFixed(0)}% a year earlier`;
  } else {
    const pk = Math.max(...(yrs[fys[L - 1] ?? ""] ?? []).filter((v): v is number => v != null));
    head = `Peak month ₹${pk.toFixed(1)} Cr in ${fys[L - 1]}`;
  }
  return { head, years: yrs, fys };
}

export function leakView(co: AnalyseCo) {
  const q = co.quarters;
  const n = q.length;
  const i0 = seasonalI0(co, n);
  const G = kpi(co, "GMV (order value before discount)")?.[3] ?? [];
  const R = model(co).R;
  const parts: [string, (number | null)[]][] = [
    ["Net revenue", R],
    ["Discount", kpi(co, "Discount")?.[3] ?? []],
    ["Returns", kpi(co, "Returns & cancellations")?.[3] ?? []],
    ["GST", kpi(co, "GST")?.[3] ?? []],
  ];
  const per = (a: (number | null)[], i: number) => ((a[i] ?? 0) / (G[i] ?? 1)) * 100;
  const rt = parts[2]?.[1] ?? [];
  const rr = kpi(co, "Return rate % of sales")?.[3] ?? [];
  const head = `Returns took ₹${per(rt, n - 1).toFixed(0)} of every ₹100 of orders in ${q[n - 1]}, against ₹${per(rt, i0).toFixed(0)} in ${q[i0]}; ₹${per(R, n - 1).toFixed(0)} was left as revenue`;
  const use = `As a share of sales after discount, returns were ${fPct(rr[i0])} in ${q[i0]} and ${fPct(rr[n - 1])} in ${q[n - 1]}.${i0 ? " Sales are seasonal, so the comparison is with the same quarter a year earlier." : ""}`;
  return { head, use, parts, per, G, i0 };
}

export function categoryView(co: AnalyseCo) {
  const K = co.cats;
  if (!K) return { head: "", use: [] as string[], months: [] as string[], shares: [] as { name: string; v: number[] }[], top: "" };
  const L = K.months.length;
  const pos = (v: number | null | undefined) => Math.max(0, v ?? 0);
  const tot = (i: number) => K.monthly.reduce((s, r) => s + pos(r[i]), 0);
  const sh = (j: number, i: number) => (pos(K.monthly[j]?.[i]) / tot(i)) * 100;
  const top = K.names
    .map((nm, j) => ({ nm, j, lo: Math.min(...K.months.map((_, i) => sh(j, i))), hi: Math.max(...K.months.map((_, i) => sh(j, i))), avg: K.months.reduce((s, _, i) => s + sh(j, i), 0) / L }))
    .sort((a, b) => b.avg - a.avg)[0];
  const mv = K.names
    .map((nm, j) => ({ nm, d: sh(j, L - 1) - sh(j, 0), a: sh(j, 0), b: sh(j, L - 1) }))
    .filter((x) => x.nm !== top?.nm && !/^Other/.test(x.nm))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];
  const m0 = K.months[0] ?? "";
  const m1 = K.months[L - 1] ?? "";
  const head = !top
    ? ""
    : `${top.nm} made up ${top.lo.toFixed(0)}–${top.hi.toFixed(0)}% of revenue each month, ${m0.slice(-4) === m1.slice(-4) ? m0.slice(0, 3) : m0}–${m1}` +
      (mv ? `; ${lc(mv.nm)} ${mv.d >= 0 ? "rose" : "fell"} from ${mv.a.toFixed(0)}% to ${mv.b.toFixed(0)}%` : "");
  const use = [`Share of net revenue by category each month.${K.msrc ? ` Source: ${K.msrc}.` : ""}${K.fromNote === false ? "" : ` The MIS splits by category only from ${m0}.`}`];
  const q = K.quarters;
  if (q?.length && K.qvals) {
    const qv = K.qvals;
    const share = (j: number, i: number) => ((qv[j]?.[i] ?? 0) / qv.reduce((s, r) => s + (r[i] ?? 0), 0)) * 100;
    const g = q.indexOf((q[0] ?? "").replace(/FY(\d+)/, (_, y: string) => "FY" + (+y + 1)));
    use.push(
      `${K.qsrcText ?? "By quarter"}: ${(K.names[0] ?? "").toLowerCase()} made up ${share(0, 0).toFixed(0)}% of revenue in ${q[0]}` +
        (g >= 0 ? ` and ${share(0, g).toFixed(0)}% in ${q[g]}, the same quarter a year later` : ` and ${share(0, q.length - 1).toFixed(0)}% in ${q[q.length - 1]}`) +
        `${K.extra ? "; " + K.extra : ""}.${K.missing ? ` No split is on file for ${K.missing}.` : ""}`,
    );
  }
  const shares = K.names.map((name, j) => ({ name, v: K.months.map((_, i) => sh(j, i)) }));
  const months = K.months.map((m) => m.slice(0, 3) + " '" + m.slice(-2));
  return { head, use, months, shares, top: top?.nm ?? "" };
}

export function bridgeView(co: AnalyseCo) {
  const B = co.bridge;
  if (!B) return null;
  const rows = B.rows
    .filter((r) => r[1] > 0.05 || r[2] > 0.05)
    .map(([nm, ra, rb, qa, qb]) => {
      const pa = qa ? ra / qa : 0;
      const pb = qb ? rb / qb : 0;
      return { nm, ra, rb, qa, qb, pa: pa * 1e7, pb: pb * 1e7, vol: qa ? (qb - qa) * pa : rb, price: qa ? (pb - pa) * qb : 0 };
    });
  const A = rows.reduce((s, r) => s + r.ra, 0) + B.other[0];
  const Bt = rows.reduce((s, r) => s + r.rb, 0) + B.other[1];
  const V = rows.reduce((s, r) => s + r.vol, 0);
  const P = rows.reduce((s, r) => s + r.price, 0);
  const O = B.other[1] - B.other[0];
  const qa = rows.reduce((s, r) => s + r.qa, 0);
  const qb = rows.reduce((s, r) => s + r.qb, 0);
  const head = `Revenue rose ${((Bt / A - 1) * 100).toFixed(0)}% from ${B.a} to ${B.b} on ${((qb / qa - 1) * 100).toFixed(0)}% more units; lower prices took back ₹${Math.abs(P).toFixed(0)} Cr`;
  const steps: [string, number, number, "tot" | "up" | "dn"][] = [
    [B.a, A, 0, "tot"],
    ["More units", V, A, "up"],
    ["Price per unit", P, A + V, P >= 0 ? "up" : "dn"],
    ...(Math.abs(O) >= 0.5 ? [["Other", O, A + V + P, O >= 0 ? "up" : "dn"] as [string, number, number, "up" | "dn"]] : []),
    [B.b, Bt, 0, "tot"],
  ];
  return { head, rows, steps, src: B.src ?? "", a: B.a, b: B.b };
}

export function chmapView(co: AnalyseCo) {
  const K = co.chmap;
  if (!K) return null;
  const T = K.rows.reduce((s, r) => s + r.sales, 0);
  const rows = K.rows.map((r) => ({ ...r, sh: (r.sales / T) * 100, m: (r.left / r.sales) * 100 }));
  const big = rows.filter((r) => r.sh >= 10).sort((a, b) => a.m - b.m);
  const lo = big[0];
  const hi = big[big.length - 1];
  const head = lo && hi ? `${lo.name} keeps ₹${lo.m.toFixed(0)} of every ₹100 after its ${lo.after}; ${hi.name} keeps ₹${hi.m.toFixed(0)} (${K.period})` : "";
  const use = `Each bubble is a channel; its size is its sales over ${K.period.replace(/, from the note$/, "")}. Up the page: more of each ₹100 left after the channel's own costs (product, shipping, fees, warehousing and its own marketing).${K.rows.some((r) => r.after === "store costs") ? " Own stores are shown after store rent, salaries and other store costs." : ""}${K.src ? ` Source: ${K.src}.` : ""}`;
  return { head, use, rows };
}

/** A two-panel timeline's periods as labels ("May 2025" → "May '25") */
export const twinLabels = (T: Twin) => T.months.map((m) => (/^[A-Z][a-z]{2} 20\d\d$/.test(m) ? m.slice(0, 3) + " '" + m.slice(-2) : m));
export function twinView(co: AnalyseCo, key: "twin" | "twin2" | "twin3") {
  const T = co[key];
  if (!T) return null;
  const n = T.months.length;
  const x = twinLabels(T);
  const [tn, tv, tu] = T.top;
  const [bn, bv, bu] = T.bottom;
  const k = Math.min(3, Math.floor(n / 2));
  const avg = (a: (number | null)[], i0: number, i1: number) => {
    const v = a.slice(i0, i1).filter((z): z is number => z != null);
    return v.reduce((s, z) => s + z, 0) / v.length;
  };
  const span = (i0: number, i1: number) => (i1 - i0 === 1 ? x[i0] : `${x[i0]}–${x[i1 - 1]}`);
  const head = `${tn} ${fUnit(avg(tv, 0, k), tu)} → ${fUnit(avg(tv, n - k, n), tu)}; ${lc(bn)} ${fUnit(avg(bv, 0, k), bu)} → ${fUnit(avg(bv, n - k, n), bu)} (${k > 1 ? "average of " : ""}${span(0, k)} against ${span(n - k, n)})`;
  const use = `Top: ${tn}. Bottom: ${bn}.${T.note ? " " + T.note : ""}${T.src ? ` Source: ${T.src}.` : ""}`;
  return { head, use, T, x };
}

export function planView(co: AnalyseCo) {
  const P = co.plan;
  if (!P) return null;
  const y = P.years;
  const last = y.map((_, i) => i).filter((i) => P.actual[i] != null && P.plan[i] != null).pop();
  const pc = last != null ? ((P.actual[last] ?? 0) / (P.plan[last] ?? 1)) * 100 : null;
  const yt = P.ytd ?? null;
  const ytp = yt ? (P.plan[y.indexOf(yt.of)] ?? null) : null;
  const yts = yt && ytp ? `${yt.label} brought in ${fCr(yt.value)}, ${((yt.value / ytp) * 100).toFixed(0)}% of the ₹${Math.round(ytp).toLocaleString("en-IN")} Cr planned for ${yt.of}` : "";
  const head =
    pc != null && last != null
      ? `${y[last]} revenue was ${fCr(P.actual[last])}, ${pc.toFixed(0)}% of the ₹${Math.round(P.plan[last] ?? 0).toLocaleString("en-IN")} Cr the note planned` + (yts ? "; " + yts : "")
      : yts || "Revenue against the note's plan";
  const use = `Solid bars: actual revenue. Dashed outlines: what the note projected for that year.${yt ? ` The lighter bar in ${yt.of} is the year so far (${yt.label}).` : ""}${P.src ? ` Source: ${P.src}.` : ""}`;
  return { head, use, P };
}

const grPct = (x: number) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(0) + "%";
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** One panel per way the company earns: its base, how fast that grew, and what it earned (the prototype's vEngine) */
export function engineView(co: AnalyseCo) {
  const E = co.engines;
  if (!E?.length) return null;
  const q = co.quarters;
  const n = q.length;
  const m = model(co);
  const g = (a: number | null | undefined, b: number | null | undefined) => ((b ?? 0) / (a ?? 1) - 1) * 100;
  const revOf = (e: (typeof E)[number]) => (e.revK ? kpi(co, e.revK)?.[3] : e.rev ? co.revenue.find((r) => r[0] === e.rev)?.[1] : undefined) ?? null;
  const rows = E.map((e) => {
    const b = kpi(co, e.base[0] ?? "");
    const r = revOf(e);
    const last = r?.[n - 1];
    return {
      e,
      name: e.n,
      how: e.how,
      base: { name: cap(b?.[0] ?? ""), unit: b?.[2] ?? "n", v: b?.[3] ?? [], src: typeof b?.[6] === "string" ? b[6] : "" },
      g: g(b?.[3][0], b?.[3][n - 1]),
      rev: r,
      share: r && last != null ? (last / (m.R[n - 1] ?? 1)) * 100 : null,
      rg: r ? g(r[0], r[n - 1]) : null,
      extra: e.base.slice(1).map((k) => {
        const kk = kpi(co, k);
        return { name: cap(kk?.[0] ?? k), value: fU(kk?.[3][n - 1], kk?.[2] ?? "n"), g: grPct(g(kk?.[3][0], kk?.[3][n - 1])) };
      }),
      // a year's fee on the assets behind it, from the quarter's revenue
      bps: e.yld && r && last != null ? ((last * 4) / (b?.[3][n - 1] ?? 1)) * 10000 : null,
    };
  });
  const big = rows.filter((x) => x.share != null).sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0];
  const fast = [...rows].sort((a, b) => b.g - a.g)[0];
  const head = big && fast ? `${(big.share ?? 0).toFixed(0)}% of revenue comes from ${big.e.mid || big.e.n}; ${fast.e.mid || fast.e.n} grew fastest, ${grPct(fast.g)} since ${q[0]}` : "";
  return { head, rows, q, grPct };
}

/** Units kept, added and lost each quarter, and whether the reported counts chain (the prototype's vAlluvial) */
export function alluvialView(co: AnalyseCo) {
  const S = co.supply;
  const add = S && kpi(co, S.added)?.[3];
  const lost = S && kpi(co, S.churned)?.[3];
  const close = S && kpi(co, S.closing)?.[3];
  if (!S || !add || !lost || !close) return null;
  const q = co.quarters;
  const n = q.length;
  let v = S.opening[0] ?? 0;
  const chain = [v];
  for (let i = 0; i < n; i++) {
    v = v - (lost[i] ?? 0) + (add[i] ?? 0);
    chain.push(v);
  }
  const gap = (chain[n] ?? 0) - (close[n - 1] ?? 0);
  const sum = (x: (number | null)[]) => x.reduce<number>((s, y) => s + (y ?? 0), 0);
  const rate = (i: number) => Math.round(((lost[i] ?? 0) / (S.opening[i] ?? 1)) * 100);
  const head = `${sum(add)} ${S.unit} added and ${sum(lost)} lost since ${q[0]}; churn ran at ${rate(n - 1)}% of the base in ${q[n - 1]} against ${rate(0)}% in ${q[0]}`;
  const en = (x: number | null | undefined) => (x ?? 0).toLocaleString("en-IN");
  const flag =
    Math.abs(gap) >= 1
      ? `Starting from ${en(S.opening[0])} ${S.unit} and adding the reported additions and churn gives ${en(chain[n])} at the end of ${q[n - 1]}; the MIS reports ${en(close[n - 1])} closing ${S.unit}. That leaves ${Math.abs(gap)} ${S.unit} unexplained. The quarter-to-quarter opening figures do not always match the previous closing either. Worth asking which number is right.`
      : "";
  return { head, flag, gap, chain, add, lost, close, unit: S.unit, q };
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export type CohortMode = "c" | "r";
/** "Months since first buy" (x is the months after the first buy) or "Calendar month" (x is the actual month) */
export type CohortAxis = "since" | "cal";
/** The month columns that keep their labels in the months-since view */
export const COHORT_KEY = [1, 3, 6, 12] as const;
/** At least this many cohorts with a month-3 value before newer and older cohorts are compared */
export const COHORT_MIN = 6;
/** A gap (pts) above this is "better" or "worse"; at or below it, about the same */
export const COHORT_GAP = 2;

/** A cohort label ("Jan-24", "Jan 2024", "Jan-2024") as a month count, or null when it isn't one */
export function cohortMonth(lab: string): number | null {
  const m = /^([A-Za-z]{3})[a-z]*[\s\-']*(\d{2}|\d{4})$/.exec(lab.trim());
  const mi = m ? MONTHS.findIndex((x) => x.toLowerCase() === (m[1] ?? "").toLowerCase()) : -1;
  if (!m || mi < 0) return null;
  const y = Number(m[2]);
  return (y < 100 ? 2000 + y : y) * 12 + mi;
}
/** A month count as a label in the style of `like` ("Jan-24" style unless the labels use four-digit years or spaces) */
export function cohortLabel(n: number, like: string): string {
  const y = Math.floor(n / 12);
  const sep = /^[A-Za-z]{3}\s/.test(like) ? " " : "-";
  return `${MONTHS[n % 12]}${sep}${/\d{4}$/.test(like) ? y : String(y % 100).padStart(2, "0")}`;
}
/** Nearest-rank percentile (p in 0..1) of numbers; 0 for none */
export function pctile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] ?? 0;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** Calendar months as words: "Dec", "Nov and Dec", "Nov–Jan" (a run of three or more), "Mar, Jul and Nov" */
export function monthWords(ms: number[]): string {
  const s = [...new Set(ms)].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return "";
  // a run that wraps the year (Nov, Dec, Jan) starts after the largest gap
  let start = 0;
  let gap = -1;
  s.forEach((m, i) => {
    const prev = s[(i + n - 1) % n] ?? m;
    const g = (m - prev + 12) % 12 || 12;
    if (g > gap) {
      gap = g;
      start = i;
    }
  });
  const ord = [...s.slice(start), ...s.slice(0, start)];
  const run = n >= 3 && ord.every((m, i) => i === 0 || (m - (ord[i - 1] ?? m) + 12) % 12 === 1);
  const w = ord.map((m) => MONTHS[m] ?? "");
  if (run) return `${w[0]}–${w[n - 1]}`;
  return n === 1 ? (w[0] ?? "") : `${w.slice(0, -1).join(", ")} and ${w[n - 1]}`;
}

/** Of the cohorts with a full year after the first buy, the calendar months in which most came back most */
export function cohortPeaks(rows: readonly (readonly [string, number, readonly (number | null)[]])[]) {
  const wins = new Array<number>(12).fill(0);
  let of = 0;
  for (const [lab, , c] of rows) {
    const m0 = cohortMonth(lab);
    if (m0 == null || c.length < 13 || c.slice(1, 13).some((v) => v == null)) continue;
    let b = -1;
    let bk = -1;
    for (let k = 1; k <= 12; k++) {
      const v = c[k] ?? -1;
      if (v > b) {
        b = v;
        bk = k;
      }
    }
    of++;
    const at = (m0 + bk) % 12;
    wins[at] = (wins[at] ?? 0) + 1;
  }
  if (of < COHORT_MIN) return null;
  // fewest months (at most three) that hold at least half of those cohorts' peaks
  const order = wins.map((w, m) => [m, w] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const pick: number[] = [];
  let got = 0;
  for (const [m, w] of order) {
    if (got * 2 >= of || pick.length === 3 || w === 0) break;
    pick.push(m);
    got += w;
  }
  if (got * 2 < of) return null;
  return { months: pick, words: monthWords(pick), got, of };
}

/**
 * Newer cohorts against older ones, like for like: each cohort's month-3 share against the cohort from the same month a
 * year earlier, where both have one. Each pair counts by the newer cohort's new customers (the same weighting as the
 * month-3 figure in "What this tells us"). `prior[i]` is row i's same-month-last-year month-3 share, for the chart.
 */
export function cohortNewer(rows: readonly (readonly [string, number, readonly (number | null)[]])[]) {
  const at = new Map<number, number>();
  rows.forEach((r, i) => {
    const m = cohortMonth(r[0]);
    if (m != null) at.set(m, i);
  });
  const prior = rows.map((r) => {
    const m = cohortMonth(r[0]);
    const j = m == null ? undefined : at.get(m - 12);
    const p = j == null ? undefined : rows[j];
    return p && p[2][3] != null && r[2][3] != null ? (p[2][3] ?? null) : null;
  });
  const pairs = rows.flatMap((r, i) => {
    const p = prior[i];
    const v = r[2][3];
    return p != null && v != null ? [{ w: r[1], d: v - p }] : [];
  });
  const n = pairs.length;
  if (n < COHORT_MIN) return { ok: false as const, n, prior, say: "Not enough history yet to say whether newer cohorts are better." };
  const w = pairs.reduce((s, x) => s + x.w, 0);
  const gap = r1(w > 0 ? pairs.reduce((s, x) => s + x.w * x.d, 0) / w : mean(pairs.map((x) => x.d)));
  const higher = pairs.filter((x) => x.d > 0).length;
  const line = `Month 3, same month a year earlier: newer cohorts higher in ${higher} of ${n} pairs, by ${pts2(gap)} on average (weighted)`;
  const say =
    Math.abs(gap) > COHORT_GAP
      ? `Newer cohorts repeat ${Math.abs(gap).toFixed(1)} pts ${gap > 0 ? "more" : "less"} in month 3 than the cohort from the same month a year earlier (weighted, ${n} pairs).`
      : `Newer cohorts repeat about as much in month 3 as the cohort from the same month a year earlier: ${pts2(gap)} on average (weighted, ${n} pairs).`;
  return { ok: true as const, n, higher, gap, prior, line, say };
}

/** Repeat buying by the month customers first bought: the heatmap's cells and scale, and what the data says */
export function cohortView(co: AnalyseCo, mode: CohortMode) {
  const K = co.cohort;
  if (!K?.rows.length) return null;
  const rows = K.rows;
  const cells = mode === "c" ? rows.map((r) => r[2]) : K.rev;
  const cal = (lab: string, k: number) => MONTHS[(MONTHS.indexOf(lab.slice(0, 3)) + k) % 12] ?? "";
  const sizes = rows.map((r) => r[1]);
  // the colour scale: months after the first buy only (the same month is drawn apart), capped at the 95th percentile
  const later = cells.flatMap((c) => c.slice(1).filter((v): v is number => v != null));
  const cap = r1(pctile(later, 0.95));
  const top = later.length ? Math.max(...later) : 0;
  // small cohorts: under 100 new customers, or the bottom 10% by size, whichever line is lower
  const smallUnder = Math.min(100, pctile(sizes, 0.1));
  const small = sizes.map((s) => s < smallUnder);
  const m12 = new Map(K.m12.map((x) => [x[0], x[1]] as const));
  // calendar view: only when every label reads as a month
  const starts = rows.map((r) => cohortMonth(r[0]));
  const calOk = starts.every((s) => s != null);
  const first = calOk ? Math.min(...(starts as number[])) : 0;
  const last = calOk ? Math.max(...rows.map((r, i) => (starts[i] ?? 0) + Math.max(0, ...(cells[i] ?? []).map((v, k) => (v != null ? k : 0))))) : 0;
  const calMonths = calOk ? [...Array(last - first + 1)].map((_, j) => cohortLabel(first + j, rows[0]?.[0] ?? "")) : [];
  // what the data says, from the customer rows only
  const cr = rows;
  const reach = (k: number) => {
    const have = cr.filter((r) => r[2][k] != null);
    if (have.length < 3) return null;
    const w = have.reduce((a, r) => a + r[1], 0);
    return r1(have.reduce((a, r) => a + r[1] * (r[2][k] ?? 0), 0) / w);
  };
  const m12Have = K.m12.filter((x) => typeof x[1] === "number");
  const m12w = m12Have.length >= 3 ? r1(m12Have.reduce((a, x) => a + x[1] * (rows.find((r) => r[0] === x[0])?.[1] ?? 0), 0) / Math.max(1, m12Have.reduce((a, x) => a + (rows.find((r) => r[0] === x[0])?.[1] ?? 0), 0))) : null;
  const reachK = { m1: reach(1), m3: reach(3), m6: reach(6), m12: m12w };
  const peaks = cohortPeaks(cr);
  const newer = cohortNewer(cr);
  const more1 = [reachK.m3 != null ? `${reachK.m3.toFixed(1)}% in month 3` : "", reachK.m6 != null ? `${reachK.m6.toFixed(1)}% in month 6` : ""].filter(Boolean);
  const reachSay =
    reachK.m1 != null
      ? `About ${reachK.m1.toFixed(1)}% of customers buy again in the first month after their first buy${more1.length ? ", " + more1.join(" and ") : ""}${reachK.m12 != null ? `; within 12 months about ${reachK.m12.toFixed(0)}% have bought again` : ""}.`
      : "";
  const peakSay = peaks ? `Repeat buying peaks in ${peaks.words}, whatever month people first bought: ${peaks.got} of ${peaks.of} cohorts with a full year came back most then.` : "";
  const says = [reachSay, newer.say, peakSay].filter(Boolean).slice(0, 3);
  const head = peaks
    ? `Repeat buying peaks in ${peaks.words}: ${peaks.got} of ${peaks.of} cohorts with a full year came back most then, whatever month they first bought`
    : reachK.m3 != null
      ? `About ${reachK.m3.toFixed(1)}% of customers buy again in the third month after their first buy`
      : `${rows.length} cohorts of customers, by the month they first bought`;
  // newer against older, cohort by cohort: a point only once the cohort has reached that month
  const trend = newer.ok ? { months: rows.map((r) => r[0]), m1: rows.map((r) => r[2][1] ?? null), m3: rows.map((r) => r[2][3] ?? null), m6: rows.map((r) => r[2][6] ?? null), m3prior: newer.prior } : null;
  // the cohorts whose first three months run into the peak: their neighbours aren't a fair comparison
  const intoPeak = peaks ? [...new Set(peaks.months.flatMap((p) => [1, 2, 3].map((k) => (p - k + 12) % 12)))].filter((m) => !peaks.months.includes(m)) : [];
  const trendNote = intoPeak.length
    ? `${monthWords(intoPeak)} cohorts reach month 3 in the ${peaks?.words} peak, so compare them with the same month a year earlier, not with their neighbours.`
    : "Compare each cohort with the same month a year earlier, not with its neighbours: the season moves repeat buying.";
  // the colour sentence sits between these two in the view: "Darker" in light mode, "Brighter" in dark (the scale runs
  // from the surface to green, so which way is "more" depends on the scheme)
  const use = [
    `Read across a row: of the customers who first bought in that month, the % who bought again in each month after. The same month is shown apart in grey and is left out of the colour scale.`,
    `The scale stops at ${cap.toFixed(1)}% so one strong cell doesn't wash out the rest. A dash means that month hasn't happened yet for that cohort. Source: ${K.src}.`,
  ] as const;
  const split = K.split.filter((r) => r[2] != null && r[5] != null).map((r) => ({ month: r[0], a: r[2] ?? 0, b: r[5] ?? 0 }));
  const [a, b] = K.splitNames ?? ["First group", "Second group"];
  const sp = K.splitNames ? split : [];
  const more = sp.filter((r) => r.a > r.b).length;
  const avgGap = sp.length ? r1(mean(sp.map((r) => r.a - r.b))) : 0;
  const lead = avgGap >= 0 ? a : b;
  const trail = avgGap >= 0 ? b : a;
  const leadN = avgGap >= 0 ? more : sp.filter((r) => r.b > r.a).length;
  const splitSay = sp.length >= COHORT_MIN && Math.abs(avgGap) > 0 ? `${lead}-first buyers have bought again more so far than ${trail.toLowerCase()}-first buyers in ${leadN} of ${sp.length} cohorts, by ${Math.abs(avgGap).toFixed(1)} pts on average.` : "";
  return { head, use, rows, cells, cal, sizes, small, smallUnder, cap, top, m12, calOk, calMonths, starts: starts.map((s) => (s ?? 0) - first), reach: reachK, peaks, newer, trend, trendNote, says, split: sp, splitSay, names: [a, b] as const };
}

/** The headline of a chart: what its tile answers and what sits above it in the panel. */
export function headline(co: AnalyseCo, k: ChartKey): string {
  switch (k) {
    case "plan":
      return planView(co)?.head ?? "";
    case "bridge":
      return bridgeView(co)?.head ?? "";
    case "chmap":
      return chmapView(co)?.head ?? "";
    case "twin":
    case "twin2":
    case "twin3":
      return twinView(co, k)?.head ?? "";
    case "category":
      return categoryView(co).head;
    case "season":
      return seasonView(co).head;
    case "leak":
      return leakView(co).head;
    case "path0":
      return pathView(co, 0).head;
    case "path1":
      return pathView(co, 1).head;
    case "slope":
      return slopeView(co).head;
    case "dumb":
      return dumbView(co).head;
    case "area":
      return areaView(co).head;
    case "bump":
      return bumpView(co).head;
    case "engine":
      return engineView(co)?.head ?? "";
    case "alluvial":
      return alluvialView(co)?.head ?? "";
    case "cohort":
      return cohortView(co, "c")?.head ?? "";
  }
}
/** The tile's answer: the headline without its "(average of …)" tail */
export const tileAnswer = (co: AnalyseCo, k: ChartKey) => headline(co, k).replace(/\s*\(average of [^)]*\)$/, "");

/** Views whose quarters the reader can narrow in the panel (the others are monthly or fixed periods) */
export const HAS_PERIOD = new Set<ChartKey>(["path0", "path1", "slope", "dumb", "area", "bump"]);

// ─── "Also": the standard questions not already in the story, one per subject ──────────────────────────────────

export type StandardCard = "eat" | "moved" | "growth" | "unit";
export const STANDARD: { id: StandardCard; q: string }[] = [
  { id: "eat", q: "What's eating the margin?" },
  { id: "moved", q: "What moved EBITDA?" },
  { id: "growth", q: "What's driving growth?" },
  { id: "unit", q: "Are margins improving?" },
];
const SUBJECT: Record<string, string> = { eat: "cost", slope: "cost", unit: "margin", dumb: "margin", path0: "margin", growth: "growth", path1: "growth", area: "growth" };
/** The "Also" links: standard questions, then other charts the data supports, never a subject twice */
export function also(co: AnalyseCo, st: Story): { standard: StandardCard[]; charts: ChartKey[] } {
  const keys = st.steps.map((s) => s.k as string);
  const seen = new Set(keys.map((k) => SUBJECT[k]).filter(Boolean));
  const take = (id: string) => {
    if ((id === "bump" && keys.includes("area")) || (id === "area" && keys.includes("bump"))) return false;
    const g = SUBJECT[id];
    if (!g) return true;
    if (seen.has(g)) return false;
    seen.add(g);
    return true;
  };
  const standard = STANDARD.filter((c) => take(c.id) && (c.id !== "growth" || co.quarters.length >= 2)).map((c) => c.id);
  return { standard, charts: st.rest.filter(take) };
}

// ─── The standard questions' headlines (eat, moved, unit, growth) ──────────────────────────────────────────────

export function eatView(co: AnalyseCo) {
  const m = model(co);
  const q = co.quarters;
  const n = m.n;
  const ser = m.steps.map((s) => ({ name: s.cost, v: s.total.map((x, i) => (x / (m.R[i] ?? 1)) * 100) }));
  const ch = ser.map((s) => [s.name, (s.v[n - 1] ?? 0) - (s.v[0] ?? 0)] as const).sort((a, b) => b[1] - a[1]);
  const worst = ch[0];
  const wS = ser.find((s) => s.name === worst?.[0]);
  const head =
    worst && wS && worst[1] > 0.5
      ? `${worst[0]} went from ${fPct(wS.v[0])} to ${fPct(wS.v[n - 1])} of revenue, the biggest change since ${q[0]}`
      : `No cost grew faster than revenue since ${q[0]}; ${ch[ch.length - 1]?.[0] ?? ""} fell the most`;
  const st = m.steps.find((s) => s.cost === worst?.[0]);
  const inside =
    st && st.parts.length > 1
      ? st.parts.map((p) => {
          const a = ((p[1][0] ?? 0) / (m.R[0] ?? 1)) * 100;
          const b = ((p[1][n - 1] ?? 0) / (m.R[n - 1] ?? 1)) * 100;
          return { name: p[0], a, b };
        })
      : [];
  return { head, ser, worst: worst?.[0] ?? "", inside, insideOf: st?.cost ?? "" };
}

export type MovedBasis = "qoq" | "yoy" | "all";
export function movedView(co: AnalyseCo, basis: MovedBasis | null) {
  const m = model(co);
  const q = co.quarters;
  const n = m.n;
  const opts: [MovedBasis, string][] = (
    [
      ["qoq", "Last quarter vs the one before"],
      ["yoy", "vs same quarter last year"],
      ["all", `${q[0]} to ${q[n - 1]}`],
    ] as [MovedBasis, string][]
  ).filter((o) => o[0] !== "yoy" || n >= 5);
  let br: MovedBasis = basis ?? (seasonal(co) && n >= 5 ? "yoy" : "qoq");
  if (!opts.some((o) => o[0] === br)) br = "qoq";
  const b = n - 1;
  const a = br === "qoq" ? n - 2 : br === "yoy" ? n - 5 : 0;
  const drv = co.revenue
    .map((r) => ({ n: /revenue/i.test(r[0]) ? r[0] : r[0] + " revenue", v: (r[1][b] ?? 0) - (r[1][a] ?? 0) }))
    .concat(m.steps.map((s) => ({ n: s.cost, v: -((s.total[b] ?? 0) - (s.total[a] ?? 0)) })));
  const big = drv.filter((d) => Math.abs(d.v) >= 0.05).sort((x, y) => y.v - x.v);
  const rest = drv.filter((d) => Math.abs(d.v) < 0.05).reduce((s, d) => s + d.v, 0);
  if (Math.abs(rest) >= 0.05) big.push({ n: "Everything else", v: rest });
  const Ea = m.E[a] ?? 0;
  const Eb = m.E[b] ?? 0;
  const steps = [{ n: `${q[a]} EBITDA`, v: Ea, t: true }, ...big.map((d) => ({ ...d, t: false })), { n: `${q[b]} EBITDA`, v: Eb, t: true }];
  const dE = Eb - Ea;
  const up = big.filter((d) => d.v > 0).sort((x, y) => y.v - x.v)[0];
  const dn = big.filter((d) => d.v < 0).sort((x, y) => x.v - y.v)[0];
  const head =
    `EBITDA ${dE >= 0 ? "improved" : "fell"} ₹${Math.abs(dE).toFixed(1)} Cr from ${q[a]} to ${q[b]}` +
    (dn && up ? (dE < 0 ? `: ${dn.n.toLowerCase()} (${fSign(dn.v)}) outweighed ${up.n.toLowerCase()} (${fSign(up.v)})` : `: ${up.n.toLowerCase()} (${fSign(up.v)}) did the most`) : "");
  return { head, opts, basis: br, a, b, steps };
}

export function unitView(co: AnalyseCo) {
  const m = model(co);
  const n = m.n;
  const ser = m.steps.map((s) => ({ name: s.sub, v: s.subVals.map((x, i) => (x / (m.R[i] ?? 1)) * 100) }));
  const last = ser[ser.length - 1];
  const first = ser[0];
  const head = last && first ? `${last.name} margin moved from ${fPct(last.v[0])} to ${fPct(last.v[n - 1])}; ${first.name} margin from ${fPct(first.v[0])} to ${fPct(first.v[n - 1])}` : "";
  return { head, ser };
}

export function growthView(co: AnalyseCo) {
  const m = model(co);
  const q = co.quarters;
  const n = m.n;
  const adds = co.revenue.map((r) => [r[0], (r[1][n - 1] ?? 0) - (r[1][0] ?? 0)] as const).sort((a, b) => b[1] - a[1]);
  const g = ((m.R[n - 1] ?? 0) / (m.R[0] ?? 1) - 1) * 100;
  const head = `Revenue ${g >= 0 ? "up" : "down"} ${Math.abs(g).toFixed(0)}% from ${q[0]} to ${q[n - 1]}` + (adds[0] && co.revenue.length > 1 ? `; ${adds[0][0].toLowerCase()} added the most (${fSign(adds[0][1])})` : "");
  const drivers = co.kpis.filter((k) => k[4] === true);
  return { head, m, drivers };
}
/** "+12% since Q2 FY25", "+3.1 pts since …" for a driver */
export function changeSince(co: AnalyseCo, v: (number | null)[], u: string): string {
  const a = v.find((x) => x != null);
  const b = [...v].reverse().find((x) => x != null);
  if (a == null || b == null || !a) return "";
  return u === "pct" ? `${b - a >= 0 ? "+" : "−"}${Math.abs(b - a).toFixed(1)} pts since ${co.quarters[0]}` : `${b / a - 1 >= 0 ? "+" : "−"}${Math.abs((b / a - 1) * 100).toFixed(0)}% since ${co.quarters[0]}`;
}

// ─── Build your own: the metric registry ───────────────────────────────────────────────────────────────────────

export interface Metric {
  id: string;
  label: string;
  group: string;
  unit: string;
  v: (number | null)[];
  money?: boolean;
  sub?: boolean;
}
export function registry(co: AnalyseCo): Metric[] {
  const m = model(co);
  const L: Metric[] = [{ id: "rev", label: "Revenue", group: "Revenue", unit: "cr", v: m.R, money: true }];
  if (co.revenue.length > 1) co.revenue.forEach((r, i) => L.push({ id: "r" + i, label: r[0], group: "Revenue", unit: "cr", v: r[1], money: true, sub: true }));
  m.steps.forEach((s, i) => L.push({ id: "c" + i, label: s.cost, group: "Costs", unit: "cr", v: s.total, money: true }));
  m.steps.forEach((s, i) => L.push({ id: "m" + i, label: s.sub + " margin", group: "Margins", unit: "pct", v: s.subVals.map((x, j) => (x / (m.R[j] ?? 1)) * 100) }));
  co.kpis.forEach((k, i) => L.push({ id: "k" + i, label: k[0], group: k[1], unit: k[2], v: k[3] }));
  return L;
}
export type OwnMode = "values" | "share" | "index" | "ratio";
/** The picked metrics as series in a mode ("% of revenue" only when every pick is money; a ratio of the first two) */
export function ownSeries(co: AnalyseCo, picked: Metric[], mode: OwnMode) {
  const rev = model(co).R;
  const allMoney = picked.length > 0 && picked.every((s) => s.money);
  const modes = (
    [
      ["values", "Values"],
      ["share", "% of revenue"],
      ["index", "Indexed to 100"],
      ["ratio", "Ratio of first two"],
    ] as [OwnMode, string][]
  ).filter((md) => (md[0] !== "share" || allMoney) && (md[0] !== "ratio" || picked.length >= 2));
  const md: OwnMode = modes.some((x) => x[0] === mode) ? mode : "values";
  let series: { label: string; unit: string; v: (number | null)[] }[];
  if (md === "ratio") {
    const [a, b] = picked as [Metric, Metric];
    series = [{ label: `${a.label} ÷ ${b.label}`, unit: "x", v: a.v.map((x, i) => (x == null || !b.v[i] ? null : x / (b.v[i] ?? 1))) }];
  } else
    series = picked.map((s) => ({
      label: s.label,
      unit: md === "share" ? "pct" : md === "index" ? "idx" : s.unit,
      v:
        md === "share"
          ? s.v.map((x, i) => (x == null ? null : (x / (rev[i] ?? 1)) * 100))
          : md === "index"
            ? (() => {
                const f = s.v.find((x) => x != null && x !== 0) ?? 1;
                return s.v.map((x) => (x == null ? null : (x / f) * 100));
              })()
            : s.v,
    }));
  const units = [...new Set(series.map((s) => s.unit))];
  const hint = units.length > 1 ? "Different units, so each metric gets its own chart on the same timeline (no second axis)." : md === "index" ? "Every line starts at 100, so you compare growth, not size." : "";
  return { modes, mode: md, series, units, hint };
}
