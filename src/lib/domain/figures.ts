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
export const SOURCE_LABELS: Record<string, string> = { STATEMENT: "Statements", RESULT: "Result note", MIS: "MIS", MANUAL: "Typed by hand", IMPORT: "Pasted" };

export interface Reading {
  value: number;
  source: ReadSource;
  fileId: string;
  fileName: string;
  /** When the file was uploaded (ISO): among equals, the latest wins */
  uploadedAt: string;
}

/** Figures that differ by more than 0.5% of the larger (and by more than 0.005 absolute, for rounding). */
export function differs(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return d > 0.005 && d > 0.005 * Math.max(Math.abs(a), Math.abs(b));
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
  if (shown.source === other.source && READ_SOURCES.includes(shown.source as ReadSource)) return true;
  const gap = Math.abs(shown.value - other.value);
  const base = Math.max(Math.abs(shown.value), Math.abs(other.value));
  if (unit === "PCT" && gap <= 5) return false;
  return base > 0 && gap / base > 0.5;
}

/**
 * A reader's note that only says how sure the reading was ("read once only", "found in only one of two readings",
 * "taken from the file's text line", "not found in the file's text"): kept on the reading, never a data issue. A sum
 * that is off by less than rounding is quiet too.
 */
export function quietFlag(flag: string): boolean {
  if (/^(read once only|found in only one of two readings|taken from the file's text|not found in the file's text|converted:)/i.test(flag.trim())) return true;
  // The same row twice in one file: the first is kept, as a later file would settle it.
  if (/both look like this line/i.test(flag)) return true;
  // Months that don't add up to the file's quarter, or a quarter's balance unlike its last month: only more than 10%
  // out is worth a person's time.
  const num = (s: string | undefined) => {
    const t = (s ?? "").replace(/[,\s]/g, "");
    const neg = /^\(.*\)$/.test(t);
    const n = Number(t.replace(/[()]/g, ""));
    return neg ? -n : n;
  };
  const m = /add up to\s*(\(?-?[\d.,]+\)?).*?shows\s*(\(?-?[\d.,]+\)?)/i.exec(flag) ?? /:\s*(\(?-?[\d.,]+\)?)\s+but\s+\w+\s+\d*\s*shows\s*(\(?-?[\d.,]+\)?)/i.exec(flag);
  if (m) {
    const a = num(m[1]);
    const b = num(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) return Math.abs(a - b) <= Math.max(0.1 * Math.max(Math.abs(a), Math.abs(b)), 0.05);
  }
  return false;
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

/** The reading shown for a line and period: the best source, then the latest file. */
export function pickReading<R extends Reading>(rs: R[]): R | undefined {
  return [...rs].sort((a, b) => SOURCE_RANK[b.source] - SOURCE_RANK[a.source] || b.uploadedAt.localeCompare(a.uploadedAt) || a.fileId.localeCompare(b.fileId))[0];
}

/**
 * A money figure off by a factor of 10, 100, 1000 or more (to within 2%) from another source's: a unit read wrongly
 * (lakh for crore, mn for crore). Returns the factor (e.g. 10 or 0.01), or null.
 */
export function unitFactor(a: number, b: number): number | null {
  if (!a || !b) return null;
  const r = Math.abs(a / b);
  for (const f of [10, 100, 1000, 10_000, 100_000, 10_000_000]) {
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
}

const names = (l: Pick<LineRef, "label" | "aliases">) => [l.label, ...l.aliases].map(lineKey);

/**
 * Where a row goes without asking a model (SPEC §15.17), or null to ask:
 * 1. a line of the same entity and section with this name (or a name seen before);
 * 2. a standard line by name, unit and kind: the company's line with that code, or an un-coded line of the entity whose
 *    name is that standard line (adopted), or a new standard line;
 * 3. the only line of the entity, in any section, with this name, unit and kind.
 */
export function placeRow(row: RowRef, lines: LineRef[]): { lineId: string } | { std: StdLine; adopt?: string } | null {
  const k = lineKey(row.label);
  const mine = lines.filter((l) => l.entity === row.entity);
  const same = mine.find((l) => lineKey(l.section) === lineKey(row.section) && names(l).includes(k));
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
  if (row.unit !== line.unit) return "a different unit";
  if (row.kind !== line.kind) return "a different kind of figure";
  // The same name (once a money tag such as "(Rs. Cr)" is set aside: money is kept in ₹ Cr anyway): the same line,
  // and figures that differ are a restatement for the disagreement rules, not a reason for a second line.
  if ([line.label, ...line.aliases].some((n) => sameName(n, row.label))) return null;
  const clash = row.values.filter((v) => line.values[v.period] !== undefined && differs(v.value, line.values[v.period] ?? 0));
  if (clash.length) return `figures differ for ${clash.length === 1 ? "1 period" : `${clash.length} periods`}`;
  return null;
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
  if (/financial statements?|financials|ind ?as|audited|annual report|balance sheet|statement of profit/i.test(fileName)) return "STATEMENT";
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
