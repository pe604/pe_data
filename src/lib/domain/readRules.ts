// How an accountant reads an MIS workbook (SPEC §15.19, the team's reader plan of 2026-12-04): rules for every company,
// and a company's reading profile only where a rule can't decide. Pure: no Prisma, no React, no AI.
//
// Rules: one source per block (dashboards and summaries never a second copy); actuals only (no budget, plan, projection
// sheets or columns); no derived columns (YTD, a year's total next to its months, "%" next to an amount, growth, prior-
// year comparatives); the period from the header, not the cell's date; "as % of revenue" and check rows dropped.

import { z } from "zod";
import { lineKey, MONEY_SCALES, periodMonths, periodType, type MoneyScale } from "./misHistory";
import { rowLabel, type BlockCell } from "./excelBlocks";

// ─── Reading profile (per company, kept in the database, never in the code) ──────────────────────────────────────

const reZ = z
  .string()
  .min(1)
  .max(200)
  .refine((s) => {
    try {
      new RegExp(s, "i");
      return true;
    } catch {
      return false;
    }
  }, "not a valid pattern");

export const readingProfileZ = z.object({
  /** Read only these sheets (names as in the workbook) */
  only: z.array(z.string().min(1).max(120)).max(20).optional(),
  /** Sheets never read (patterns on the sheet name) */
  skipSheets: z.array(reZ).max(20).optional(),
  /** Sheets that repeat other sheets: a row is kept only when no other sheet gives it */
  copySheets: z.array(reZ).max(20).optional(),
  /** Columns never read (patterns on the column's header) */
  skipColumns: z.array(reZ).max(20).optional(),
  /** A sheet's money unit when its words don't say */
  units: z.array(z.object({ sheet: reZ, scale: z.enum(MONEY_SCALES) })).max(20).optional(),
  /** A sheet that is another entity's ("Standalone") */
  entities: z.array(z.object({ sheet: reZ, entity: z.string().max(40) })).max(20).optional(),
  /** Rows never kept: label pattern, on a sheet (pattern) or every sheet, unless the label also matches `unless` */
  drop: z.array(z.object({ sheet: reZ.optional(), label: reZ, unless: reZ.optional() })).max(40).optional(),
  /** The P&L's sheet, when the figures can't tell */
  pnlSheet: reZ.optional(),
  /** The headline EBITDA row (pattern), when it isn't "Adjusted EBITDA" */
  headline: reZ.optional(),
  /** Basis written on a P&L row: "MIS basis", "100% of SPVs" */
  basis: z.array(z.object({ label: reZ, text: z.string().min(1).max(60) })).max(20).optional(),
  /** Where the revenue split comes from, and the KPIs to keep: told to the reader */
  segments: z.array(z.string().min(1).max(400)).max(20).optional(),
  kpis: z.array(z.string().min(1).max(120)).max(30).optional(),
  /** Rows every read keeps (the model may leave them out): label pattern on a sheet, kept under `section` */
  keep: z.array(z.object({ sheet: reZ, label: reZ, section: z.string().min(1).max(60) })).max(20).optional(),
  /** A list sheet summed by month into one line (Kimbal's order wins): the date and amount columns by header */
  listSums: z
    .array(z.object({ sheet: reZ, date: reZ, value: reZ, label: z.string().min(1).max(80), section: z.string().min(1).max(60), scale: z.enum(MONEY_SCALES) }))
    .max(5)
    .optional(),
  /** Rows the sheet puts above EBITDA that belong below it (Insolare's indirect income): the subtotals above EBITDA are shown without them */
  belowEbitda: z.array(reZ).max(5).optional(),
});
export type ReadingProfile = z.infer<typeof readingProfileZ>;

const rx = (s: string) => new RegExp(s, "i");
const normName = (s: string) => s.toLowerCase().replace(/[‒-―\-_]+/g, "-").replace(/\s+/g, " ").trim();

// ─── Sheets ─────────────────────────────────────────────────────────────────────────────────────────────────────

const PROJECTION_SHEET = /\b(projections?|projected|assumptions?|plan|budgets?|forecasts?|b-?plan)\b/i;
const COPY_SHEET = /\b(dashboard|summary|key metrics|executive summary|highlights|snapshot|overview)\b/i;
const PNL_NAME = /(\bp\s*&\s*l\b|\bp\s*and\s*l\b|\bpnl\b|\bpl\b|\bprofit|\bloss\b|income statement)/i;

/** read: a source; copy: repeats other sheets (kept only where no other sheet gives the row); skip: never read. */
export type SheetUse = "read" | "copy" | "skip";

export function sheetUse(name: string, profile?: ReadingProfile | null): SheetUse {
  const n = name.trim();
  if (profile?.only?.length) return profile.only.some((o) => normName(o) === normName(n)) ? "read" : "skip";
  if (profile?.skipSheets?.some((s) => rx(s).test(n))) return "skip";
  if (profile?.copySheets?.some((s) => rx(s).test(n))) return "copy";
  if (PROJECTION_SHEET.test(n)) return "skip";
  if (COPY_SHEET.test(n) && !PNL_NAME.test(n)) return "copy";
  return "read";
}

// ─── Columns ────────────────────────────────────────────────────────────────────────────────────────────────────

const SKIP_COL: [RegExp, string][] = [
  [/\b(budget|budgeted|b-?\s?plan|plan|target|forecast|fcst|projected|projections?|estimated?|estimates?|guidance)\b/i, "not an actual"],
  [/\bFY\s?'?\d{2}(\d{2})?\s?[EPFB]\b/i, "not an actual"],
  [/\b(ytd|year to date|cumulative)\b/i, "year to date"],
  [/\b(growth|yoy|qoq|variance|change)\b/i, "growth"],
  [/^%$|^%\s|\bas\s*%|%\s*of\b/i, "percent next to an amount"],
  [/^(total|grand total|fy total|full year)$/i, "a total of its months"],
];

/** Why a column is skipped from its header texts (own and the group heading over it), or null. */
export function columnSkip(texts: readonly string[], profile?: ReadingProfile | null): string | null {
  for (const t of texts) {
    const s = t.trim();
    if (!s) continue;
    if (profile?.skipColumns?.some((p) => rx(p).test(s))) return "skipped for this company";
    for (const [re, why] of SKIP_COL) if (re.test(s)) return why;
  }
  return null;
}

export interface HeaderCell {
  text: string;
  num: number | null;
}
const colNo = (c: string) => [...c.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/**
 * Each period column's header texts: the cells over it in the header rows, and a group heading carried from the left
 * ("ACTUAL — H1" over six months, "PROJECTION — H2" over the next six). A heading carries only in a row with two or
 * more texts over the table's columns, from a cell at or right of the first period column.
 */
export function columnHeaders(rows: ReadonlyMap<number, ReadonlyMap<string, HeaderCell>>, headerRows: readonly number[], periodCols: readonly string[]): Map<string, { own: string[]; carried: string[] }> {
  const out = new Map<string, { own: string[]; carried: string[] }>(periodCols.map((c) => [c.toUpperCase(), { own: [], carried: [] }]));
  if (!periodCols.length) return out;
  const first = Math.min(...periodCols.map(colNo));
  for (const r of headerRows) {
    const cells = [...(rows.get(r) ?? [])].filter(([, g]) => g.num === null && g.text.trim()).map(([c, g]) => ({ n: colNo(c), c: c.toUpperCase(), text: g.text.trim() })).sort((a, b) => a.n - b.n);
    const over = cells.filter((x) => x.n >= first);
    for (const pc of periodCols) {
      const n = colNo(pc);
      const slot = out.get(pc.toUpperCase());
      if (!slot) continue;
      const own = cells.find((x) => x.n === n);
      if (own) slot.own.push(own.text);
      else if (over.length >= 2) {
        const left = [...over].reverse().find((x) => x.n < n);
        if (left) slot.carried.push(left.text);
      }
    }
  }
  return out;
}

const ISO_DATE = /^(\d{4})-(\d{2})-\d{2}$/;
const shiftMonth = (ym: string, k: number) => {
  const [y, m] = ym.split("-").map(Number);
  const t = (y ?? 0) * 12 + (m ?? 1) - 1 + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const shiftYear = (p: string): string | null => {
  const t = periodType(p);
  if (t === "month") return shiftMonth(p, -12);
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) return `FY${String(Number(q[1]) - 1).padStart(2, "0")}-Q${q[2]}`;
  return null;
};

export interface MappedColumn {
  col: string;
  period: string;
}

/**
 * The period columns to read, with why each other column is skipped:
 * - the period of a dated month header is the header's month (Kimbal's headers are built "+30 days", so "Mar-26"
 *   holds 3 Mar 2026): the model's guess never overrides it, and a month two headers fall in goes to the next one;
 * - columns whose header (or group heading) is budget, plan, projection, YTD, growth, "%" or "Total";
 * - a prior-year comparative: a month or quarter exactly a year before the column left of it (actual, budget, last
 *   year side by side), as that year's own file gives it;
 * - a year, half or YTD column whose months the table also gives (a total the dashboard works out itself);
 * - a period not ended by `asOf` (YYYY-MM, the current month): never an actual.
 */
export function pickColumns(
  cols: readonly MappedColumn[],
  headers: ReadonlyMap<string, { own: string[]; carried: string[] }>,
  asOf: string,
  profile?: ReadingProfile | null,
): { keep: MappedColumn[]; skipped: { col: string; period: string; why: string }[] } {
  const skipped: { col: string; period: string; why: string }[] = [];
  const sorted = [...cols].sort((a, b) => colNo(a.col) - colNo(b.col));
  // 1. The header's own words.
  const stage1: MappedColumn[] = [];
  for (const c of sorted) {
    const h = headers.get(c.col.toUpperCase()) ?? { own: [], carried: [] };
    const why = columnSkip([...h.own, ...h.carried], profile);
    if (why) skipped.push({ ...c, why });
    else stage1.push(c);
  }
  // 2. Period from a dated header (month columns only).
  const used = new Set<string>();
  const dateOf = (c: MappedColumn) => headers.get(c.col.toUpperCase())?.own.map((t) => ISO_DATE.exec(t)).find((m) => m) ?? null;
  // "Apr-25" typed into a cell is stored by Excel as 25 April of the year it was typed: the day is the year. Seen as
  // dated headers whose days are all past years (15 to this year) and the same, or run backwards (…, 25 Dec 2026, 26 Jan
  // 2026), and that read in order once the day is taken as the year.
  const dated = stage1.map(dateOf).filter((m): m is RegExpExecArray => !!m);
  const days = dated.map((m) => Number(/-(\d{2})$/.exec(m[0])?.[1] ?? 0));
  const backwards = dated.some((m, i) => i > 0 && m[0] < (dated[i - 1]?.[0] ?? ""));
  const asOfYear = Number(asOf.slice(0, 4)) || 9999;
  const implied = dated.map((m, i) => `20${String(days[i] ?? 0).padStart(2, "0")}-${m[2]}`);
  const dayIsYear =
    dated.length >= 2 &&
    days.every((d) => d >= 15 && 2000 + d <= asOfYear) &&
    (backwards || days.every((d) => d === days[0])) &&
    implied.every((k, i) => i === 0 || k > (implied[i - 1] ?? ""));
  const stage2: MappedColumn[] = stage1.map((c) => {
    const date = dateOf(c);
    let period = c.period;
    if (date && periodType(c.period) === "month") {
      period = dayIsYear ? `20${/-(\d{2})$/.exec(date[0])?.[1] ?? ""}-${date[2]}` : `${date[1]}-${date[2]}`;
      if (used.has(period) && !used.has(shiftMonth(period, 1))) period = shiftMonth(period, 1);
    }
    used.add(period);
    return { col: c.col, period };
  });
  // 3. Prior-year comparatives.
  const stage3: MappedColumn[] = [];
  let prev: MappedColumn | null = null;
  for (const c of stage2) {
    if (prev && shiftYear(prev.period) === c.period) skipped.push({ ...c, why: "prior year" });
    else stage3.push(c);
    prev = c;
  }
  // 4. Totals of months the table gives; 5. periods not ended.
  const keep: MappedColumn[] = [];
  for (const c of stage3) {
    const t = periodType(c.period);
    const months = new Set(periodMonths(c.period));
    const covered = (t === "year" || t === "half" || t === "ytd") && stage3.some((o) => o !== c && periodType(o.period) !== t && periodMonths(o.period).some((m) => months.has(m)));
    const end = periodMonths(c.period).at(-1) ?? "";
    if (covered) skipped.push({ ...c, why: "a total of its months" });
    else if (end && end >= asOf) skipped.push({ ...c, why: "not ended" });
    else if (keep.some((k) => k.period === c.period)) skipped.push({ ...c, why: "period read twice" });
    else keep.push(c);
  }
  return { keep, skipped };
}

// ─── Rows ───────────────────────────────────────────────────────────────────────────────────────────────────────

const DERIVED_ROW = /\bas\s*(a\s*)?%\s*(of|to)\b|%\s*(of|to)\s*(net\s+|gross\s+|total\s+)?(revenues?|sales|income|gmv)\b|\bsum\s*-?\s*check\b|\bcheck\s*-?\s*sum\b|^check$|\bgrowth\b|\b(yoy|qoq|mom)\b/i;

/** Why a row is never kept ("as % of revenue", a check row, or the company's drop list), or null. */
export function rowDrop(sheet: string, label: string, profile?: ReadingProfile | null): string | null {
  if (DERIVED_ROW.test(label)) return "derived row";
  for (const d of profile?.drop ?? []) {
    if (d.sheet && !rx(d.sheet).test(sheet)) continue;
    if (rx(d.label).test(label) && !(d.unless && rx(d.unless).test(label))) return "dropped for this company";
  }
  return null;
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.005 * Math.max(Math.abs(a), Math.abs(b)), 1e-6);

/**
 * Rows of copy sheets (dashboards, summaries) that repeat a source sheet's row: the same name, or the same figures in
 * every period both give (at least two). Returns their indexes.
 */
export function copyRepeats(rows: readonly { copy: boolean; label: string; unit: string; values: Readonly<Record<string, number>> }[]): Set<number> {
  const out = new Set<number>();
  const sources = rows.filter((r) => !r.copy);
  const names = new Set(sources.map((r) => `${r.unit}|${lineKey(r.label)}`));
  rows.forEach((r, i) => {
    if (!r.copy) return;
    if (names.has(`${r.unit}|${lineKey(r.label)}`)) {
      out.add(i);
      return;
    }
    const same = sources.some((s) => {
      if (s.unit !== r.unit) return false;
      const shared = Object.keys(r.values).filter((p) => s.values[p] !== undefined && (r.values[p] !== 0 || s.values[p] !== 0));
      return shared.length >= 2 && shared.every((p) => close(r.values[p] ?? 0, s.values[p] ?? 0));
    });
    if (same) out.add(i);
  });
  return out;
}

/** The profile's money unit for a sheet, or null. */
export const profileUnit = (sheet: string, profile?: ReadingProfile | null) => profile?.units?.find((u) => rx(u.sheet).test(sheet))?.scale ?? null;
/** The profile's entity for a sheet, or null. */
export const profileEntity = (sheet: string, profile?: ReadingProfile | null) => profile?.entities?.find((u) => rx(u.sheet).test(sheet))?.entity ?? null;
/** Matches a profile pattern. */
export const matches = (pattern: string | undefined, s: string) => !!pattern && rx(pattern).test(s);

// ─── Rows a profile keeps, and list sheets summed by month ──────────────────────────────────────────────────────

/**
 * Rows of a sheet a profile always keeps (SPEC §15.19), that no table already reads: each goes to the table above it
 * (else the sheet's first), read in that table's period columns. Returns the table index, row and label.
 */
export function keptRows(
  rows: ReadonlyMap<number, ReadonlyMap<string, BlockCell>>,
  tables: readonly { cols: readonly string[]; rows: readonly { row: number }[] }[],
  keep: readonly { label: string; section: string }[],
): { table: number; row: number; label: string; section: string }[] {
  if (!tables.length || !keep.length) return [];
  const taken = new Set(tables.flatMap((t) => t.rows.map((r) => r.row)));
  const starts = tables.map((t) => (t.rows.length ? Math.min(...t.rows.map((r) => r.row)) : Infinity));
  const out: { table: number; row: number; label: string; section: string }[] = [];
  for (const [r, cells] of [...rows].sort((a, b) => a[0] - b[0])) {
    if (taken.has(r)) continue;
    const above = starts.map((s, i) => ({ s, i })).filter((x) => x.s <= r).sort((a, b) => b.s - a.s)[0]?.i ?? 0;
    const t = tables[above];
    if (!t) continue;
    const label = rowLabel(cells, new Set(t.cols.map((c) => c.toUpperCase())));
    const k = label ? keep.find((x) => rx(x.label).test(label)) : undefined;
    if (!k || !t.cols.some((c) => cells.get(c.toUpperCase())?.num !== null && cells.get(c.toUpperCase()) !== undefined)) continue;
    // A label kept once, where it first comes: the same names again below are other measures (XYXX: Qty, Average rate).
    if (out.some((x) => x.label.toLowerCase() === label.toLowerCase())) continue;
    out.push({ table: above, row: r, label, section: k.section });
  }
  return out;
}

/**
 * A list (one row per order) summed by the month of its date column, in ₹ Cr: the header row names both columns (a
 * list may repeat its header for each quarter). Months between the first and `through` with no entry are zero, so a
 * quarter adds up only when all its months are in. Months not ended by `asOf` are left out.
 */
export function listMonthSums(
  rows: ReadonlyMap<number, ReadonlyMap<string, { text: string; num: number | null }>>,
  spec: { date: string; value: string; scale: MoneyScale },
  through: string | null,
  asOf: string,
): Record<string, number> {
  const toCr: Record<MoneyScale, number> = { Rupees: 1e-7, Thousand: 1e-4, Lakh: 0.01, Mn: 0.1, Cr: 1, Bn: 100 };
  let cols: { date: string; value: string } | null = null;
  const sums: Record<string, number> = {};
  for (const [, cells] of [...rows].sort((a, b) => a[0] - b[0])) {
    const texts = [...cells].filter(([, g]) => g.num === null);
    const d = texts.find(([, g]) => rx(spec.date).test(g.text));
    const v = texts.find(([, g]) => rx(spec.value).test(g.text));
    if (d && v) {
      cols = { date: d[0], value: v[0] };
      continue;
    }
    if (!cols) continue;
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(cells.get(cols.date)?.text ?? "");
    const n = cells.get(cols.value)?.num;
    if (!m || n === null || n === undefined) continue;
    const k = `${m[1]}-${m[2]}`;
    sums[k] = (sums[k] ?? 0) + n * toCr[spec.scale];
  }
  const keys = Object.keys(sums).sort();
  const first = keys[0];
  if (!first) return {};
  const last = [keys.at(-1) ?? first, through ?? first].sort().at(-1) ?? first;
  const out: Record<string, number> = {};
  for (let k = first; k <= last; k = shiftMonth(k, 1)) if (k < asOf) out[k] = +(sums[k] ?? 0).toFixed(6);
  return out;
}