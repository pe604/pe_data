import "server-only";
import { db } from "@/lib/db";
import { withReadings } from "@/lib/domain/balanceSheet";
import { todayISO } from "@/lib/domain/dates";
import { headlineLines } from "@/lib/domain/headline";
import type { LinkItem } from "@/lib/domain/lineLinks";
import { compareBuild, compareSeries, type ComparePick } from "@/lib/domain/metrics";
import { comparePeriods, periodLabel } from "@/lib/domain/misHistory";
import { startAtFirstData } from "@/lib/domain/numbersRules";
import { autoPnl, pnlSpecZ, specTableRows, type PnlSpec } from "@/lib/domain/pnlSpec";
import { buildTable, defaultGrain, endMonth, figure, inRange, periodsFor, workedEbitda, type Grain, type StatementLine } from "@/lib/domain/statements";
import { loadBsSetting } from "@/lib/numbers/bsMap";
import { loadMisLayout } from "@/lib/numbers/misLayout";
import { loadReadingProfile } from "@/lib/numbers/readingProfile";
import { UserError } from "@/lib/server/action";

// The numbers and compare_metrics tools (SPEC §18.2). Lines are loaded as the numbers page loads them (getStatements in
// src/actions/figures.ts: stored lines, the balance sheet setting's readings, a worked-out EBITDA, the P&L spec for the
// headline lines); the Compare series come from compareBuild and compareSeries, the same code as the Compare view.
// Figures leave as stored. Never logged.

/** An Invested company's id and name, or a UserError (the numbers belong to the Invested tab). */
export async function investedOnly(companyId: string): Promise<{ id: string; name: string }> {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, status: true } });
  if (!c) throw new UserError("No company has that id.");
  if (c.status !== "INVESTED") throw new UserError("Numbers are kept for Invested companies only.");
  return { id: c.id, name: c.name };
}

interface Loaded {
  lines: StatementLine[];
  links: LinkItem[];
  pnlSpec: PnlSpec | null;
}

/** Every entity's lines with the figures shown, the business map links and the P&L spec (as getStatements builds them). */
export async function loadStatementLines(cid: string): Promise<Loaded> {
  const [lines, links, specRow, bsSetting] = await Promise.all([
    db.misLine.findMany({ where: { companyId: cid }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { values: { select: { period: true, value: true, source: true, sourceFileId: true } } } }),
    db.lineLink.findMany({ where: { companyId: cid }, select: { groupId: true, parentId: true, childId: true, op: true, sign: true, source: true, driverKind: true, verifiedPeriods: true } }),
    db.appSetting.findUnique({ where: { key: `numbers:pnl-spec:${cid}` } }),
    loadBsSetting(cid),
  ]);
  const entities = [...new Set(lines.map((l) => l.entity))];
  const bsIds = bsSetting ? Object.entries(bsSetting.map).filter(([, v]) => v !== "skip").map(([k]) => k) : [];
  const readingRows = bsIds.length ? await db.misReading.findMany({ where: { lineId: { in: bsIds }, line: { companyId: cid } }, select: { lineId: true, period: true, fileId: true, value: true, source: true } }) : [];
  const plain: StatementLine[] = lines.map((l) => ({
    id: l.id,
    section: l.section,
    label: l.label,
    unit: l.unit as StatementLine["unit"],
    unitLabel: l.unitLabel,
    kind: l.kind as StatementLine["kind"],
    std: l.std,
    entity: l.entity,
    sortOrder: l.sortOrder,
    values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])),
    sources: Object.fromEntries(l.values.map((v) => [v.period, v.source])),
    files: Object.fromEntries(l.values.flatMap((v) => (v.sourceFileId ? [[v.period, v.sourceFileId] as const] : []))),
  }));
  const read = withReadings(plain, readingRows.map((r) => ({ ...r, value: Number(r.value) })));
  const all = [...read, ...entities.map((e) => workedEbitda(read, e)).filter((l): l is StatementLine => l !== null)];
  let pnlSpec: PnlSpec | null = null;
  try {
    const p = specRow ? pnlSpecZ.safeParse(JSON.parse(specRow.value)) : null;
    pnlSpec = p?.success ? p.data : null;
  } catch {
    pnlSpec = null;
  }
  if (!pnlSpec) {
    const [layout, profile] = await Promise.all([loadMisLayout(cid), loadReadingProfile(cid)]);
    pnlSpec = autoPnl(layout, all, profile).spec;
  }
  return {
    lines: all,
    links: links.map((l) => ({ groupId: l.groupId, parentId: l.parentId, childId: l.childId, op: l.op as LinkItem["op"], sign: l.sign, source: l.source as LinkItem["source"], driverKind: l.driverKind, verified: l.verifiedPeriods })),
    pnlSpec,
  };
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
  return { lines: lineOut, figures, entities };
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
  const shown = grain === "Q" ? startAtFirstData(inView, loaded.pnlSpec ? specTableRows(loaded.pnlSpec, lines, inView, new Set()) : buildTable(lines, "pnl", inView, new Set(), false, { keep: new Set() }), headline.revenue, (p) => lines.some((l) => (l.std === "PBT" || l.std === "PAT") && figure(l, p) !== null)) : inView;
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
