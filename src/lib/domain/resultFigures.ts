// A results note gives figures rounded to the crore (374, 267). Where a company's statements or its MIS give the same
// line for the same period, the page shows that figure instead (SPEC §15.20, 2026-12-12): the statement's first, else the
// latest MIS's. Only for P&L lines (amounts and margins), and never over a figure an analyst picked. The stored figures are unchanged:
// this is what the page shows. Pure: no React, no Prisma.

import type { StatementLine } from "./statements";

export interface FileReading {
  lineId: string;
  period: string;
  fileId: string;
  value: number;
  /** STATEMENT, RESULT or MIS */
  source: string;
  /** When the file came in: among MIS files, the latest wins */
  at: number;
}

/** The lines with each unpinned results-note figure replaced by a statement or MIS figure for the same line and period. */
export function preferFileFigures<T extends StatementLine>(lines: readonly T[], readings: readonly FileReading[], pinned: ReadonlySet<string>): T[] {
  const by = new Map<string, FileReading[]>();
  for (const r of readings) if (r.source === "STATEMENT" || r.source === "MIS") by.set(`${r.lineId}|${r.period}`, [...(by.get(`${r.lineId}|${r.period}`) ?? []), r]);
  return lines.map((l) => {
    if (l.section !== "P&L") return l;
    let values: Record<string, number> | null = null;
    let sources: Record<string, string> | null = null;
    let files: Record<string, string> | null = null;
    let displaced: Record<string, number> | null = null;
    for (const [p, s] of Object.entries(l.sources ?? {})) {
      if (s !== "RESULT" || pinned.has(`${l.id}|${p}`)) continue;
      const rs = by.get(`${l.id}|${p}`);
      if (!rs?.length) continue;
      const best = rs.find((r) => r.source === "STATEMENT") ?? [...rs].sort((a, b) => b.at - a.at)[0];
      if (!best) continue;
      values ??= { ...l.values };
      sources ??= { ...(l.sources ?? {}) };
      files ??= { ...(l.files ?? {}) };
      displaced ??= {};
      displaced[p] = l.values[p] as number; // a RESULT source has a stored figure
      values[p] = best.value;
      sources[p] = best.source;
      files[p] = best.fileId;
    }
    return values ? { ...l, values, sources: sources ?? l.sources, files: files ?? l.files, ...(displaced ? { displaced } : {}) } : l;
  });
}
