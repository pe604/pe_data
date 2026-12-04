// A company's P&L as the team set it from its latest MIS (SPEC §15.18, 2026-12-04): the rows, their order and nesting,
// subtotals worked out from other rows (CASE + AMC), margins and rates, and "Other breakdowns" under a row's +. Every
// figure comes from the lines (so older quarters fill the same rows, worked out as every other table does); a sum is
// shown only when all its parts have the period (never a part passed off as the whole). Pure: no Prisma, no React.

import { z } from "zod";
import { figure, type StatementLine, type TableRow } from "./statements";

const idZ = z.string().min(1).max(60);

export interface PnlSpecRow {
  /** Stable id within the spec ("case-nr") */
  id: string;
  label: string;
  /** A line's figures */
  line?: string | null;
  /** Or the sum of other rows of the spec, by id, with a sign (subtracted with -1) */
  sum?: { id: string; sign: 1 | -1 }[] | null;
  /** Or one row over another, in percent (a margin, a take rate) */
  ratio?: { num: string; den: string } | null;
  /** Bold: a subtotal the eye follows */
  key?: boolean;
  /** Shown under it when opened (+) */
  children?: PnlSpecRow[];
  /** Shown under it when opened, behind an "Other breakdowns" row */
  other?: PnlSpecRow[];
}

const rowZ: z.ZodType<PnlSpecRow> = z.lazy(() =>
  z.object({
    id: idZ,
    label: z.string().min(1).max(120),
    line: idZ.nullable().optional(),
    sum: z.array(z.object({ id: idZ, sign: z.union([z.literal(1), z.literal(-1)]) })).min(1).max(12).nullable().optional(),
    ratio: z.object({ num: idZ, den: idZ }).nullable().optional(),
    key: z.boolean().optional(),
    children: z.array(rowZ).max(20).optional(),
    other: z.array(rowZ).max(10).optional(),
  }),
);

export const pnlSpecZ = z.object({
  /** The MIS file the structure was taken from */
  fileName: z.string().max(300),
  /** Who set it and when (History says the same) */
  setAt: z.string(),
  rows: z.array(rowZ).min(1).max(40),
});
export type PnlSpec = z.infer<typeof pnlSpecZ>;

/** Every row of the spec, depth first (children, then other breakdowns). */
export function specRows(rows: readonly PnlSpecRow[]): PnlSpecRow[] {
  return rows.flatMap((r) => [r, ...specRows(r.children ?? []), ...specRows(r.other ?? [])]);
}

/** What is wrong with a spec against the lines: unknown lines, unknown or circular row references. Empty when fine. */
export function specProblems(spec: PnlSpec, lines: readonly StatementLine[]): string[] {
  const all = specRows(spec.rows);
  const ids = new Map(all.map((r) => [r.id, r]));
  const lineIds = new Set(lines.map((l) => l.id));
  const out: string[] = [];
  if (ids.size !== all.length) out.push("two rows share an id");
  for (const r of all) {
    const kinds = [r.line ? 1 : 0, r.sum ? 1 : 0, r.ratio ? 1 : 0].reduce((a, b) => a + b, 0);
    if (kinds > 1) out.push(`${r.id}: more than one of line, sum and ratio`);
    if (r.line && !lineIds.has(r.line)) out.push(`${r.id}: no such line`);
    for (const x of r.sum ?? []) if (!ids.has(x.id)) out.push(`${r.id}: sums an unknown row ${x.id}`);
    if (r.ratio && (!ids.has(r.ratio.num) || !ids.has(r.ratio.den))) out.push(`${r.id}: ratio of an unknown row`);
  }
  // A sum or ratio that reaches itself would never end.
  const deps = (r: PnlSpecRow) => [...(r.sum ?? []).map((x) => x.id), ...(r.ratio ? [r.ratio.num, r.ratio.den] : [])];
  const seen = new Set<string>();
  const walk = (id: string, path: Set<string>): boolean => {
    if (path.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const r = ids.get(id);
    return !!r && deps(r).some((d) => walk(d, new Set([...path, id])));
  };
  for (const r of all) if (walk(r.id, new Set())) out.push(`${r.id}: refers to itself`);
  return [...new Set(out)];
}

/** One row's figure for a period: its line's, the sum of its parts (all of them, or none), or a ratio in percent. */
export function specValue(id: string, period: string, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>): { value: number; how: string | null } | null {
  const r = byRow.get(id);
  if (!r) return null;
  if (r.line) {
    const l = byLine.get(r.line);
    return l ? figure(l, period) : null;
  }
  if (r.sum) {
    let v = 0;
    for (const x of r.sum) {
      const f = specValue(x.id, period, byRow, byLine);
      if (!f) return null;
      v += x.sign * f.value;
    }
    return { value: v, how: r.sum.map((x, i) => `${i === 0 ? (x.sign < 0 ? "− " : "") : x.sign < 0 ? " − " : " + "}${byRow.get(x.id)?.label ?? x.id}`).join("") };
  }
  if (r.ratio) {
    const n = specValue(r.ratio.num, period, byRow, byLine);
    const d = specValue(r.ratio.den, period, byRow, byLine);
    if (!n || !d || d.value === 0) return null;
    return { value: (n.value / d.value) * 100, how: `${byRow.get(r.ratio.num)?.label ?? ""} ÷ ${byRow.get(r.ratio.den)?.label ?? ""}` };
  }
  return null;
}

/** The spec as table rows for the periods on view: main rows on view, the rest under their row's +. */
export function specTableRows(spec: PnlSpec, lines: readonly StatementLine[], periods: readonly string[], issues: ReadonlySet<string>): TableRow[] {
  const byRow = new Map(specRows(spec.rows).map((r) => [r.id, r]));
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const out: TableRow[] = [];
  const empty = () => periods.map(() => ({ value: null, how: null, issue: false }));
  const add = (r: PnlSpecRow, depth: number, parent: string | null) => {
    const line = r.line ? byLine.get(r.line) : undefined;
    const kids = r.children ?? [];
    const other = r.other ?? [];
    const otherId = `${r.id}:other`;
    out.push({
      id: r.id,
      label: r.label,
      unit: r.ratio ? "PCT" : (line?.unit ?? "INR_CR"),
      unitLabel: line?.unitLabel ?? null,
      kind: r.ratio ? "RATIO" : (line?.kind ?? "FLOW"),
      depth,
      key: !!r.key,
      children: [...kids.map((k) => k.id), ...(other.length ? [otherId] : [])],
      parent,
      group: "",
      cells: periods.map((p) => {
        const f = specValue(r.id, p, byRow, byLine);
        return f ? { value: f.value, how: f.how, issue: !!line && issues.has(`${line.id}|${p}`) } : { value: null, how: null, issue: false };
      }),
      ttm: null,
      ...(line ? { line: line.id } : {}),
    });
    for (const k of kids) add(k, depth + 1, r.id);
    if (other.length) {
      out.push({ id: otherId, label: "Other breakdowns", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: depth + 1, key: false, children: other.map((o) => o.id), parent: r.id, group: "", cells: empty(), ttm: null });
      for (const o of other) add(o, depth + 2, otherId);
    }
  };
  for (const r of spec.rows) add(r, 0, null);
  return out;
}
