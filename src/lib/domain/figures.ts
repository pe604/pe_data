// Company numbers, version 2 (SPEC §15.17), pure and client-safe: the standard lines every company's figures map onto,
// the rule that picks the figure shown when files disagree, and the checks that raise data issues. No React or Prisma.
// Unit-tested in tests/unit/figures.test.ts.
import { lineKey, type LineKind, type LineUnit } from "./misHistory";

// ─── Standard lines ─────────────────────────────────────────────────────────

export interface StdLine {
  code: string;
  label: string;
  section: "P&L" | "Balance sheet" | "Cash flow";
  unit: LineUnit;
  kind: LineKind;
  /** Names it goes by in MIS files and statements (matched after normalising) */
  names: string[];
}

/**
 * The standard lines (SPEC §15.17). Names are the usual ones in Indian MIS packs and Ind AS statements; "Total revenue"
 * is revenue from operations (MIS packs use it so), "Total income" adds other income.
 */
export const STD_LINES: StdLine[] = [
  { code: "REV_OPS", label: "Revenue from operations", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["revenue from operations", "revenue from operations net", "net revenue from operations", "total revenue from operations", "revenue", "revenues", "net revenue", "net revenues", "total revenue", "total revenues", "sales", "net sales", "total sales", "turnover", "operating revenue", "operating revenues", "income from operations", "revenue from contracts with customers"] },
  { code: "OTHER_INC", label: "Other income", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["other income", "other operating income", "non operating income", "other income net"] },
  { code: "TOTAL_INC", label: "Total income", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["total income"] },
  { code: "COGS", label: "Cost of materials consumed", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["cost of materials consumed", "cost of material consumed", "material cost", "materials consumed", "raw material consumed", "cost of goods sold", "cogs", "cost of sales", "direct material cost", "purchases of stock in trade", "purchase of stock in trade"] },
  { code: "GROSS_PROFIT", label: "Gross profit", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["gross profit", "gross margin", "material margin"] },
  { code: "EMPLOYEE", label: "Employee benefit expense", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["employee benefit expense", "employee benefits expense", "employee benefit expenses", "employee benefits expenses", "employee cost", "employee costs", "employee expenses", "staff cost", "staff costs", "salaries and wages", "personnel cost", "manpower cost"] },
  { code: "OTHER_EXP", label: "Other expenses", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["other expenses", "other expense", "other operating expenses", "administrative and other expenses"] },
  { code: "TOTAL_EXP", label: "Total expenses", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["total expenses", "total expenditure", "total operating expenses"] },
  { code: "EBITDA", label: "EBITDA", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["ebitda", "consolidated ebitda", "reported ebitda", "operating ebitda", "ebitda ind as", "ebidta", "operating profit"] },
  { code: "DEP", label: "Depreciation and amortisation", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["depreciation and amortisation expense", "depreciation and amortization expense", "depreciation and amortisation", "depreciation and amortization", "depreciation", "depreciaiton", "d and a", "depreciation amortisation"] },
  { code: "FIN_COST", label: "Finance cost", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["finance cost", "finance costs", "interest", "interest cost", "interest expense", "interest net", "net interest", "financial expenses", "borrowing cost"] },
  { code: "EXCEPTIONAL", label: "Exceptional items", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["exceptional items", "exceptional item", "exceptional items net"] },
  { code: "PBT", label: "Profit before tax", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["profit before tax", "pbt", "consolidated pbt", "profit before tax for the year", "profit before tax for the period", "profit loss before tax", "profit before taxes", "loss before tax", "profit loss for the period before tax", "profit loss for the year before tax", "profit for the period before tax", "profit for the year before tax", "profit loss before tax and exceptional items"] },
  { code: "TAX", label: "Tax expense", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["tax expense", "total tax expense", "total tax expense for the year", "total tax expenses", "tax", "taxes", "income tax", "tax including deferred tax", "provision for tax", "total tax", "total taxes", "tax expenses", "income tax expense"] },
  { code: "PAT", label: "Profit after tax", section: "P&L", unit: "INR_CR", kind: "FLOW", names: ["profit after tax", "pat", "consolidated pat", "net profit", "net profit after tax", "profit for the year", "profit for the period", "profit after tax for the year", "profit after tax for the period", "profit loss for the year", "profit loss for the period", "net income", "loss for the year", "profit loss for the period after tax", "profit loss for the year after tax", "profit for the period after tax", "profit loss after tax"] },
  { code: "GROSS_PCT", label: "Gross margin %", section: "P&L", unit: "PCT", kind: "RATIO", names: ["gross margin %", "gross margin", "gross profit %", "gm %", "material margin %"] },
  { code: "EBITDA_PCT", label: "EBITDA margin %", section: "P&L", unit: "PCT", kind: "RATIO", names: ["ebitda %", "ebitda margin", "ebitda margin %", "ebidta %", "ebidta margin", "ebidta margin %"] },
  { code: "PAT_PCT", label: "PAT margin %", section: "P&L", unit: "PCT", kind: "RATIO", names: ["pat %", "pat margin", "pat margin %", "net profit margin", "net margin"] },
  { code: "CASH", label: "Cash and bank balance", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["cash and bank balance", "cash and bank balances", "cash and cash equivalents", "cash and bank", "cash bank balance", "total cash and bank balance", "cash"] },
  { code: "DEBT", label: "Total debt", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["total debt", "total borrowings", "borrowings", "gross debt", "total group debt"] },
  { code: "NET_DEBT", label: "Net debt", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["net debt", "net debt cash", "net cash debt"] },
  { code: "NET_WORTH", label: "Net worth", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["net worth", "total equity", "shareholders funds", "shareholders equity", "equity attributable to owners"] },
  { code: "RECEIVABLES", label: "Trade receivables", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["trade receivables", "receivables", "debtors", "sundry debtors", "accounts receivable"] },
  { code: "INVENTORY", label: "Inventory", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["inventory", "inventories", "stock"] },
  { code: "PAYABLES", label: "Trade payables", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["trade payables", "payables", "creditors", "sundry creditors", "accounts payable"] },
  { code: "NWC", label: "Net working capital", section: "Balance sheet", unit: "INR_CR", kind: "STOCK", names: ["net working capital", "working capital", "nwc"] },
  { code: "CFO", label: "Cash from operations", section: "Cash flow", unit: "INR_CR", kind: "FLOW", names: ["cash from operations", "cash flow from operations", "net cash from operating activities", "net cash generated from operating activities", "cash flow from operating activities", "operating cash flow"] },
  { code: "CAPEX", label: "Capex", section: "Cash flow", unit: "INR_CR", kind: "FLOW", names: ["capex", "capital expenditure", "purchase of property plant and equipment", "purchase of fixed assets"] },
];

export const stdByCode = (code: string | null | undefined) => (code ? STD_LINES.find((s) => s.code === code) : undefined);

/**
 * A label as compared with standard names: lineKey, then a leading "consolidated", "standalone", "reported" or "group",
 * a trailing statement tag ("(A)", "(IV)") and a trailing "in Rs Cr" style unit dropped.
 */
export function stdName(label: string): string {
  return lineKey(label)
    .replace(/^(consolidated|standalone|reported|group) /, "")
    .replace(/ (in )?(rs|inr|rs cr|inr cr|inr mn|cr|crore|lakh|lakhs|mn)$/, "")
    .replace(/ (a|b|c|d|e|f|i|ii|iii|iv|v|vi|vii|viii|ix|x)$/, "")
    .trim();
}

/**
 * The standard line a row is, when its name, unit and kind say so; else undefined. "Gross margin" is money in one MIS
 * and a percentage in another: the unit picks which. A row in a segment or product section is never a standard line
 * (its "Revenue" is that segment's).
 */
export function stdFor(label: string, unit: LineUnit, kind: LineKind, section = ""): StdLine | undefined {
  if (section && !isStatementSection(section)) return undefined;
  const k = stdName(label);
  // The first standard line with this name whose unit fits (a percentage row is a ratio whatever kind it was read as).
  return STD_LINES.find((s) => s.names.some((n) => lineKey(n) === k) && s.unit === unit && (s.kind === kind || unit === "PCT"));
}

/** Sections that hold the company's own statements (not a segment, product or channel table). */
export function isStatementSection(section: string): boolean {
  const s = lineKey(section);
  return !s || /^(p and l|pl|profit and loss|income statement|statement of profit and loss|summary|financials|financial summary|key financials|financial highlights|balance sheet|bs|cash flow|cash flows|funds capex and wc|working capital|debt|key metrics)\b/.test(s);
}

// ─── Which figure shows ─────────────────────────────────────────────────────

export const READ_SOURCES = ["STATEMENT", "RESULT", "MIS"] as const;
export type ReadSource = (typeof READ_SOURCES)[number];
/** Statements win, then result notes, then the MIS (SPEC §15.17, decided 2026-11-30). */
export const SOURCE_RANK: Record<ReadSource, number> = { STATEMENT: 3, RESULT: 2, MIS: 1 };
export const SOURCE_LABELS: Record<string, string> = { STATEMENT: "Statements", RESULT: "Result note", MIS: "MIS", MANUAL: "Typed by hand", IMPORT: "Pasted", DERIVED: "Derived" };

/** Sources settle never replaces by reading: typed by hand, pasted, or derived by a stated rule (SPEC §15.20). */
export const HELD_SOURCES: readonly string[] = ["MANUAL", "IMPORT", "DERIVED"];

export interface Reading {
  value: number;
  source: ReadSource;
  fileId: string;
  fileName: string;
  /** When the file was uploaded (ISO): among equals, the latest wins */
  uploadedAt: string;
  /** The last month the file has figures for ("2026-09"): among equals, the file that runs latest wins first */
  asOf?: string;
  /** The period read ("FY26", "2026-03", "FY27-Q1"): an audited statement's figure is a full year to March */
  period?: string;
  /** A statement audited by its name whose figures don't match the company's audited files (unconfirmedAudits) */
  unconfirmed?: boolean;
}

/** Figures that differ by more than 0.5% of the larger (and by more than 0.005 absolute, for rounding). */
export function differs(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return d > 0.005 && d > 0.005 * Math.max(Math.abs(a), Math.abs(b));
}

/**
 * The same issue detail, whatever the order of its keys (2026-12-09): Postgres jsonb stores keys reordered (shorter
 * first), so comparing JSON.stringify of a stored detail with a fresh one always differed and every dismissed issue
 * reopened on the next settle.
 */
export function sameDetail(a: unknown, b: unknown): boolean {
  const canon = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/**
 * Close enough to be the same figure (SPEC §15.17, issue rules 2026-12-01): within 2%, or within ₹0.05 Cr for money
 * (0.005 otherwise). Rounding and small restatements, never a data issue.
 */
export function sameFigure(a: number, b: number, unit: string): boolean {
  return Math.abs(a - b) <= Math.max(0.02 * Math.max(Math.abs(a), Math.abs(b)), unit === "INR_CR" ? 0.05 : 0.005);
}

/**
 * Whether a disagreement between two files needs a person (SPEC §15.17, issue rules 2026-12-01). The rule already
 * decides which figure shows (statements, then result notes, then the latest MIS); a person is asked only when:
 * - two files of the same kind that are not MIS (two statements, two result notes) disagree beyond rounding; or
 * - a statement or result note and another kind of file are more than 50% apart (a misread or a different
 *   definition; for a percentage, also more than 5 points).
 * A later MIS restating an earlier one (a cost moved to another line, a profit near breakeven revised) is the
 * company's own correction: settled quietly, as is an audited figure differing from a provisional one by less.
 * Both figures stay in the history.
 */
export function needsPerson(shown: { value: number; source: string }, other: { value: number; source: string }, unit: string): boolean {
  if (sameFigure(shown.value, other.value, unit)) return false;
  if (shown.source === "MIS" && other.source === "MIS") return false;
  const gap = Math.abs(shown.value - other.value);
  const base = Math.max(Math.abs(shown.value), Math.abs(other.value));
  // Two statements or two result notes: the latest wins; a person is asked only when they are more than 10% apart.
  if (shown.source === other.source && READ_SOURCES.includes(shown.source as ReadSource)) return base > 0 && gap / base > 0.1;
  if (unit === "PCT" && gap <= 5) return false;
  return base > 0 && gap / base > 0.5;
}

/**
 * A reader's note that only says how sure the reading was ("read once only", "found in only one of two readings",
 * "taken from the file's text line", "not found in the file's text"): kept on the reading, never a data issue. Nor is
 * the company's own sheet not adding up (its months against its quarter, a balance against its last month): the
 * figures it printed are used and never questioned (2026-12-06: the files are the truth; only our own reading errors
 * are issues).
 */
export function quietFlag(flag: string): boolean {
  if (/^(read once only|found in only one of two readings|two readings of the image differ|taken from the file's text|not found in the file's text|converted:)/i.test(flag.trim())) return true;
  // The same row twice in one file: the first is kept, as a later file would settle it.
  if (/both look like this line/i.test(flag)) return true;
  return /add up to\s*\(?-?[\d.,]+\)?.*?shows/i.test(flag) || /:\s*\(?-?[\d.,]+\)?\s+but\s+\w+\s+\d*\s*shows/i.test(flag);
}

/**
 * A quarter's figure that is really the year to date (a result note's "nine months ended December" read as Q3): it is
 * well above the quarter's own figure from a lower-ranked file, and equals that figure plus the year's earlier
 * quarters (SPEC §15.17 issue rules). Such a reading is left out of the quarter, so it neither wins nor raises an issue.
 */
export function isYearToDate(value: number, quarter: number, earlier: (number | null)[], unit: string): boolean {
  if (!earlier.length || earlier.some((v) => v === null) || !quarter) return false;
  if (Math.abs(value) < Math.abs(quarter) * 1.5) return false;
  const ytd = quarter + (earlier as number[]).reduce((a, b) => a + b, 0);
  return sameFigure(value, ytd, unit);
}

/**
 * Files that are the odd one out for a period (SPEC §15.17, issue rules 2026-12-01): on the lines where at least two
 * other files agree with each other, this file disagrees on most (60% of at least 3), so it was read for the wrong
 * period or column. Its figures for that period are left out. Input: line → readings of one period.
 */
export function oddFiles(byLine: { fileId: string; value: number }[][], unit: (line: number) => string): Set<string> {
  const compared = new Map<string, number>();
  const off = new Map<string, number>();
  byLine.forEach((rs, li) => {
    if (rs.length < 3) return;
    // The largest group of files that agree.
    let best: string[] = [];
    for (const r of rs) {
      const group = rs.filter((x) => sameFigure(x.value, r.value, unit(li))).map((x) => x.fileId);
      if (group.length > best.length) best = group;
    }
    if (best.length < 2) return;
    for (const r of rs) {
      compared.set(r.fileId, (compared.get(r.fileId) ?? 0) + 1);
      if (!best.includes(r.fileId)) off.set(r.fileId, (off.get(r.fileId) ?? 0) + 1);
    }
  });
  return new Set([...off].filter(([f, n]) => (compared.get(f) ?? 0) >= 3 && n >= 0.6 * (compared.get(f) ?? 0)).map(([f]) => f));
}

/**
 * An audited financial statement's reading (the team, 2026-12-09): a statement whose period is a full year to March (a
 * year "FY26", or a balance at March "2026-03"), from a file whose name doesn't call it provisional, unaudited, draft,
 * reviewed or an MIS, and doesn't name an interim period (a quarter, half year, nine months, a month, or a date other
 * than 31 March). Any quarter or half year is interim. Annual statements, audit reports, annual reports and signed
 * financials are audited; Kimbal's "Ind AS Financial Statements_Q3FY26" and Theater's "Provisional Financial Statements_Feb
 * 2026" are not. Without a period (a file judged as a whole), the name decides.
 */
export function isAuditedStatement(r: { source: string; fileName: string; period?: string; unconfirmed?: boolean }): boolean {
  if (r.source !== "STATEMENT" || r.unconfirmed) return false;
  if (/tax[\s_-]*audit|(?<![a-z0-9])3cd(?![a-z0-9])/i.test(r.fileName)) return false;
  if (r.period !== undefined && !/^FY\d{2}$|^\d{4}-03$/.test(r.period)) return false;
  const n = r.fileName.replace(/\.[a-z0-9]+$/i, "");
  if (/provisional|un-?audited|draft|limited[\s_-]*review|reviewed|(?<![a-z])mis(?![a-z])/i.test(n)) return false;
  if (/(?<![a-z0-9])(q[1-4]|h[12]|9m)(?![0-9])|quarter|half[\s_-]*year|interim|month/i.test(n)) return false;
  if (/\b(?:jan|feb|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_'-]*\d{2,4}\b/i.test(n)) return false;
  const date = /\b(\d{1,2})[./-](\d{1,2})[./-]\d{2,4}\b/.exec(n);
  if (date && !(Number(date[1]) === 31 && Number(date[2]) === 3)) return false;
  return true;
}

/** A file whose name says it is audited: an audit report, an annual report, or signed financials. */
export const saysAudited = (fileName: string) => /audit|annual[\s_-]*report|signed/i.test(fileName) && !/tax[\s_-]*audit/i.test(fileName);

/**
 * Plainly named statements that don't match the audited ones (the team, 2026-12-09): a statement audited by its name
 * alone ("KPL FY26 Consolidated Financials") counts as audited only if its revenue, PAT and total assets match, to the
 * rupee as rounded (0.005 Cr), those of a file that says it is audited (an annual report, audit report or signed
 * financials) for the same entity and period; one that differs is a pre-audit version. A plain file with no such file
 * to compare stays audited by its name.
 */
export function unconfirmedAudits(rs: { fileId: string; fileName: string; source: string; key: string; period: string; value: number }[]): Set<string> {
  const year = rs.filter((r) => isAuditedStatement(r));
  const sure = new Map<string, number[]>();
  for (const r of year) if (saysAudited(r.fileName)) sure.set(`${r.key}|${r.period}`, [...(sure.get(`${r.key}|${r.period}`) ?? []), r.value]);
  const out = new Set<string>();
  for (const r of year) {
    if (saysAudited(r.fileName)) continue;
    const ref = sure.get(`${r.key}|${r.period}`);
    if (ref && !ref.some((v) => Math.abs(v - r.value) <= 0.005)) out.add(r.fileId);
  }
  return out;
}

/**
 * The reading shown for a line and period (the team, 2026-12-09: only an audited statement beats the latest MIS):
 * 1. an audited financial statement;
 * 2. where an MIS gives the figure, among MIS and result notes the file that runs latest (its last month), an MIS before
 *    a result note of the same month (2026-12-06: the latest MIS wins on every period it covers, not only its newest:
 *    smallcase's MIS till Oct 2026 restates FY26-Q1 CASE EBITDA against the Q2 FY26 results note);
 * 3. a provisional, unaudited or interim statement (below the MIS, above result notes);
 * 4. result notes.
 * Within a tier: the file that runs latest, then the last uploaded (2026-12-03: smallcase's files were uploaded
 * together, and the MIS till Sep 2025 and till Dec 2025, uploaded seconds after the MIS till Sep 2026, had won by upload
 * time).
 */
export function pickReading<R extends Reading>(rs: R[], opts: { exact?: boolean } = {}): R | undefined {
  const byDate = (xs: R[]) =>
    [...xs].sort(
      (a, b) =>
        (b.asOf ?? "").localeCompare(a.asOf ?? "") ||
        (a.source === "MIS" ? 0 : 1) - (b.source === "MIS" ? 0 : 1) ||
        b.uploadedAt.localeCompare(a.uploadedAt) ||
        a.fileId.localeCompare(b.fileId),
    );
  const audited = rs.filter((r) => isAuditedStatement(r));
  const others = rs.filter((r) => r.source === "STATEMENT" && !isAuditedStatement(r));
  const notes = rs.filter((r) => r.source !== "STATEMENT");
  const tiers = audited.length ? [audited, others, notes] : notes.some((r) => r.source === "MIS") ? [notes, others] : [others, notes];
  const sorted = tiers.flatMap(byDate);
  const top = sorted[0];
  // An audited statement's figure is never swapped.
  if (!opts.exact || !top || isAuditedStatement(top)) return top;
  // Counts (opts.exact): the same figure given more exactly wins (review of 2026-12-03): a results snapshot's 17.4 lakh
  // investors (1,740 thousand) is an MIS's 1,742 thousand rounded (made-up figures), so the MIS's figure shows. Within half a step of the
  // rounded figure's last digit, and within 2%.
  const close = (r: R) => Math.abs(r.value - top.value) <= Math.min(halfStep(top.value), 0.02 * Math.abs(top.value));
  const exact = sorted.filter((r) => significant(r.value) > significant(top.value) && close(r));
  return exact.sort((a, b) => significant(b.value) - significant(a.value))[0] ?? top;
}

/** Significant digits a figure is given to (1,740 → 3; 1,742 → 4; 0.5629 → 4). */
export function significant(x: number): number {
  if (!x || !Number.isFinite(x)) return 0;
  const s = Math.abs(x).toPrecision(12).replace(/e.*$/, "").replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  return s.length;
}

/** Half a unit of a figure's last significant digit (1,740 → 5; 17.4 → 0.05). */
function halfStep(x: number): number {
  if (!x) return 0;
  return 0.5 * 10 ** (Math.floor(Math.log10(Math.abs(x))) - significant(x) + 1);
}

/**
 * A money figure off by a factor of 10, 100, 1000 or more (to within 2%) from another source's: a unit read wrongly
 * (lakh for crore, mn for crore). Returns the factor (e.g. 10 or 0.01), or null.
 */
export function unitFactor(a: number, b: number): number | null {
  if (!a || !b) return null;
  const r = Math.abs(a / b);
  // Every ratio between two money scales (Rupees, Thousand, Lakh, Mn, Cr, Bn): a lakh read as rupees, rupees as billions.
  for (const f of [10, 100, 1000, 10_000, 100_000, 1_000_000, 10_000_000, 1_000_000_000]) {
    if (Math.abs(r / f - 1) <= 0.02) return f;
    if (Math.abs(r * f - 1) <= 0.02) return 1 / f;
  }
  return null;
}

// ─── Placing a read row on a line ───────────────────────────────────────────

/** A company line as the matcher needs it, with the figures it shows. */
export interface LineRef {
  id: string;
  entity: string;
  section: string;
  label: string;
  aliases: string[];
  std: string | null;
  unit: LineUnit;
  kind: LineKind;
  values: Record<string, number>;
}

/** A row read from a file. */
export interface RowRef {
  entity: string;
  section: string;
  label: string;
  unit: LineUnit;
  kind: LineKind;
  values: { period: string; value: number }[];
  /** A part of the company read into the main view under a label prefix ("UAE", SPEC §15.19): only its own lines */
  own?: string;
}

/** Whether a line is a part's own (one of its names starts with the part's prefix). */
const ownLine = (own: string, l: Pick<LineRef, "label" | "aliases">) => [l.label, ...l.aliases].some((n) => n.toLowerCase().startsWith(`${own.toLowerCase()} `));

const names =(l: Pick<LineRef, "label" | "aliases">) => [l.label, ...l.aliases].map(lineKey);

/**
 * Where a row goes without asking a model (SPEC §15.17), or null to ask:
 * 1. a line of the same entity and section with this name (or a name seen before) and unit;
 * 2. a standard line by name, unit and kind: the company's line with that code, or an un-coded line of the entity whose
 *    name is that standard line (adopted), or a new standard line;
 * 3. the only line of the entity, in any section, with this name, unit and kind.
 */
export function placeRow(row: RowRef, lines: LineRef[]): { lineId: string } | { std: StdLine; adopt?: string } | null {
  const k = lineKey(row.label);
  // A part's rows (SPEC §15.19) go to its own lines by name, else a new line: never a standard line of the company.
  const mine = lines.filter((l) => l.entity === row.entity && (!row.own || ownLine(row.own, l)));
  if (row.own) {
    const own = mine.filter((l) => names(l).includes(k) && l.unit === row.unit);
    return own.length === 1 ? { lineId: own[0].id } : null;
  }
  // Never a money row onto a percent line of the same name, or the other way (SPEC §15.19: Mokobara's "CM 1").
  const same = mine.find((l) => lineKey(l.section) === lineKey(row.section) && names(l).includes(k) && l.unit === row.unit);
  if (same) return { lineId: same.id };
  const std = stdFor(row.label, row.unit, row.kind, row.section);
  if (std) {
    const coded = mine.find((l) => l.std === std.code);
    if (coded) return { lineId: coded.id };
    const named = mine.find((l) => !l.std && l.unit === std.unit && stdFor(l.label, l.unit, l.kind, l.section)?.code === std.code);
    return named ? { std, adopt: named.id } : { std };
  }
  const elsewhere = mine.filter((l) => names(l).includes(k) && l.unit === row.unit && l.kind === row.kind);
  if (elsewhere.length === 1) return { lineId: elsewhere[0].id };
  return null;
}

/**
 * Whether a row may join a line a model proposed: same unit and kind, and wherever both have a figure for a period they
 * agree within 0.5% (SPEC §15.17). Returns why not, or null when it may.
 */
export function joinProblem(row: RowRef, line: LineRef): string | null {
  if (row.entity !== line.entity) return "a different entity";
  if (row.own && !ownLine(row.own, line)) return `not a ${row.own} line`;
  if (row.unit !== line.unit) return "a different unit";
  if (row.kind !== line.kind) return "a different kind of figure";
  // The same name (once a money tag such as "(Rs. Cr)" is set aside: money is kept in ₹ Cr anyway): the same line,
  // and figures that differ are a restatement for the disagreement rules, not a reason for a second line.
  if ([line.label, ...line.aliases].some((n) => sameName(n, row.label))) return null;
  const clash = row.values.filter((v) => line.values[v.period] !== undefined && differs(v.value, line.values[v.period] ?? 0));
  if (clash.length) return `figures differ for ${clash.length === 1 ? "1 period" : `${clash.length} periods`}`;
  return null;
}

// ─── Renamed lines ──────────────────────────────────────────────────────────

/** A line as the rename check needs it. */
export interface SeriesRef {
  label: string;
  unit: string;
  kind: string;
  entity: string;
  std: string | null;
  values: Record<string, number>;
}

const STOP = new Set(["the", "and", "of", "for", "in", "on", "rs", "inr", "cr", "crore", "crores", "lakh", "lakhs", "mn", "no", "nos", "number", "net", "gross"]);
const words = (s: string) =>
  new Set(
    lineKey(s.replace(moneyTag, " "))
      .split(" ")
      .filter((w) => !STOP.has(w))
      .map((w) => w.replace(/(ies)$/, "y").replace(/s$/, ""))
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );
/** How alike two line names are: shared words over all words (stems, ignoring filler words), 0 to 1. */
export function nameLikeness(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  const shared = [...A].filter((w) => B.has(w)).length;
  // One name inside the other ("Meters produced" / "Total meters produced"), when the shorter says more than one word.
  const inner = shared === Math.min(A.size, B.size) && Math.min(A.size, B.size) >= 2 ? 0.15 : 0;
  return Math.min(1, shared / new Set([...A, ...B]).size + inner);
}

const monthAt = (p: string): number | null => {
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m) return Number(m[1]) * 12 + Number(m[2]) - 1;
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) return (2000 + Number(q[1]) - 1) * 12 + 3 + Number(q[2]) * 3 - 1;
  const y = /^FY(\d{2})$/.exec(p);
  if (y) return (2000 + Number(y[1])) * 12 + 2;
  return null;
};

/**
 * Whether two lines are one line renamed between files (SPEC §15.17, issue rules 2026-12-01): "Meters produced" in
 * the older MIS, "Total meter production" in the newer. Same entity, unit and kind; not two different standard lines;
 * names alike; one picks up where the other stops (within a quarter), the periods they share agree, and the figures
 * run on (the last of one and the first of the other within a factor of 2.5, or 15 points for a percentage).
 */
export function isRename(a: SeriesRef, b: SeriesRef): boolean {
  if (a.entity !== b.entity || a.unit !== b.unit || a.kind !== b.kind) return false;
  if (a.std && b.std && a.std !== b.std) return false;
  if (nameLikeness(a.label, b.label) < 0.55) return false;
  const span = (s: SeriesRef) => {
    const ms = Object.keys(s.values)
      .map((p) => ({ p, m: monthAt(p) }))
      .filter((x): x is { p: string; m: number } => x.m !== null)
      .sort((x, y) => x.m - y.m);
    return ms.length ? { first: ms[0] as { p: string; m: number }, last: ms[ms.length - 1] as { p: string; m: number } } : null;
  };
  const sa = span(a);
  const sb = span(b);
  if (!sa || !sb) return false;
  const [older, newer, so, sn] = sa.first.m <= sb.first.m ? [a, b, sa, sb] : [b, a, sb, sa];
  // The newer one starts no later than a quarter after the older one stops, and runs on past it.
  if (sn.first.m > so.last.m + 3 || sn.last.m <= so.last.m) return false;
  const shared = Object.keys(older.values).filter((p) => newer.values[p] !== undefined);
  if (shared.some((p) => !sameFigure(older.values[p] ?? 0, newer.values[p] ?? 0, a.unit))) return false;
  const x = older.values[so.last.p] ?? 0;
  const y = newer.values[sn.first.p] ?? 0;
  if (a.unit === "PCT") return Math.abs(x - y) <= 15;
  if (!x || !y || x < 0 !== y < 0) return false;
  const r = Math.abs(x / y);
  return r >= 0.4 && r <= 2.5;
}

/**
 * Whether a possible duplicate the model proposed is the same line after all: the periods both have mostly agree
 * (at least half within rounding) and none are more than 50% apart (a restatement, not another figure).
 */
export function mostlyAgree(a: Record<string, number>, b: Record<string, number>, unit: string): boolean {
  const shared = Object.keys(a).filter((p) => b[p] !== undefined);
  if (!shared.length) return true;
  const same = shared.filter((p) => sameFigure(a[p] ?? 0, b[p] ?? 0, unit)).length;
  const far = shared.some((p) => {
    const x = a[p] ?? 0;
    const y = b[p] ?? 0;
    const base = Math.max(Math.abs(x), Math.abs(y));
    return base > 0 && Math.abs(x - y) / base > 0.5;
  });
  // One or two shared periods that differ (but not by half) are a restatement.
  return (same * 2 >= shared.length || shared.length <= 2) && !far;
}

/**
 * Two lines that are one kept twice (2026-12-02): the same name, entity, unit and kind, standard codes that don't
 * clash, and figures that mostly agree wherever both have one, none of them half apart. Returns the first such pair.
 */
export function sameNameTwin<T extends SeriesRef & { id: string }>(lines: T[], may: (a: T, b: T) => boolean = () => true): [T, T] | null {
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i] as T;
      const b = lines[j] as T;
      if (a.entity !== b.entity || a.unit !== b.unit || a.kind !== b.kind) continue;
      // One file giving both lines other figures for a period: two measures, whatever the name (2026-12-04: smallcase's
      // CASE gross revenues and the CASE + AMC total, 17% apart, were joined).
      if (!may(a, b)) continue;
      if (!sameName(a.label, b.label)) continue;
      // Clashing standard codes (2026-12-03): one tag is wrong only when the figures are the same figure in at least
      // two periods (Insolare's "Total Expenses" read from the LODR P&L and the MIS P&L).
      if (a.std && b.std && a.std !== b.std) {
        if (identicalWhereShared(a.values, b.values, a.unit)) return [a, b];
        continue;
      }
      if (apartBy(a.values, b.values) <= SPLIT_AT) return [a, b];
    }
  }
  return null;
}

/**
 * A row reaching a same-named line becomes its own line only when its figures differ from the line's by more than
 * this (a different measure: production vs sales); within it, it is the same line restated. Lines kept twice under
 * one name are joined by the same yardstick, so the split and the join can never disagree.
 */
export const SPLIT_AT = 0.25;

/** The widest gap between two series where both have a figure, as a share of the larger (0 when they never overlap). */
export function apartBy(a: Record<string, number>, b: Record<string, number>): number {
  let worst = 0;
  for (const p of Object.keys(a)) {
    const x = a[p];
    const y = b[p];
    if (x === undefined || y === undefined) continue;
    const base = Math.max(Math.abs(x), Math.abs(y));
    if (base === 0 || Math.abs(x - y) <= 0.05) continue; // a rounding speck
    worst = Math.max(worst, Math.abs(x - y) / base);
  }
  return worst;
}

/** Periods where both series have a figure. */
export function sharedPeriods(a: Record<string, number>, b: Record<string, number>): number {
  return Object.keys(a).filter((p) => b[p] !== undefined).length;
}

/** The same figure (within 2%) in every period both have, and at least two such periods. */
export function identicalWhereShared(a: Record<string, number>, b: Record<string, number>, unit: string): boolean {
  const shared = Object.keys(a).filter((p) => b[p] !== undefined);
  return shared.length >= 2 && shared.every((p) => sameFigure(a[p] as number, b[p] as number, unit));
}

/**
 * Why two same-named lines are apart (2026-12-03), so the check stops calling a count and a ₹ figure that never share
 * a period "should have joined". Different unit or kind is a different measure (meters sold vs meter revenue, SIP
 * book vs SIP inflow, channel revenue vs channel share); `null` means nothing explains the split.
 */
export function whyApart(a: SeriesRef, b: SeriesRef): string | null {
  if (a.unit !== b.unit) return `different units (${a.unit} vs ${b.unit})`;
  if (a.kind !== b.kind) return `different kinds (${a.kind} vs ${b.kind})`;
  const apart = apartBy(a.values, b.values);
  if (apart > SPLIT_AT) return `${Math.round(apart * 100)}% apart`;
  if (a.std && b.std && a.std !== b.std && !identicalWhereShared(a.values, b.values, a.unit))
    return `different standard lines (${a.std} vs ${b.std})`;
  return null;
}

/** Same-named lines still kept apart, and how far apart they are: for the check after a clean-up. */
export function sameNameApart<T extends SeriesRef & { id: string }>(lines: T[]): { a: T; b: T; apart: number; shared: number; why: string | null }[] {
  const out: { a: T; b: T; apart: number; shared: number; why: string | null }[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i] as T;
      const b = lines[j] as T;
      if (a.entity !== b.entity || !sameName(a.label, b.label)) continue;
      out.push({ a, b, apart: apartBy(a.values, b.values), shared: sharedPeriods(a.values, b.values), why: whyApart(a, b) });
    }
  }
  return out;
}

/** A line's name without a money tag: "Net Loan Book (Rs. Cr)" → "net loan book". Count scales ("in lakhs") stay. */
const moneyTag = /\(\s*(in\s+)?(rs\.?|₹|inr)?\s*(cr|crs|crore|crores)\.?\s*\)|\b(rs\.?|₹|inr)\s*(cr|crore)s?\.?$/gi;
export function sameName(a: string, b: string): boolean {
  const k = (s: string) => lineKey(s.replace(moneyTag, " "));
  return k(a) !== "" && k(a) === k(b);
}

// ─── What kind of file ──────────────────────────────────────────────────────

/** Statements (audited, Ind AS, financial statements) by name; result notes by file kind; the rest MIS. */
export function sourceOfFile(fileName: string, fileKind: string): ReadSource {
  if (fileKind === "RESULT_NOTE") return "RESULT";
  // Statements by their usual names, short ones included (2026-12-02): "CPPL CFS FY 25-26", "Case Platform Consol FS
  // 24-25", "… Audit Report …" were read as MIS and lost to result notes and MIS on the source rules.
  if (/financial[\s_-]*statements?|financials|ind[\s_-]?as|audited|audit[\s_-]*report|annual[\s_-]*report|balance[\s_-]*sheet|statement of profit|\b(c|s)fs\b|\bconsol(idated)? fs\b|\bfs\b/i.test(fileName)) return "STATEMENT";
  return "MIS";
}

const PLACES = ["Singapore", "UAE", "Dubai", "USA", "US", "UK", "Europe", "Africa", "Middle East", "Nepal", "Bangladesh", "Sri Lanka", "Australia", "Germany", "Netherlands", "Japan", "Indonesia", "Vietnam", "Malaysia", "Saudi", "Qatar", "Kenya", "Nigeria"];
/**
 * The entity a file's name says it is for, as a safety net when the reader leaves it blank: "Standalone", or a place
 * ("Kimbal Singapore - Provisional Financial Statements" → "Singapore"). "Consolidated" in the name, or nothing, gives "".
 */
export function entityFromFileName(fileName: string): string {
  const n = fileName.replace(/\.[a-z0-9]+$/i, "");
  if (/\bconsolidated\b/i.test(n)) return "";
  if (/\bstandalone\b/i.test(n)) return "Standalone";
  const place = PLACES.find((p) => new RegExp(`\\b${p}\\b`, p.length <= 3 ? "" : "i").test(n));
  if (place) return place;
  // "Dhanvikas - Financials (Dec 2025)": a named company's own statements (a subsidiary, unless the name is the
  // company's own: cleanEntity drops that).
  const named = /^(.{2,40}?)\s+[-–]\s+(provisional\s+|audited\s+)?(financials|financial statements|fs)\b/i.exec(n);
  const who = named?.[1]?.trim() ?? "";
  return who && !/^(provisional|audited|annual|quarterly|mis|results?|financials?|statements?)$/i.test(who) ? who : "";
}

/** An entity name from the reader ("" for consolidated, the main company or when unsure). */
export function cleanEntity(entity: string | null | undefined, company: string): string {
  const e = (entity ?? "").trim().replace(/\s+/g, " ");
  if (!e || /^(consolidated|group|main|company|india|overall|total)$/i.test(e)) return "";
  // The company itself, however named ("Kimbal Technologies" for Kimbal).
  const a = lineKey(e);
  const b = lineKey(company);
  if (a === b || (b && a.startsWith(`${b} `)) || (a && b.startsWith(`${a} `))) return "";
  return e.slice(0, 40);
}
