// Timing rows summed up by name (SPEC §15.27), for scripts/perf-report.mts. Pure: no Prisma, unit-tested.

export interface PerfLine {
  name: string;
  totalMs: number;
  dbMs: number;
  queries: number;
  chain: number;
  slowest: string | null;
  failed: boolean;
}
export interface PerfGroup {
  name: string;
  count: number;
  failed: number;
  p50: number;
  p90: number;
  max: number;
  dbP50: number;
  queriesP50: number;
  chainP50: number;
  /** The query most often the slowest in this unit, and how often */
  topSlowest: string | null;
  /** count × median: where the time goes overall */
  weight: number;
}

/** The value at a percentile (nearest rank) of numbers; 0 for none. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i] as number; // i is within the array
}

/** Rows grouped by name, most total time first (count × median). */
export function summarise(rows: PerfLine[]): PerfGroup[] {
  const by = new Map<string, PerfLine[]>();
  for (const r of rows) by.set(r.name, [...(by.get(r.name) ?? []), r]);
  return [...by.entries()]
    .map(([name, rs]) => {
      const totals = rs.map((r) => r.totalMs);
      const slow = new Map<string, number>();
      for (const r of rs) if (r.slowest) slow.set(r.slowest, (slow.get(r.slowest) ?? 0) + 1);
      const top = [...slow.entries()].sort((a, b) => b[1] - a[1])[0];
      const p50 = percentile(totals, 50);
      return {
        name,
        count: rs.length,
        failed: rs.filter((r) => r.failed).length,
        p50,
        p90: percentile(totals, 90),
        max: Math.max(...totals),
        dbP50: percentile(rs.map((r) => r.dbMs), 50),
        queriesP50: percentile(rs.map((r) => r.queries), 50),
        chainP50: percentile(rs.map((r) => r.chain), 50),
        topSlowest: top ? `${top[0]} (${top[1]}×)` : null,
        weight: rs.length * p50,
      };
    })
    .sort((a, b) => b.weight - a.weight || b.p90 - a.p90);
}
