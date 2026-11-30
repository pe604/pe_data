// Company numbers, version 2, phase 2 (SPEC §15.17): the Screener-style tables. Pure and client-safe: which periods a
// company has at each grain, which tab a line belongs to, the tree of totals and parts, margins and TTM. Figures for a
// period come from the period calculator (a quarter from its months, a year from its quarters, …).
// Unit-tested in tests/unit/statements.test.ts.
import { isStatementSection, STD_LINES, stdByCode } from "./figures";
import { lineKey, periodMonths, type LineKind, type LineUnit } from "./misHistory";
import { findSplits } from "./numbers";
import { periodValue, quarterKey, yearKey } from "./resultCalc";
import type { LineData } from "./resultFormat";

export type Grain = "M" | "Q" | "Y";
export const GRAIN_LABELS: Record<Grain, string> = { M: "Monthly", Q: "Quarterly", Y: "Annual" };
/** How many periods a fresh view shows (SPEC §15.17): 12 months, 8 quarters or 5 years. */
export const DEFAULT_SPAN: Record<Grain, number> = { M: 12, Q: 8, Y: 5 };

export const TABS = ["overview", "pnl", "bs", "cf", "ops", "issues", "files"] as const;
export type Tab = (typeof TABS)[number];
/** The tabs that are statement tables. */
export type TableTab = Exclude<Tab, "overview" | "issues" | "files">;
export const TAB_LABELS: Record<Tab, string> = { overview: "Overview", pnl: "P&L", bs: "Balance sheet", cf: "Cash flow", ops: "Operating metrics", issues: "Data issues", files: "Files and figures" };

/** A line as the tables need it. */
export interface StatementLine extends LineData {
  std: string | null;
  entity: string;
  unitLabel: string | null;
  sortOrder: number;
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
/** The FY a month falls in: 2026-07 → FY27. */
export const yearOfMonth = (m: string) => yearKey(quarterKeyFy(quarterOfMonth(m)));
const quarterKeyFy = (q: string) => Number(q.slice(2, 4));

/** The last month a period covers: "FY27-Q2" → 2026-09, "FY27" → 2027-03, "YTD-2026-09" → 2026-09. */
export function endMonth(p: string): string | null {
  let m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m) return p;
  m = /^YTD-(\d{4}-\d{2})$/.exec(p);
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
  return periodValue(l.kind, valueMap(l), period);
}

/**
 * The periods at a grain that the company has a figure for, saved or worked out, oldest first (SPEC §15.17): every
 * month, quarter or year from the earliest to the latest month any line covers, kept when at least one line has it.
 */
export function periodsFor(grain: Grain, lines: LineData[]): string[] {
  const ends = lines.flatMap((l) => Object.keys(l.values).map(endMonth)).filter((m): m is string => !!m);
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
  return all.filter((p) => money.some((l) => figure(l, p) !== null));
}

/** The default range: the last 12 months, 8 quarters or 5 years the company has. */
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
}

export interface TableRow {
  id: string;
  label: string;
  unit: LineUnit;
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
  const add = (parent: string, child: string) => {
    if (parent === child) return;
    const list = kids.get(parent) ?? [];
    if (!list.includes(child)) list.push(child);
    kids.set(parent, list);
  };
  const taken = new Set<string>();
  for (const l of lines) {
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
    for (const p of s.parts) if (!taken.has(p.id)) {
      add(s.total.id, p.id);
      taken.add(p.id);
    }
  }
  return kids;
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
): TableRow[] {
  const lines = all.filter((l) => tabOf(l) === tab);
  const kids = partsTree(all, periods);
  const parentOf = new Map<string, string>();
  for (const [p, cs] of kids) for (const c of cs) parentOf.set(c, p);
  // An issue on a month shows on the quarter and year it falls in too.
  const issueAt = new Map<string, string[]>();
  for (const k of issues) {
    const [id, p] = k.split("|");
    if (id && p) issueAt.set(id, [...(issueAt.get(id) ?? []), p]);
  }
  const hasIssue = (id: string, p: string) => {
    const months = periodMonths(p);
    return (issueAt.get(id) ?? []).some((ip) => ip === p || months.includes(endMonth(ip) ?? ""));
  };
  const cellsOf = (l: LineData): Cell[] =>
    periods.map((p) => {
      const f = figure(l, p);
      return { value: f?.value ?? null, how: f?.how ?? null, issue: hasIssue(l.id, p) };
    });
  const hasAny = (l: LineData) => periods.some((p) => figure(l, p) !== null);
  const ttmOf = (l: LineData): number | null => {
    if (!ttm || l.kind !== "FLOW" || !periods.length) return null;
    const last = periods[periods.length - 1] ?? "";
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

  const out: TableRow[] = [];
  const emit = (l: StatementLine, depth: number) => {
    if (!hasAny(l)) return;
    const children = (kids.get(l.id) ?? []).map((id) => all.find((x) => x.id === id)).filter((x): x is StatementLine => !!x && hasAny(x));
    out.push({
      id: l.id,
      label: l.label,
      unit: l.unit,
      unitLabel: l.unitLabel,
      kind: l.kind,
      depth,
      key: !!l.std && KEY_STD.has(l.std),
      children: children.map((c) => c.id),
      parent: parentOf.get(l.id) ?? null,
      group: l.section,
      cells: cellsOf(l),
      ttm: ttmOf(l),
    });
    // A margin under gross profit, EBITDA and PAT when the company's files don't give one.
    const m = MARGINS.find(([code]) => code === l.std);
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
          return { value: a != null && r ? (a / r) * 100 : null, how: "Worked out from the two lines", issue: false };
        }),
        ttm: null,
      });
    }
    for (const c of children) emit(c, depth + 1);
  };
  for (const l of ordered) if (!parentOf.has(l.id)) emit(l, 0);
  // Parts whose total sits in another tab still show here, at the top level.
  for (const l of ordered) if (parentOf.has(l.id) && !out.some((r) => r.id === l.id) && tabOf(all.find((x) => x.id === parentOf.get(l.id)) ?? l) !== tab) emit(l, 0);
  return out;
}

/** Which rows show, given the ones opened: top-level rows, and children of opened rows (recursively). */
export function visibleRows(rows: TableRow[], open: ReadonlySet<string>): TableRow[] {
  const shown = new Set<string>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const visible = (r: TableRow): boolean => {
    if (r.kind === "MARGIN" || r.depth === 0) return true;
    const p = r.parent ? byId.get(r.parent) : undefined;
    return !!p && open.has(p.id) && visible(p);
  };
  return rows.filter((r) => {
    const v = r.kind === "MARGIN" ? visible(byId.get(r.id.replace(/:margin$/, "")) ?? r) : visible(r);
    if (v) shown.add(r.id);
    return v;
  });
}

/** Statement sections used by isStatementSection, re-exported for the page's grouping. */
export { isStatementSection };
