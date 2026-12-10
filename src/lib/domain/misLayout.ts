// "As in the MIS" (SPEC §15.18, the team, 2026-12-04): the Numbers page laid out the way the company's latest MIS
// workbook lays itself out (its sheets, section headings, rows, order and indents), with every period's figure from the
// settled figures, so older quarters fill the same rows. Each row of the sheet is tied to a line by its figures (the
// same numbers, at one scale, in most periods both have), never by its name alone: a sheet has "Others" five times.
// Pure: grids in, layout out; no Prisma, no React.

import { headerToPeriod, lineKey } from "./misHistory";
import { figure, type StatementLine, type TableRow } from "./statements";
import { columnHeaders, pickColumns, rowDrop, sheetUse, type ReadingProfile } from "./readRules";
import { rowFormula } from "./businessMap";

export type Values = Readonly<Record<string, number>>;

/** A cell as the grid reader gives it (src/lib/mis/excelGrid.ts). */
export interface LayoutCell {
  text: string;
  num: number | null;
  pct: boolean;
  indent?: number;
  bold?: boolean;
  /** The cell's formula without "=" */
  formula?: string;
}
export interface LayoutSheetIn {
  name: string;
  rows: ReadonlyMap<number, ReadonlyMap<string, LayoutCell>>;
}

/** A line that a row may be: its settled figures, and the figures this file gave it (either may tie). */
export interface LayoutCandidate {
  id: string;
  label: string;
  unit: string;
  values: readonly Values[];
}

export interface MisLayoutRow {
  kind: "head" | "line";
  label: string;
  depth: number;
  bold: boolean;
  /** The unit as the sheet prints it ("INR cr", "# (000s)", "%") */
  unitText: string;
  /** The line the row is, when its figures tie to one */
  lineId: string | null;
  /** The file's own figures by period, scaled to the page's units (₹ Cr, percent) when the unit says how; else null. Shown where the line has no figure, and for a row no line ties to */
  own: Record<string, number> | null;
  /** The sheet row (layouts saved before 2026-12-05 lack it) */
  row?: number;
  /** The same-sheet rows its formulas add up (SPEC §15.19: parts from the sheet's formulas), with signs; null when none */
  parts?: { row: number; sign: 1 | -1 }[] | null;
}
export interface MisLayoutSheet {
  name: string;
  rows: MisLayoutRow[];
}
export interface MisLayout {
  fileId: string;
  fileName: string;
  sheets: MisLayoutSheet[];
  matched: number;
  unmatched: number;
}

const FACTORS = [1, 10, 100, 1000, 0.1, 0.01, 0.001, 1e-5, 1e-7, 1e5, 1e7];
const colNo = (c: string) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
// A zero ties only a zero: a line of zeros would otherwise tie any row at a tiny scale.
// Within 0.5%, or a rounding slip of up to 0.006 that is at most 2% of the figure: tiny figures at a tiny scale would
// otherwise tie anything.
const close = (a: number, b: number) => {
  if (a === 0 || b === 0) return Math.abs(a) < 1e-9 && Math.abs(b) < 1e-9;
  const m = Math.max(Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= Math.max(0.005 * m, Math.min(0.006, 0.02 * m));
};

/** A header cell as a period: what headerToPeriod reads, or a date cell (2026-07-26 → 2026-07). */
export function cellPeriod(text: string): string | null {
  const d = /^(\d{4})-(\d{2})-\d{2}$/.exec(text.trim());
  return d ? `${d[1]}-${d[2]}` : headerToPeriod(text);
}

/** How well a candidate's figures tie to a row's: the best scale and how many periods tie at it. */
export function tieScore(row: Values, cand: readonly Values[], factors: readonly number[] = FACTORS): { factor: number; tied: number; shared: number } {
  let best = { factor: 1, tied: 0, shared: 0 };
  for (const vals of cand) {
    // Periods where both are zero prove nothing (a product not yet launched is zero in every block), so they don't count.
    const shared = Object.keys(row).filter((p) => vals[p] !== undefined && (vals[p] !== 0 || row[p] !== 0));
    if (!shared.length) continue;
    for (const f of factors) {
      const tied = shared.filter((p) => close(vals[p] ?? 0, (row[p] ?? 0) * f)).length;
      if (tied > best.tied || (tied === best.tied && tied > 0 && f === 1)) best = { factor: f, tied, shared: shared.length };
    }
  }
  return best;
}

const MONEY_FACTOR: [RegExp, number][] = [
  [/\bcr(s|ore)?\b/i, 1],
  [/\b(mn|million)\b/i, 0.1],
  [/\b(lakhs?|lacs?)\b/i, 0.01],
  [/\b(bn|billion)\b/i, 100],
];
const isMoneyUnit = (u: string) => /\b(inr|rs\.?|₹)/i.test(u) || MONEY_FACTOR.some(([re]) => re.test(u) && /inr|rs|₹/i.test(u));

/** The layout of one workbook. Rows tie to candidates by figures; a sheet without a period header is left out. */
export function buildMisLayout(
  file: { id: string; name: string },
  sheets: readonly LayoutSheetIn[],
  candidates: readonly LayoutCandidate[],
  opts: { profile?: ReadingProfile | null; asOf?: string } = {},
): MisLayout {
  const out: MisLayoutSheet[] = [];
  let matched = 0;
  let unmatched = 0;
  // A profile's "only these sheets" is for its own workbook format: a workbook with none of them is laid out by the rules.
  const profile = opts.profile?.only?.length && !sheets.some((s) => sheetUse(s.name, opts.profile) === "read") ? { ...opts.profile, only: undefined } : opts.profile;
  for (const sheet of sheets) {
    // The reading rules (SPEC §15.19): projection sheets, and dashboards or summaries that repeat the sources, are not
    // laid out.
    if (sheetUse(sheet.name, profile) !== "read") continue;
    const nums = [...sheet.rows.keys()].sort((a, b) => a - b);
    // The header: the first row with at least 3 period cells; else (a quarterly sheet: "Q1 FY26-27 | FY25-26") the
    // first with 2.
    let headerRow = 0;
    let colPeriod = new Map<string, string>();
    for (const need of [3, 2]) {
      for (const r of nums) {
        const m = new Map<string, string>();
        for (const [c, g] of sheet.rows.get(r) ?? []) {
          const p = g.num === null ? cellPeriod(g.text) : null;
          if (p) m.set(c, p);
        }
        if (m.size >= need) {
          headerRow = r;
          colPeriod = m;
          break;
        }
      }
      if (headerRow) break;
    }
    if (!headerRow) continue;
    // Budget, plan, YTD, "%", total and prior-year columns are not the sheet's periods; a dated month header gives the
    // month (the same rules as the read).
    {
      const heads = columnHeaders(sheet.rows, [headerRow - 3, headerRow - 2, headerRow - 1, headerRow, headerRow + 1].filter((r) => r > 0), [...colPeriod.keys()]);
      const { keep } = pickColumns([...colPeriod].map(([col, period]) => ({ col, period })), heads, opts.asOf ?? "9999-12", opts.profile);
      colPeriod = new Map(keep.map((c) => [c.col, c.period]));
      if (!colPeriod.size) continue;
    }
    const firstPeriodCol = Math.min(...[...colPeriod.keys()].map(colNo));
    type Raw = { label: string; unitText: string; indent: number; bold: boolean; labelCol: number; values: Record<string, number>; row: number; parts: { row: number; sign: 1 | -1 }[] | null };
    const raws: (Raw | null)[] = [];
    let prev = headerRow;
    for (const r of nums) {
      if (r <= headerRow) continue;
      if (r > prev + 1 && raws.length) raws.push(null); // a blank row in the sheet: a gap between blocks
      prev = r;
      const cells = [...(sheet.rows.get(r) ?? [])].sort((a, b) => colNo(a[0]) - colNo(b[0]));
      const texts = cells.filter(([c, g]) => g.num === null && colNo(c) < firstPeriodCol && g.text.trim() && g.text.trim() !== "-");
      const first = texts[0];
      if (!first) continue;
      const values: Record<string, number> = {};
      for (const [c, g] of cells) {
        const p = colPeriod.get(c);
        if (p && g.num !== null) values[p] = g.pct ? g.num * 100 : g.num;
      }
      const label = first[1].text.replace(/^\s*-{1,2}\s*/, "").trim();
      if (rowDrop(sheet.name, label, opts.profile)) continue;
      // The same-sheet rows its formulas add up: its parts (SPEC §15.19).
      const fs = new Map(cells.filter(([c, g]) => colPeriod.has(c) && g.formula).map(([c, g]) => [c, g.formula ?? ""] as const));
      const rf = fs.size ? rowFormula(sheet.name, r, fs) : null;
      const parts = rf?.op === "SUM" && rf.terms.every((x) => x.ref.sheet === sheet.name) ? rf.terms.map((x) => ({ row: x.ref.row, sign: x.sign })) : null;
      raws.push({ label, unitText: texts[1]?.[1].text.trim() ?? "", indent: first[1].indent ?? 0, bold: !!first[1].bold, labelCol: colNo(first[0]), values, row: r, parts });
    }
    const minCol = Math.min(...raws.flatMap((x) => (x ? [x.labelCol] : [])));
    const styled = raws.some((x) => x && x.indent > 0);
    // Factors learned from tied rows, by the unit the sheet prints, for rows no line ties to.
    const learned = new Map<string, Map<number, number>>();
    const rows: MisLayoutRow[] = [];
    let blockHasBold = false;
    let lastBoldLine = false;
    const pending: { row: MisLayoutRow; values: Record<string, number> }[] = [];
    for (const x of raws) {
      if (!x) {
        blockHasBold = false;
        lastBoldLine = false;
        continue;
      }
      const isHead = !Object.keys(x.values).length;
      let depth = x.indent + (x.labelCol - minCol);
      // Without indents in the sheet: a plain row after a bold one in the same block sits under it.
      if (!styled && !isHead) {
        if (x.bold) {
          blockHasBold = true;
          lastBoldLine = true;
        } else if (blockHasBold && lastBoldLine) depth += 1;
      }
      const row: MisLayoutRow = { kind: isHead ? "head" : "line", label: x.label, depth: isHead ? 0 : depth, bold: x.bold, unitText: x.unitText, lineId: null, own: null, row: x.row, parts: x.parts };
      if (!isHead) {
        const pctRow = /%/.test(x.unitText);
        let best: { id: string; tied: number; factor: number; named: boolean } | null = null;
        for (const c of candidates) {
          if ((c.unit === "PCT") !== pctRow && x.unitText) continue;
          const s = tieScore(x.values, c.values);
          // Most of the row's own periods must tie, not just the few a sparse line has (a line with two figures ties
          // to many rows at some scale by chance).
          const n = Object.values(x.values).filter((v) => v !== 0).length;
          // A line read for fewer periods still ties when every period it shares ties, and there are at least 3.
          const most = s.tied >= Math.min(n, Math.max(2, Math.ceil(0.6 * n))) && s.tied >= 0.8 * s.shared;
          const every = s.shared >= 3 && s.tied === s.shared;
          if (!most && !every) continue;
          const named = lineKey(c.label) === lineKey(x.label);
          if (!best || s.tied > best.tied || (s.tied === best.tied && named && !best.named)) best = { id: c.id, tied: s.tied, factor: s.factor, named };
        }
        if (best && best.tied >= 1) {
          row.lineId = best.id;
          const f = best.factor;
          row.own = Object.fromEntries(Object.entries(x.values).map(([p, v]) => [p, v * f]));
          const m = learned.get(x.unitText) ?? new Map<number, number>();
          m.set(best.factor, (m.get(best.factor) ?? 0) + 1);
          learned.set(x.unitText, m);
        } else {
          pending.push({ row, values: x.values });
        }
      }
      rows.push(row);
    }
    for (const { row, values } of pending) {
      const m = learned.get(row.unitText);
      const f = m?.size ? [...m].sort((a, b) => b[1] - a[1])[0]?.[0] : isMoneyUnit(row.unitText) ? (MONEY_FACTOR.find(([re]) => re.test(row.unitText))?.[1] ?? null) : 1;
      row.own = f == null ? null : Object.fromEntries(Object.entries(values).map(([p, v]) => [p, v * f]));
    }
    // A sheet shows only when most of it is the company's lines: at least 3 rows and 40% of them tie. A sheet of store-
    // or SKU-level rows, or one whose figures no line has, would only bury the rest.
    const lineRows = rows.filter((r) => r.kind === "line");
    const tiedHere = lineRows.filter((r) => r.lineId).length;
    if (tiedHere >= 3 && tiedHere >= 0.4 * lineRows.length) {
      out.push({ name: sheet.name, rows });
      matched += tiedHere;
      unmatched += lineRows.length - tiedHere;
    }
  }
  return { fileId: file.id, fileName: file.name, sheets: out, matched, unmatched };
}

/**
 * The layout as table rows for the periods on view, sheet by sheet (a sheet's name is its group). A tied row shows its
 * line's figure, worked out like every other table (so older quarters fill), and the file's own where the line has
 * none; a row no line ties to shows the file's own figures, for the periods the file has.
 */
export function misTableRows(layout: MisLayout, lines: readonly StatementLine[], periods: readonly string[], issues: ReadonlySet<string>): TableRow[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const from = `From ${layout.fileName}`;
  const out: TableRow[] = [];
  layout.sheets.forEach((sheet, si) => {
    const rows: TableRow[] = [];
    sheet.rows.forEach((r, ri) => {
      const line = r.lineId ? byId.get(r.lineId) : undefined;
      const base = { id: `mis:${si}:${ri}`, label: r.label, depth: r.depth, key: r.bold, children: [], parent: null, group: sheet.name, ttm: null, pinned: true };
      if (r.kind === "head") {
        rows.push({ ...base, unit: "INR_CR", unitLabel: null, kind: "FLOW", key: true, cells: periods.map(() => ({ value: null, how: null, issue: false })) });
        return;
      }
      const cells = periods.map((p) => {
        const f = line ? figure(line, p) : null;
        if (f) return { value: f.value, how: f.how ?? null, issue: issues.has(`${line?.id}|${p}`) };
        const own = r.own?.[p];
        return own === undefined ? { value: null, how: null, issue: false } : { value: own, how: from, issue: false };
      });
      const pct = /%/.test(r.unitText);
      const money = r.own !== null && isMoneyUnit(r.unitText);
      const unit: TableRow["unit"] = line ? line.unit : pct ? "PCT" : money ? "INR_CR" : "NUM";
      const unitLabel = line ? (line.unitLabel ?? (line.unit === "NUM" ? r.unitText || null : null)) : unit === "NUM" ? r.unitText || null : null;
      rows.push({ ...base, unit, unitLabel, kind: line ? line.kind : "FLOW", cells, ...(line ? { line: line.id } : {}) });
    });
    // A sheet with nothing in the periods on view is left out.
    if (rows.some((x) => x.cells.some((c) => c.value !== null))) out.push(...rows);
  });
  return out;
}