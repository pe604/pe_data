// The numbers page's rules for blanks, n.m., old balances and derived figures (SPEC §15.20, 2026-12-10).
// Pure and client-safe: no React, no Prisma.
import { z } from "zod";
import type { Cell, TableRow } from "./statements";

// ─── n.m. ───────────────────────────────────────────────────────────────────

/** A growth beyond this (either way) means nothing. */
export const NM_GROWTH_PCT = 500;
/** A margin beyond this (either way) means nothing. */
export const NM_MARGIN_PCT = 200;
/** A margin on a revenue under this (₹ Cr) means nothing. */
export const NM_MIN_REVENUE = 0.5;

/** Growth from `prior` to `now`, in percent: "nm" where the prior is zero or negative or the change beyond 500%. */
export function growthPct(now: number | null | undefined, prior: number | null | undefined): number | "nm" | null {
  if (now == null || prior == null) return null;
  if (prior <= 0) return "nm";
  const g = ((now - prior) / prior) * 100;
  return Math.abs(g) > NM_GROWTH_PCT ? "nm" : g;
}

/** A margin in percent: "nm" where it is beyond 200% either way or the revenue is under ₹0.5 Cr; null with no revenue. */
export function marginPct(amount: number | null | undefined, revenue: number | null | undefined): number | "nm" | null {
  if (amount == null || revenue == null || revenue === 0) return null;
  if (Math.abs(revenue) < NM_MIN_REVENUE) return "nm";
  const m = (amount / revenue) * 100;
  return Math.abs(m) > NM_MARGIN_PCT ? "nm" : m;
}

/** A cell for a growth or margin result. */
export function pctCell(r: number | "nm" | null, how: string | null): Cell {
  return r === "nm" ? { value: null, how, issue: false, nm: true } : { value: r, how, issue: false };
}

// ─── Old balances (D8) ──────────────────────────────────────────────────────

const qIndex = (p: string): number | null => {
  const q = /^FY(\d{2})-Q([1-4])$/.exec(p);
  return q ? Number(q[1]) * 4 + Number(q[2]) - 1 : null;
};

/** How many quarters the balance's period is behind the P&L's (0 when not behind, or when either is not a quarter). */
export function quartersBehind(balance: string, pnl: string): number {
  const a = qIndex(balance);
  const b = qIndex(pnl);
  return a === null || b === null ? 0 : Math.max(0, b - a);
}

/** "2 quarters old" where a balance tile is two or more quarters behind the P&L tile, else null. */
export function staleBalanceNote(balance: string, pnl: string): string | null {
  const n = quartersBehind(balance, pnl);
  return n >= 2 ? `${n} quarters old` : null;
}

// ─── Blank rows and columns (D6, Part H) ────────────────────────────────────

const hasFigure = (c: Cell | undefined) => !!c && (c.value !== null || !!c.nm);

/** Rows with a figure in at least one period; a row with children stays while any of its children does. */
export function dropEmptyRows(rows: TableRow[]): TableRow[] {
  const keep = new Set(rows.filter((r) => r.cells.some(hasFigure) || (r.ttm !== null && r.ttm !== undefined)).map((r) => r.id));
  // A parent that groups rows with figures (Other breakdowns, More lines) stays.
  for (let pass = 0; pass < 6; pass++)
    for (const r of rows) if (!keep.has(r.id) && r.children.some((c) => keep.has(c))) keep.add(r.id);
  return rows.filter((r) => keep.has(r.id)).map((r) => (r.children.every((c) => keep.has(c)) ? r : { ...r, children: r.children.filter((c) => keep.has(c)) }));
}

/** The periods that have a figure in some row, in order (a column nothing has is dropped). */
export function nonEmptyColumns(rows: readonly TableRow[], periods: readonly string[]): string[] {
  return periods.filter((_, i) => rows.some((r) => r.kind !== "MARGIN" && hasFigure(r.cells[i])));
}

/** Rows and periods cut to the columns that have a figure. */
export function dropEmptyColumns(rows: TableRow[], periods: string[]): { rows: TableRow[]; periods: string[] } {
  const keepIdx = periods.map((_, i) => i).filter((i) => rows.some((r) => r.kind !== "MARGIN" && hasFigure(r.cells[i])));
  if (keepIdx.length === periods.length) return { rows, periods };
  return { rows: rows.map((r) => ({ ...r, cells: keepIdx.map((i) => r.cells[i] as Cell) })), periods: keepIdx.map((i) => periods[i] as string) };
}

/**
 * The quarterly view starts at the first quarter where revenue, or any of its parts as the P&L shows them (segments,
 * an entity's revenue, channels; under + and Other breakdowns), has a figure (2026-12-11: a group revenue that is blank
 * for want of one part no longer hides the quarters another part has). `rows` are the P&L rows built over `periods`;
 * `revenue` is the headline revenue line. A quarter with costs but no revenue doesn't open the view. Without a revenue
 * row every non-margin row counts. A figure of exactly 0 opens a column only where `hasProfit` says the quarter has a
 * PBT or PAT figure. All periods kept if none has a figure.
 */
export function startAtFirstData(periods: string[], rows: readonly TableRow[], revenue?: { id: string } | null, hasProfit?: (period: string) => boolean): string[] {
  const specId = revenue?.id.startsWith("spec:") ? revenue.id.slice(5) : null;
  const root = revenue ? rows.find((r) => r.id === specId || (r.line !== undefined && r.line === revenue.id)) : undefined;
  let pool: readonly TableRow[] = rows;
  if (root) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ids = new Set<string>();
    const walk = (id: string) => {
      if (ids.has(id)) return;
      ids.add(id);
      for (const c of byId.get(id)?.children ?? []) walk(c);
    };
    walk(root.id);
    pool = rows.filter((r) => ids.has(r.id));
  }
  // A reading of exactly 0 is kept and shown, but opens a column only where the quarter has a PBT or PAT figure
  // (2026-12-11: a 0.00 revenue a file carried for a quarter before the company sold anything is a stray; a pre-revenue
  // quarter with a full P&L to PAT is a real one).
  const counts = (r: TableRow) => r.kind !== "MARGIN" && r.kind !== "RATIO";
  const i = periods.findIndex((p, k) => {
    const cells = pool.filter(counts).map((r) => r.cells[k]).filter(hasFigure);
    return cells.some((c) => c?.value !== 0) || (cells.length > 0 && !!hasProfit?.(p));
  });
  return i < 0 ? periods : periods.slice(i);
}

// ─── Annual-only companies (D7) ─────────────────────────────────────────────

/** The latest year with a figure among the periods, for a company with no quarter. */
export function latestYear(periods: readonly string[]): string | null {
  const ys = periods.filter((p) => /^FY\d{2}$/.test(p));
  return ys[ys.length - 1] ?? null;
}

// ─── Derived figures ────────────────────────────────────────────────────────

/** What a DERIVED MisValue keeps: how it was worked out, and the files its inputs came from (file ids). */
export const derivationZ = z.object({ method: z.string().trim().min(1).max(300), inputFiles: z.array(z.string().min(1).max(60)).max(12) });
export type Derivation = z.infer<typeof derivationZ>;

/** The tooltip: "Derived: FY26 − Q1 + Q2 + Q3 (Annual report FY26.pdf, MIS Sep 2026.xlsx)". Tolerates null and bad JSON. */
export function derivedTip(raw: unknown, fileNames: ReadonlyMap<string, string>): string {
  const p = derivationZ.safeParse(raw);
  if (!p.success) return "Derived";
  const names = [...new Set(p.data.inputFiles.map((id) => fileNames.get(id)).filter((n): n is string => !!n))];
  return `Derived: ${p.data.method}${names.length ? ` (${names.join(", ")})` : ""}`;
}

/** Marks the cells whose figure is derived (key "lineId|period"): the tooltip, and a flag for the visible mark. */
export function markDerived(rows: TableRow[], periods: readonly string[], tips: Readonly<Record<string, string>>): TableRow[] {
  if (!Object.keys(tips).length) return rows;
  return rows.map((r) => {
    const id = r.line;
    if (!id || !periods.some((p) => tips[`${id}|${p}`])) return r;
    return { ...r, cells: r.cells.map((c, i) => { const t = tips[`${id}|${periods[i] ?? ""}`]; return t ? { ...c, how: t, derived: true } : c; }) };
  });
}

// ─── Business KPIs: the raw lines behind a count (B5) ───────────────────────

/** Splits the KPI rows into those listed and the count of raw top-level lines hidden (nothing is deleted). */
export function hideRawLines(listed: TableRow[], raw: TableRow[]): { rows: TableRow[]; hidden: number } {
  return { rows: listed, hidden: raw.filter((r) => r.depth === 0).length };
}
