"use client";

// A read's money flow (2026-12-22): the same Sankey as Numbers → Money flow, from the year's lines the read gives.
// Revenue's split, a block's parts and the costs below EBITDA open on a click or a chip.
import { useMemo, useState } from "react";
import { BELOW_NAME, fCr, flowHeadline } from "@/lib/domain/moneyFlow";
import { readFlow, type ReadMoneyFlow as RMF } from "@/lib/domain/readMoneyFlow";
import { FlowSankey } from "../numbers/FlowSankey";

const pct = (v: number, r: number) => `${v / r < -0.0005 ? "−" : ""}${Math.abs((v / r) * 100).toFixed(1)}%`;

export function ReadMoneyFlow({ v }: { v: RMF }) {
  const flow = useMemo(() => readFlow(v), [v]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const chips = [
    ...(flow.split ? [{ k: "rev", name: flow.split.label }] : []),
    ...flow.steps.flatMap((s, k) => (s.parts.length > 1 ? [{ k: `s${k}`, name: s.block }] : [])),
    ...((flow.below?.costs.length ?? 0) > 1 ? [{ k: "pat", name: BELOW_NAME }] : []),
  ];
  const derived = [...flow.steps.flatMap((s) => s.parts), ...(flow.below ? [...flow.below.income, ...flow.below.costs] : [])].filter((p) => p.worked).map((p) => p.name);
  return (
    <div className="mf-read">
      <p className="mf-read-h">{flowHeadline(flow, v.period)}</p>
      {chips.length > 0 && (
        <div className="mf-chips" role="group" aria-label="Break down">
          <span>Break down:</span>
          {chips.map((c) => (
            <button key={c.k} type="button" aria-pressed={open.has(c.k)} onClick={() => toggle(c.k)}>
              <i aria-hidden="true">{open.has(c.k) ? "−" : "+"}</i>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <FlowSankey
        flow={flow}
        open={open}
        onToggle={toggle}
        compact
        ariaLabel={`Money flow for ${v.period}: revenue ${fCr(flow.revenue)} through ${flow.steps.map((s) => `${s.block} ${fCr(s.total)}`).join(", ")} to ${flow.ebitda < 0 ? `a loss of ${fCr(-flow.ebitda)}` : `EBITDA of ${fCr(flow.ebitda)}`}${flow.below ? `, then PAT of ${fCr(flow.below.pat)}` : ""}`}
      />
      <div className="mf-reads">
        <div>
          <span>EBITDA</span>
          <b>{fCr(flow.ebitda)}</b>
          <em>{pct(flow.ebitda, flow.revenue)} of revenue</em>
        </div>
        {flow.below && (
          <div>
            <span>PAT</span>
            <b>{fCr(flow.below.pat)}</b>
            <em>{pct(flow.below.pat, flow.revenue)} of revenue</em>
          </div>
        )}
      </div>
      {derived.length > 0 && <p className="mf-note">Worked out from the other lines: {derived.join(", ")}.</p>}
    </div>
  );
}
