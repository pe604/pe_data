import "server-only";
import { basisOf } from "@/lib/domain/basis";
import { db } from "@/lib/db";
import { todayISO } from "@/lib/domain/dates";
import { headlineLines } from "@/lib/domain/headline";
import type { LinkItem } from "@/lib/domain/lineLinks";
import { compareBuild, compareSeries, type ComparePick } from "@/lib/domain/metrics";
import { comparePeriods, periodLabel } from "@/lib/domain/misHistory";
import { startAtFirstData } from "@/lib/domain/numbersRules";
import { specTableRows, type PnlSpec } from "@/lib/domain/pnlSpec";
import { recipeFor } from "@/lib/domain/plRecipes";
import { buildScreenerPnl, PL_LABELS } from "@/lib/domain/screenerPnl";
import { loadStatements, type StatementsData } from "@/lib/numbers/statementsData";
import { buildTable, defaultGrain, endMonth, figure, inRange, periodsFor, profitAt, type Grain, type StatementLine } from "@/lib/domain/statements";
import { UserError } from "@/lib/server/action";

// The numbers and compare_metrics tools (SPEC §18.2). Lines are loaded by the numbers page's own loader (loadStatements
// in src/lib/numbers/statementsData.ts: stored lines, the balance sheet setting's readings, a worked-out EBITDA, the P&L
// spec for the headline lines); the standard P&L (Screener's rows) is built by the page's code, buildScreenerPnl; the Compare series come from compareBuild and compareSeries, the same code as the Compare view.
// Figures leave as stored. Never logged.

/** An Invested company's id and name, or a UserError (the numbers belong to the Invested tab). */
export async function investedOnly(companyId: string): Promise<{ id: string; name: string }> {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, status: true } });
  if (!c) throw new UserError("No company has that id.");
  if (c.status !== "INVESTED") throw new UserError("Numbers are kept for Invested companies only.");
  return { id: c.id, name: c.name };
}

interface Loaded {
  companyId: string;
  lines: StatementLine[];
  links: LinkItem[];
  pnlSpec: PnlSpec | null;
  data: StatementsData;
}

/** Every entity's lines with the figures shown, the business map links and the P&L spec: the numbers page's own loader. */
export async function loadStatementLines(cid: string, name: string): Promise<Loaded> {
  const { replan: _replan, ...data } = await loadStatements(cid, name);
  void _replan;
  return { companyId: cid, lines: data.lines, links: data.links, pnlSpec: data.pnlSpec, data };
}

/** A period is in [from, to] by the month it ends (from and to may be months, "2026-03", or period keys, "FY26"). */
export function periodIn(p: string, from?: string, to?: string): boolean {
  const e = endMonth(p);
  if (!e) return !from && !to;
  const f = from ? endMonth(from) : null;
  const t = to ? endMonth(to) : null;
  return (!f || e >= f) && (!t || e <= t);
}

export interface NumbersInput {
  companyId: string;
  text?: string;
  section?: string;
  entity?: string;
  from?: string;
  to?: string;
}

export const LINK_OPS: Record<string, string> = { SUM: "adds up to", RATIO: "ratio of", DRIVER: "drives" };

/** One flat figure: a line's stored figure for one period, with where it came from. */
export interface FigureOut {
  lineId: string;
  period: string;
  periodLabel: string;
  value: number;
  source: string;
}

/**
 * The numbers tool's lines and figures for one entity (consolidated unless `entity` is given): each line with its
 * business map links (parent, children, op), and every stored figure in range, oldest first.
 */
export function numbersOf(loaded: Loaded, f: NumbersInput) {
  const entity = f.entity ?? "";
  const text = f.text?.trim().toLowerCase();
  const section = f.section?.trim().toLowerCase();
  const lines = loaded.lines.filter((l) => l.entity === entity && (!text || l.label.toLowerCase().includes(text)) && (!section || l.section.toLowerCase().includes(section)));
  const names = new Map(loaded.lines.map((l) => [l.id, l.label]));
  const ids = new Set(lines.map((l) => l.id));
  const links = loaded.links.filter((k) => k.op !== "UNLINK" && (ids.has(k.parentId) || ids.has(k.childId)));
  const lineOut = lines.map((l) => ({
    id: l.id,
    name: l.label,
    section: l.section,
    entity: l.entity || "Consolidated",
    unit: l.unit === "INR_CR" ? "INR crore" : l.unit === "PCT" ? "%" : (l.unitLabel ?? "number"),
    kind: l.kind,
    std: l.std,
    partOf: links.filter((k) => k.childId === l.id).map((k) => ({ parentId: k.parentId, parent: names.get(k.parentId) ?? null, op: k.op, sign: k.sign, group: k.groupId })),
    madeOf: links.filter((k) => k.parentId === l.id).map((k) => ({ childId: k.childId, child: names.get(k.childId) ?? null, op: k.op, sign: k.sign, group: k.groupId, driverKind: k.driverKind })),
  }));
  const figures: FigureOut[] = [];
  for (const l of lines) {
    for (const p of Object.keys(l.values).sort(comparePeriods)) {
      if (!periodIn(p, f.from, f.to)) continue;
      const v = l.values[p];
      if (v === undefined || !Number.isFinite(v)) continue;
      figures.push({ lineId: l.id, period: p, periodLabel: periodLabel(p), value: v, source: l.sources?.[p] ?? "MIS" });
    }
  }
  const entities = [...new Set(loaded.lines.map((l) => l.entity || "Consolidated"))];
  const wantPnl = !section || "p&l profit and loss".includes(section) || section.includes("p&l") || section.includes("profit");
  return { lines: lineOut, figures, entities, ...(wantPnl ? { standardPnl: standardPnlOf(loaded, entity, f.from, f.to) } : {}) };
}

/**
 * The standard P&L as the page shows it (Screener's rows, SPEC §15.20), quarters and years in range: each row's figure,
 * "d" where worked out, and the reason a cell is blank; with the page's one EBITDA (the tiles' and the header's).
 */
/** Four decimals (₹ Cr): float tails like 49.105999999999995 only cost room. */
const NO_LINE = "No line in the files for this period";
const r4 = (v: number | null): number | null => (v === null ? null : Math.round(v * 1e4) / 1e4);

export function standardPnlOf(loaded: Loaded, entity: string, from?: string, to?: string) {
  const lines = loaded.lines.filter((l) => l.entity === entity);
  const group = entity === "";
  const d = loaded.data;
  const headline = headlineLines(lines, d.pnlSpec, entity);
  const month = todayISO().slice(0, 7);
  return (["Q", "Y"] as const).map((grain) => {
    const every = periodsFor(grain, lines, month).filter((p) => periodIn(p, from, to));
    const build = (periods: string[]) => buildScreenerPnl({
      lines,
      spec: group ? d.pnlSpec : null,
      headline,
      periods,
      issues: new Set(d.issueKeys),
      recipe: group ? recipeFor(loaded.companyId) : null,
      derivedTips: d.derived,
      segments: group && d.plan ? d.plan.plan.segments : [],
      layout: group && d.plan ? (d.plan.plan.pnl ?? []) : [],
      links: d.links,
      allLines: loaded.lines,
      basis: d.basis,
      oneSource: group ? d.oneSource : null,
    });
    // As the page: the quarterly view starts at the first quarter with revenue (startAtFirstData).
    const periods = grain === "Q" && every.length ? startAtFirstData(every, build(every).rows, headline.revenue, profitAt(lines)) : every;
    const t = build(periods);
    const std = t.rows.filter((r) => r.id.startsWith("sc:"));
    // Compact, so the standard P&L fits one page whole (2026-12-14): each row's label once per grain, and an "other
    // source" note row only where it has a figure, a blank's reason at most 200 characters, figures to four decimals.
    const keyOf = (r: (typeof std)[number]) => r.id.slice(3) as keyof typeof PL_LABELS;
    const opRow = std.find((r) => r.id === "sc:op");
    const opAt = (i: number): number | null => (opRow ? (opRow.cells[i]?.value ?? null) : headline.ebitda ? (figure(headline.ebitda, periods[i] ?? "")?.value ?? null) : null);
    return {
      grain: grain === "Q" ? "quarterly" : "annual",
      /** The reason of a blank cell whose blank is "" (the common one, sent once) */
      blankReason: NO_LINE,
      rowLabels: Object.fromEntries(std.map((r) => [keyOf(r), PL_LABELS[keyOf(r)] ?? r.label])),
      periods: periods.map((p, i) => ({
        period: p,
        ...(basisOf(d.basis, p) ? { basis: basisOf(d.basis, p) } : {}),
        // One EBITDA (G20): the P&L's Operating profit, as the page's chip and tiles (alignHeadline); a blank stays blank.
        ebitdaHeadline: r4(opAt(i)),
        rows: std.flatMap((r) => {
          const c = r.cells[i];
          const key = keyOf(r);
          if (key.endsWith(":note") && (c?.value ?? null) === null) return [];
          return [{ key, value: r4(c?.value ?? null), ...(c?.derived ? { derived: true } : {}), ...(c?.value === null && c?.how ? { blank: c.how === NO_LINE ? "" : c.how.length > 200 ? `${c.how.slice(0, 199)}…` : c.how } : {}), ...(c?.nm ? { nm: true } : {}) }];
        }),
      })),
    };
  });
}

export type CompareMetric = { line: string } | { numerator: string; denominator: string };

/**
 * compare_metrics: the Compare view's series for the consolidated lines, on the view's period grid (the grain the page
 * opens on unless one is given; quarters start at the first where revenue or a part of it has a figure; the last 12 periods unless from/to say).
 */
export function compareOf(loaded: Loaded, metrics: readonly CompareMetric[], opts: { from?: string; to?: string; grain?: Grain }) {
  const entity = "";
  const lines = loaded.lines.filter((l) => l.entity === entity);
  const month = todayISO().slice(0, 7);
  const headline = headlineLines(lines, loaded.pnlSpec, entity);
  // As the Compare view: the headline revenue and EBITDA are on the list too.
  const listed = [...[headline.revenue, headline.ebitda].filter((l): l is StatementLine => !!l && !lines.some((g) => g.id === l.id)), ...lines];
  const byId = new Map(listed.map((l) => [l.id, l]));
  const grain = opts.grain ?? defaultGrain(lines, month);
  const periods = periodsFor(grain, lines, month);
  const pick = (p: string | undefined) => (p && periods.includes(p) ? p : p ? (periods.filter((x) => periodIn(x, undefined, p)).pop() ?? null) : null);
  const pickFrom = (p: string | undefined) => (p && periods.includes(p) ? p : p ? (periods.find((x) => periodIn(x, p, undefined)) ?? null) : null);
  const inView = inRange(periods, pickFrom(opts.from), pick(opts.to), grain);
  // As the page: quarters start at the first where revenue or any of its parts has a figure.
  const shown = grain === "Q" ? startAtFirstData(inView, loaded.pnlSpec ? specTableRows(loaded.pnlSpec, lines, inView, new Set()) : buildTable(lines, "pnl", inView, new Set(), false, { keep: new Set() }), headline.revenue, profitAt(lines)) : inView;
  const picks: ComparePick[] = metrics.map((m) => ("line" in m ? { kind: "line", id: m.line } : { kind: "ratio", num: m.numerator, den: m.denominator }));
  const missing = picks.flatMap((p) => (p.kind === "line" ? [p.id] : [p.num, p.den])).filter((id) => !byId.has(id));
  const built = compareBuild(picks, byId, shown);
  const cmp = compareSeries(built.map((b) => ({ label: b.label, unitKey: b.unitKey, values: b.values })));
  return {
    grain,
    periods: shown.map((p) => ({ key: p, label: periodLabel(p) })),
    indexed: cmp.indexed,
    indexedAt: cmp.indexed && cmp.base !== null ? (shown[cmp.base] ?? null) : null,
    series: built.map((b, i) => ({ metric: b.key, label: b.label, unit: b.unit, values: b.values, ...(cmp.indexed ? { indexedValues: cmp.series[i]?.values ?? [] } : {}) })),
    unknownLineIds: missing,
  };
}
