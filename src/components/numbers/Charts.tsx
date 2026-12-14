"use client";

import { useMemo } from "react";
import { fmtMetric, keyFigures, type KeyFigure, type Metric } from "@/lib/domain/dashPlan";
import type { Headline } from "@/lib/domain/headline";
import type { BasisSetting } from "@/lib/domain/basis";
import { staleBalanceNote } from "@/lib/domain/numbersRules";
import { periodLabel } from "@/lib/domain/misHistory";
import type { Grain, StatementLine } from "@/lib/domain/statements";
import { Sparkline } from "../charts/charts";
import { titleWith, useNames } from "./names";

// Company numbers (SPEC §15.17, 2026-12-01): the key figures at the top of the page. Every figure is worked out by
// code from the lines for the periods picked at the top. The Charts section was removed on 2026-12-14: Analyse has them.

function Change({ c, vs }: { c: { text: string; up: boolean; nm?: boolean } | null; vs: string }) {
  if (!c) return null;
  return (
    <span className={"nb-chg" + (c.nm ? " nm" : c.up ? " up" : " down")}>
      {c.text} <span className="muted">{vs}</span>
    </span>
  );
}

const PREV: Record<Grain, string> = { M: "MoM", Q: "QoQ", Y: "YoY" };

/** Key figures: the same for every company, then its business KPIs; only what it has. */
export function KeyFigures({
  lines,
  periods,
  grain,
  kpis,
  headline,
  years,
  basis = null,
}: {
  lines: StatementLine[];
  periods: string[];
  grain: Grain;
  kpis: Metric[];
  /** The P&L's own net revenue and headline EBITDA rows, as lines */
  headline?: Headline;
  /** The years the company has: the tiles fall back to the latest one where no quarter has a figure (SPEC §15.20) */
  years?: string[];
  /** The columns' accounting basis: no growth across a basis break */
  basis?: BasisSetting | null;
}) {
  const figs: KeyFigure[] = useMemo(() => {
    const f = keyFigures(lines, periods, grain, kpis, headline, basis);
    if (f.length || grain === "Y" || !years?.length) return f;
    return keyFigures(lines, years, "Y", [], headline, basis);
  }, [lines, periods, grain, kpis, headline, years, basis]);
  const names = useNames();
  const shownNames = useMemo(() => names.many(figs.map((f) => ({ key: f.id, label: f.label, line: f.id }))), [names, figs]);
  if (!figs.length) return <p className="muted">No figures in this range.</p>;
  return (
    <div className="kf" role="group" aria-label="Key figures">
      {figs.map((f) => {
        const old = f.last ? staleBalanceNote(f.last.period, f.period) : null;
        return (
        <div key={f.id} className={"kf-tile" + (old ? " stale" : "")}>
          <span className="kf-lab" title={titleWith(null, shownNames.get(f.id))}>
            {shownNames.get(f.id)?.shown ?? f.label}
          </span>
          <strong className="kf-v">
            {f.value === null ? (
              "–"
            ) : (
              <>
                {fmtMetric(f.value, f.unit)}
                {f.unit === "INR_CR" && <span className="kf-unit"> Cr</span>}
                {f.unitLabel && <span className="kf-unit"> {f.unitLabel}</span>}
              </>
            )}
          </strong>
          {f.last && (
            <span className="kf-p">
              {periodLabel(f.last.period)}: {fmtMetric(f.last.value, f.unit)}
              {f.unit === "INR_CR" ? " Cr" : f.unitLabel ? ` ${f.unitLabel}` : ""}
              {old && <span className="kf-old"> · {old}</span>}
            </span>
          )}
          <span className="kf-foot">
            <span className="nb-chgs">
              {f.prev && <Change c={f.prev} vs={PREV[grain]} />}
              <Change c={f.yoy} vs="YoY" />
            </span>
            <Sparkline values={f.trend.slice(-12)} />
          </span>
          <span className="kf-p">{periodLabel(f.period)}</span>
        </div>
        );
      })}
    </div>
  );
}
