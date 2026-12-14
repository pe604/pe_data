"use client";

// Compare and the metric list (SPEC §15.18, 2026-12-04): pick up to five metrics (and ratios of two) and see them over
// the periods on view, on one axis: as they are when their units match, indexed to 100 at the first common period when
// they differ. Below, every line as a metric: what it is, its unit, flow / balance / ratio, and what it is part of.
import { useMemo, useState } from "react";
import type { Headline } from "@/lib/domain/headline";
import type { LinkItem } from "@/lib/domain/lineLinks";
import { compareBuild, comparePickKey, compareSeries, metricCatalog, METRIC_WHATS, type ComparePick, type Metric } from "@/lib/domain/metrics";
import { periodLabel } from "@/lib/domain/misHistory";
import { figure, type StatementLine } from "@/lib/domain/statements";
import { SPLIT_COLOURS } from "../charts/charts";
import { SeriesChart, SeriesLegend } from "../charts/series";
import { titleWith, useNames } from "./names";

const MAX = 5;

type Chosen = ComparePick;
const pickKey = comparePickKey;

/** A figure in its own unit: ₹ Cr to 2 decimals, % to 1, ₹ per unit grouped, times to 2, counts grouped. */
function fmtIn(v: number | null, unit: string): string {
  if (v === null || !Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  const neg = v < 0;
  let s: string;
  if (unit === "PCT") s = `${a.toFixed(1)}%`;
  else if (unit === "TIMES") s = `${a.toFixed(2)}x`;
  else if (unit === "INR") s = `₹${a.toLocaleString("en-IN", { maximumFractionDigits: a >= 100 ? 0 : 2 })}`;
  else if (unit === "INDEX") s = a.toFixed(0);
  else s = a.toLocaleString("en-IN", { minimumFractionDigits: unit === "INR_CR" ? 2 : 0, maximumFractionDigits: unit === "INR_CR" ? 2 : a >= 100 ? 0 : 2 });
  return neg ? `(${s})` : s;
}

export function Compare({ lines: given, links, periods, headline }: { lines: StatementLine[]; links: readonly LinkItem[]; periods: string[]; headline?: Headline }) {
  // The one revenue and EBITDA the tiles and the P&L read are on the list too (SPEC §15.20).
  const lines = useMemo(() => [...[headline?.revenue, headline?.ebitda].filter((l): l is StatementLine => !!l && !given.some((g) => g.id === l.id)), ...given], [given, headline]);
  const catalog = useMemo(() => metricCatalog(lines, links), [lines, links]);
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const usable = useMemo(() => catalog.filter((m) => periods.some((p) => { const l = byId.get(m.id); return !!l && figure(l, p) !== null; })), [catalog, byId, periods]);
  // A first view: revenue, EBITDA and marketing when the company has them (the question the team asks most).
  const first = useMemo<Chosen[]>(() => {
    const out: Chosen[] = [];
    for (const w of ["Revenue", "EBITDA", "Marketing"] as const) {
      const hid = w === "Revenue" ? headline?.revenue?.id : w === "EBITDA" ? headline?.ebitda?.id : undefined;
      if (hid && byId.has(hid)) {
        out.push({ kind: "line", id: hid });
        continue;
      }
      const m = usable.find((x) => x.what === w && byId.get(x.id)?.std) ?? usable.find((x) => x.what === w);
      if (m) out.push({ kind: "line", id: m.id });
    }
    return out;
  }, [usable, byId, headline]);
  const [picked, setPicked] = useState<Chosen[] | null>(null);
  const chosen = (picked ?? first).filter((p) => (p.kind === "line" ? byId.has(p.id) : byId.has(p.num) && byId.has(p.den)));
  const [q, setQ] = useState("");
  const [num, setNum] = useState("");
  const [den, setDen] = useState("");
  const [asTable, setAsTable] = useState(false);

  const add = (p: Chosen) => {
    if (chosen.length >= MAX || chosen.some((c) => pickKey(c) === pickKey(p))) return;
    setPicked([...chosen, p]);
  };
  const remove = (k: string) => setPicked(chosen.filter((c) => pickKey(c) !== k));

  const headers = periods.map(periodLabel);
  // The same figures as the connector's compare_metrics tool (SPEC §18.2): one function builds both.
  // Short labels (SPEC §15.20): the chips, chart, legend and figures; a ratio names its two lines as shown.
  const names = useNames();
  const metricNames = useMemo(() => names.many(catalog.map((m) => ({ key: m.id, label: m.label, line: m.id }))), [names, catalog]);
  const nm = (id: string, label: string) => metricNames.get(id)?.shown ?? names.one(label, id).shown;
  const built = compareBuild(chosen, byId, periods).map((b, i) => {
    const p = chosen[i];
    if (!p || pickKey(p) !== b.key) return b;
    if (p.kind === "line") return { ...b, label: nm(p.id, b.label) };
    let label = b.label;
    for (const id of [p.num, p.den]) {
      const l = byId.get(id);
      const full = l?.label.replace(/\s*\(.*\)\s*$/, "") ?? "";
      if (!l || !full) continue;
      const short = nm(id, l.label).replace(/\s*\(.*\)\s*$/, "");
      label = label.replace(full, short).replace(full.toLowerCase(), short === short.toUpperCase() ? short : short.toLowerCase());
    }
    return { ...b, label };
  });
  const cmp = compareSeries(built.map((b) => ({ label: b.label, unitKey: b.unitKey, values: b.values })));
  const series = cmp.series.map((s, i) => ({ label: s.label, values: s.values, colour: SPLIT_COLOURS[i % SPLIT_COLOURS.length] ?? "var(--green)" }));
  const unit = cmp.indexed ? "INDEX" : (built[0]?.unit ?? "INR_CR");
  const fmt = (v: number | null) => fmtIn(v, unit);
  const filtered = q.trim() ? usable.filter((m) => `${m.label} ${nm(m.id, m.label)} ${m.section} ${m.what}`.toLowerCase().includes(q.trim().toLowerCase())) : usable;
  const groups = METRIC_WHATS.map((w) => ({ w, items: filtered.filter((m) => m.what === w) })).filter((g) => g.items.length);
  const full = chosen.length >= MAX;

  if (!usable.length) return <p className="muted">No figures in this range to compare.</p>;
  return (
    <div className="cmp">
      <div className="cmp-pick">
        <div className="cmp-row">
          <label className="cmp-field">
            <span className="cmp-lbl">Find a metric</span>
            <input className="inp sm" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Revenue, marketing, orders…" />
          </label>
          <label className="cmp-field">
            <span className="cmp-lbl">Add a metric</span>
            <select
              className="sel sm"
              value=""
              disabled={full}
              onChange={(e) => {
                if (e.target.value) add({ kind: "line", id: e.target.value });
              }}
            >
              <option value="">{full ? `Up to ${MAX} at a time` : `Chosen one (${filtered.length})`}</option>
              {groups.map((g) => (
                <optgroup key={g.w} label={g.w}>
                  {g.items.map((m) => (
                    <option key={m.id} value={m.id} disabled={chosen.some((c) => c.kind === "line" && c.id === m.id)}>
                      {nm(m.id, m.label)}
                      {m.unit === "NUM" ? ` (${m.unitText})` : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <fieldset className="cmp-row cmp-ratio">
          <legend className="cmp-lbl">Add a ratio</legend>
          <select className="sel sm" aria-label="Ratio: the top line" value={num} onChange={(e) => setNum(e.target.value)}>
            <option value="">This…</option>
            {usable.filter((m) => m.unit !== "PCT").map((m) => (
              <option key={m.id} value={m.id}>
                {nm(m.id, m.label)}
              </option>
            ))}
          </select>
          <span className="muted">as a share of</span>
          <select className="sel sm" aria-label="Ratio: the bottom line" value={den} onChange={(e) => setDen(e.target.value)}>
            <option value="">…that</option>
            {usable.filter((m) => m.unit !== "PCT" && m.id !== num).map((m) => (
              <option key={m.id} value={m.id}>
                {nm(m.id, m.label)}
              </option>
            ))}
          </select>
          <button
            className="btn sm"
            type="button"
            disabled={!num || !den || num === den || full}
            onClick={() => {
              add({ kind: "ratio", num, den });
              setNum("");
              setDen("");
            }}
          >
            Add
          </button>
        </fieldset>
        {chosen.length > 0 && (
          <ul className="chips cmp-chips" aria-label="Metrics compared">
            {built.map((b, i) => (
              <li key={b.key} className="chip">
                <span className="cmp-swatch" aria-hidden="true" style={{ background: SPLIT_COLOURS[i % SPLIT_COLOURS.length] }} />
                {b.label}
                <button type="button" aria-label={`Remove ${b.label}`} onClick={() => remove(b.key)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {built.length === 0 ? (
        <p className="muted">Chosen a metric to see it over time.</p>
      ) : (
        <>
          {cmp.indexed && (
            <p className="np-h-sub cmp-note">
              {cmp.base !== null
                ? `Indexed to 100 at ${headers[cmp.base] ?? "the first period"} because the units differ.`
                : "Indexed to 100 at each one's first figure because the units differ and no period has all of them."}
            </p>
          )}
          <div className="cmp-tools">
            <button className="linkbtn" type="button" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
              {asTable ? "Show the chart" : "Show the figures"}
            </button>
          </div>
          {asTable ? (
            <div className="np-scroll">
              <table className="np-table">
                <thead>
                  <tr>
                    <th scope="col" className="np-label">
                      Metric
                    </th>
                    {headers.map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {built.map((b) => (
                    <tr key={b.key}>
                      <th scope="row" className="np-label">
                        {b.label}
                      </th>
                      {b.values.map((v, i) => (
                        <td key={i}>{fmtIn(v, b.unit)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <SeriesChart title={`Compare: ${built.map((b) => b.label).join(", ")}`} headers={headers} series={series} type="line" fmt={fmt} axisFmt={(v) => fmtIn(v, unit)} height={240} />
              {series.length >= 2 && <SeriesLegend series={series} />}
            </>
          )}
        </>
      )}

      <MetricList metrics={catalog} />
    </div>
  );
}

/** Every line as a metric (the layer on top of the business map), searchable. */
function MetricList({ metrics }: { metrics: Metric[] }) {
  const [q, setQ] = useState("");
  const names = useNames();
  const listNames = useMemo(() => names.many(metrics.map((m) => ({ key: m.id, label: m.label, line: m.id }))), [names, metrics]);
  const shown = q.trim() ? metrics.filter((m) => `${m.label} ${listNames.get(m.id)?.shown ?? ""} ${m.what} ${m.parent ?? ""} ${m.section}`.toLowerCase().includes(q.trim().toLowerCase())) : metrics;
  return (
    <details className="cmp-list">
      <summary>All metrics ({metrics.length})</summary>
      <input className="inp sm cmp-list-find" type="search" aria-label="Find in the metric list" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a metric" />
      <div className="np-scroll">
        <table className="np-table cmp-table">
          <thead>
            <tr>
              <th scope="col" className="np-label">
                Metric
              </th>
              <th scope="col">What it is</th>
              <th scope="col">Unit</th>
              <th scope="col">Type</th>
              <th scope="col">Part of</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id}>
                <th scope="row" className="np-label" title={titleWith(null, listNames.get(m.id))}>
                  {listNames.get(m.id)?.shown ?? m.label}
                </th>
                <td>{m.what}</td>
                <td>{m.unitText}</td>
                <td>{m.type}</td>
                <td>{m.parent ? names.one(m.parent).shown : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
