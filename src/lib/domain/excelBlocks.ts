// Excel MIS tables read row by row and block by block (SPEC §15.17, 2026-12-04). Pure: no Prisma, no React, no exceljs.
//
// 1. Every row: the model maps a table (sheet, period columns, the rows it lists); a row inside the table that has a
//    label and figures in its period columns is read even when the model's list left it out (smallcase's Oct 2026 MIS:
//    "Payment & Handling Fees" and "Performance" were skipped, with nothing to show for it).
// 2. Blocks: when names repeat within a table (smallcase's Financials sheet: CASE, then AMC, each with Net Revenues,
//    Fixed Costs, People, EBITDA …), the text-only heading rows split it into blocks. Rows of the first block read as
//    before; rows of a later block are keyed by block + name: they never land on the first block's line by name (AMC's
//    Net Revenues used to clash with CASE's on the standard revenue line and was dropped as "the first is kept").

import { cleanEntity, entityFromFileName, sameFigure, type LineRef } from "./figures";
import { lineKey } from "./misHistory";

/** The parts of a grid cell this needs (excelGrid's GridCell). */
export interface BlockCell {
  text: string;
  num: number | null;
  pct: boolean;
}
export type BlockRows = ReadonlyMap<number, ReadonlyMap<string, BlockCell>>;

/** A row of the model's map: its row number and label, the rest (unit, kind, scale) carried as is. */
export interface MappedRow {
  row: number;
  label: string;
}

/** A row's label: the first text cell outside the period columns, without leading dashes ("-- Indian Equities"). */
export function rowLabel(cells: ReadonlyMap<string, BlockCell> | undefined, periodCols: ReadonlySet<string>): string {
  for (const [c, g] of cells ?? []) {
    if (g.num !== null || periodCols.has(c.toUpperCase())) continue;
    const t = g.text.replace(/^[\s\-–—]+/, "").trim();
    if (t) return t;
  }
  return "";
}

const hasFigures = (cells: ReadonlyMap<string, BlockCell> | undefined, periodCols: ReadonlySet<string>) =>
  [...(cells ?? [])].some(([c, g]) => g.num !== null && periodCols.has(c.toUpperCase()));

/** How far past a sheet's last mapped row a table may run on (rows with figures, no heading, at most one blank row). */
const RUN_ON = 40;

/** One table of the model's map: its period columns, its section and the rows it listed. */
export interface MappedTable<T extends MappedRow> {
  cols: readonly string[];
  section: string;
  rows: readonly T[];
}

/**
 * A sheet's tables as read (SPEC §15.17, 2026-12-04), whatever way the model split the sheet up:
 * 1. Every row: each table runs from its first row to where the next table starts (or, for the last, on while rows have
 *    figures, until a heading or two blank rows). A labelled row with figures in its period columns that no table
 *    listed is read in the table it falls in, made from the nearest row above it of the same sort (`fill`: the
 *    template, the row, its label, whether its figures are percentages).
 * 2. Blocks: a name met again lower on the same sheet (CASE's then AMC's Net Revenues) is keyed by block + name: the
 *    first keeps `block` null and reads as before; each later one carries its block, the heading (a labelled row
 *    without figures) between it and the one before, else its table's section when that differs, else null.
 * Returns each table's rows in the order of `tables`.
 */
export function completeSheet<T extends MappedRow>(
  rows: BlockRows,
  tables: readonly MappedTable<T>[],
  fill: (template: T, row: number, label: string, pct: boolean) => T,
): (T & { block: string | null })[][] {
  const colsOf = tables.map((t) => new Set(t.cols.map((c) => c.toUpperCase())));
  const mappedRows = new Set(tables.flatMap((t) => t.rows.map((r) => r.row)));
  const span = tables.map((t) => (t.rows.length ? { first: Math.min(...t.rows.map((r) => r.row)), last: Math.max(...t.rows.map((r) => r.row)) } : null));
  const lastOnSheet = Math.max(0, ...span.map((s) => s?.last ?? 0));
  const out: (T & { table: number })[][] = tables.map(() => []);
  tables.forEach((t, ti) => {
    const s = span[ti];
    const cols = colsOf[ti];
    if (!s || !cols) return;
    const byRow = new Map(t.rows.map((m) => [m.row, m]));
    // Where it ends: just before the next table down (one that starts below this one's last row), else run on.
    const next = Math.min(...span.filter((x): x is NonNullable<typeof x> => !!x && x.first > s.last).map((x) => x.first));
    const runOn = !Number.isFinite(next) && s.last === lastOnSheet;
    const end = Number.isFinite(next) ? next - 1 : runOn ? s.last + RUN_ON : s.last;
    // Where it starts: rows just above the first one listed, up to the heading or blank row above them (smallcase's CASE
    // "Gross Revenues" sat between the CASE heading and the first row the model listed). Never into another table.
    const prevEnd = Math.max(0, ...span.filter((x): x is NonNullable<typeof x> => !!x && x.last < s.first).map((x) => x.last));
    let start = s.first;
    for (let r = s.first - 1; r > prevEnd; r--) {
      const cells = rows.get(r);
      if (!cells?.size || mappedRows.has(r) || !rowLabel(cells, cols) || !hasFigures(cells, cols)) break;
      start = r;
    }
    const all: T[] = [];
    let blank = 0;
    for (let r = start; r <= end; r++) {
      const m = byRow.get(r);
      if (m) {
        all.push(m);
        continue;
      }
      const cells = rows.get(r);
      const label = rowLabel(cells, cols);
      const figures = hasFigures(cells, cols);
      if (r > s.last && runOn) {
        // Running on past the map: a heading or two blank rows end the table.
        if (!cells?.size) {
          if (++blank >= 2) break;
          continue;
        }
        blank = 0;
        if (label && !figures) break;
      }
      if (!label || !figures || mappedRows.has(r)) continue;
      const nums = [...(cells ?? [])].filter(([c, g]) => g.num !== null && cols.has(c.toUpperCase())).map(([, g]) => g);
      const pct = /%/.test(label) || nums.every((g) => g.pct);
      const isPct = (x: T) => /%/.test(x.label) || (x as unknown as { unit?: string }).unit === "percent";
      const above = [...all].reverse();
      const below = t.rows.filter((x) => x.row > r);
      const template = above.find((x) => isPct(x) === pct) ?? below.find((x) => isPct(x) === pct) ?? above[0] ?? t.rows[0];
      if (template) all.push(fill(template, r, label, pct));
    }
    out[ti] = all.map((x) => ({ ...x, table: ti }));
  });

  // Blocks: names met again lower on the sheet. A row two tables share (side by side) is one row, not a repeat.
  const seen = new Map<number, { key: string; table: number }>();
  for (const x of out.flat()) if (!seen.has(x.row)) seen.set(x.row, { key: lineKey(x.label), table: x.table });
  const order = [...seen.keys()].sort((a, b) => a - b);
  const headingRows = new Set<number>();
  const firstRow = Math.min(...order);
  for (let r = Math.max(1, firstRow - 3); r <= Math.max(...order); r++) {
    const cells = rows.get(r);
    const anyCols = new Set(colsOf.flatMap((c) => [...c]));
    if (rowLabel(cells, anyCols) && !hasFigures(cells, anyCols) && !mappedRows.has(r)) headingRows.add(r);
  }
  const blockAt = new Map<number, string>();
  const lastSeen = new Map<string, number>();
  for (const r of order) {
    const me = seen.get(r);
    if (!me) continue;
    const prev = lastSeen.get(me.key);
    lastSeen.set(me.key, r);
    if (prev === undefined) continue;
    const heading = [...headingRows].filter((h) => h > prev && h < r).sort((a, b) => b - a)[0];
    const prevTable = seen.get(prev)?.table ?? me.table;
    const section = tables[me.table]?.section.trim() ?? "";
    const block = heading !== undefined ? rowLabel(rows.get(heading), new Set(colsOf.flatMap((c) => [...c]))) : section && section !== tables[prevTable]?.section.trim() ? section : "";
    if (block) blockAt.set(r, block);
  }
  return out.map((xs) =>
    xs.map((x) => {
      const { table, ...rest } = x;
      void table; // dropped: only the blocks above needed it
      return { ...(rest as unknown as T), block: blockAt.get(x.row) ?? null };
    }),
  );
}
/**
 * The line a later block's row belongs to (keyed by block + name), or null for a new line in the block's section:
 * 1. a line in the block's section with this name (or a name seen before);
 * 2. else a line of the same entity, unit and kind whose name holds the row's words and the block's ("Net Revenues"
 *    in block AMC: "Net Revenues (AMC)", "AMC Net Revenues"), or whose name is the row's and whose figures agree
 *    wherever both have one (at least one period) and that no earlier row of this file wrote other figures to:
 *    the most periods in agreement wins.
 */
export function blockLine(
  row: { entity: string; label: string; block: string; unit: string; kind: string; values: { period: string; value: number }[] },
  lines: readonly LineRef[],
  writtenElse: (lineId: string, period: string, value: number) => boolean,
): LineRef | null {
  const k = lineKey(row.label);
  const b = lineKey(row.block);
  const mine = lines.filter((l) => l.entity === row.entity && l.unit === row.unit && l.kind === row.kind);
  const named = (l: LineRef) => [l.label, ...l.aliases].map(lineKey);
  // Every candidate must agree with the row wherever both have a figure, and not hold another row's figures from this
  // file: a section name says little on its own (smallcase's "Financials | Others" was CASE's net Others, not the
  // Summary sheet's gross Others).
  const fits = (l: LineRef) =>
    !row.values.some((v) => writtenElse(l.id, v.period, v.value)) &&
    row.values.every((v) => l.values[v.period] === undefined || sameFigure(v.value, l.values[v.period] ?? 0, row.unit));
  const same = mine.find((l) => lineKey(l.section) === b && named(l).includes(k) && fits(l));
  if (same) return same;
  const words = (s: string) => new Set(s.split(" ").filter(Boolean));
  const want = words(`${k} ${b}`);
  // Named for the block: every word of the row's name and the block's ("EBITDA – AMC (ZFH)" for EBITDA in AMC).
  const qualified = (l: LineRef) => named(l).some((n) => [...want].every((x) => words(n).has(x)));
  let best: { line: LineRef; rank: number } | null = null;
  for (const l of mine) {
    const q = qualified(l);
    if (!q && !named(l).includes(k)) continue;
    const shared = row.values.filter((v) => l.values[v.period] !== undefined);
    // A line merely sharing the name must prove itself by its figures; one named for the block need not yet have any.
    if (!q && !shared.length) continue;
    if (!fits(l)) continue;
    const rank = shared.length + (q ? 1000 : 0);
    if (!best || rank > best.rank) best = { line: l, rank };
  }
  return best?.line ?? null;
}

/**
 * The entity of each table of an MIS workbook (SPEC §15.17, 2026-12-04). The model names entities freely and not the
 * same way twice (smallcase's Oct 2026 MIS: "" one read, "CASE" and "AMC" the next, which sent the main P&L to a side
 * entity). A table is the main company's when the model says so or names the company, or the company the file is
 * named for ("CASE" in "CASE Platforms - MIS & Metrics"). On a sheet with a main table, every other table is a block of
 * the main company (its entity as the block's name), never another entity; a sheet without one keeps its entities (a
 * subsidiary's own sheet). Returns, per table, the entity and the block its rows take when they have none.
 */
export function sheetEntities(tables: readonly { sheet: string; entity: string }[], fileName: string, company: string): { entity: string; block: string | null }[] {
  const file = lineKey(fileName.replace(/\.[a-z0-9]+$/i, ""));
  const main = (e: string) => {
    if (!cleanEntity(e, company)) return true;
    const k = lineKey(e);
    return !!k && (file === k || file.startsWith(`${k} `));
  };
  const sheetHasMain = new Set(tables.filter((t) => main(t.entity)).map((t) => t.sheet));
  return tables.map((t) => {
    if (main(t.entity)) return { entity: "", block: null };
    // A standalone or a country is an entity wherever it sits; a business (AMC) beside the main table is a block.
    if (sheetHasMain.has(t.sheet) && !entityFromFileName(t.entity)) return { entity: "", block: t.entity.trim() || null };
    return { entity: t.entity, block: null };
  });
}

/**
 * Rows of one file that reach the same line by name with other figures (SPEC §15.17, 2026-12-04): the one agreeing
 * with what the other files gave that line keeps it, whatever order the model listed them in; each other one, when it
 * comes from another section, is keyed by that section as its block (smallcase's Summary sheet "Net Revenues", CASE +
 * AMC, met before the Financials sheet's CASE "Net Revenues" and took the revenue line). Returns row ref → block.
 */
export function offTheirLine(
  rows: readonly { ref: string; section: string; target: string | null; unit: string; values: readonly { period: string; value: number }[] }[],
  history: (lineId: string) => Readonly<Record<string, number>>,
): Map<string, string> {
  const out = new Map<string, string>();
  const groups = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) if (r.target) groups.set(r.target, [...(groups.get(r.target) ?? []), r]);
  for (const [lineId, g] of groups) {
    if (g.length < 2) continue;
    const h = history(lineId);
    const score = (r: (typeof g)[number]) => r.values.reduce((s, v) => (h[v.period] === undefined ? s : s + (sameFigure(v.value, h[v.period] ?? 0, r.unit) ? 1 : -1)), 0);
    let keeper = g[0];
    for (const r of g) if (keeper && score(r) > score(keeper)) keeper = r;
    if (!keeper) continue;
    const kept = keeper;
    for (const r of g) {
      if (r === kept || !r.section.trim() || lineKey(r.section) === lineKey(kept.section)) continue;
      const clash = r.values.some((v) => {
        const k = kept.values.find((x) => x.period === v.period);
        return !!k && !sameFigure(k.value, v.value, r.unit);
      });
      if (clash) out.set(r.ref, r.section.trim());
    }
  }
  return out;
}

/**
 * The label for a later block's new line: its own, unless the block's section already has a line by that name (which
 * blockLine turned down as another measure); then named for the block ("Others (Financials)").
 */
export function blockLabel(row: { entity: string; label: string; block: string }, lines: readonly LineRef[]): string {
  const taken = lines.some((l) => l.entity === row.entity && lineKey(l.section) === lineKey(row.block) && lineKey(l.label) === lineKey(row.label));
  return taken ? `${row.label} (${row.block})` : row.label;
}
