// One source per column (SPEC §15.20, G17, 2026-12-12): a year or quarter of the standard P&L never mixes an audited
// statement with a provisional one (or an MIS, a results note), or a consolidated file with a standalone one, across
// Sales and the costs. Where the shown figures do, the column is read from the one file that gives the most of the
// period's P&L lines; another file's figure for a row shows as a note under that row, not in it. A year's audited
// statement that gives revenue and a cost wins even where an MIS gives more lines (2026-12-12); every line of the column
// is that statement's or worked out from its lines (Operating profit from PBT), and the MIS's figures show as notes. Pure: no React, no
// Prisma. The loader plans (planOneSource, with every file's readings for the mixed columns); the builder applies it.

import type { StatementLine } from "./statements";

const ANNUAL = /^FY\d{2}$/;
const QUARTER = /^FY\d{2}-Q[1-4]$/;
// The rows Sales and the costs are read from: the standard lines, and a statement's other material and direct lines.
const SALES_COST = new Set(["REV_OPS", "COGS", "EMPLOYEE", "OTHER_EXP"]);
const COST_LABEL = /^(purchases?\b|(\(?increase\)?\s*\/?\s*)?(decrease|increase|changes?)\b.*\binventor|direct (project )?(costs?|expenses?)$)/i;
/** Standard code → the standard P&L row a note goes under */
export const NOTE_ROW: Record<string, string> = { EBITDA: "op", REV_OPS: "sales", COGS: "cogs", EMPLOYEE: "emp", OTHER_EXP: "oexp", OTHER_INC: "oi", FIN_COST: "int", DEP: "dep", PBT: "pbt", TAX: "tax", PAT: "pat" };
const RANK: Record<string, number> = { STATEMENT: 3, MIS: 2, RESULT: 1 };

export interface FileClass {
  audit: "audited" | "provisional";
  scope: "consolidated" | "standalone" | null;
}
/** A file's kind for a period: audited only for a year's statement not named provisional, draft or unaudited. */
export function fileClass(name: string, source: string, period: string): FileClass {
  const audited = source === "STATEMENT" && ANNUAL.test(period) && !/provisional|draft|un-?audited|limited review/i.test(name);
  return { audit: audited ? "audited" : "provisional", scope: /standalone/i.test(name) ? "standalone" : /consolidated/i.test(name) ? "consolidated" : null };
}
export const classWords = (c: FileClass) => [c.audit, c.scope].filter(Boolean).join(", ");

const plMoney = (l: StatementLine) => l.entity === "" && l.section === "P&L" && l.unit === "INR_CR";
const salesCost = (l: StatementLine) => plMoney(l) && l.kind !== "RATIO" && (SALES_COST.has(l.std ?? "") || (!l.std && COST_LABEL.test(l.label.trim())));
const stored = (l: StatementLine, p: string) => l.values[p] !== undefined && l.values[p] !== null;

/**
 * The year and quarter columns whose Sales and costs mix audited with provisional, or consolidated with standalone.
 * skip: figures left out of the test (an audited year's lines taken from the MIS on purpose, labelled).
 */
export function mixedColumns(lines: readonly StatementLine[], names: Readonly<Record<string, string>>, skip?: (lineId: string, period: string) => boolean): string[] {
  const out = new Set<string>();
  const periods = new Set(lines.filter(salesCost).flatMap((l) => Object.keys(l.values)).filter((p) => ANNUAL.test(p) || QUARTER.test(p)));
  for (const p of periods) {
    const cs = lines.filter((l) => salesCost(l) && stored(l, p) && !skip?.(l.id, p) && l.files?.[p] && names[l.files[p] as string]).map((l) => fileClass(names[l.files?.[p] as string] as string, l.sources?.[p] ?? "", p));
    const audits = new Set(cs.map((c) => c.audit));
    const scopes = new Set(cs.flatMap((c) => (c.scope ? [c.scope] : [])));
    if (audits.size > 1 || scopes.size > 1) out.add(p);
  }
  return [...out].sort();
}

/** A file's figure for one line: value and kind of source. */
export type Reading = { v: number; s: string };
export interface OneSourceColumn {
  fileId: string;
  file: string;
  /** line id → the chosen file's figure, or null (the line has no figure in this column) */
  rows: Record<string, Reading | null>;
  /** Another file's figure for a standard row, shown under it */
  notes: { row: string; file: string; kind: string; value: number }[];
  /** An audited year's MIS: its figures show as notes */
  other?: { fileId: string; file: string };
}
export type OneSourcePlan = Record<string, OneSourceColumn>;

/**
 * The plan for the mixed columns. readings: line id → period → file id → that file's figure (the group's P&L lines,
 * the mixed periods). A column no file gives Sales for is left as it is (the gate reports it).
 */
export function planOneSource(lines: readonly StatementLine[], names: Readonly<Record<string, string>>, readings: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, Reading>>>>>>): OneSourcePlan {
  const plan: OneSourcePlan = {};
  const pl = lines.filter(plMoney);
  const all = lines.filter((l) => l.entity === "" && l.section === "P&L");
  for (const p of mixedColumns(lines, names)) {
    const score = new Map<string, { n: number; rank: number; sales: boolean; cost: boolean; src: string }>();
    for (const l of pl) {
      if (l.kind === "RATIO") continue;
      for (const [fid, r] of Object.entries(readings[l.id]?.[p] ?? {})) {
        const s = score.get(fid) ?? { n: 0, rank: RANK[r.s] ?? 0, sales: false, cost: false, src: r.s };
        s.n++;
        if (l.std === "REV_OPS") s.sales = true;
        else if (salesCost(l)) s.cost = true;
        score.set(fid, s);
      }
    }
    const most = (a: [string, { n: number; rank: number }], b: [string, { n: number; rank: number }]) => b[1].n - a[1].n || b[1].rank - a[1].rank || a[0].localeCompare(b[0]);
    // A year's audited statement that gives revenue and a cost wins; else the file that gives the most lines.
    const audited = [...score.entries()].filter(([fid, s]) => s.sales && s.cost && fileClass(names[fid] ?? "", s.src, p).audit === "audited").sort(most)[0];
    const pick = audited ?? [...score.entries()].filter(([, s]) => s.sales).sort(most)[0];
    if (!pick) continue;
    const [fid] = pick;
    // An audited year's MIS (the one that gives the most lines): its figures show as notes.
    const mis = audited ? [...score.entries()].filter(([f, s]) => f !== fid && s.src === "MIS").sort(most)[0]?.[0] : undefined;
    const col: OneSourceColumn = { fileId: fid, file: names[fid] ?? "a file", rows: {}, notes: [], ...(mis ? { other: { fileId: mis, file: names[mis] ?? "the MIS" } } : {}) };
    for (const l of all) {
      // Every line (margins too) is the file's own figure or none: a line it doesn't give is worked out from its other
      // lines by the builder (Operating profit from PBT, say), never taken from another file or period.
      const mine = readings[l.id]?.[p]?.[fid] ?? null;
      col.rows[l.id] = mine;
      const row = l.std ? NOTE_ROW[l.std] : undefined;
      if (!row) continue;
      const kindOf = (f: string, s: string) => classWords(fileClass(names[f] ?? "", s, p));
      // An audited year: the MIS's figure, where it gives one the statement doesn't, or a different one.
      const alt = mis ? readings[l.id]?.[p]?.[mis] : undefined;
      if (alt && mis) {
        if (!mine || Math.abs(alt.v - mine.v) > 0.005) col.notes.push({ row, file: names[mis] ?? "the MIS", kind: kindOf(mis, alt.s), value: alt.v });
        continue;
      }
      // Else the figure shown before, where another file gave it (never one worked out: a derived EBITDA, a sum).
      if (l.sources?.[p] === "DERIVED") continue;
      const was = stored(l, p) ? (l.values[p] as number) : null;
      const wasFile = l.files?.[p];
      if (was !== null && wasFile && wasFile !== fid && (!mine || Math.abs(mine.v - was) > 0.005)) col.notes.push({ row, file: names[wasFile] ?? "another file", kind: kindOf(wasFile, l.sources?.[p] ?? ""), value: was });
    }
    plan[p] = col;
  }
  return plan;
}

/** The lines with each planned column read from its one file (a line that file lacks has no figure there, not even one
 * worked out from its quarters or months). */
export function applyOneSource<T extends StatementLine>(lines: readonly T[], plan: OneSourcePlan): T[] {
  const ps = Object.entries(plan);
  if (!ps.length) return [...lines];
  return lines.map((l) => {
    if (!ps.some(([, c]) => l.id in c.rows)) return l;
    const values = { ...l.values };
    const sources = { ...(l.sources ?? {}) };
    const files = { ...(l.files ?? {}) };
    const displaced = l.displaced ? { ...l.displaced } : undefined;
    const none = { ...(l.none ?? {}) };
    for (const [p, c] of ps) {
      if (!(l.id in c.rows)) continue;
      const r = c.rows[l.id];
      if (displaced) delete displaced[p];
      delete none[p];
      if (r) {
        values[p] = r.v;
        sources[p] = r.s;
        files[p] = c.fileId;
      } else {
        delete values[p];
        delete sources[p];
        delete files[p];
        none[p] = true;
      }
    }
    return { ...l, values, sources, files, ...(displaced ? { displaced } : {}), ...(Object.keys(none).length ? { none } : {}) };
  });
}
