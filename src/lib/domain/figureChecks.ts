// Checks on the figures shown (review of 2026-12-04, SPEC §15.17): one file per statement block and period, power-of-ten
// steps within a line (not profit lines), and, within one quarter, which of two readings a power of ten apart makes the
// quarter add up, a file's quarter column read off its own months, and a column dated to the wrong period. A quarter is
// judged by its own figures, never by the quarters around it (the team, 2026-12-04: profit swings). Pure and
// client-safe; applied when figures are settled (src/lib/mis/store.ts). Unit-tested in tests/unit/figureChecks.test.ts.
import { isAuditedStatement, pickReading, sameFigure, stdByCode, unitFactor, type Reading } from "./figures";
import { periodMonths } from "./misHistory";
import { periodBefore } from "./statements";

export type Block = "P&L" | "Balance sheet" | "Cash flow";

/** The statement block a standard money line belongs to (margins and other percentages are worked out, not read). */
export function blockOf(std: string | null | undefined): Block | null {
  const s = stdByCode(std);
  return s && s.unit === "INR_CR" ? s.section : null;
}

/**
 * One period's statement block from one file (B1): the highest-ranked file (statements, then result notes, then the
 * MIS that runs latest; as pickReading) among those that give the block, i.e. at least 2 of its lines and 75% of the
 * lines any file gives for that period. Its reading shows on every line it has; a line it lacks keeps the rule's pick,
 * and the column is then mixed (an issue). No file gives the block: each line keeps the rule's pick, and the column is
 * mixed when those picks come from more than one file. Input: line → its readings for the period.
 */
export function blockFile<R extends Reading>(byLine: ReadonlyMap<string, R[]>, profit: (line: string) => boolean = () => false): { fileId: string | null; mixed: boolean } {
  const entries = [...byLine].filter(([, rs]) => rs.length);
  const lines = entries.map(([, rs]) => rs);
  if (lines.length < 2) return { fileId: null, mixed: false };
  const cover = new Map<string, { n: number; r: R }>();
  for (const rs of lines) for (const r of new Map(rs.map((x) => [x.fileId, x])).values()) cover.set(r.fileId, { n: (cover.get(r.fileId)?.n ?? 0) + 1, r });
  const need = Math.max(2, Math.ceil(0.75 * lines.length));
  // A file gives the block only where it agrees (within 10%) with each line's best reading on the lines that are not
  // profit (revenue, costs, balances): a complete file is no reason to show a different figure (Kimbal's Sep 2025 v2
  // MIS gave a whole block of year-to-date figures for a quarter).
  const agrees = (f: string) =>
    entries.every(([k, rs]) => {
      const mine = rs.find((r) => r.fileId === f);
      const best = pickReading(rs);
      if (!mine || !best || best.fileId === f || profit(k)) return true;
      return Math.abs(mine.value - best.value) <= 0.1 * Math.max(Math.abs(mine.value), Math.abs(best.value)) || sameFigure(mine.value, best.value, "INR_CR");
    });
  // An audited statement that gives at least 2 of the block's lines is the block's file (2026-12-09: Anadrone's audited
  // FY25 statement gave 10 of 15 lines and lost the block to the provisional FY26 file's 12).
  const audited = [...cover.values()].filter((c) => c.n >= 2 && isAuditedStatement(c.r)).map((c) => c.r);
  if (audited.length) {
    const a = pickReading(audited);
    if (a) return { fileId: a.fileId, mixed: (cover.get(a.fileId)?.n ?? 0) < lines.length };
  }
  let full = [...cover.values()].filter((c) => c.n >= need).map((c) => c.r);
  let top = pickReading(full);
  while (top && !agrees(top.fileId)) {
    const drop = top.fileId;
    full = full.filter((r) => r.fileId !== drop);
    top = pickReading(full);
  }
  if (top) return { fileId: top.fileId, mixed: (cover.get(top.fileId)?.n ?? 0) < lines.length };
  const picked = new Set(lines.map((rs) => pickReading(rs)?.fileId));
  return { fileId: null, mixed: picked.size > 1 };
}

/**
 * A tax audit report (2026-12-04, the team: use the MIS and P&L figures instead): one entity's filing for tax, so it
 * never gives a figure another file gives. Its readings are kept, and show only where no other file has the figure.
 */
export const isTaxAudit = (fileName: string) => /tax[\s_-]*audit|(?<![a-z0-9])3cd(?![a-z0-9])/i.test(fileName);
/** A tax audit report (Form 3CD) is never a source of figures (the team, 2026-12-09: Navitas). */
export function notTaxAudit<R extends { fileName: string }>(rs: R[]): R[] {
  return rs.filter((r) => !isTaxAudit(r.fileName));
}

/**
 * The readings of one line and period that the block's file gives, or all of them when it gives none. The latest MIS
 * wins on every period it covers (the team, 2026-12-06): where an MIS that runs later than the block's file gives the
 * line, its figure shows (all readings go to the rule), unless the block's file is the audited statements.
 */
export function fromBlock<R extends Reading>(rs: R[], fileId: string | null): R[] {
  if (!fileId) return rs;
  const own = rs.filter((r) => r.fileId === fileId);
  const mine = own[0];
  if (!mine) return rs;
  const later = rs.some((r) => r.source === "MIS" && (r.asOf ?? "") > (mine.asOf ?? ""));
  return later && !isAuditedStatement(mine) ? rs : own;
}

/**
 * A line's steps of 10×, 100× or 1,000× (or the inverse) from one period to the next at the same grain (B3–B5): both
 * figures other than zero and of one sign, their ratio within about 25% of a power of ten. Money under ₹0.05 Cr on both
 * sides is left out (rounding of tiny figures). Percentages are never checked. Oldest first.
 */
export function tenSteps(values: Readonly<Record<string, number>>, unit: string): { from: string; to: string; factor: number }[] {
  if (unit === "PCT") return [];
  const out: { from: string; to: string; factor: number }[] = [];
  for (const [p, v] of Object.entries(values)) {
    const prev = periodBefore(p, 1);
    const u = prev ? values[prev] : undefined;
    if (!prev || u === undefined || !u || !v || Math.sign(u) !== Math.sign(v)) continue;
    if (unit === "INR_CR" && Math.max(Math.abs(u), Math.abs(v)) < 0.05) continue;
    const lg = Math.log10(Math.abs(v / u));
    const k = Math.round(lg);
    if (Math.abs(k) >= 1 && Math.abs(k) <= 3 && Math.abs(lg - k) <= 0.1) out.push({ from: prev, to: p, factor: 10 ** k });
  }
  return out.sort((a, b) => a.to.localeCompare(b.to));
}

/**
 * Profit lines (2026-12-04, the team): they swing from quarter to quarter and cross breakeven, so a 10× step between
 * periods says nothing about them and is never flagged. They are checked within the quarter instead (pnlTies).
 */
const PROFIT_CODES = new Set(["GROSS_PROFIT", "EBITDA", "EBIT", "PBT", "PAT", "TAX", "EXCEPTIONAL", "OTHER_INC"]);
export function isProfitLine(std: string | null | undefined, label: string): boolean {
  return (!!std && PROFIT_CODES.has(std)) || /\b(profit|loss|ebitda|ebit|pbt|pat)\b/i.test(label);
}

/**
 * A quarter's own P&L equations (2026-12-04): gross profit = revenue − materials; PBT = EBITDA − D&A − finance cost
 * (+ other income, + or − exceptional items, where given: files differ on whether EBITDA takes in other income, so each
 * way is tried); PAT = PBT − tax.
 */
const PNL_EQS: { total: string; parts: [string, number][]; optional: [string, number[]][] }[] = [
  { total: "GROSS_PROFIT", parts: [["REV_OPS", 1], ["COGS", -1]], optional: [] },
  { total: "PBT", parts: [["EBITDA", 1], ["DEP", -1], ["FIN_COST", -1]], optional: [["OTHER_INC", [1, 0]], ["EXCEPTIONAL", [1, -1, 0]]] },
  { total: "PAT", parts: [["PBT", 1], ["TAX", -1]], optional: [] },
];

const decimals = (x: number) => {
  const s = String(Math.abs(x));
  return s.includes(".") ? Math.min(6, (s.split(".")[1] ?? "").length) : 0;
};

/**
 * Does the quarter add up with `code` at value v (true or false), or is no equation of it complete (null)? Within 2% of
 * the largest figure, or the rounding of the figures (half the coarsest figure's last step per figure: a result note in
 * whole crores is off by up to ₹1–2 Cr).
 */
export function pnlTies(code: string, v: number, others: ReadonlyMap<string, number>): boolean | null {
  const get = (c: string) => (c === code ? v : others.get(c));
  let any: boolean | null = null;
  for (const e of PNL_EQS) {
    if (e.total !== code && !e.parts.some(([c]) => c === code) && !e.optional.some(([c]) => c === code)) continue;
    const total = get(e.total);
    const parts = e.parts.map(([c, s]) => [get(c), s] as const);
    if (total === undefined || parts.some(([x]) => x === undefined)) continue;
    // Every way of taking the optional lines that are given.
    let ways: { sum: number; terms: number[] }[] = [{ sum: parts.reduce((a, [x, s]) => a + s * (x ?? 0), 0), terms: [total, ...parts.map(([x]) => x ?? 0)] }];
    for (const [c, signs] of e.optional) {
      const x = get(c);
      if (x === undefined || !x) continue;
      ways = ways.flatMap((w) => signs.map((s) => ({ sum: w.sum + s * x, terms: s ? [...w.terms, x] : w.terms })));
    }
    const ok = ways.some((w) => {
      const step = 10 ** -Math.min(...w.terms.map(decimals));
      const tol = Math.max(0.02 * Math.max(...w.terms.map(Math.abs)), 0.5 * step * w.terms.length);
      return Math.abs(total - w.sum) <= tol;
    });
    if (!ok) return false;
    any = true;
  }
  return any;
}

/**
 * Where a period's readings are a power of ten apart: the ones with which the quarter adds up (pnlTies against the
 * period's other P&L figures), when only one side does. Null when they agree, no equation is complete, or both or
 * neither side ties: the rule's pick stands (with its conflict issue). Never judged by other quarters: profit swings.
 */
export function tieChoice<R extends { value: number }>(rs: R[], code: string | null | undefined, others: ReadonlyMap<string, number>): R[] | null {
  if (!code || !rs.some((a) => rs.some((b) => unitFactor(a.value, b.value) !== null))) return null;
  const tie = rs.filter((r) => pnlTies(code, r.value, others) === true);
  if (!tie.length || tie.length === rs.length) return null;
  if (tie.some((a) => tie.some((b) => unitFactor(a.value, b.value) !== null))) return null;
  return tie;
}

/**
 * A file's column for a quarter, half or year read at a power of ten off its own months (Kimbal's Oct 2024 MIS: its
 * months right, its quarter columns a tenth): the factor to multiply that column's money readings by, or null. The
 * months of the same file add up to the period only at that factor, on at least 2 flow lines, with none adding up as
 * read and none at another factor. Input: the file's flow money lines, each period → value.
 */
export function columnSlip(lines: readonly Readonly<Record<string, number>>[], period: string): number | null {
  const months = periodMonths(period);
  if (months.length < 2) return null;
  const fs: number[] = [];
  for (const vals of lines) {
    const q = vals[period];
    const ms = months.map((m) => vals[m]);
    if (q === undefined || !q || ms.some((x) => x === undefined)) continue;
    const sum = (ms as number[]).reduce((a, b) => a + b, 0);
    if (Math.abs(sum) < 0.05 && Math.abs(q) < 0.05) continue;
    if (sameFigure(sum, q, "INR_CR")) return null;
    const f = unitFactor(sum, q);
    if (!f) continue;
    fs.push(f);
  }
  const f = fs[0];
  return f !== undefined && fs.length >= 2 && fs.every((x) => x === f) ? f : null;
}

/**
 * The periods before p in its financial year at its grain, most recent first: quarters (FY26-Q3 → Q2, Q1) or months
 * (2025-07 → 2025-06, 05, 04). None for a half, a year or the first period of the year.
 */
export function earlierInYear(p: string): string[] {
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) return Array.from({ length: Number(q[2]) - 1 }, (_, i) => `FY${q[1]}-Q${Number(q[2]) - 1 - i}`);
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (!m) return [];
  const mo = Number(m[2]);
  const back = (mo + 12 - 4) % 12; // months since April
  return Array.from({ length: back }, (_, i) => periodBefore(p, i + 1)).filter((x): x is string => !!x);
}

/**
 * A half year or year to date read as one quarter or month (2026-12-04, the team: half-year figures are never used as
 * quarters): the reading is another file's figure for the period plus the 1, 2 … periods before it in the year (a half
 * year is the quarter and the one before; Kimbal's Sep 2025 v2 MIS gave H1 as Q2), within 2%, and is not the period's
 * figure itself. `earlier`: the line's figures for those periods, most recent first (earlierInYear).
 */
export function cumulativeRead(value: number, others: number[], earlier: (number | undefined)[], unit: string, windows: readonly number[] = earlier.map((_, i) => i + 1)): boolean {
  if (!value || !earlier.length) return false;
  const own = others.filter((o) => o && !sameFigure(o, value, unit));
  if (!own.length || others.some((o) => sameFigure(o, value, unit))) return false;
  for (const o of own) {
    let sum = o;
    for (const [i, e] of earlier.entries()) {
      if (e === undefined) break;
      sum += e;
      if (windows.includes(i + 1) && Math.abs(value - sum) <= 0.02 * Math.max(Math.abs(value), Math.abs(sum))) return true;
    }
  }
  return false;
}

/**
 * How many earlier periods a cumulative figure for p takes in: windows that start a half or a year for a quarter (Q2: the
 * half; Q3: nine months; Q4: the second half or the year), or a quarter, half or year for a month (Aug: Jul–Aug or
 * Apr–Aug). Never a run that starts mid-quarter.
 */
export function cumulativeWindows(p: string): number[] {
  const q = /^FY\d{2}-Q([1-4])$/.exec(p);
  if (q) return ({ 2: [1], 3: [2], 4: [1, 3] } as Record<number, number[]>)[Number(q[1])] ?? [];
  const m = /^\d{4}-(\d{2})$/.exec(p);
  if (!m) return [];
  const i = (Number(m[1]) + 12 - 4) % 12; // months since April
  // Quarter to date, half to date, year to date.
  return [...new Set([i % 3, i % 6, i])].filter((k) => k > 0).sort((a, b) => a - b);
}

/**
 * A file gave a period cumulatively (its whole column, not one line): at least 3 lines say so, and more than the
 * lines on which it agrees with the other files. One line alone is a coincidence.
 */
export const cumulativeColumn = (cumLines: number, agreeLines: number) => cumLines >= 3 && cumLines > agreeLines;

/**
 * Files whose column for one period holds another period's figures, read under the wrong date (Navitas's Q4 FY25
 * result note: its "Q2 FY25" column is Q3's): on at least 3 money lines its figure is another file's figure for one
 * other period at the same grain (within 2%), on 75% of the lines it shares with that period, and not this period's.
 * Input: period → line → readings. Returns "file|period" keys.
 */
export function shiftedColumns(byPeriod: ReadonlyMap<string, ReadonlyMap<string, readonly { fileId: string; value: number }[]>>): Set<string> {
  const out = new Set<string>();
  const grain = (p: string) => p.replace(/\d/g, "");
  const files = new Set([...byPeriod.values()].flatMap((m) => [...m.values()].flat().map((r) => r.fileId)));
  for (const f of files)
    for (const [p, lines] of byPeriod)
      for (const [q, qLines] of byPeriod) {
        if (q === p || grain(q) !== grain(p)) continue;
        let shared = 0;
        let match = 0;
        for (const [line, rs] of lines) {
          const mine = rs.find((r) => r.fileId === f);
          const there = (qLines.get(line) ?? []).filter((r) => r.fileId !== f);
          const here = rs.filter((r) => r.fileId !== f);
          // Judged only where other files give both periods (one file alone can't be the odd one out).
          if (!mine || Math.abs(mine.value) < 0.05 || !there.length || !here.length) continue;
          shared++;
          // The file's own figure for the other period agreeing with the others there: its columns are in place.
          const ownThere = (qLines.get(line) ?? []).find((r) => r.fileId === f);
          if (ownThere && there.some((r) => sameFigure(r.value, ownThere.value, "INR_CR"))) continue;
          if (there.some((r) => sameFigure(r.value, mine.value, "INR_CR")) && !here.some((r) => sameFigure(r.value, mine.value, "INR_CR"))) match++;
        }
        if (match >= 3 && match >= 0.75 * shared) out.add(`${f}|${p}`);
      }
  return out;
}

/**
 * Files whose figures for a period are another period's (Kimbal's Q2 FY27 brief gave its own quarter as FY25-Q2): on
 * every money line it shares with other files (at least 2) it is more than 50% off and not a power of ten, and on at
 * least one of them two other files agree with each other (so the others are not the odd ones). Its figures for that
 * period are left out. Input: line → readings of one period.
 */
export function misdatedFiles(byLine: readonly { fileId: string; value: number }[][]): Set<string> {
  const files = new Set(byLine.flat().map((r) => r.fileId));
  const out = new Set<string>();
  for (const f of files) {
    let shared = 0;
    let off = 0;
    let backed = false;
    for (const rs of byLine) {
      const mine = rs.find((r) => r.fileId === f);
      const rest = rs.filter((r) => r.fileId !== f && r.value);
      if (!mine || !rest.length) continue;
      shared++;
      const far = rest.every((r) => !unitFactor(r.value, mine.value) && Math.abs(r.value - mine.value) > 0.5 * Math.max(Math.abs(r.value), Math.abs(mine.value)));
      if (far) off++;
      if (far && rest.some((a) => rest.some((b) => a.fileId !== b.fileId && sameFigure(a.value, b.value, "INR_CR")))) backed = true;
    }
    if (shared >= 2 && off === shared && backed) out.add(f);
  }
  return out;
}
