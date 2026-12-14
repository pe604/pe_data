// Company numbers, version 2, phase 2 (SPEC §15.17): the Screener-style tables. Pure and client-safe: which periods a
// company has at each grain, which tab a line belongs to, the tree of totals and parts, margins and TTM. Figures for a
// period come from the period calculator (a quarter from its months, a year from its quarters, …).
// Unit-tested in tests/unit/statements.test.ts.
import { isStatementSection, STD_LINES, stdByCode } from "./figures";
import { lineKey, periodLabel, periodMonths, type LineKind, type LineUnit } from "./misHistory";
import { breakdowns, driverTag, type LinkGroup, type LinkItem } from "./lineLinks";
import { findSplits } from "./numbers";
import { periodValue, quarterKey, yearKey } from "./resultCalc";
import { growthPct, marginPct, pctCell } from "./numbersRules";
import type { LineData } from "./resultFormat";

export type Grain = "M" | "Q" | "Y";
export const GRAIN_LABELS: Record<Grain, string> = { M: "Monthly", Q: "Quarterly", Y: "Annual" };
/** How many periods a fresh view shows (SPEC §15.17, as Screener): 12 months, 12 quarters or 10 years. */
export const DEFAULT_SPAN: Record<Grain, number> = { M: 12, Q: 12, Y: 10 };

/** The sections of the one-scroll numbers page, in page order (SPEC §15.17, 2026-12-01). */
export const TABS = ["summary", "flow", "pnl", "bs", "cf", "ratios", "ops", "compare", "issues", "files"] as const;
export type Tab = (typeof TABS)[number];
/** The sections that are statement tables built from lines (Ratios is worked out from them). */
export type TableTab = "pnl" | "bs" | "cf" | "ops";
export const TAB_LABELS: Record<Tab, string> = {
  summary: "Key figures",
  flow: "Money flow",
  pnl: "Profit & loss",
  bs: "Balance sheet",
  cf: "Cash flow",
  ratios: "Ratios",
  ops: "Business KPIs",
  compare: "Compare",
  issues: "Data issues",
  files: "Files",
};

/** A line as the tables need it. */
export interface StatementLine extends LineData {
  std: string | null;
  /** The line's other names (from the files), for the Numbers tab's hover; never shown as its label */
  aliases?: string[];
  entity: string;
  unitLabel: string | null;
  sortOrder: number;
  /** The line's basis, shown as the row's tooltip (a worked-out EBITDA) */
  note?: string;
  /** period → id of the file the shown figure came from (the balance sheet never adds two files' figures in one part) */
  files?: Record<string, string>;
  /**
   * period → file id → what that file gave (its source: STATEMENT, MIS, RESULT). Balance lines only: a balance sheet
   * column is read from one file's own figures, not the one shown (which may be a later MIS's).
   */
  readings?: Record<string, Record<string, { v: number; s: string }>>;
  /** Quarters whose figure the result took from the Numbers page's standard P&L (resultFills.ts): period → how */
  filled?: Record<string, string>;
}

// ─── Periods ────────────────────────────────────────────────────────────────

const monthIndex = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return (y ?? 0) * 12 + (mo ?? 1) - 1;
};
const monthOf = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
/** The FY quarter a month falls in: 2026-07 → FY27-Q2. */
export function quarterOfMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number);
  const fy = (mo ?? 1) >= 4 ? (y ?? 0) - 1999 : (y ?? 0) - 2000;
  return quarterKey(fy, Math.floor((((mo ?? 1) + 8) % 12) / 3) + 1);
}
/** The latest quarter among the periods (a partial quarter's month column after it is skipped), or "". */
export const lastQuarter = (periods: readonly string[]) => [...periods].reverse().find((p) => /^FY\d{2}-Q[1-4]$/.test(p)) ?? "";
/** The FY a month falls in: 2026-07 → FY27. */
export const yearOfMonth = (m: string) => yearKey(quarterKeyFy(quarterOfMonth(m)));
const quarterKeyFy = (q: string) => Number(q.slice(2, 4));

/** The last month a period covers: "FY27-Q2" → 2026-09, "FY27" → 2027-03, "YTD-2026-09" → 2026-09. */
export function endMonth(p: string): string | null {
  let m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m) return p;
  m = /^(?:YTD|QTD)-(\d{4}-\d{2})$/.exec(p);
  if (m) return m[1] ?? null;
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) return monthOf((2000 + Number(q[1]) - 1) * 12 + 3 + Number(q[2]) * 3 - 1);
  const h = /^FY(\d{2})-H([12])$/.exec(p);
  if (h) return monthOf((2000 + Number(h[1]) - 1) * 12 + 3 + Number(h[2]) * 6 - 1);
  const y = /^FY(\d{2})$/.exec(p);
  if (y) return `${2000 + Number(y[1])}-03`;
  return null;
}

const valueMap = (l: LineData) => new Map(Object.entries(l.values));

/** A line's figure for a period, saved or worked out, with how ("Q1 FY27 + Q2 FY27") when worked out. */
export function figure(l: LineData, period: string): { value: number; how: string | null } | null {
  if (l.none?.[period]) return null;
  const qtd = /^QTD-(\d{4}-\d{2})$/.exec(period);
  if (qtd) return quarterToDate(l, qtd[1] ?? "");
  const v = periodValue(l.kind, valueMap(l), period, l.sources ? new Map(Object.entries(l.sources)) : undefined);
  if (v || !l.displaced) return v;
  // A results note's figures the files' took the place of: a quarter worked out from the note's own (its year − its nine
  // months: one kind of file), where the shown figures, of different kinds, don't work it out.
  const values = new Map(valueMap(l));
  const sources = new Map(Object.entries(l.sources ?? {}));
  for (const [p, x] of Object.entries(l.displaced)) {
    values.set(p, x);
    sources.set(p, "RESULT");
  }
  const d = periodValue(l.kind, values, period, sources);
  return d ? { value: d.value, how: `${d.how ?? periodLabel(period)} (the results note's own figures)` } : null;
}

/** A quarter's months so far ("QTD-2026-08": Jul and Aug 2026): flows add up, a balance is the last month's. */
function quarterToDate(l: LineData, end: string): { value: number; how: string | null } | null {
  const qEnd = endMonth(quarterOfMonth(end)) ?? end;
  const months: string[] = [];
  for (let i = monthIndex(qEnd) - 2; i <= monthIndex(end); i++) months.push(monthOf(i));
  if (l.kind === "STOCK") return periodValue(l.kind, valueMap(l), end);
  if (l.kind !== "FLOW") return null;
  let sum = 0;
  for (const m of months) {
    const f = periodValue(l.kind, valueMap(l), m);
    if (!f) return null;
    sum += f.value;
  }
  return { value: sum, how: months.map(periodLabel).join(" + ") };
}

/**
 * The months after the last whole quarter (2026-12-09, StayVista's MIS to Jul-26): one column of their own after the
 * quarters, "Jul-26 (1 of 3 months)", never a quarter, and never in TTM or a change on a quarter. Null when the latest
 * month ends a quarter, or the quarter has a figure of its own (a result note).
 */
export function partialQuarter(lines: LineData[], upTo?: string): { key: string; label: string } | null {
  const money = lines.filter((l) => l.kind !== "RATIO");
  const months = money.flatMap((l) => Object.keys(l.values).filter((k) => /^\d{4}-\d{2}$/.test(k) && (!upTo || k <= upTo)));
  if (!months.length) return null;
  const last = months.reduce((a, b) => (b > a ? b : a));
  const q = quarterOfMonth(last);
  const qEnd = endMonth(q) ?? last;
  if (qEnd === last || money.some((l) => figure(l, q) !== null)) return null;
  const first = monthOf(monthIndex(qEnd) - 2);
  const n = monthIndex(last) - monthIndex(first) + 1;
  const short = (m: string) => periodLabel(m).split(" ")[0] ?? m;
  const yy = last.slice(2, 4);
  const label = `${n > 1 ? `${short(first)}–${short(last)}` : short(last)}-${yy} (${n} of 3 months)`;
  return { key: n === 1 ? last : `QTD-${last}`, label };
}

/**
 * The periods at a grain that the company has a figure for, saved or worked out, oldest first (SPEC §15.17): every
 * month, quarter or year from the earliest to the latest month any line covers, kept when at least one line has it.
 */
export function periodsFor(grain: Grain, lines: LineData[], upTo?: string): string[] {
  // A period that ends after this month is a projection, whatever a file called it (2026-12-02: SriChakra's FY28
  // and FY29 capacity roadmap showed as quarters and pushed the default range past every real figure).
  const ends = lines.flatMap((l) => Object.keys(l.values).map(endMonth)).filter((m): m is string => !!m && (!upTo || m <= upTo));
  if (!ends.length) return [];
  const lo = Math.min(...ends.map(monthIndex)) - 11; // a year's figure reaches back 12 months
  const hi = Math.max(...ends.map(monthIndex));
  const all: string[] = [];
  for (let i = Math.max(lo, 0); i <= hi; i++) {
    const m = monthOf(i);
    const p = grain === "M" ? m : grain === "Q" ? quarterOfMonth(m) : yearOfMonth(m);
    if (all[all.length - 1] !== p && !all.includes(p)) all.push(p);
  }
  const money = lines.filter((l) => l.kind !== "RATIO");
  return all.filter((p) => (!upTo || (endMonth(p) ?? "") <= upTo) && money.some((l) => (grain === "Y" ? figure(l, p) !== null : hasOwnFigure(l, p))));
}

/**
 * Whether a period has a profit figure that makes a zero-revenue quarter real (a pre-revenue quarter has a loss): a PBT
 * or PAT line with a figure other than 0 (2026-12-14: a channel MIS's template months carry 0.00 PBT too).
 */
export function profitAt(lines: readonly (LineData & { std?: string | null })[]): (period: string) => boolean {
  return (p) => lines.some((l) => (l.std === "PBT" || l.std === "PAT") && (figure(l, p)?.value ?? 0) !== 0);
}

/** A balance carried from a year to its last quarter or month ("as at FY24"): the year's figure, not the quarter's own. */
export const isAnnualCarry = (f: { how: string | null } | null) => !!f && /^as at FY\d{2}$/.test(f.how ?? "");

/**
 * A figure that makes a quarter or month column exist (2026-12-10, a company's Q4 columns for years it has only annual statements for): saved
 * for that period, or worked out from its own months, quarters or year-to-date figures. A year-end balance carried to
 * Q4 from the annual statement does not (it still shows in a Q4 column that other figures create).
 */
export function hasOwnFigure(l: LineData, period: string): boolean {
  const f = figure(l, period);
  return f !== null && !isAnnualCarry(f);
}

/**
 * The view a company opens on (2026-12-02): Quarterly when its files cover most quarters, else Annual. A company whose
 * files are yearly statements and half-year results otherwise opens on a grid of empty quarters. Coverage is revenue's
 * (or, without revenue, any money line's) quarters with a figure, from its first quarter to its last.
 */
export function defaultGrain(lines: LineData[], upTo?: string): Grain {
  const qs = periodsFor("Q", lines, upTo);
  // A quarter or none: annual when there are years to show.
  if (qs.length < 2) return periodsFor("Y", lines, upTo).length || !qs.length ? "Y" : "Q";
  const rev = lines.find((l) => (l as Partial<StatementLine>).std === "REV_OPS" && l.kind !== "RATIO");
  const has = (q: string) => (rev ? figure(rev, q) !== null : true);
  const idx = (q: string) => Number(q.slice(2, 4)) * 4 + Number(q.slice(-1));
  const withFig = qs.filter(has);
  // Fewer than four quarters (a year's worth) open on the years, where there are any (2026-12-14).
  if (withFig.length < 4) return periodsFor("Y", lines, upTo).length || !withFig.length ? "Y" : "Q";
  const span = idx(withFig[withFig.length - 1] ?? "") - idx(withFig[0] ?? "") + 1;
  return withFig.length / span >= 0.6 ? "Q" : "Y";
}

/** Whether a figure for this period can be an actual in a file uploaded in `asOf` (YYYY-MM): it ended by then. */
export function isActualPeriod(period: string, asOf: string): boolean {
  const end = endMonth(period);
  return !end || end <= asOf;
}

/** The period `back` steps before p at its own grain: 2026-07 back 12 → 2025-07; FY27-Q2 back 4 → FY26-Q2. */
export function periodBefore(p: string, back: number): string | null {
  if (/^\d{4}-\d{2}$/.test(p)) return monthOf(monthIndex(p) - back);
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (q) {
    const i = Number(q[1]) * 4 + Number(q[2]) - 1 - back;
    return quarterKey(Math.floor(i / 4), (i % 4) + 1);
  }
  const y = /^FY(\d{2})$/.exec(p);
  if (y) return yearKey(Number(y[1]) - back);
  return null;
}

/** Steps back to the same period a year earlier at each grain. */
export const YEAR_BACK: Record<Grain, number> = { M: 12, Q: 4, Y: 1 };

/** The grain of a period key ("2026-07" → M, "FY27-Q2" → Q, "FY27" → Y), or null for halves and YTD. */
export function grainOf(p: string): Grain | null {
  if (/^\d{4}-\d{2}$/.test(p)) return "M";
  if (/^FY\d{2}-Q[1-4]$/.test(p)) return "Q";
  if (/^FY\d{2}$/.test(p)) return "Y";
  return null;
}

/** The default range: the last 12 months, 12 quarters or 10 years the company has. */
export function defaultRange(grain: Grain, periods: string[]): { from: string; to: string } | null {
  if (!periods.length) return null;
  const to = periods[periods.length - 1] ?? "";
  const from = periods[Math.max(0, periods.length - DEFAULT_SPAN[grain])] ?? to;
  return { from, to };
}

/** The periods between from and to (inclusive), falling back to the default range when either is unknown. */
export function inRange(periods: string[], from: string | null, to: string | null, grain: Grain): string[] {
  const d = defaultRange(grain, periods);
  if (!d) return [];
  let a = from ? periods.indexOf(from) : -1;
  let b = to ? periods.indexOf(to) : -1;
  if (a < 0) a = periods.indexOf(d.from);
  if (b < 0) b = periods.indexOf(d.to);
  if (a > b) [a, b] = [b, a];
  return periods.slice(a, b + 1);
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

const BS_SECTION = /balance sheet|\bbs\b|debt|borrowing|working capital|\bwc\b|funds|cash and bank|capex and wc|liquidity|net worth|assets and liabilities/;
const CF_SECTION = /cash ?flow/;
const PL_SECTION = /^(p and l|pl|profit and loss|income statement|statement of profit and loss|summary|financials|financial summary|key financials|financial highlights)\b/;

/** Which tab a line belongs to: its standard line's statement, else its section's. */
export function tabOf(l: Pick<StatementLine, "std" | "section" | "kind" | "unit">): TableTab {
  const std = stdByCode(l.std);
  if (std) return std.section === "P&L" ? "pnl" : std.section === "Balance sheet" ? "bs" : "cf";
  const s = lineKey(l.section);
  if (CF_SECTION.test(s)) return "cf";
  if (BS_SECTION.test(s)) return "bs";
  if (PL_SECTION.test(s) && l.unit !== "NUM") return "pnl";
  return "ops";
}

// ─── Rows ───────────────────────────────────────────────────────────────────

export interface Cell {
  value: number | null;
  /** How it was worked out, when it wasn't given as is */
  how: string | null;
  /** An open data issue on this line and period */
  issue: boolean;
  /** Shown as "n.m." (a growth from a zero or negative base, a margin that means nothing; SPEC §15.20) */
  nm?: boolean;
  /** The figure is a derived one (source DERIVED); `how` then holds the tooltip */
  derived?: boolean;
  /** A cost row's figure as a % of revenue for the same column (Numbers, 2026-12-14), shown under it */
  share?: number | null;
}

/** A row of the plan's P&L layout (statements can't import the plan: same shape as dashPlan's PnlItem). */
export interface LayoutItem {
  line: string;
  parent: string | null;
  pct: string | null;
}

/** A row's unit: a line's own, or a KPI's worked-out one (times, rupees per unit). */
export type RowUnit = LineUnit | "TIMES" | "INR";

export interface TableRow {
  id: string;
  label: string;
  unit: RowUnit;
  unitLabel: string | null;
  kind: LineKind | "MARGIN";
  depth: number;
  /** Key line (revenue, gross profit, EBITDA, PBT, PAT; net worth, debt, cash): bold */
  key: boolean;
  /** Ids of rows shown when this one is expanded */
  children: string[];
  parent: string | null;
  /** The section it came from, for operating metrics grouped by table */
  group: string;
  cells: Cell[];
  /** Trailing twelve months (quarterly view, flows only) */
  ttm: number | null;
  /** The TTM as a % of TTM revenue (a cost row): a ratio of sums */
  ttmShare?: number | null;
  /** A margin row's line (it shows whenever that line shows) */
  owner?: string | null;
  /** The line this row shows, when its id is not the line's own (a driver, a business unit's row) */
  line?: string;
  /** On view whenever the table is (a business unit's main rows, SPEC §15.18), whatever its depth */
  pinned?: boolean;
  /** What drives it, as a tag beside its name ("= Orders × AOV", SPEC §15.18); never part of its drill-down */
  tag?: string;
  /** The row's basis, as its tooltip ("Excl. other income; Ind AS 116"), SPEC §15.20 */
  note?: string;
}

const KEY_STD = new Set(["REV_OPS", "GROSS_PROFIT", "EBITDA", "PBT", "PAT", "NET_WORTH", "DEBT", "CASH", "CFO"]);
const MARGINS: [string, string, string][] = [
  ["GROSS_PROFIT", "GROSS_PCT", "Gross margin %"],
  ["EBITDA", "EBITDA_PCT", "EBITDA margin %"],
  ["PAT", "PAT_PCT", "PAT margin %"],
];
const STD_ORDER = new Map(STD_LINES.map((s, i) => [s.code, i]));

/**
 * Parents and parts (SPEC §15.17, drill-down): a line in a section named "<section> – <a line's name>" is that line's
 * part ("P&L – Revenue from operations" → parts of Revenue from operations); and totals found by findSplits (labelled
 * "<total> – <part>", or neighbours that add up to it).
 */
export function partsTree(lines: StatementLine[], periods: string[]): Map<string, string[]> {
  const kids = new Map<string, string[]>();
  const stdOf = new Map(lines.map((l) => [l.id, l.std]));
  const add = (parent: string, child: string) => {
    if (parent === child) return;
    // A standard line (revenue, EBITDA, …) is never a part of the company's own line, however the figures add up.
    if (stdOf.get(child) && !stdOf.get(parent)) return;
    const list = kids.get(parent) ?? [];
    if (!list.includes(child)) list.push(child);
    kids.set(parent, list);
  };
  const taken = new Set<string>();
  // As Screener's "Expenses +": total expenses opens to materials, employee cost and other expenses (one entity).
  for (const entity of new Set(lines.map((l) => l.entity))) {
    const own = lines.filter((l) => l.entity === entity);
    const total = own.find((l) => l.std === "TOTAL_EXP");
    if (!total) continue;
    for (const code of ["COGS", "EMPLOYEE", "OTHER_EXP"]) {
      const part = own.find((l) => l.std === code);
      if (part && !taken.has(part.id)) {
        add(total.id, part.id);
        taken.add(part.id);
      }
    }
  }
  for (const l of lines) {
    if (taken.has(l.id)) continue;
    const i = l.section.lastIndexOf(" – ");
    if (i < 0) continue;
    const head = lineKey(l.section.slice(0, i));
    const name = lineKey(l.section.slice(i + 3));
    const parent = lines.find(
      (p) => p.id !== l.id && lineKey(p.section) === head && (lineKey(p.label) === name || (p.std && stdByCode(p.std)?.names.some((n) => lineKey(n) === name))),
    );
    // A "Total" row of the parts' own table is the parent again: hidden under it.
    if (parent) {
      add(parent.id, l.id);
      taken.add(l.id);
    }
  }
  const free = lines.filter((l) => !taken.has(l.id));
  for (const s of findSplits(free, (l) => periods.map((p) => figure(l, p)?.value ?? null))) {
    // Revenue from operations "adding up" with a component line to the company's own total is a coincidence of
    // figures, not a split: left as it is.
    if (!stdOf.get(s.total.id) && s.parts.some((p) => stdOf.get(p.id))) continue;
    for (const p of s.parts) if (!taken.has(p.id)) {
      add(s.total.id, p.id);
      taken.add(p.id);
    }
  }
  return kids;
}

/** How far (in percentage points) a file's margin may be from the one worked out from the lines shown. */
export const MARGIN_AGREE_POINTS = 1;

/**
 * A margin row as shown (review of 2026-12-04, B2): worked out from the two lines on the page wherever both have a
 * figure. The file's own margin shows only where it agrees within a point; where it doesn't (smallcase's MIS margin is
 * on gross revenue, the page's revenue is net), the worked-out one shows and the hover gives the file's. Where a line is
 * missing the file's margin stays (a margin the files give only for some quarters is worked out for the rest).
 */
export function reconcileMargin(cells: Cell[], periods: string[], amount: LineData, base: LineData | undefined): Cell[] {
  return cells.map((c, i) => {
    if (!base) return c;
    const p = periods[i] ?? "";
    const a = figure(amount, p)?.value;
    const r = figure(base, p)?.value;
    if (a == null || !r) return c;
    const m = marginPct(a, r);
    if (m === "nm") return pctCell("nm", "Worked out from the two lines");
    const worked = m ?? (a / r) * 100;
    if (c.value === null) return { value: worked, how: "Worked out from the two lines", issue: false };
    if (Math.abs(c.value - worked) <= MARGIN_AGREE_POINTS) return c;
    return { value: worked, how: `Worked out from the two lines; the file gives ${c.value.toFixed(1)}%, on another base`, issue: c.issue };
  });
}

/** The id of an EBITDA worked out from the statements (no line in the database: nothing to edit on it). */
export const WORKED_EBITDA_ID = "worked-ebitda";

/**
 * EBITDA for a company whose files give none (audited statements don't: WESS, Ekkaa), as Screener works out
 * operating profit: profit before tax + finance cost + depreciation − other income, in each period the files give
 * PBT, finance cost and depreciation (other income counted as nil where the files give none). Null when the files
 * give an EBITDA or nothing to work it from. SPEC §15.17.
 */
export function workedEbitda(lines: readonly StatementLine[], entity = ""): StatementLine | null {
  const mine = lines.filter((l) => l.entity === entity);
  if (mine.some((l) => l.std === "EBITDA")) return null;
  const by = (code: string) => mine.find((l) => l.std === code)?.values;
  const pbt = by("PBT");
  const fin = by("FIN_COST");
  const dep = by("DEP");
  const oi = by("OTHER_INC") ?? {};
  if (!pbt || !fin || !dep) return null;
  const values: Record<string, number> = {};
  for (const [p, v] of Object.entries(pbt)) {
    const f = fin[p];
    const d = dep[p];
    if (f !== undefined && d !== undefined) values[p] = +(v + f + d - (oi[p] ?? 0)).toFixed(6);
  }
  if (!Object.keys(values).length) return null;
  return { id: entity ? `${WORKED_EBITDA_ID}:${entity}` : WORKED_EBITDA_ID, section: "P&L", label: "EBITDA", note: "Worked out from the statement", unit: "INR_CR", unitLabel: null, kind: "FLOW", std: "EBITDA", entity, sortOrder: 0, values };
}

/**
 * Whether a line has an open data issue in a period, from issue keys "lineId|period". An issue on a month shows on the
 * quarter and year it falls in too.
 */
export function issueChecker(issues: ReadonlySet<string>): (lineId: string, period: string) => boolean {
  const issueAt = new Map<string, string[]>();
  for (const k of issues) {
    const [id, p] = k.split("|");
    if (id && p) issueAt.set(id, [...(issueAt.get(id) ?? []), p]);
  }
  return (id, p) => {
    const ips = issueAt.get(id);
    if (!ips) return false;
    const months = periodMonths(p);
    return ips.some((ip) => ip === p || months.includes(endMonth(ip) ?? ""));
  };
}

/**
 * The rows of one tab for the chosen periods (SPEC §15.17): standard lines first in statement order, then the
 * company's own lines in figures-history order; parts under their totals (collapsed until opened); a margin row under
 * gross profit, EBITDA and PAT when the file gave none; key lines marked. Lines with no figure in range are left out.
 */
export function buildTable(
  all: StatementLine[],
  tab: TableTab,
  periods: string[],
  issues: ReadonlySet<string> = new Set(),
  ttm = false,
  /** Fold the company's own lines under one "More lines from the files" row, keeping these (and standard lines) */
  fold?: { keep: ReadonlySet<string> },
  /** Revenue's parts as the plan names them: shown under Revenue + (as Screener's "Sales +") */
  segments: readonly string[] = [],
  /** The P&L between revenue and EBITDA as the plan lays it out for this business (P&L tab only) */
  layout: readonly LayoutItem[] = [],
  /** The business map's links (SPEC §15.18): a parent's default breakdown replaces the guesses from labels and figures */
  links: readonly LinkItem[] = [],
): TableRow[] {
  const laid = tab === "pnl" ? layout : [];
  const laidIds = new Set(laid.flatMap((i) => [i.line, i.pct]).filter((x): x is string => !!x));
  // A line the plan placed in the P&L shows there, whatever section its file put it in.
  const lines = all.filter((l) => laidIds.has(l.id) || tabOf(l) === tab);
  const kids = partsTree(all, periods);
  const revLine = all.find((l) => l.std === "REV_OPS" && l.kind !== "RATIO");
  if (revLine && segments.length) {
    const segs = segments.filter((id) => id !== revLine.id && all.some((l) => l.id === id));
    // A segment sits under revenue only, wherever the files' layout had put it.
    for (const [p, cs] of kids) kids.set(p, cs.filter((c) => !segs.includes(c)));
    kids.set(revLine.id, [...new Set([...(kids.get(revLine.id) ?? []), ...segs])]);
  }
  // The plan's P&L: each detail under its main row, and nowhere else.
  const pctOf = new Map<string, string>();
  if (laid.length) {
    // Every line the plan placed leaves whatever parent the files' layout gave it.
    for (const [p, cs] of kids) kids.set(p, cs.filter((c) => !laidIds.has(c)));
    for (const top of laid.filter((i) => !i.parent)) {
      const own = laid.filter((i) => i.parent === top.line).map((i) => i.line);
      if (own.length) kids.set(top.line, own);
      if (top.pct) pctOf.set(top.line, top.pct);
    }
  }
  // The files' own P&L lines placed by their names (2026-12-03), so they never land in "More lines" by default.
  const placedOwn = tab === "pnl" ? placeOwnPnl(lines, all, kids, pctOf, laidIds) : { subtotals: [] as string[] };
  // The business map (SPEC §15.18): a parent's default breakdown is its parts, wherever the guesses had put them.
  // Only sums nest (a ratio's numerator and denominator are not its parts; they prove the margin rows), and a standard
  // line (revenue, EBITDA, …) keeps its place in the statement: it is never a link's part.
  // Only links whose parent is in this table: another tab's line (Key Metrics' own CM2) never takes a part from here.
  const ids = new Set(all.map((l) => l.id));
  const here = new Set(lines.map((l) => l.id));
  const stdLine = new Set(all.filter((l) => l.std).map((l) => l.id));
  const withStd = new Set(links.filter((x) => x.op === "SUM" && stdLine.has(x.childId)).map((x) => x.groupId));
  const bd = breakdowns(
    links.filter((x) => (x.op === "SUM" || x.op === "DRIVER") && !withStd.has(x.groupId) && here.has(x.parentId) && ids.has(x.childId)),
    new Map(all.map((l) => [l.id, l])),
  );
  {
    const stdOf = new Map(all.map((l) => [l.id, l.std]));
    const labelOf = new Map(all.map((l) => [l.id, l.label]));
    // A driver shows as a driver (with its rate), not also as a part.
    for (const [p, b] of bd) {
      const drivers = new Set(b.drivers.flatMap((g) => g.children.map((c) => c.id)));
      if (drivers.size) kids.set(p, (kids.get(p) ?? []).filter((c) => !drivers.has(c)));
    }
    const up = new Map<string, string>();
    for (const [p, cs] of kids) for (const c of cs) up.set(c, p);
    const above = (id: string, seen = new Set<string>()): Set<string> => {
      const p = up.get(id);
      if (!p || seen.has(p)) return seen;
      seen.add(p);
      return above(p, seen);
    };
    const mains = [...bd.values()].flatMap((b) => (b.main ? [b.main] : []));
    const rank: Record<string, number> = { MANUAL: 0, FORMULA: 1, LAYOUT: 2, FIGURES: 3, AI: 4 };
    mains.sort((a, b) => (rank[a.source] ?? 9) - (rank[b.source] ?? 9) || b.verified - a.verified);
    const linked = new Set<string>();
    for (const g of mains) {
      const parts = g.children
        .map((c) => c.id)
        // A line under one parent only; no loops; in the P&L a subtotal (CM1, CM2, EBITDA) stays a row of the waterfall.
        .filter((c) => c !== g.parentId && !stdOf.get(c) && !linked.has(c) && !above(g.parentId).has(c) && !(tab === "pnl" && isSubtotal(labelOf.get(c) ?? "", null)));
      if (!parts.length) continue;
      // The breakdown first; the parts the labels and figures had already put there stay after it.
      const before = kids.get(g.parentId) ?? [];
      for (const [p, cs] of kids) kids.set(p, cs.filter((c) => !parts.includes(c)));
      kids.set(g.parentId, [...parts, ...before.filter((c) => !parts.includes(c))]);
      for (const c of parts) {
        linked.add(c);
        up.set(c, g.parentId);
      }
    }
  }
  const parentOf = new Map<string, string>();
  for (const [p, cs] of kids) for (const c of cs) parentOf.set(c, p);
  const hasIssue = issueChecker(issues);
  const cellsOf = (l: LineData): Cell[] =>
    periods.map((p) => {
      const f = figure(l, p);
      return { value: f?.value ?? null, how: f?.how ?? null, issue: hasIssue(l.id, p) };
    });
  const hasAny = (l: LineData) => periods.some((p) => figure(l, p) !== null);
  const fillMargin = (cells: Cell[], amount: LineData, base: LineData | undefined): Cell[] => reconcileMargin(cells, periods, amount, base);
  const ttmOf = (l: LineData): number | null => {
    if (!ttm || l.kind !== "FLOW" || !periods.length) return null;
    // The latest whole quarter: a partial quarter's months after it are never in TTM.
    const last = lastQuarter(periods);
    const q = /^FY(\d{2})-Q([1-4])$/.exec(last);
    if (!q) return null;
    const fy = Number(q[1]);
    const n = Number(q[2]);
    const four = [0, 1, 2, 3].map((k) => {
      const qq = n - k;
      return qq >= 1 ? quarterKey(fy, qq) : quarterKey(fy - 1, qq + 4);
    });
    const vs = four.map((p) => figure(l, p)?.value ?? null);
    return vs.every((v) => v !== null) ? (vs as number[]).reduce((a, b) => a + b, 0) : null;
  };
  // `all` is one entity's lines.
  const byStd = new Map(all.flatMap((l) => (l.std ? [[l.std, l] as const] : [])));
  const revenue = byStd.get("REV_OPS");
  const ordered = [...lines].sort((a, b) => {
    const sa = a.std ? (STD_ORDER.get(a.std) ?? 999) : 999;
    const sb = b.std ? (STD_ORDER.get(b.std) ?? 999) : 999;
    return sa - sb || a.sortOrder - b.sortOrder;
  });

  // A margin the files give (EBITDA margin %) sits under its line, not at the foot of the table.
  const ownedPct = new Set([...MARGINS.filter(([amount, pct]) => byStd.has(amount) && byStd.has(pct)).map(([, pct]) => byStd.get(pct)?.id ?? ""), ...pctOf.values()]);
  const out: TableRow[] = [];
  const byIdAll = new Map(all.map((l) => [l.id, l]));
  const emitted = new Set<string>();
  const emit = (l: StatementLine, depth: number) => {
    if (!hasAny(l) || emitted.has(l.id)) return;
    emitted.add(l.id);
    const children = (kids.get(l.id) ?? []).map((id) => byIdAll.get(id)).filter((x): x is StatementLine => !!x && hasAny(x) && !emitted.has(x.id));
    // The business map's rows under this line: its other breakdowns only. Its drivers are a tag beside its name
    // ("= Orders × AOV", 2026-12-04): the + opens to the breakup, never to the drivers.
    const b = bd.get(l.id);
    const extra: TableRow[] = [];
    const tag = driverTag(b?.drivers ?? [], byIdAll);
    // In the P&L, a breakdown that restates the waterfall (EBITDA = CM2 − fixed costs) is not another breakdown.
    const others = (b?.others ?? []).filter((g) => g.children.some((c) => byIdAll.has(c.id)) && !(tab === "pnl" && g.children.some((c) => isSubtotal(byIdAll.get(c.id)?.label ?? "", null))));
    if (others.length) {
      const oid = `${l.id}:other`;
      const heads: TableRow[] = [];
      const rowsUnder: TableRow[] = [];
      for (const g of others) {
        const hid = `${l.id}:alt:${g.groupId}`;
        const parts = g.children.map((c) => ({ c, line: byIdAll.get(c.id) })).filter((x): x is { c: { id: string; sign: number }; line: StatementLine } => !!x.line && hasAny(x.line));
        if (!parts.length) continue;
        heads.push({ id: hid, label: breakdownLabel(g), unit: l.unit, unitLabel: null, kind: "FLOW", depth: depth + 2, key: false, children: parts.map((x) => `${hid}:${x.c.id}`), parent: oid, group: l.section, cells: periods.map(() => ({ value: null, how: null, issue: false })), ttm: null });
        for (const x of parts)
          rowsUnder.push({ id: `${hid}:${x.c.id}`, line: x.c.id, label: `${g.op === "SUM" && x.c.sign < 0 ? "Less: " : g.op === "RATIO" ? (x.c.sign > 0 ? "÷ numerator: " : "÷ denominator: ") : ""}${x.line.label}`, unit: x.line.unit, unitLabel: x.line.unitLabel, kind: x.line.kind, depth: depth + 3, key: false, children: [], parent: hid, group: x.line.section, cells: cellsOf(x.line), ttm: null });
      }
      if (heads.length) {
        extra.push({ id: oid, label: "Other breakdowns", unit: l.unit, unitLabel: null, kind: "FLOW", depth: depth + 1, key: false, children: heads.map((h) => h.id), parent: l.id, group: l.section, cells: periods.map(() => ({ value: null, how: null, issue: false })), ttm: null });
        for (const h of heads) extra.push(h, ...rowsUnder.filter((r) => r.parent === h.id));
      }
    }
    out.push({
      id: l.id,
      line: l.id,
      label: l.label,
      unit: l.unit,
      unitLabel: l.unitLabel,
      kind: l.kind,
      depth,
      key: !!l.std && KEY_STD.has(l.std),
      children: [...children.map((c) => c.id), ...extra.filter((r) => r.parent === l.id && r.kind !== "MARGIN").map((r) => r.id)],
      parent: parentOf.get(l.id) ?? null,
      group: l.section,
      cells: cellsOf(l),
      ttm: ttmOf(l),
      ...(tag ? { tag } : {}),
    });
    const tail = extra;
    // As Screener: growth on a year earlier under revenue, and Tax % under tax.
    if (l.std === "REV_OPS") {
      out.push({
        id: `${l.id}:growth`,
        label: "YoY growth %",
        unit: "PCT",
        unitLabel: null,
        kind: "MARGIN",
        depth: depth + 1,
        key: false,
        children: [],
        parent: null,
        group: l.section,
        cells: periods.map((p) => {
          const g = grainOf(p);
          const before = g ? periodBefore(p, YEAR_BACK[g]) : null;
          const a = figure(l, p)?.value;
          const b = before ? figure(l, before)?.value : undefined;
          return pctCell(a != null && a >= 0 ? growthPct(a, b) : null, before ? `Against ${periodLabel(before)}` : null);
        }),
        ttm: null,
      });
    }
    // The plan's own % under its main row (CM1 %, CM2 %).
    const ownPct = pctOf.get(l.id);
    const pctLine = ownPct ? all.find((x) => x.id === ownPct) : undefined;
    if (pctLine && hasAny(pctLine)) {
      const base = pctLine.std === "PBT_PCT" || /\bpbt\b|profit before|ebitda|ebidta|ebtda|\bpat\b|profit after|cm ?[1-4]|contribution|gross/.test(lineKey(pctLine.label)) ? revenue : undefined;
      out.push({ id: pctLine.id, label: pctLine.label, unit: pctLine.unit, unitLabel: null, kind: "MARGIN", depth: depth + 1, key: false, children: [], parent: null, group: l.section, cells: fillMargin(cellsOf(pctLine), l, base), ttm: null, owner: l.id });
    }
    const pbt = byStd.get("PBT");
    if (l.std === "TAX" && pbt && !byStd.has("TAX_PCT")) {
      out.push({
        id: `${l.id}:margin`,
        label: "Tax %",
        unit: "PCT",
        unitLabel: null,
        kind: "MARGIN",
        depth: depth + 1,
        key: false,
        children: [],
        parent: null,
        group: l.section,
        cells: periods.map((p) => {
          const t = figure(l, p)?.value;
          const b = figure(pbt, p)?.value;
          return { value: t != null && b && b > 0 ? (t / b) * 100 : null, how: "Tax over profit before tax", issue: false };
        }),
        ttm: null,
      });
    }
    // A margin under gross profit, EBITDA and PAT when the company's files don't give one.
    const m = pctLine ? undefined : MARGINS.find(([code]) => code === l.std);
    if (m && revenue && !byStd.has(m[1])) {
      out.push({
        id: `${l.id}:margin`,
        label: m[2],
        unit: "PCT",
        unitLabel: null,
        kind: "MARGIN",
        depth: depth + 1,
        key: false,
        children: [],
        parent: null,
        group: l.section,
        cells: periods.map((p) => {
          const a = figure(l, p)?.value;
          const r = figure(revenue, p)?.value;
          return pctCell(marginPct(a, r), "Worked out from the two lines");
        }),
        ttm: null,
      });
    } else if (m) {
      const pct = byStd.get(m[1]);
      if (pct && hasAny(pct))
        out.push({
          id: pct.id,
          label: pct.label,
          unit: pct.unit,
          unitLabel: pct.unitLabel,
          kind: "MARGIN",
          depth: depth + 1,
          key: false,
          children: [],
          parent: null,
          group: l.section,
          cells: fillMargin(cellsOf(pct), l, revenue),
          ttm: null,
          owner: l.id,
        });
    }
    for (const c of children) emit(c, depth + 1);
    out.push(...tail);
  };
  // With the plan's P&L: revenue, the plan's rows in its order, then EBITDA, other income and everything below it as
  // Screener shows them. Standard operating lines the plan left out (total expenses, materials…) go to the fold.
  const ebitdaAt = STD_ORDER.get("EBITDA") ?? 0;
  const rank = (l: StatementLine) => (l.std === "OTHER_INC" ? ebitdaAt + 0.5 : l.std ? (STD_ORDER.get(l.std) ?? 999) : 999);
  const demoted = new Set(
    laid.length ? ordered.filter((l) => l.std && l.std !== "REV_OPS" && !laidIds.has(l.id) && rank(l) < ebitdaAt).map((l) => l.id) : [],
  );
  const topOrder = laid.length
    ? [
        ...ordered.filter((l) => l.std === "REV_OPS"),
        ...laid.filter((i) => !i.parent).map((i) => all.find((l) => l.id === i.line)).filter((l): l is StatementLine => !!l),
        ...placedOwn.subtotals.map((id) => all.find((l) => l.id === id)).filter((l): l is StatementLine => !!l),
        ...ordered.filter((l) => l.std && !laidIds.has(l.id) && rank(l) >= ebitdaAt).sort((a, b) => rank(a) - rank(b)),
        ...ordered.filter((l) => demoted.has(l.id)),
        ...ordered.filter((l) => !l.std && !laidIds.has(l.id) && !placedOwn.subtotals.includes(l.id)),
      ]
    : tab === "pnl" && placedOwn.subtotals.length
      ? [
          ...ordered.filter((l) => l.std && rank(l) < ebitdaAt),
          ...placedOwn.subtotals.map((id) => all.find((l) => l.id === id)).filter((l): l is StatementLine => !!l),
          ...ordered.filter((l) => !placedOwn.subtotals.includes(l.id) && !(l.std && rank(l) < ebitdaAt)),
        ]
      : ordered;
  for (const l of topOrder) if (!parentOf.has(l.id) && !ownedPct.has(l.id)) emit(l, 0);
  // Parts whose total sits in another tab still show here, at the top level.
  for (const l of ordered) if (parentOf.has(l.id) && !out.some((r) => r.id === l.id) && tabOf(all.find((x) => x.id === parentOf.get(l.id)) ?? l) !== tab) emit(l, 0);
  const stdOf = new Map(all.map((l) => [l.id, l.std ?? null]));
  const grouped = tab === "cf" ? groupCashFlow(out, periods, ttm) : tab === "pnl" ? collapseToSubtotals(out, stdOf) : out;
  if (!fold) return grouped;
  // On view: standard lines and the KPIs picked, when they have figures in most of the range (revenue, EBITDA, PAT and
  // the balance sheet's key lines always); a row with only one or two figures folds away with the company's own lines.
  const filled = new Map(out.map((r) => [r.id, r.cells.filter((c) => c.value !== null).length]));
  const enough = (id: string) => (filled.get(id) ?? 0) >= Math.min(3, Math.ceil(periods.length / 2));
  const keep = new Set([
    ...all.filter((l) => l.std && !demoted.has(l.id) && (ALWAYS_SHOWN.has(l.std) || enough(l.id))).map((l) => l.id),
    ...[...fold.keep].filter(enough),
    ...laid.filter((i) => !i.parent).map((i) => i.line),
    ...placedOwn.subtotals,
  ]);
  return foldOwn(grouped, tab, keep);
}

/** An other breakdown's heading: where it came from and how many parts. */
function breakdownLabel(g: LinkGroup): string {
  const from = g.source === "FORMULA" ? "the workbook's formula" : g.source === "LAYOUT" ? "the labels" : g.source === "FIGURES" ? "the figures" : g.source === "AI" ? "the AI" : "the team";
  const n = g.children.length;
  if (g.op === "RATIO") return `As a ratio, from ${from}`;
  const off = g.adds === false && g.proof ? `; doesn't add up (ties in ${g.proof.ties} of ${g.proof.shared} periods)` : "";
  return `${n} ${n === 1 ? "part" : "parts"}, from ${from}${off}`;
}

/**
 * Everything under one closed row ("All lines from the files (42) +"): the Business KPIs table keeps only the KPIs
 * picked on view, and the rest of the files' lines one click away, never dumped on the page.
 */
export function foldAll(rows: TableRow[], id: string, label: (n: number) => string): TableRow[] {
  const tops = rows.filter((r) => r.depth === 0 && r.kind !== "MARGIN").map((r) => r.id);
  if (!tops.length) return [];
  return [
    { id, label: label(tops.length), unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: tops, parent: null, group: "", cells: (rows[0]?.cells ?? []).map(() => ({ value: null, how: null, issue: false })), ttm: null },
    ...rows.map((r) => ({ ...r, depth: r.depth + 1, parent: r.depth === 0 && r.kind !== "MARGIN" ? id : r.parent })),
  ];
}

// ─── The P&L by its subtotals ───────────────────────────────────────────────

const SUBTOTAL_STD = new Set(["REV_OPS", "GROSS_PROFIT", "EBITDA", "PBT", "PAT"]);
/** Whether a P&L row is a subtotal the eye follows (revenue, gross profit, CM1–CM3, EBITDA, PBT, PAT), not a cost. */
export function isSubtotal(label: string, std: string | null): boolean {
  if (std) return SUBTOTAL_STD.has(std);
  const t = lineKey(label);
  if (/%|percent/.test(label)) return false;
  return /\b(gross (profit|margin)|contribution( (profit|margin))?|cm ?[1-4]|ebitda|ebidta|operating profit|net interest income|pre provision|profit before|profit after|net profit)\b/.test(t);
}

/**
 * The P&L as a partner reads it (2026-12-03): only the subtotals on view (revenue, gross profit or CM1, CM2, CM3,
 * EBITDA, PBT, PAT) with their margins; each cost or income line folds under the subtotal it leads to, opened with that
 * subtotal's +. Shipping and channel commissions sit under CM1, marketing under CM2, employee and other costs under
 * EBITDA, depreciation and finance cost under PBT, tax under PAT. Lines after the last subtotal stay as they are.
 */
export function collapseToSubtotals(rows: TableRow[], stdOf: ReadonlyMap<string, string | null>): TableRow[] {
  const blocks: TableRow[][] = [];
  for (const r of rows) {
    if (r.depth === 0 && r.kind !== "MARGIN") blocks.push([r]);
    else if (blocks.length) blocks[blocks.length - 1]?.push(r);
    else blocks.push([r]);
  }
  const out: TableRow[] = [];
  let pending: TableRow[][] = [];
  for (const b of blocks) {
    const head = b[0] as TableRow;
    if (head.kind === "MARGIN" || !isSubtotal(head.label, stdOf.get(head.id) ?? null) || stdOf.get(head.id) === "REV_OPS") {
      if (stdOf.get(head.id) === "REV_OPS") {
        out.push(...pending.flat(), ...b);
        pending = [];
      } else pending.push(b);
      continue;
    }
    const nested = pending.flatMap((p) => p.map((r, i) => ({ ...r, depth: r.depth + 1, parent: i === 0 && r.kind !== "MARGIN" ? head.id : r.parent })));
    const kids = pending.map((p) => (p[0] as TableRow).id);
    out.push({ ...head, children: [...kids, ...head.children] }, ...b.slice(1), ...nested);
    pending = [];
  }
  out.push(...pending.flat());
  return out;
}

// ─── Cash flow, as Screener ─────────────────────────────────────────────────

type Activity = "op" | "inv" | "fin" | "net";
const ACTIVITY_LABEL: Record<Exclude<Activity, "net">, string> = { op: "Cash from operating activities", inv: "Cash from investing activities", fin: "Cash from financing activities" };

/** Which activity a cash flow line belongs to, from its label (and its section), or null. */
export function activityOf(label: string, section = ""): Activity | null {
  const t = `${lineKey(label)} ${lineKey(section)}`;
  if (/net (increase|decrease|change)|net cash flow|cash and cash equivalents at the (end|beginning)|closing cash|opening cash/.test(t)) return "net";
  if (/operating|operations|working capital|receivable|payable|inventor|taxes paid|income tax paid/.test(t)) return "op";
  if (/investing|capex|capital expenditure|fixed assets|property plant|ppe|intangible|purchase of investments|sale of investments|fixed deposit/.test(t)) return "inv";
  if (/financing|borrowing|loan|repayment|dividend|share capital|issue of shares|equity|interest paid|finance cost paid|lease/.test(t)) return "fin";
  return null;
}
/** Whether a line is an activity's total ("Net cash from operating activities"). */
const isActivityTotal = (label: string, a: Activity) => {
  const t = lineKey(label);
  const word = a === "op" ? "operat" : a === "inv" ? "invest" : "financ";
  return a !== "net" && t.includes(word) && /^(net )?cash|cash (flow|generated|used)/.test(t) && !/before|changes in/.test(t);
};

/**
 * The cash flow table as Screener shows it (SPEC §15.17): cash from operating, investing and financing activities,
 * each opening (+) to its lines, then net cash flow and free cash flow. Built only from the lines the files give: an
 * activity's total comes from its own line ("Net cash from operating activities", or the standard Cash from
 * operations); an activity with lines but no total gets a heading row with no figures rather than a made-up sum. Net
 * cash flow is worked out from the three totals when the files give none; free cash flow is operating cash less capex.
 */
export function groupCashFlow(rows: TableRow[], periods: string[], ttm = false): TableRow[] {
  // The table as blocks: a top-level row with everything under it.
  const blocks: TableRow[][] = [];
  for (const r of rows) {
    if (r.depth === 0 || !blocks.length) blocks.push([r]);
    else blocks[blocks.length - 1]?.push(r);
  }
  const head = (b: TableRow[]) => b[0] as TableRow;
  const act = new Map(blocks.map((b) => [b, head(b).id.endsWith(":cf") ? null : activityOf(head(b).label, head(b).group)]));
  const totals = new Map<Activity, TableRow[]>();
  for (const b of blocks) {
    const h = head(b);
    const a = act.get(b);
    for (const k of ["op", "inv", "fin"] as const) {
      if (totals.has(k)) continue;
      if ((k === "op" && h.id && rows.some((x) => x.id === h.id) && h.label === "Cash from operations") || isActivityTotal(h.label, k)) {
        totals.set(k, b);
        act.set(b, k);
        break;
      }
    }
    if (a === "net" && !totals.has("net")) totals.set("net", b);
  }
  const members = (k: Activity) => blocks.filter((b) => act.get(b) === k && totals.get(k) !== b);
  // Nothing to group (one stray capex line): left as it is.
  const groupable = (["op", "inv", "fin"] as const).filter((k) => totals.has(k) || members(k).length >= 2);
  if (!groupable.length) return rows;

  const blank = periods.map(() => ({ value: null, how: null, issue: false }));
  const nest = (b: TableRow[], parent: string): TableRow[] => b.map((r, i) => ({ ...r, depth: r.depth + 1, parent: i === 0 && r.kind !== "MARGIN" ? parent : r.parent }));
  const out: TableRow[] = [];
  const used = new Set<TableRow[]>();
  for (const k of groupable) {
    const t = totals.get(k);
    const ms = members(k);
    const top: TableRow = t ? { ...head(t), label: ACTIVITY_LABEL[k], key: true } : { id: `cf:${k}`, label: ACTIVITY_LABEL[k], unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: true, children: [], parent: null, group: "", cells: blank, ttm: null };
    top.children = [...top.children, ...ms.map((b) => head(b).id)];
    out.push(top, ...(t ? t.slice(1) : []));
    for (const b of ms) {
      out.push(...nest(b, top.id));
      used.add(b);
    }
    if (t) used.add(t);
  }
  // Net cash flow: the files' own, else the three totals added up when all three are there.
  const net = totals.get("net");
  const tot = (k: Activity) => (totals.get(k) ? head(totals.get(k) as TableRow[]) : null);
  const [op, inv, fin] = [tot("op"), tot("inv"), tot("fin")];
  if (net) {
    out.push(...net);
    used.add(net);
  } else if (op && inv && fin) {
    const cells = periods.map((_, i) => {
      const vs = [op, inv, fin].map((r) => r.cells[i]?.value ?? null);
      return { value: vs.every((v) => v !== null) ? (vs as number[]).reduce((a, b) => a + b, 0) : null, how: "Operating + investing + financing", issue: false };
    });
    if (cells.some((c) => c.value !== null)) out.push({ id: "cf:net", label: "Net cash flow", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: true, children: [], parent: null, group: "", cells, ttm: null });
  }
  // Everything else, as it was.
  for (const b of blocks) if (!used.has(b)) out.push(...b);
  // Free cash flow: operating cash less capex, when both are there.
  const capex = rows.find((r) => /capex|capital expenditure|purchase of (property|fixed assets|ppe)/.test(lineKey(r.label)) && r.kind !== "MARGIN");
  if (op && capex) {
    const cells = periods.map((_, i) => {
      const a = op.cells[i]?.value ?? null;
      const c = capex.cells[i]?.value ?? null;
      return { value: a !== null && c !== null ? a - Math.abs(c) : null, how: "Cash from operations less capex", issue: false };
    });
    const fcfTtm = ttm && op.ttm !== null && capex.ttm !== null ? op.ttm - Math.abs(capex.ttm) : null;
    if (cells.some((c) => c.value !== null)) out.push({ id: "cf:fcf", label: "Free cash flow", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "", cells, ttm: fcfTtm });
  }
  return out;
}

// ─── Columns that fit the screen ────────────────────────────────────────────

/** Most columns a table shows at once (as Screener; the user scrolls back with the arrows): quarters and months 8, years 10. */
export const MAX_COLS: Record<Grain, number> = { M: 8, Q: 8, Y: 10 };

/**
 * How many period columns fit a table of this width: the label column and the TTM column take their room, each
 * period at least `col` px; never more than the grain's most, never fewer than 3.
 */
export function fitColumns(width: number, grain: Grain, label: number, col = 88, extra = 0): number {
  if (!width) return MAX_COLS[grain];
  const n = Math.floor((width - label - extra * col) / col);
  return Math.max(3, Math.min(MAX_COLS[grain], n));
}

/** The window of periods on view: the latest `n`, moved `back` columns earlier; with where it starts. */
export function windowOf<T>(all: T[], n: number, back: number): { items: T[]; start: number; back: number } {
  const b = Math.max(0, Math.min(back, Math.max(0, all.length - n)));
  const end = all.length - b;
  const start = Math.max(0, end - n);
  return { items: all.slice(start, end), start, back: b };
}

const ALWAYS_SHOWN = new Set(["REV_OPS", "EBITDA", "PAT", "NET_WORTH", "DEBT", "CASH"]);

/**
 * Where a table or chart starts: the first period with a figure that has company within the next two periods. A lone
 * early figure followed by a year of nothing (a stray reading) doesn't drag the start back; it stays in the history.
 */
export function startOf(n: number, has: (i: number) => boolean): number {
  for (let i = 0; i < n; i++) if (has(i) && (has(i + 1) || has(i + 2) || i === n - 1)) return i;
  for (let i = 0; i < n; i++) if (has(i)) return i;
  return -1;
}

/**
 * A table as Screener shows it: from the first period any row has a figure for (a balance sheet first reported in
 * FY26 starts there, not at the company's first quarter). Returns the rows with their cells cut to match.
 */
export function trimColumns(rows: TableRow[], periods: string[]): { rows: TableRow[]; periods: string[] } {
  const has = (i: number) => rows.some((r) => r.kind !== "MARGIN" && r.cells[i]?.value !== null && r.cells[i]?.value !== undefined);
  const first = startOf(periods.length, has);
  if (first <= 0) return { rows, periods };
  return { rows: rows.map((r) => ({ ...r, cells: r.cells.slice(first) })), periods: periods.slice(first) };
}

/**
 * As Screener's short tables: the standard lines (and the KPIs picked) stay on view; the company's own lines from its
 * files fold under one "More lines from the files" row at the foot, opened with its +. Not when that would leave
 * fewer than 3 rows on view.
 */
function foldOwn(rows: TableRow[], tab: TableTab, keep: ReadonlySet<string>): TableRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  // A top-level row and everything under it (parts, margins) move together.
  const rootOf = (r: TableRow): TableRow => {
    let cur = r;
    for (let i = 0; i < 20; i++) {
      const up = cur.owner ? byId.get(cur.owner) : cur.parent ? byId.get(cur.parent) : cur.kind === "MARGIN" ? byId.get(cur.id.replace(/:(margin|growth)$/, "")) : undefined;
      if (!up || up === cur) break;
      cur = up;
    }
    return cur;
  };
  const folded = (r: TableRow) => !keep.has(rootOf(r).id);
  const stay = rows.filter((r) => !folded(r));
  const go = rows.filter(folded);
  if (stay.filter((r) => r.depth === 0).length < 3 || !go.length) return rows;
  const id = `${tab}:more`;
  const tops = go.filter((r) => rootOf(r) === r).map((r) => r.id);
  return [
    ...stay,
    { id, label: `More lines from the files (${tops.length})`, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: tops, parent: null, group: "", cells: (rows[0]?.cells ?? []).map(() => ({ value: null, how: null, issue: false })), ttm: null },
    ...go.map((r) => ({ ...r, depth: r.depth + 1, parent: rootOf(r) === r ? id : r.parent })),
  ];
}

/**
 * The Ratios table (SPEC §15.17, as Screener's): worked out from the standard lines, a flow annualised for the
 * period's length (a quarter × 4) against the balance at its end. A row shows only when it has a figure in range:
 * debtor, inventory and payable days, cash conversion cycle, net debt to EBITDA, ROCE and ROE.
 */
export function buildRatios(all: StatementLine[], periods: string[], only?: readonly string[]): TableRow[] {
  const std = (code: string) => all.find((l) => l.std === code && l.kind !== "RATIO");
  const at = (code: string, p: string) => {
    const l = std(code);
    return l ? (figure(l, p)?.value ?? null) : null;
  };
  const yearly = (code: string, p: string) => {
    const v = at(code, p);
    const n = periodMonths(p).length;
    return v === null || !n ? null : (v * 12) / n;
  };
  const days = (bal: string, flow: string) => (p: string) => {
    const b = at(bal, p);
    const f = yearly(flow, p);
    return b !== null && f ? (b / f) * 365 : null;
  };
  const debtor = days("RECEIVABLES", "REV_OPS");
  const inventory = days("INVENTORY", "COGS");
  const payable = days("PAYABLES", "COGS");
  const netDebt = (p: string) => {
    const nd = at("NET_DEBT", p);
    if (nd !== null) return nd;
    const d = at("DEBT", p);
    return d === null ? null : d - (at("CASH", p) ?? 0);
  };
  const rows: { id: string; label: string; unit: LineUnit; unitLabel: string | null; how: string; f: (p: string) => number | null }[] = [
    { id: "ratio:debtor", label: "Debtor days", unit: "NUM", unitLabel: "days", how: "Receivables over revenue, a year's worth", f: debtor },
    { id: "ratio:inventory", label: "Inventory days", unit: "NUM", unitLabel: "days", how: "Inventory over cost of materials, a year's worth", f: inventory },
    { id: "ratio:payable", label: "Days payable", unit: "NUM", unitLabel: "days", how: "Payables over cost of materials, a year's worth", f: payable },
    {
      id: "ratio:ccc",
      label: "Cash conversion cycle",
      unit: "NUM",
      unitLabel: "days",
      how: "Debtor days + inventory days − days payable",
      f: (p) => {
        const a = debtor(p);
        const b = inventory(p);
        const c = payable(p);
        return a !== null && b !== null && c !== null ? a + b - c : null;
      },
    },
    {
      // Screener's working capital days (2026-12-14): receivables + inventory − payables, over revenue, a year's worth.
      // Only where the balance sheet and the P&L have the same period.
      id: "ratio:wc",
      label: "Working capital days",
      unit: "NUM",
      unitLabel: "days",
      how: "Receivables + inventory − payables over revenue, a year's worth",
      f: (p) => {
        const r = at("RECEIVABLES", p);
        const inv = at("INVENTORY", p);
        const pay = at("PAYABLES", p);
        const rev = yearly("REV_OPS", p);
        return r !== null && rev && rev > 0 && (inv !== null || pay !== null) ? ((r + (inv ?? 0) - (pay ?? 0)) / rev) * 365 : null;
      },
    },
    {
      id: "ratio:leverage",
      label: "Net debt / EBITDA",
      unit: "NUM",
      unitLabel: "x",
      how: "Net debt at the period's end over EBITDA, a year's worth",
      f: (p) => {
        const nd = netDebt(p);
        const e = yearly("EBITDA", p);
        return nd !== null && e && e > 0 ? nd / e : null;
      },
    },
    {
      id: "ratio:roce",
      label: "ROCE %",
      unit: "PCT",
      unitLabel: null,
      how: "Profit before interest and tax, a year's worth, over net worth + borrowings",
      f: (p) => {
        const pbt = yearly("PBT", p);
        const fin = yearly("FIN_COST", p) ?? 0;
        const nw = at("NET_WORTH", p);
        const d = at("DEBT", p) ?? 0;
        return pbt !== null && nw !== null && nw + d > 0 ? ((pbt + Math.abs(fin)) / (nw + d)) * 100 : null;
      },
    },
    {
      id: "ratio:roe",
      label: "ROE %",
      unit: "PCT",
      unitLabel: null,
      how: "PAT, a year's worth, over net worth",
      f: (p) => {
        const pat = yearly("PAT", p);
        const nw = at("NET_WORTH", p);
        return pat !== null && nw && nw > 0 ? (pat / nw) * 100 : null;
      },
    },
  ];
  // Only the ones that mean something for this business, when the plan says which (2026-12-02: debtor days are
  // no measure for a platform that is paid upfront).
  return rows
    // Working capital days go with the cash conversion cycle the plan kept.
    .filter((r) => !only || only.includes(r.id.replace("ratio:", "")) || (r.id === "ratio:wc" && only.includes("ccc")))
    .map((r) => ({
      id: r.id,
      label: r.label,
      unit: r.unit,
      unitLabel: r.unitLabel,
      kind: "RATIO" as const,
      depth: 0,
      key: false,
      children: [],
      parent: null,
      group: "Ratios",
      cells: periods.map((p) => {
        const v = r.f(p);
        return { value: v !== null && Number.isFinite(v) ? v : null, how: r.how, issue: false };
      }),
      ttm: null,
    }))
    .filter((r) => r.cells.some((c) => c.value !== null));
}

/** Which rows show, given the ones opened: top-level rows, and children of opened rows (recursively). */
export function visibleRows(rows: TableRow[], open: ReadonlySet<string>): TableRow[] {
  const shown = new Set<string>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  // A margin row shows with its line; one with a parent of its own (a unit's extra rate) opens with that parent.
  const visible = (r: TableRow): boolean => {
    if (r.depth === 0 || r.pinned || (r.kind === "MARGIN" && !r.parent)) return true;
    const p = r.parent ? byId.get(r.parent) : undefined;
    return !!p && open.has(p.id) && visible(p);
  };
  return rows.filter((r) => {
    const v = r.kind === "MARGIN" && !r.parent && !r.pinned ? visible(byId.get(r.owner ?? r.id.replace(/:(margin|growth)$/, "")) ?? r) : visible(r);
    if (v) shown.add(r.id);
    return v;
  });
}

/** Statement sections used by isStatementSection, re-exported for the page's grouping. */
export { isStatementSection };


// ─── The files' own P&L lines, placed by their names ────────────────────────

const REVENUE_BUILD = /\b(gmv|gross merchandise|gross (sales|revenue)|returns?|cancell?ations?|discounts?|gst|net revenue|net sales)\b/;
const EBITDA_VARIANT = /^(ebtda|ebdita|ebitda before \w+|adjusted ebitda|adj ebitda)$/;

/**
 * The company's own P&L lines placed where a partner expects them (2026-12-03), whatever the plan named:
 * - CM2, CM3 (any "contribution margin n") are subtotals in the waterfall, after the plan's rows and before EBITDA;
 * - a "<line> %" from the files is that line's margin (CM2 %, PBT %), never a row of its own;
 * - the revenue build-up (GMV, returns, cancellations, gross revenue, GST) opens under Revenue +;
 * - a spelling of EBITDA the files use (EBTDA) opens under EBITDA +.
 * Changes `kids` and `pctOf` in place; returns the subtotal lines to place.
 */
export function placeOwnPnl(
  lines: StatementLine[],
  all: StatementLine[],
  kids: Map<string, string[]>,
  pctOf: Map<string, string>,
  laidIds: ReadonlySet<string>,
): { subtotals: string[] } {
  const isChild = (id: string) => [...kids.values()].some((cs) => cs.includes(id));
  const free = lines.filter((l) => !l.std && !laidIds.has(l.id) && !isChild(l.id));
  const money = free.filter((l) => l.unit === "INR_CR" && l.kind === "FLOW");
  const cmNo = (l: StatementLine) => {
    const m = /\b(?:cm|contribution(?: margin| profit)?) ?([1-4])\b/.exec(lineKey(l.label));
    return m ? Number(m[1]) : null;
  };
  const laidCms = new Set(all.filter((l) => laidIds.has(l.id)).map(cmNo).filter((n): n is number => n !== null));
  const subtotals = money
    .filter((l) => cmNo(l) !== null && !laidCms.has(cmNo(l) as number))
    .sort((a, b) => (cmNo(a) ?? 0) - (cmNo(b) ?? 0))
    .map((l) => l.id);
  const addKid = (parent: string, id: string) => kids.set(parent, [...new Set([...(kids.get(parent) ?? []), id])]);
  const revenue = all.find((l) => l.std === "REV_OPS" && l.kind !== "RATIO");
  const ebitda = all.find((l) => l.std === "EBITDA");
  for (const l of money) {
    if (subtotals.includes(l.id)) continue;
    const k = lineKey(l.label.replace(/^\s*less\s*:?/i, ""));
    if (revenue && REVENUE_BUILD.test(k)) addKid(revenue.id, l.id);
    else if (ebitda && EBITDA_VARIANT.test(k)) addKid(ebitda.id, l.id);
  }
  // "<line> %": the margin of the line with that name (CM2 % → CM 2, PBT% → profit before tax).
  const STD_SHORT: Record<string, string[]> = { PBT: ["pbt", "profit before tax", "ebt"], PAT: ["pat", "profit after tax", "net profit"], EBITDA: ["ebitda", "ebidta"], GROSS_PROFIT: ["gross profit", "gross margin", "gm"] };
  const keyOf = (s: string) => lineKey(s).replace(/%/g, " ").replace(/\b(margin|percent|ratio)\b/g, " ").replace(/\s+/g, "").trim();
  const owners = all.filter((l) => l.kind === "FLOW" && l.unit === "INR_CR" && !pctOf.has(l.id));
  for (const p of free.filter((l) => l.unit === "PCT" && /%|percent|margin/i.test(l.label))) {
    if ([...pctOf.values()].includes(p.id)) continue;
    const k = keyOf(p.label);
    const owner = owners.find((o) => keyOf(o.label) === k || (o.std && (STD_SHORT[o.std] ?? []).some((n) => n.replace(/\s+/g, "") === k)));
    if (owner && !(owner.std && ["GROSS_PROFIT", "EBITDA", "PAT"].includes(owner.std))) pctOf.set(owner.id, p.id);
  }
  return { subtotals };
}
