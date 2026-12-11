"use client";

import { useMemo } from "react";
import { chartSet, fmtMetric, keyFigures, monthsOf, type ChartDef, type KeyFigure, type Metric, type MetricUnit } from "@/lib/domain/dashPlan";
import type { Headline } from "@/lib/domain/headline";
import type { BasisSetting } from "@/lib/domain/basis";
import { staleBalanceNote } from "@/lib/domain/numbersRules";
import { periodLabel } from "@/lib/domain/misHistory";
import { startOf, type Grain, type StatementLine } from "@/lib/domain/statements";
import { Sparkline, SPLIT_COLOURS } from "../charts/charts";
import { PairChart, SeriesChart, SeriesLegend, type Series } from "../charts/series";

// Company numbers (SPEC §15.17, 2026-12-01): the key figures at the top and the Charts section. Every figure is
// worked out by code from the lines for the periods picked at the top; nothing blank or zero is drawn.

const PRIMARY = "var(--green)";
const PERCENT = "var(--gold)";
const colourAt = (k: number) => SPLIT_COLOURS[k % (SPLIT_COLOURS.length - 1)] ?? PRIMARY;

/** Axis labels: ₹ Cr and counts grouped the Indian way, percentages with %. */
const axisFor = (unit: MetricUnit) => (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1000 ? Math.round(v).toLocaleString("en-IN") : `${Math.round(v * 10) / 10}`;
  return unit === "PCT" ? `${s}%` : unit === "TIMES" ? `${s}x` : s;
};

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
  if (!figs.length) return <p className="muted">No figures in this range.</p>;
  return (
    <div className="kf" role="group" aria-label="Key figures">
      {figs.map((f) => {
        const old = f.last ? staleBalanceNote(f.last.period, f.period) : null;
        return (
        <div key={f.id} className={"kf-tile" + (old ? " stale" : "")}>
          <span className="kf-lab">{f.label}</span>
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

/** The Charts section: the standard set, then a small chart per business KPI. */
export function NumbersCharts({
  lines,
  periods,
  grain,
  kpis,
  headline,
  onDrill,
  basis = null,
}: {
  lines: StatementLine[];
  periods: string[];
  grain: Grain;
  kpis: Metric[];
  /** The one revenue and EBITDA the tiles and the P&L read (SPEC §15.20) */
  headline?: Headline;
  onDrill: (range: { from: string; to: string }) => void;
  /** The columns' accounting basis: no growth across a basis break */
  basis?: BasisSetting | null;
}) {
  const defs = useMemo(() => chartSet(lines, periods, kpis, headline, basis), [lines, periods, kpis, headline, basis]);
  const headers = useMemo(() => periods.map(periodLabel), [periods]);
  if (!defs.length) return <p className="muted">No figures to chart in this range.</p>;
  const pick =
    grain === "M"
      ? undefined
      : (i: number) => {
          const r = monthsOf(periods[i] ?? "");
          if (r) onDrill(r);
        };
  const main = defs.filter((d) => d.kind !== "kpi");
  const small = defs.filter((d) => d.kind === "kpi");
  return (
    <>
      <div className="cg">
        {main.map((d) => (
          <ChartCard key={d.id} d={d} headers={headers} onPick={pick} />
        ))}
      </div>
      {small.length > 0 && (
        <>
          <h3 className="cg-h">Business KPIs</h3>
          <div className="cg small">
            {small.map((d) => (
              <ChartCard key={d.id} d={d} headers={headers} onPick={pick} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function latestOf(s: { values: (number | null)[] } | undefined, headers: string[]) {
  if (!s) return null;
  for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] !== null) return { v: s.values[i] as number, at: headers[i] ?? "", i };
  return null;
}

/**
 * A chart starts where its own figures start and ends where they end (a cash line reported from FY26 is not drawn
 * over three empty years), and needs three points to be worth drawing.
 */
function trimDef(d: ChartDef, headers: string[]): { d: ChartDef; headers: string[]; first: number } | null {
  const all = d.kind === "pair" ? [...d.top, ...d.bottom] : d.series;
  const has = (i: number) => all.some((s) => s.values[i] !== null && s.values[i] !== undefined);
  const first = startOf(headers.length, has);
  let last = headers.length - 1;
  while (last >= 0 && !has(last)) last--;
  if (first < 0) return null;
  // Current only: a chart whose figures stopped more than a period before the range ends shows an old picture.
  if (last < headers.length - 2) return null;
  const points = headers.map((_, i) => i).filter((i) => i >= first && has(i)).length;
  // Bars say something from two periods; a line needs three.
  const bars = d.kind === "pair" || (d.kind === "kpi" && (d.unit === "INR_CR" || d.unit === "NUM"));
  if (points < (bars ? 2 : 3)) return null;
  const cut = (s: { label: string; values: (number | null)[] }) => ({ ...s, values: s.values.slice(first, last + 1) });
  const nd: ChartDef = d.kind === "pair" ? { ...d, top: d.top.map(cut), bottom: d.bottom.map(cut) } : { ...d, series: d.series.map(cut) };
  return { d: nd, headers: headers.slice(first, last + 1), first };
}

function ChartCard({ d: full, headers: allHeaders, onPick: pickAll }: { d: ChartDef; headers: string[]; onPick?: (i: number) => void }) {
  const fmt = (u: MetricUnit) => (v: number | null) => fmtMetric(v, u);
  const t = trimDef(full, allHeaders);
  if (!t) return null;
  const { d, headers } = t;
  const onPick = pickAll ? (i: number) => pickAll(i + t.first) : undefined;
  if (d.kind === "pair") {
    const top: Series[] = d.top.map((s, k) => ({ ...s, colour: d.stacked ? colourAt(k) : PRIMARY }));
    const bottom: Series[] = d.bottom.map((s) => ({ ...s, colour: PERCENT }));
    const last = d.stacked ? null : latestOf(d.top[0], headers);
    // The chip's margin is the margin of the period its figure is for (never an earlier period's).
    const pctAt = last ? d.bottom[0]?.values[last.i] : null;
    const lastPct = pctAt !== null && pctAt !== undefined ? { v: pctAt } : null;
    return (
      <figure className="cg-card">
        <figcaption>
          <span className="cg-title">{d.title}</span>
          {last && (
            <span className="cg-latest">
              <strong>{fmtMetric(last.v, d.unit)}</strong>
              {lastPct && (
                <span className="muted">
                  {" "}
                  · {d.bottom[0]?.label} {fmtMetric(lastPct.v, "PCT")}
                </span>
              )}
              <span className="muted"> · {last.at}</span>
            </span>
          )}
          <span className="cg-unit">₹ Cr</span>
        </figcaption>
        {d.stacked && <SeriesLegend series={top} />}
        <PairChart
          title={d.title}
          headers={headers}
          top={{ series: top, type: d.stacked ? "stack" : "bar", fmt: fmt(d.unit) }}
          bottom={bottom.length ? { series: bottom, fmt: fmt("PCT"), axisFmt: axisFor("PCT") } : null}
          onPick={onPick}
        />
      </figure>
    );
  }
  const series: Series[] = d.series.map((s, k) => ({ ...s, colour: d.kind === "kpi" ? PRIMARY : colourAt(k) }));
  const bars = d.kind === "kpi" && (d.unit === "INR_CR" || d.unit === "NUM");
  const last = latestOf(d.series[0], headers);
  return (
    <figure className={"cg-card" + (d.kind === "kpi" ? " kpi" : "")}>
      <figcaption>
        <span className="cg-title">
          {d.kind === "lines" && d.series.length === 1 ? `${d.series[0]?.label ?? d.title}${d.id === "costs" ? ", % of revenue" : ""}` : d.title}
        </span>
        {d.kind === "kpi" && last && (
          <span className="cg-latest">
            <strong>{fmtMetric(last.v, d.unit)}</strong>
            <span className="muted"> · {last.at}</span>
          </span>
        )}
        {d.unit === "INR_CR" && <span className="cg-unit">₹ Cr</span>}
      </figcaption>
      <SeriesLegend series={series} />
      <SeriesChart
        title={d.title}
        headers={headers}
        series={series}
        type={bars ? "bar" : "line"}
        fmt={fmt(d.unit)}
        axisFmt={axisFor(d.unit)}
        height={d.kind === "kpi" ? 190 : 200}
        vw={d.kind === "kpi" ? 380 : 600}
        onPick={bars ? onPick : undefined}
      />
    </figure>
  );
}
