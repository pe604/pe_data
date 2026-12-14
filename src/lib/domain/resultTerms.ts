// A summed result row's figure for a period (SPEC §15.24, 2026-12-14), as the Numbers page's recipes read it: the
// recipe's first-entity part for months, quarters and halves up to its month (never a year), an optional part with no
// figure counted as nothing, and no figure only when a part the row needs has none. Pure: no React, no Prisma.
import type { RowV2 } from "./resultFormat";
import { endMonth } from "./statements";

type Formula = Pick<Extract<RowV2, { kind: "formula" }>, "terms" | "part">;
export type Term = Formula["terms"][number];

/** The terms a period reads: the part's up to its month (months, quarters, halves), else the row's own. */
export function termsFor(r: Formula, p: string): readonly Term[] {
  if (!r.part || /^FY\d{2}$/.test(p)) return r.terms;
  const end = endMonth(p);
  return end && end <= r.part.until ? r.part.terms : r.terms;
}

/** Whether a period reads the row's part (the first entity's figures). */
export const readsPart = (r: Formula, p: string): boolean => termsFor(r, p) !== r.terms;

/**
 * The row's figure: the signed sum of its terms; an optional term with no figure counts as 0; null when a needed term
 * has none (or every term is optional and none has a figure). `how` names the parts.
 */
export function formulaValue(r: Formula, p: string, val: (lineId: string, p: string) => number | null, label: (lineId: string) => string): { value: number; how: string } | null {
  const ts = termsFor(r, p);
  let sum = 0;
  let any = false;
  for (const t of ts) {
    const v = val(t.lineId, p);
    if (v === null) {
      if (t.opt) continue;
      return null;
    }
    any = true;
    sum += t.sign * v;
  }
  if (!any) return null;
  return { value: sum, how: ts.map((t, i) => `${i === 0 ? (t.sign < 0 ? "−" : "") : t.sign < 0 ? " − " : " + "}${label(t.lineId)}`).join("") };
}
