// A read's money flow (2026-12-22) as a Flow, so it draws with the same Sankey as Numbers → Money flow. Pure.
import type { ReadVisual } from "./read";
import { moneyFlowTolerance } from "./read";
import type { Flow, FlowSplit, FlowStep } from "./moneyFlow";

export type ReadMoneyFlow = Extract<ReadVisual, { kind: "MONEYFLOW" }>;

/** What is left after a block: the read's own name for it, EBITDA after the last, else "After <block>". */
const afterName = (c: ReadMoneyFlow["costs"][number], last: boolean) => c.after ?? (last ? "EBITDA" : `After ${c.name.charAt(0).toLowerCase()}${c.name.slice(1)}`);

export function readFlow(v: ReadMoneyFlow): Flow {
  let left = v.revenue;
  const steps: FlowStep[] = v.costs.map((c, k) => {
    left -= c.value;
    const parts = c.parts ? c.parts.map((p) => ({ name: p.name, value: p.value, worked: !!p.derived })) : [{ name: c.name, value: c.value, worked: !!c.derived }];
    // The last block leaves the read's own EBITDA, so a rounding miss never shows as a stray node.
    const sub = k === v.costs.length - 1 ? v.ebitda : left;
    return { block: c.name, after: afterName(c, k === v.costs.length - 1), role: "variable", parts, total: c.value, sub };
  });
  const split: FlowSplit | null = v.split ? { kind: "mix", label: v.split.label, parts: v.split.parts.map((p) => ({ ...p })) } : null;
  return {
    period: v.period,
    basis: "year",
    revenue: v.revenue,
    split,
    splits: split ? [split] : [],
    steps,
    ebitda: v.ebitda,
    tie: {
      status: "unchecked",
      reported: v.ebitda,
      miss: 0,
      tolerance: moneyFlowTolerance(v.revenue),
      worked: 0,
      workedName: null,
      rounded: false,
      byDesign: true,
      note: null,
      against: "EBITDA",
    },
    issues: [],
    notes: [],
    below: v.below
      ? {
          income: (v.below.income ?? []).map((x) => ({ name: x.name, value: x.value, worked: !!x.derived })),
          costs: v.below.costs.map((x) => ({ name: x.name, value: x.value, worked: !!x.derived })),
          pat: v.below.pat,
        }
      : null,
  };
}
