// Excel MIS → cell grid (SPEC §15.11). The model sees the layout as text with cell addresses to map the structure;
// figures are then read from the cells here, at full precision, never copied by the model. No server-only import so
// unit tests can use it; it only parses bytes it's given.
import ExcelJS from "exceljs";

export interface GridCell {
  /** What the sheet shows, roughly (numbers unformatted, dates as YYYY-MM-DD) */
  text: string;
  /** Numeric value, if the cell holds a number (formula results included) */
  num: number | null;
  /** Number formatted as a percentage in Excel (0.98 shown as 98%) */
  pct: boolean;
  /** The cell's formula without "=" (shared formulas translated to this cell), for the business map's links */
  formula?: string;
  /** Text cells: indent level (Excel's indent, or 2 leading spaces / a leading "--" per level), for the MIS layout */
  indent?: number;
  /** Text cells: bold */
  bold?: boolean;
}

export interface GridSheet {
  name: string;
  /** row number → column letter → cell */
  rows: Map<number, Map<string, GridCell>>;
}

// Every row a sheet has, to a guard against runaway sheets (2026-12-09: at 400 the read cut Theater's channel sheets,
// whose Myntra, Nykaa, Blinkit and other blocks sit at rows 397–1,500). What the model sees is bounded by gridText.
export const MAX_ROWS = 5_000;
// Every column a monthly MIS can have (2026-12-09: StayVista's FY22 to Jul-26 sheet, with an FY total and a spacer
// column after each year, reached column CS; at 60 the read stopped at Feb-25). The figures come from these cells.
const MAX_COLS = 250;
/** Columns the model sees per row: it maps the structure; the rules add the dated months beyond (missedDatedColumns). */
export const MODEL_COLS = 60;

/** Column letters → number: A → 1, AA → 27. */
export function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** Column number (1-based) → letters: 1 → A, 27 → AA. */
export function colLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

function cellOf(cell: ExcelJS.Cell): GridCell | null {
  const v = cell.value;
  const fmt = String(cell.numFmt ?? "");
  const pct = fmt.includes("%");
  let raw: unknown = v;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if ("result" in v) raw = (v as { result?: unknown }).result;
    else if ("richText" in v) raw = (v as { richText: { text: string }[] }).richText.map((r) => r.text).join("");
    else if ("text" in v) raw = (v as { text: unknown }).text;
    else if ("error" in v) raw = null;
  }
  if (raw === null || raw === undefined || raw === "") return null;
  // A formula whose result is an error (#DIV/0!) gives an object: an empty cell, not "[object Object]" text.
  if (typeof raw === "object" && !(raw instanceof Date)) return null;
  if (raw instanceof Date) {
    // A huge number in a date-formatted cell loads as an invalid Date; one such cell mustn't stop the whole read.
    if (Number.isNaN(raw.getTime())) return null;
    return { text: raw.toISOString().slice(0, 10), num: null, pct: false };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return { text: pct ? `${+(raw * 100).toFixed(4)}%` : String(+raw.toFixed(6)), num: raw, pct };
  }
  const str = String(raw);
  const text = str.replace(/\s+/g, " ").trim();
  if (!text) return null;
  // How far the sheet indents the label: Excel's indent, else leading spaces (2 a level) or "--" / "-" markers.
  const spaces = /^ */.exec(str)?.[0].length ?? 0;
  const dashes = /^\s*(-{1,2})\s/.exec(str) ? 1 : 0;
  const indent = (cell.alignment?.indent ?? 0) || Math.floor(spaces / 2) + dashes;
  const bold = !!cell.font?.bold;
  return { text, num: null, pct: false, ...(indent ? { indent } : {}), ...(bold ? { bold } : {}) };
}

/** Visible sheets of an .xlsx/.xlsm as cell grids. */
export async function readWorkbook(data: Buffer): Promise<GridSheet[]> {
  const wb = new ExcelJS.Workbook();
  // exceljs's types want its own Buffer type; Node's Buffer is what it reads at runtime.
  await wb.xlsx.load(data as unknown as ArrayBuffer);
  const out: GridSheet[] = [];
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== "visible") continue;
    const rows = new Map<number, Map<string, GridCell>>();
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r > MAX_ROWS) return;
      const cells = new Map<string, GridCell>();
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        if (c > MAX_COLS || cell.isMerged && cell.master !== cell) return;
        const g = cellOf(cell);
        if (!g) return;
        // exceljs gives a shared formula's own text for every cell it covers; a broken one throws.
        let formula: string | undefined;
        try {
          formula = cell.formula || undefined;
        } catch {
          formula = undefined;
        }
        cells.set(colLetter(c), formula ? { ...g, formula } : g);
      });
      if (cells.size) rows.set(r, cells);
    });
    if (rows.size) out.push({ name: ws.name, rows });
  }
  return out;
}

/**
 * The grids as text for the model: "[Sheet: P&L]" then "R12: A=Revenue | C=123456789 | D=100%". Within maxChars, the
 * budget is shared between sheets (2026-12-09): each sheet gets what it needs up to an even share of what is left, so
 * a long sheet early in the workbook can't push a later P&L out of the text. A sheet cut short ends "[…truncated]".
 */
export function gridText(sheets: GridSheet[], maxChars = 220_000, maxCols = MODEL_COLS): string {
  const texts = sheets.map((s) => {
    const lines: string[] = [];
    for (const [r, cells] of s.rows) {
      const seen = [...cells].filter(([c]) => colNumber(c) <= maxCols);
      if (seen.length) lines.push(`R${r}: ` + seen.map(([c, g]) => `${c}=${g.text.slice(0, 80)}`).join(" | "));
    }
    return { head: `[Sheet: ${s.name}]`, lines, size: lines.reduce((n, l) => n + l.length + 1, 0) };
  });
  // Water-filling: smallest sheets first take all they need; the rest share what remains evenly.
  const share = new Map<number, number>();
  let left = maxChars - texts.reduce((n, t) => n + t.head.length + 1, 0);
  const order = texts.map((t, i) => i).sort((a, b) => (texts[a]?.size ?? 0) - (texts[b]?.size ?? 0));
  order.forEach((i, k) => {
    const give = Math.max(0, Math.min(texts[i]?.size ?? 0, Math.floor(left / (order.length - k))));
    share.set(i, give);
    left -= give;
  });
  const out: string[] = [];
  texts.forEach((t, i) => {
    out.push(t.head);
    let size = 0;
    for (const line of t.lines) {
      size += line.length + 1;
      if (size > (share.get(i) ?? 0)) {
        out.push("[…truncated]");
        return;
      }
      out.push(line);
    }
  });
  return out.join("\n");
}

/** A cell's number as it reads on the sheet: percentages as percent (98, not 0.98). Null if empty or not a number. */
export function cellNumber(sheets: GridSheet[], sheet: string, row: number, col: string): number | null {
  const g = sheets.find((s) => s.name === sheet)?.rows.get(row)?.get(col.toUpperCase());
  if (!g || g.num === null) return null;
  return g.pct ? g.num * 100 : g.num;
}
