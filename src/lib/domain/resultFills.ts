// A result's standard line with no figure for a quarter takes the Numbers page's own figure for it (SPEC §15.24,
// 2026-12-14): the standard P&L works some quarters out by its recipe (EBITDA = PBT + interest + depreciation − other
// income) where the files give no line. Only where that standard row is the same figure as the line in every quarter
// both have (one definition), so a figure on another basis never slips in. Marked as worked out. Pure.
import { figure, type StatementLine, type TableRow } from "./statements";

/** The standard P&L row each standard line is (screenerPnl.ts PL keys). */
export const STD_ROW: Record<string, string> = {
  REV_OPS: "sales",
  COGS: "cogs",
  EMPLOYEE: "emp",
  OTHER_EXP: "oexp",
  EBITDA: "op",
  OTHER_INC: "oi",
  FIN_COST: "int",
  DEP: "dep",
  PBT: "pbt",
  TAX: "tax",
  PAT: "pat",
};

const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.002);

/**
 * The lines with the standard P&L's figures put in where a line has none, for quarters only. `filled` (period → how)
 * goes with each figure put in, for the footnote. A line whose standard row disagrees with it anywhere, or never meets
 * it, is left as it is.
 */
export function fillFromStandard(lines: readonly StatementLine[], periods: readonly string[], rows: readonly TableRow[]): StatementLine[] {
  const byKey = new Map(rows.map((r) => [r.id, r] as const));
  const taken = new Set<string>();
  return lines.map((l) => {
    const key = l.entity === "" && l.std ? STD_ROW[l.std] : undefined;
    const row = key ? byKey.get(`sc:${key}`) : undefined;
    // One line per standard row: a second line with the same code is not that row.
    if (!key || !row || taken.has(key)) return l;
    taken.add(key);
    let met = 0;
    const gaps: number[] = [];
    for (const [i, p] of periods.entries()) {
      if (!/^FY\d{2}-Q[1-4]$/.test(p)) continue;
      const c = row.cells[i];
      const own = figure(l, p)?.value;
      if (c?.value == null) continue;
      if (own == null) gaps.push(i);
      else if (same(own, c.value)) met++;
      else return l;
    }
    if (!met || !gaps.length) return l;
    const values = { ...l.values };
    const sources = { ...(l.sources ?? {}) };
    const filled: Record<string, string> = { ...(l.filled ?? {}) };
    for (const i of gaps) {
      const p = periods[i] as string; // i indexes periods
      const c = row.cells[i];
      if (c?.value == null) continue;
      values[p] = c.value;
      sources[p] = "DERIVED";
      filled[p] = (c.how ?? "worked out").replace(/^Derived:\s*/i, "");
    }
    return { ...l, values, sources, filled };
  });
}
