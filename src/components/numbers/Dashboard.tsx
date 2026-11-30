"use client";

import { useMemo, useState } from "react";
import { planDashboard, removeFromDashboard, type StatementsData } from "@/actions/figures";
import {
  bridgeSteps,
  change,
  defaultPlan,
  fmtMetric,
  growthTable,
  lastWith,
  latestMonth,
  metricUnit,
  metricValue,
  monthsOf,
  periodBefore,
  YEAR_BACK,
  type DashPlan,
  type GrowthRow,
  type Metric,
  type MetricUnit,
  type PlanChart,
} from "@/lib/domain/dashPlan";
import { periodLabel, periodMonths } from "@/lib/domain/misHistory";
import { figure, partsTree, periodsFor, type Grain, type StatementLine } from "@/lib/domain/statements";
import { Bridge, Donut, Sparkline, SPLIT_COLOURS, StackedBars, TrendChart } from "../charts/charts";
import { useStore } from "../store";

// Company numbers, phase 3 (SPEC §15.17): the dashboard on the Overview tab. The plan (from the model, checked by
// code) says what to show; every figure here is worked out by code from the lines, for the periods picked at the top.

const PREV_LABEL: Record<Grain, string> = { M: "MoM", Q: "QoQ", Y: "YoY" };
/** Charts draw money and counts as bars and percentages as a line. */
const chartUnit = (u: MetricUnit) => (u === "PCT" ? "PCT" : u === "INR_CR" ? "INR_CR" : "NUM");

function Change({ c, vs }: { c: { text: string; up: boolean } | null; vs: string }) {
  if (!c) return null;
  return (
    <span className={"nb-chg" + (c.up ? " up" : " down")}>
      {c.text} <span className="muted">{vs}</span>
    </span>
  );
}

function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button type="button" className="db-x" aria-label={`Remove ${label} from the dashboard`} title="Remove from the dashboard" onClick={onRemove}>
      <span aria-hidden="true">×</span>
    </button>
  );
}

export function Dashboard({
  companyId,
  lines,
  entity,
  periods,
  grain,
  stored,
  canPlan,
  openIssues,
  onIssues,
  onDrill,
  onChanged,
}: {
  openIssues: number;
  /** Open the Data issues tab */
  onIssues: () => void;
  companyId: string;
  lines: StatementLine[];
  entity: string;
  periods: string[];
  grain: Grain;
  stored: StatementsData["plan"];
  canPlan: boolean;
  /** Open the months of a quarter or year */
  onDrill: (range: { from: string; to: string }) => void;
  onChanged: () => void;
}) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  // The model's plan is for the consolidated lines; another entity gets the standard plan for its own lines.
  const own = entity === "" && stored ? stored : null;
  const plan: DashPlan = useMemo(() => own?.plan ?? defaultPlan(lines, periods), [own, lines, periods]);
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const kids = useMemo(() => partsTree(lines, periods), [lines, periods]);
  const headers = periods.map(periodLabel);
  const growth = useMemo(() => growthTable(lines, periodsFor("Q", lines), periodsFor("Y", lines)), [lines]);
  const fresh = useMemo(() => latestMonth(lines), [lines]);

  const planAgain = async () => {
    setBusy(true);
    const r = await planDashboard(companyId).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      toast(r && !r.ok ? r.error : "The plan could not be made. Check your connection and try again.");
      return;
    }
    toast(r.data.dropped ? `Dashboard planned. ${r.data.dropped} suggestions were left out: they named lines this company doesn't have.` : "Dashboard planned.");
    onChanged();
  };
  const remove = async (item: { what: "metric"; id: string } | { what: "chart"; index: number }) => {
    const r = await removeFromDashboard(companyId, item).catch(() => null);
    if (!r?.ok) {
      toast(r && !r.ok ? r.error : "Couldn't change the dashboard. Check your connection and try again.");
      return;
    }
    onChanged();
  };

  /** Whether a period's months have figures for these lines (so a click can open them). */
  const drillable = (p: string, ids: string[]) => {
    if (grain === "M" || !monthsOf(p)) return false;
    const ms = periodMonths(p);
    return ids.some((id) => ms.some((m) => byId.get(id)?.values[m] !== undefined));
  };
  const linesOf = (m: Metric) => [m.line, m.num, m.den].filter((x): x is string => !!x);

  return (
    <section className="db" aria-label="Dashboard">
      <div className="db-head">
        <p className="db-biz">
          {own?.plan.business ||
            (entity
              ? `The standard view for ${entity}: revenue, margins and profit.`
              : "The standard view: revenue, margins and profit. Plan the dashboard to show the metrics that matter for this business.")}
        </p>
        <div className="db-meta">
          {own && (
            <span className="muted">
              {own.model === "code" ? "Changed by the team" : "Planned by AI"} on {new Date(own.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              {own.stale && ". New lines have come in since"}
            </span>
          )}
          {entity === "" && canPlan && (
            <button type="button" className="btn sm" onClick={() => void planAgain()} disabled={busy}>
              {busy ? "Planning…" : own ? "Plan again" : "Plan the dashboard"}
            </button>
          )}
        </div>
      </div>
      <p className="db-status">
        {fresh && <span>Figures to {periodLabel(fresh)}</span>}
        {openIssues > 0 ? (
          <button type="button" className="linkbtn db-issues" onClick={onIssues}>
            {openIssues} open data {openIssues === 1 ? "issue" : "issues"}
          </button>
        ) : (
          <span className="muted">No open data issues</span>
        )}
      </p>

      <div className="nb-tiles" role="group" aria-label="Key metrics">
        {plan.metrics.map((m) => {
          const unit = metricUnit(m, byId);
          const at = (p: string | null) => (p ? metricValue(m, byId, p) : null);
          const p = lastWith(periods, at);
          const v = at(p);
          const prev = p ? periodBefore(p, 1) : null;
          const yoy = p ? periodBefore(p, YEAR_BACK[grain]) : null;
          return (
            <div key={m.id} className="nb-tile db-tile">
              <span className="lab" title={m.why || m.label}>
                {m.label}
              </span>
              <strong>{fmtMetric(v, unit)}</strong>
              <span className="nb-chgs">
                {grain !== "Y" && <Change c={change(v, at(prev), unit)} vs={PREV_LABEL[grain]} />}
                <Change c={change(v, at(yoy), unit)} vs="YoY" />
              </span>
              <span className="db-tile-foot">
                <span className="sub">{p ? periodLabel(p) : "No figure in this range"}</span>
                <Sparkline values={periods.slice(-8).map((q) => at(q))} />
              </span>
              {entity === "" && <RemoveButton label={m.label} onRemove={() => void remove({ what: "metric", id: m.id })} />}
            </div>
          );
        })}
      </div>

      <div className="nb-cards db-cards">
        {growth.length > 0 && <GrowthCard rows={growth} />}
        {plan.charts.map((c, i) => (
          <ChartCard
            key={`${c.type}-${c.metric ?? c.total ?? ""}-${i}`}
            c={c}
            plan={plan}
            byId={byId}
            kids={kids}
            lines={lines}
            periods={periods}
            headers={headers}
            drillable={drillable}
            linesOf={linesOf}
            onDrill={onDrill}
            onRemove={entity === "" ? () => void remove({ what: "chart", index: i }) : null}
          />
        ))}
      </div>
      <p className="hint">
        Figures for the periods picked at the top, worked out from the company&apos;s files. {grain !== "M" && "Click a bar to see its months. "}
        The tables are under P&amp;L, Balance sheet, Cash flow and Operating metrics.
      </p>
    </section>
  );
}

/** Screener-style compounded growth: revenue, EBITDA and PAT over TTM, 1, 3 and 5 years. */
function GrowthCard({ rows }: { rows: GrowthRow[] }) {
  const year = rows.find((r) => r.year)?.year ?? null;
  const cell = (v: number | null) => (
    <td className={"num" + (v === null ? "" : v >= 0 ? " db-up" : " db-down")}>{v === null ? "–" : `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(1)}%`}</td>
  );
  return (
    <figure className="nb-card db-card nb-split">
      <figcaption>
        <span className="nb-label">Compounded growth{year ? `, to ${periodLabel(year)}` : ""}</span>
      </figcaption>
      <div className="inv-scroll">
        <table className="nb-table db-growth">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Line</span>
              </th>
              <th scope="col" className="num">
                TTM
              </th>
              <th scope="col" className="num">
                1 year
              </th>
              <th scope="col" className="num">
                3 years
              </th>
              <th scope="col" className="num">
                5 years
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {cell(r.ttm)}
                {cell(r.y1)}
                {cell(r.y3)}
                {cell(r.y5)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="db-why">Growth a year, compounded, to the latest full year. TTM is the last four quarters against the four before. None where a loss is involved.</p>
    </figure>
  );
}

function Legend({ items }: { items: { label: string; colour: string }[] }) {
  return (
    <p className="nb-legend">
      {items.map((it) => (
        <span key={it.label} className="db-key">
          <span className="sw" style={{ background: it.colour }} aria-hidden="true" />
          {it.label}
        </span>
      ))}
    </p>
  );
}

function ChartCard({
  c,
  plan,
  byId,
  kids,
  lines,
  periods,
  headers,
  drillable,
  linesOf,
  onDrill,
  onRemove,
}: {
  c: PlanChart;
  plan: DashPlan;
  byId: ReadonlyMap<string, StatementLine>;
  kids: ReadonlyMap<string, string[]>;
  lines: StatementLine[];
  periods: string[];
  headers: string[];
  drillable: (p: string, ids: string[]) => boolean;
  linesOf: (m: Metric) => string[];
  onDrill: (range: { from: string; to: string }) => void;
  onRemove: (() => void) | null;
}) {
  const [parts, setParts] = useState(false);
  const fmtCr = (v: number | null) => fmtMetric(v, "INR_CR");

  if (c.type === "TREND") {
    const m = plan.metrics.find((x) => x.id === c.metric);
    if (!m) return null;
    const unit = metricUnit(m, byId);
    const values = periods.map((p) => metricValue(m, byId, p));
    // Nothing to see (all zero or blank in this range): the tile still shows the figure.
    if (values.every((v) => v === null || v === 0)) return null;
    const last = lastWith(periods, (p) => metricValue(m, byId, p));
    const partIds = m.as === "VALUE" && m.line ? (kids.get(m.line) ?? []).filter((id) => byId.has(id)) : [];
    const ids = linesOf(m);
    const canDrill = periods.some((p) => drillable(p, ids));
    const partLines = partIds.map((id) => byId.get(id)).filter((l): l is StatementLine => !!l);
    return (
      <figure className="nb-card db-card">
        <figcaption>
          <span className="nb-label">{c.title}</span>
          <strong className="nb-latest">{fmtMetric(last ? metricValue(m, byId, last) : null, unit)}</strong>
          {last && <span className="muted">{periodLabel(last)}</span>}
          {partLines.length >= 2 && (
            <button type="button" className="linkbtn db-parts" aria-pressed={parts} onClick={() => setParts(!parts)}>
              {parts ? "Show total" : "Show parts"}
            </button>
          )}
          {onRemove && <RemoveButton label={c.title} onRemove={onRemove} />}
        </figcaption>
        {parts && partLines.length >= 2 ? (
          <>
            <StackedBars label={c.title} headers={headers} unit={partLines[0]?.unit ?? "INR_CR"} parts={partLines.map((l) => ({ label: l.label, values: periods.map((p) => figure(l, p)?.value ?? null) }))} />
            <Legend items={partLines.map((l, k) => ({ label: l.label, colour: SPLIT_COLOURS[k % SPLIT_COLOURS.length] ?? "" }))} />
          </>
        ) : (
          <TrendChart
            label={c.title}
            headers={headers}
            values={values}
            unit={chartUnit(unit)}
            fmt={(v) => fmtMetric(v, unit)}
            onPick={
              canDrill && unit !== "PCT"
                ? (i) => {
                    const p = periods[i] ?? "";
                    const r = drillable(p, ids) ? monthsOf(p) : null;
                    if (r) onDrill(r);
                  }
                : undefined
            }
          />
        )}
        {c.why && <p className="db-why">{c.why}</p>}
      </figure>
    );
  }

  if (c.type === "MIX") {
    const total = byId.get(c.total ?? "");
    const partLines = c.parts.map((id) => byId.get(id)).filter((l): l is StatementLine => !!l);
    if (!total || partLines.length < 2) return null;
    const last = lastWith(periods, (p) => (partLines.some((l) => figure(l, p)) ? 1 : null));
    const latest = partLines.map((l) => ({ label: l.label, value: last ? (figure(l, last)?.value ?? null) : null }));
    const sum = latest.reduce((s, x) => s + Math.max(x.value ?? 0, 0), 0);
    return (
      <figure className="nb-card db-card nb-split">
        <figcaption>
          <span className="nb-label">{c.title}</span>
          {last && <span className="muted">Shares in {periodLabel(last)}</span>}
          {onRemove && <RemoveButton label={c.title} onRemove={onRemove} />}
        </figcaption>
        <div className="nb-split-grid">
          <div>
            <StackedBars label={c.title} headers={headers} unit={total.unit} parts={partLines.map((l) => ({ label: l.label, values: periods.map((p) => figure(l, p)?.value ?? null) }))} />
          </div>
          <div className="nb-split-body">
            <Donut label={`${c.title}, ${last ? periodLabel(last) : ""}`} parts={latest} />
            <table className="nb-legend-table">
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col" className="num">
                    {last ? periodLabel(last) : ""}
                  </th>
                  <th scope="col" className="num">
                    Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {latest.map((x, k) => (
                  <tr key={x.label}>
                    <th scope="row">
                      <span className="sw" style={{ background: SPLIT_COLOURS[k % SPLIT_COLOURS.length] }} aria-hidden="true" /> {x.label}
                    </th>
                    <td className="num">{total.unit === "INR_CR" ? fmtCr(x.value) : fmtMetric(x.value, total.unit)}</td>
                    <td className="num">{sum && x.value !== null && x.value > 0 ? `${((x.value / sum) * 100).toFixed(1)}%` : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {c.why && <p className="db-why">{c.why}</p>}
      </figure>
    );
  }

  // BRIDGE: the latest period in range that has revenue and PAT.
  const p = lastWith(periods, (q) => (bridgeSteps(lines, q) ? 1 : null));
  const steps = p ? bridgeSteps(lines, p) : null;
  if (!p || !steps) return null;
  return (
    <figure className="nb-card db-card nb-split">
      <figcaption>
        <span className="nb-label">{c.title}</span>
        <span className="muted">{periodLabel(p)}, ₹ Cr</span>
        {onRemove && <RemoveButton label={c.title} onRemove={onRemove} />}
      </figcaption>
      <Bridge label={`${c.title}, ${periodLabel(p)}`} steps={steps} fmt={(v) => fmtCr(v)} />
      {c.why && <p className="db-why">{c.why}</p>}
    </figure>
  );
}
