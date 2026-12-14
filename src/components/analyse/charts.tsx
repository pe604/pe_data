"use client";

// Analyse charts (2026-12-11): ECharts options for each view, ported from the handoff prototype (reference/app.js
// v* functions). The numbers and headlines come from lib/domain/analyse.ts; here only the drawing. Colours are the
// dashboard tokens: green for money earned and the latest period, grey for cost, coral for loss, gold for the
// highlighted band and trailing four quarters, blue for a second panel.

import { useRef } from "react";
import {
  alluvialView,
  areaView,
  cohortView,
  COHORT_KEY,
  bridgeView,
  bumpView,
  categoryView,
  chmapView,
  dumbView,
  eatView,
  fCr,
  fPct,
  fSign,
  fU,
  fUnit,
  FY_MONTHS,
  growthView,
  leakView,
  model,
  movedView,
  pathView,
  planView,
  pts2,
  seasonView,
  slopeView,
  twinView,
  unitView,
  type AnalyseCo,
  type ChartKey,
  type CohortAxis,
  type CohortMode,
  type MovedBasis,
} from "@/lib/domain/analyse";
import { mixOver, reducedMotion, useEChart, type Tokens } from "../charts/echarts";

type Opt = Record<string, unknown>;
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
const anim = () => (reducedMotion() ? { animation: false } : { animationDuration: 450 });
const tip = (t: Tokens) => ({ backgroundColor: t.surface, borderColor: t.rule, textStyle: { color: t.ink, fontFamily: t.sans, fontSize: 13 }, extraCssText: "max-width:320px;white-space:normal;border-radius:8px" });
const axisX = (t: Tokens, q: string[], nar: boolean) => ({
  type: "category",
  data: nar ? q.map((s) => s.replace(" FY", "\n")) : q,
  axisLabel: { color: t.muted, fontSize: 11, interval: q.length > (nar ? 6 : 14) ? Math.ceil(q.length / (nar ? 5 : 12)) - 1 : 0 },
  axisLine: { lineStyle: { color: t.rule } },
  axisTick: { show: false },
});
const axisY = (t: Tokens, f?: string | ((v: number) => string)) => ({ type: "value", axisLabel: { color: t.muted, fontSize: 11, formatter: f }, splitLine: { lineStyle: { color: t.rule } } });
const base = (t: Tokens): Opt => ({ ...anim(), textStyle: { fontFamily: t.sans } });

/** One chart: `build` gets the tokens and the width and returns the option; `height` may depend on the width. */
export function Chart({ build, deps, height, label }: { build: (t: Tokens, nar: boolean) => Opt | null; deps: readonly unknown[]; height: number | ((nar: boolean) => number); label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEChart(ref, (t, w) => build(t, w < 560), deps);
  const h = typeof height === "function" ? height(false) : height;
  return <div ref={ref} className="an-chart" role="img" aria-label={label} style={{ height: h }} />;
}

// ─── The story's charts ────────────────────────────────────────────────────────────────────────────────────────

function pathOpt(co: AnalyseCo, pi: 0 | 1, t: Tokens, nar: boolean): Opt {
  const { o, sea, tx, ty, f0, l } = pathView(co, pi);
  const q = co.quarters;
  const mx = (c: string, a: number) => mixOver(c, t.surface, a);
  const fyv = (v: number, u: string) => (u === "pct" ? (v < 0 ? "−" : "") + Math.abs(v).toFixed(Math.abs(v) < 2 ? 2 : 1) + "%" : fU(v, u));
  const sg = (v: number) => (v < 0 ? "−" : "");
  const fx = (v: number) => (o.xu === "cr" ? sg(v) + "₹" + Math.abs(v).toLocaleString("en-IN") : o.xu === "pct" ? sg(v) + Math.abs(v) + "%" : Math.abs(v) >= 1000 ? sg(v) + (Math.abs(v) / 1000).toLocaleString("en-IN") + "k" : sg(v) + Math.abs(v));
  const yr = Math.max(...o.y.filter((v): v is number => v != null).map(Math.abs));
  const yd = yr < 2 ? 2 : yr < 15 ? 1 : 0;
  const fy = (v: number) => (o.yu === "pct" ? sg(v) + Math.abs(v).toFixed(yd).replace(/\.0+$/, "") + "%" : o.yu === o.xu ? fx(v) : fU(v, o.yu));
  const lab = (i: number, arr: (number | null)[], u: string, top: boolean) => ({
    show: !nar || i === l || i === f0,
    position: top ? "top" : (arr[i] ?? 0) >= 0 ? "top" : "bottom",
    color: i === l ? t.ink : t.muted,
    fontSize: 11,
    fontWeight: i === l ? 700 : 400,
    formatter: () => {
      const v = arr[i] ?? 0;
      const m = v < 0 ? "−" : "";
      return u === "cr" ? m + "₹" + Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0) : u === "pct" ? m + Math.abs(v).toFixed(Math.abs(v) < 2 ? 1 : 0) + "%" : fU(v, u);
    },
  });
  const lastC = (i: number, c: string) => (i === l ? c : mx(c, 0.55));
  const ttm = (arr: (number | null)[] | null, gi: number) =>
    sea && arr
      ? [
          {
            name: "Trailing 4 quarters",
            type: "line",
            xAxisIndex: gi,
            yAxisIndex: gi,
            data: arr.map((v) => (v == null ? null : +v.toFixed(2))),
            connectNulls: false,
            symbol: "circle",
            symbolSize: 6,
            z: 5,
            lineStyle: { color: t.gold, width: 2.5 },
            itemStyle: { color: t.gold, borderColor: t.surface, borderWidth: 1.5 },
            tooltip: { valueFormatter: (v: number | null) => (v == null ? "–" : gi === 0 ? fU(v, o.xu) : fyv(v, o.yu)) },
          },
        ]
      : [];
  return {
    ...base(t),
    legend: sea ? { top: 0, right: 0, itemWidth: 14, itemHeight: 3, textStyle: { color: t.muted, fontSize: 12 }, data: ["Trailing 4 quarters"] } : undefined,
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: { trigger: "axis", ...tip(t) },
    grid: [
      { left: 66, right: 14, top: 30, height: "34%" },
      { left: 66, right: 14, top: "58%", bottom: 30 },
    ],
    xAxis: [0, 1].map((gi) => ({ type: "category", gridIndex: gi, data: q, axisLabel: { show: gi === 1, color: t.muted, interval: nar ? 1 : 0, fontSize: 11 }, axisLine: { onZero: false, lineStyle: { color: t.rule } }, axisTick: { show: false } })),
    yAxis: [
      { gridIndex: 0, type: "value", name: o.xn + (o.xu === "cr" ? ", ₹ Cr" : ""), nameTextStyle: { color: t.muted, align: "left", padding: [0, 0, 0, -56] }, axisLabel: { color: t.muted, formatter: fx }, splitLine: { lineStyle: { color: t.rule } } },
      {
        gridIndex: 1,
        type: "value",
        name: o.yn,
        nameTextStyle: { color: t.muted, align: "left", padding: [0, 0, 0, -56] },
        // below a negative bar, room for its label above the quarter names
        min: (e: { min: number; max: number }) => (e.min < 0 ? e.min - Math.max(e.max - e.min, Math.abs(e.min)) * 0.22 : Math.min(0, e.min)),
        axisLabel: { color: t.muted, formatter: fy, showMinLabel: false },
        splitLine: { lineStyle: { color: t.rule } },
      },
    ],
    series: [
      {
        name: o.xn,
        type: "bar",
        xAxisIndex: 0,
        yAxisIndex: 0,
        tooltip: { valueFormatter: (v: number) => fU(v, o.xu) },
        barWidth: nar ? 12 : "46%",
        data: o.x.map((v, i) => ({ value: v, itemStyle: { color: lastC(i, t.green), borderRadius: [3, 3, 0, 0] }, label: v == null ? undefined : lab(i, o.x, o.xu, true) })),
      },
      ...ttm(tx, 0),
      {
        name: o.yn,
        type: "bar",
        xAxisIndex: 1,
        yAxisIndex: 1,
        tooltip: { valueFormatter: (v: number | null) => (v == null ? "–" : fyv(v, o.yu)) },
        barWidth: nar ? 12 : "46%",
        data: o.y.map((v, i) => ({
          value: v == null ? null : +v.toFixed(2),
          itemStyle: { color: pi === 0 ? lastC(i, (v ?? 0) >= 0 ? t.green : t.coral) : lastC(i, t.blue), borderRadius: (v ?? 0) >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
          label: v == null ? undefined : lab(i, o.y, o.yu, false),
        })),
        markLine: pi === 0 ? { silent: true, symbol: "none", data: [{ yAxis: 0 }], lineStyle: { color: t.muted, type: "solid", width: 1 }, label: { show: true, color: t.muted, formatter: "break-even", position: "insideStartBottom" } } : undefined,
      },
      ...ttm(ty, 1),
    ],
  };
}

function slopeOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { lines, i0 } = slopeView(co);
  const q = co.quarters;
  const n = q.length;
  // the axis leaves room for each side's labels: L px of label on a plot about P px wide
  const P = nar ? 230 : 480;
  const L = nar ? 62 : 170;
  const a = Math.max(0, ...lines.map((l) => l.d));
  const b = Math.max(0, ...lines.map((l) => -l.d));
  const La = a > 0 ? L : 0;
  const Lb = b > 0 ? L : 0;
  const U = Math.max(a + b, 0.1) / (1 - (La + Lb) / P);
  return {
    ...base(t),
    grid: { left: nar ? 110 : 190, right: 10, top: 6, bottom: 6 },
    tooltip: {
      trigger: "item",
      ...tip(t),
      formatter: (p: { dataIndex: number }) => {
        const l = lines[p.dataIndex];
        return l ? `<b>${esc(l.name)}</b><br>${q[i0]}: ${fPct(l.a)} of revenue<br>${q[n - 1]}: ${fPct(l.b)}<br>Change: ${pts2(l.d)}` : "";
      },
    },
    xAxis: { type: "value", min: -(b + (Lb * U) / P), max: a + (La * U) / P, show: false },
    yAxis: { type: "category", inverse: true, data: lines.map((l) => l.name), axisLabel: { color: t.ink, fontSize: nar ? 11 : 13, width: nar ? 104 : 180, overflow: "truncate" }, axisLine: { show: false }, axisTick: { show: false } },
    series: [
      {
        type: "bar",
        barWidth: 16,
        data: lines.map((l) => ({ value: +l.d.toFixed(1), itemStyle: { color: l.d >= 0 ? t.coral : t.green, borderRadius: l.d >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3] }, label: { position: l.d >= 0 ? "right" : "left" } })),
        label: {
          show: true,
          color: t.ink2,
          fontSize: 11.5,
          formatter: (p: { dataIndex: number }) => {
            const l = lines[p.dataIndex];
            return !l ? "" : nar ? pts2(l.d) : `${pts2(l.d)}  (${l.a.toFixed(1)}% → ${l.b.toFixed(1)}%)`;
          },
        },
        markLine: { silent: true, symbol: "none", data: [{ xAxis: 0 }], lineStyle: { color: t.muted, type: "solid", width: 1 }, label: { show: false } },
      },
    ],
  };
}

function dumbOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { rows, i0 } = dumbView(co);
  const q = co.quarters;
  const n = q.length;
  return {
    ...base(t),
    grid: { left: nar ? 96 : 190, right: 40, top: 30, bottom: 28 },
    legend: { top: 0, right: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: t.muted, fontSize: 12 }, data: [q[i0], q[n - 1]] },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, ...tip(t), valueFormatter: (v: number) => fPct(+v) },
    yAxis: { type: "category", inverse: true, data: rows.map((r) => r.name), axisLabel: { color: t.ink, fontSize: nar ? 11 : 13, width: nar ? 90 : 180, overflow: "truncate" }, axisLine: { show: false }, axisTick: { show: false } },
    xAxis: (() => {
      const all = rows.flatMap((r) => [r.a, r.b]);
      const lo = Math.min(...all);
      const hi = Math.max(...all);
      const pad = Math.max(1, (hi - lo) * (nar ? 0.4 : 0.18));
      return { type: "value", min: Math.floor(lo - pad), max: Math.ceil(hi + pad), axisLabel: { color: t.muted, formatter: (v: number) => (v < 0 ? "−" : "") + Math.abs(v) + "%", hideOverlap: true }, splitLine: { lineStyle: { color: t.rule } } };
    })(),
    series: [
      {
        type: "custom",
        silent: true,
        renderItem: (p: { dataIndex: number }, api: { value: (i: number) => number; coord: (v: number[]) => number[] }) => {
          const a = api.coord([api.value(0), p.dataIndex]);
          const b = api.coord([api.value(1), p.dataIndex]);
          return { type: "line", shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, style: { stroke: api.value(1) >= api.value(0) ? t.green : t.coral, lineWidth: 4, opacity: 0.55 } };
        },
        data: rows.map((r) => [r.a, r.b]),
        encode: { x: [0, 1] },
      },
      { name: q[i0], type: "scatter", symbolSize: 13, itemStyle: { color: t.grey }, data: rows.map((r) => +r.a.toFixed(1)), label: { show: true, position: "left", color: t.muted, fontSize: 11, formatter: (p: { value: number }) => (p.value < 0 ? "−" : "") + Math.abs(p.value) + "%" } },
      { name: q[n - 1], type: "scatter", symbolSize: 15, itemStyle: { color: t.green }, data: rows.map((r) => +r.b.toFixed(1)), label: { show: true, position: "right", color: t.ink, fontSize: 11.5, fontWeight: 600, formatter: (p: { value: number }) => (p.value < 0 ? "−" : "") + Math.abs(p.value) + "%" } },
    ],
  };
}

/** A 100% stacked area: the mix (area) or the monthly categories (category) */
function stackOpt(t: Tokens, nar: boolean, q: string[], sh: { name: string; v: number[] }[], mv: string): Opt {
  const ramp = [t.green, mixOver(t.green, t.surface, 0.75), mixOver(t.green, t.surface, 0.58), mixOver(t.green, t.surface, 0.45), mixOver(t.green, t.surface, 0.35), t.s3];
  const last = q.length - 1;
  const name = (s: string) => (nar ? (s.split(" ")[0] ?? s).replace(/,$/, "") : s.replace(/\s*\([^)]*\)$/, ""));
  const text = (s: { name: string; v: number[] }) => `${name(s.name)} ${(s.v[last] ?? 0).toFixed(1)}%`;
  // each band's middle at the last period, then spaced at least one label apart (in % of the plot's height)
  const gap = nar ? 5 : 4.6;
  let base0 = 0;
  const marks = sh.map((s) => {
    const v = s.v[last] ?? 0;
    const y = base0 + v / 2;
    base0 += v;
    return { s, y };
  });
  // up from the bottom, then down from the top so the last label stays inside the plot
  marks.forEach((m, k) => {
    const prev = marks[k - 1];
    if (prev) m.y = Math.max(m.y, prev.y + gap);
  });
  for (let k = marks.length - 1; k >= 0; k--) {
    const m = marks[k];
    const next = marks[k + 1];
    if (m) m.y = Math.min(m.y, next ? next.y - gap : 100 - gap / 2);
  }
  const right = Math.min(nar ? 110 : 230, Math.max(nar ? 64 : 90, Math.max(...sh.map((s) => text(s).length)) * (nar ? 5.8 : 6.6) + 14));
  return {
    ...base(t),
    grid: { left: 40, right, top: 10, bottom: 34 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number) => fPct(+v) },
    xAxis: { ...axisX(t, q, nar), boundaryGap: false },
    yAxis: { ...axisY(t, "{value}%"), max: 100 },
    series: [
      ...sh.map((s, k) => ({
        name: s.name,
        type: "line",
        stack: "m",
        areaStyle: { color: s.name === mv ? t.gold : ramp[k % 6], opacity: s.name === mv ? 0.9 : 0.85 },
        lineStyle: { width: 1, color: t.surface },
        symbol: "none",
        data: s.v.map((x) => +x.toFixed(1)),
      })),
      {
        type: "scatter",
        silent: true,
        tooltip: { show: false },
        symbolSize: 0,
        clip: false,
        data: marks.map((m) => ({
          value: [last, m.y],
          label: { show: true, position: "right", distance: 6, color: m.s.name === mv ? t.ink : t.muted, fontSize: nar ? 10.5 : 11.5, fontWeight: m.s.name === mv ? 700 : 400, formatter: text(m.s) },
        })),
      },
    ],
  };
}

function bumpOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { ranks, rise, fall, quarters: q } = bumpView(co);
  const col = (x: string) => (x === rise ? t.green : x === fall ? t.coral : mixOver(t.grey, t.surface, 0.35));
  return {
    ...base(t),
    grid: { left: 30, right: nar ? 90 : 130, top: 14, bottom: 34 },
    tooltip: { trigger: "item", ...tip(t), formatter: (p: { seriesName: string; value: number; dataIndex: number }) => `<b>${esc(p.seriesName)}</b><br>#${p.value} in ${q[p.dataIndex]}` },
    xAxis: { ...axisX(t, q, nar), boundaryGap: false },
    yAxis: { type: "value", inverse: true, min: 1, max: ranks.length, interval: 1, axisLabel: { color: t.muted, formatter: "#{value}" }, splitLine: { show: false } },
    series: ranks.map((r) => ({
      name: r.name,
      type: "line",
      data: r.r,
      symbolSize: 8,
      lineStyle: { width: r.name === rise || r.name === fall ? 3 : 2, color: col(r.name) },
      itemStyle: { color: col(r.name) },
      endLabel: { show: true, color: r.name === rise || r.name === fall ? t.ink : t.muted, fontSize: 11.5, formatter: () => r.name },
      labelLayout: { moveOverlap: "shiftY" },
    })),
  };
}

function seasonOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { years, fys } = seasonView(co);
  const L = fys.length;
  const peak = co.monthly?.peak ?? [];
  const col = (k: number) => (k === L - 1 ? t.green : k === L - 2 ? mixOver(t.grey, t.surface, 0.75) : mixOver(t.grey, t.surface, 0.4));
  return {
    ...base(t),
    grid: { left: 52, right: nar ? 54 : 70, top: 22, bottom: 34 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number | null) => (v == null ? "–" : fCr(+v)) },
    xAxis: { type: "category", data: FY_MONTHS, boundaryGap: false, axisLabel: { color: t.muted, interval: nar ? 1 : 0 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: { type: "value", axisLabel: { color: t.muted, formatter: (v: number) => "₹" + v + " Cr" }, splitLine: { lineStyle: { color: t.rule } } },
    series: fys.map((fy, k) => ({
      name: fy,
      type: "line",
      data: years[fy],
      connectNulls: false,
      symbol: "circle",
      symbolSize: k === L - 1 ? 7 : 5,
      z: k === L - 1 ? 5 : 2,
      lineStyle: { width: k === L - 1 ? 3 : 2, color: col(k) },
      itemStyle: { color: col(k), borderColor: t.surface, borderWidth: 1.5 },
      endLabel: { show: true, color: k === L - 1 ? t.ink : t.muted, fontSize: 12, fontWeight: k === L - 1 ? 700 : 400, formatter: fy },
      markArea:
        k === 0
          ? { silent: true, itemStyle: { color: mixOver(t.gold, t.surface, 0.1) }, label: { color: t.muted, fontSize: 11, position: "insideBottom" }, data: [[{ name: peak[2] ?? "Winter peak", xAxis: peak[0] ?? "Oct" }, { xAxis: peak[1] ?? "Jan" }]] }
          : undefined,
    })),
  };
}

function leakOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { parts, per, G } = leakView(co);
  const q = co.quarters;
  const n = q.length;
  const cols = [t.green, mixOver(t.grey, t.surface, 0.55), t.coral, mixOver(t.grey, t.surface, 0.3)];
  return {
    ...base(t),
    grid: { left: 44, right: nar ? 8 : 100, top: 12, bottom: 34 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      ...tip(t),
      formatter: (ps: { axisValue: string; dataIndex: number; marker: string; seriesName: string; value: number }[]) =>
        `<b>${ps[0]?.axisValue ?? ""}</b>, of each ₹100 of orders<br>` +
        ps
          .slice()
          .reverse()
          .map((p) => `${p.marker}${esc(p.seriesName)}: ₹${(+p.value).toFixed(1)}`)
          .join("<br>") +
        `<br><span style="opacity:.7">Orders: ${fCr(G[ps[0]?.dataIndex ?? 0])}</span>`,
    },
    xAxis: { type: "category", data: q, axisLabel: { color: t.muted, interval: nar ? 1 : 0 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: { type: "value", max: 100, axisLabel: { color: t.muted, formatter: "₹{value}" }, splitLine: { lineStyle: { color: t.rule } } },
    series: [
      ...parts.map(([name, a], k) => ({
        name,
        type: "bar",
        stack: "g",
        barWidth: nar ? 14 : 26,
        data: q.map((_, i) => +per(a, i).toFixed(1)),
        itemStyle: { color: cols[k], borderColor: t.surface, borderWidth: 1, borderRadius: k === parts.length - 1 ? [3, 3, 0, 0] : 0 },
      })),
      // the last bar's labels at each segment's middle, at least one label apart
      ...(nar
        ? []
        : [
            {
              type: "scatter",
              silent: true,
              tooltip: { show: false },
              symbolSize: 0,
              clip: false,
              data: (() => {
                let b0 = 0;
                const m = parts.map(([name, a], k) => {
                  const v = per(a, n - 1);
                  const y = b0 + v / 2;
                  b0 += v;
                  return { name, v, k, y };
                });
                m.forEach((x, k) => {
                  const prev = m[k - 1];
                  if (prev) x.y = Math.max(x.y, prev.y + 6);
                });
                for (let k = m.length - 1; k >= 0; k--) {
                  const x = m[k];
                  const next = m[k + 1];
                  if (x) x.y = Math.min(x.y, next ? next.y - 6 : 97);
                }
                return m.map((x) => ({ value: [n - 1, x.y], label: { show: true, position: "right", distance: nar ? 10 : 20, color: x.k === 2 ? t.ink : t.muted, fontSize: 11.5, fontWeight: x.k === 2 ? 700 : 400, formatter: x.name + " ₹" + Math.round(x.v) } }));
              })(),
            },
          ]),
    ],
  };
}

function bridgeOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const B = bridgeView(co);
  if (!B) return null;
  const col = (k: string) => (k === "tot" ? mixOver(t.grey, t.surface, 0.7) : k === "up" ? t.green : t.coral);
  return {
    ...base(t),
    grid: { left: 60, right: 14, top: 26, bottom: 28 },
    tooltip: {
      trigger: "item",
      ...tip(t),
      formatter: (p: { dataIndex: number }) => {
        const s = B.steps[p.dataIndex];
        return s ? `<b>${esc(s[0])}</b><br>${s[3] === "tot" ? fCr(s[1]) : (s[1] >= 0 ? "+" : "−") + fCr(Math.abs(s[1]))}` : "";
      },
    },
    xAxis: { type: "category", data: B.steps.map((s) => s[0]), axisLabel: { color: t.ink2, fontSize: 12 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: { type: "value", axisLabel: { color: t.muted, formatter: (v: number) => "₹" + v + " Cr" }, splitLine: { lineStyle: { color: t.rule } } },
    series: [
      { type: "bar", stack: "w", silent: true, itemStyle: { color: "transparent" }, data: B.steps.map((s) => (s[3] === "tot" ? 0 : s[1] >= 0 ? s[2] : s[2] + s[1])) },
      {
        type: "bar",
        stack: "w",
        barWidth: nar ? 34 : 64,
        data: B.steps.map((s) => ({ value: Math.abs(s[1]), itemStyle: { color: col(s[3]), borderRadius: 3 } })),
        label: {
          show: true,
          position: "top",
          color: t.ink,
          fontSize: 12,
          fontWeight: 700,
          formatter: (p: { dataIndex: number }) => {
            const s = B.steps[p.dataIndex];
            return !s ? "" : s[3] === "tot" ? "₹" + s[1].toFixed(0) + " Cr" : (s[1] >= 0 ? "+" : "−") + "₹" + Math.abs(s[1]).toFixed(0) + " Cr";
          },
        },
      },
    ],
  };
}

function chmapOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const K = chmapView(co);
  if (!K) return null;
  const kc: Record<string, string> = { own: t.coral, mkt: t.blue, b2b: t.green, store: t.gold, qc: t.s3 };
  const kn: Record<string, string> = { own: "Own website", mkt: "Marketplaces", b2b: "B2B", store: "Stores", qc: "Quick commerce" };
  const mx = Math.max(...K.rows.map((r) => r.sales));
  type Row = (typeof K.rows)[number];
  // a label goes left of its bubble on the right half, or when a bubble sits just to its right at about the same height
  const xs = Math.max(1, ...K.rows.map((r) => r.sh));
  const ys = Math.max(1, Math.max(...K.rows.map((r) => r.m)) - Math.min(0, ...K.rows.map((r) => r.m)));
  const crowded = (r: Row) => K.rows.some((o) => o !== r && o.sh > r.sh && o.sh - r.sh < xs * 0.12 && Math.abs(o.m - r.m) < ys * 0.05);
  // too near the left axis for a label on its left: underneath, on two lines
  const wrap = (n: string) => {
    const sp = [...n.matchAll(/ /g)].map((m) => m.index ?? 0);
    const at = sp.sort((a, b) => Math.abs(a - n.length / 2) - Math.abs(b - n.length / 2))[0];
    return at === undefined ? n : n.slice(0, at) + "\n" + n.slice(at + 1);
  };
  const labelAt = (r: Row) =>
    r.sh > 20 ? { position: "left" } : !crowded(r) ? { position: "right" } : r.sh > xs * 0.15 ? { position: "left" } : { position: "bottom", formatter: nar ? "" : wrap(r.name), lineHeight: 13, align: "center" };
  return {
    ...base(t),
    grid: { left: 58, right: nar ? 16 : 40, top: 30, bottom: nar ? 86 : 70 },
    legend: { bottom: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: t.muted, fontSize: 12 }, data: Object.keys(kn).filter((k) => K.rows.some((r) => r.kind === k)).map((k) => kn[k]) },
    tooltip: {
      trigger: "item",
      ...tip(t),
      formatter: (p: { data?: { r?: Row } }) => {
        const r = p.data?.r;
        if (!r) return "";
        return `<b>${esc(r.name)}</b><br>Sales ${fCr(r.sales)}, ${r.sh.toFixed(1)}% of the total<br>Left after ${esc(r.after)}: ${fCr(r.left)} (${r.m.toFixed(1)}%)${r.after === "marketing" && r.mkt != null ? `<br>Its marketing: ${fCr(r.mkt)} (${((r.mkt / r.sales) * 100).toFixed(1)}%)` : ""}`;
      },
    },
    xAxis: { type: "value", name: "Share of sales", nameLocation: "middle", nameGap: 28, nameTextStyle: { color: t.muted }, min: 0, axisLabel: { color: t.muted, formatter: "{value}%" }, splitLine: { lineStyle: { color: t.rule } } },
    yAxis: { type: "value", name: "Kept per ₹100 of sales", nameTextStyle: { color: t.muted, align: "left", padding: [0, 0, 0, -50] }, axisLabel: { color: t.muted, formatter: (v: number) => (v < 0 ? "−₹" : "₹") + Math.abs(v) }, splitLine: { lineStyle: { color: t.rule } } },
    series: Object.keys(kn)
      .map((k) => ({
        name: kn[k],
        type: "scatter",
        itemStyle: { color: mixOver(kc[k] ?? t.grey, t.surface, 0.85), borderColor: t.surface, borderWidth: 1.5 },
        label: { show: true, color: t.ink2, fontSize: 11.5, formatter: (p: { data: { r: Row } }) => (p.data.r.sh >= 2 || !nar ? p.data.r.name : "") },
        data: K.rows.filter((r) => r.kind === k).map((r) => ({ value: [+r.sh.toFixed(1), +r.m.toFixed(1)], r, symbolSize: 10 + 46 * Math.sqrt(r.sales / mx), label: labelAt(r) })),
      }))
      .concat([{ type: "line", data: [], markLine: { silent: true, symbol: "none", data: [{ yAxis: 0 }], lineStyle: { color: t.muted, width: 1 }, label: { show: false } } } as never]),
  };
}

function twinOpt(co: AnalyseCo, key: "twin" | "twin2" | "twin3", t: Tokens, nar: boolean): Opt | null {
  const V = twinView(co, key);
  if (!V) return null;
  const { T, x } = V;
  const n = T.months.length;
  const [tn, tv, tu] = T.top;
  const [bn, bv, bu] = T.bottom;
  const fmtAx = (u: string) => (v: number) => (u === "cr" ? "₹" + v : u === "pct" ? v + "%" : u === "x" ? v + "×" : u === "inr" ? "₹" + (+v).toLocaleString("en-IN") : Math.abs(v) >= 1e5 ? v / 1e5 + "L" : String(v));
  return {
    ...base(t),
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: { trigger: "axis", ...tip(t) },
    grid: [
      { left: 66, right: 12, top: 28, height: "34%" },
      { left: 66, right: 12, top: "60%", bottom: 28 },
    ],
    xAxis: [0, 1].map((gi) => ({
      type: "category",
      gridIndex: gi,
      data: x,
      axisLabel: { show: gi === 1, color: t.muted, interval: nar ? Math.max(0, Math.ceil(n / 5) - 1) : n > 14 ? 1 : 0, fontSize: 11 },
      axisLine: { lineStyle: { color: t.rule } },
      axisTick: { show: false },
    })),
    yAxis: (
      [
        [0, tn + (tu === "cr" ? ", ₹ Cr" : tu === "lakh" ? ", lakh" : ""), tu],
        [1, bn + (bu === "cr" ? ", ₹ Cr" : ""), bu],
      ] as [number, string, string][]
    ).map(([gi, nm, u]) => ({ gridIndex: gi, type: "value", name: nm, nameTextStyle: { color: t.muted, align: "left", padding: [0, 0, 0, -56] }, axisLabel: { color: t.muted, formatter: fmtAx(u) }, splitLine: { lineStyle: { color: t.rule } } })),
    series: (
      [
        [tn, tv, tu, 0],
        [bn, bv, bu, 1],
      ] as [string, (number | null)[], string, number][]
    ).map(([nm, vals, u, gi]) => ({
      name: nm,
      type: "bar",
      xAxisIndex: gi,
      yAxisIndex: gi,
      barWidth: n > 14 ? "60%" : "50%",
      tooltip: { valueFormatter: (v: number | null) => fUnit(v, u) },
      data: vals.map((v, i) => ({
        value: v,
        itemStyle: { color: v != null && v < 0 ? t.coral : i === n - 1 ? t.green : mixOver(gi ? t.blue : t.green, t.surface, gi ? 0.7 : 0.55), borderRadius: (v ?? 0) >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
      })),
      label: { show: !nar && n <= 14, position: "top", color: t.muted, fontSize: 10.5, formatter: (p: { value: number | null }) => fUnit(p.value, u, true) },
    })),
  };
}

function planOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const V = planView(co);
  if (!V) return null;
  const P = V.P;
  const y = P.years;
  const yt = P.ytd ?? null;
  const yi = yt ? y.indexOf(yt.of) : -1;
  const ytC = mixOver(t.green, t.surface, 0.55);
  const money = (p: { value: number | null }) => (p.value == null ? "" : "₹" + Math.round(p.value).toLocaleString("en-IN"));
  return {
    ...base(t),
    grid: { left: 66, right: 12, top: 34, bottom: 30 },
    legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 10, textStyle: { color: t.muted, fontSize: 12 } },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, ...tip(t), valueFormatter: (v: number | null) => (v == null ? "–" : fCr(+v)) },
    xAxis: { type: "category", data: y, axisLabel: { color: t.ink2 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: { type: "value", axisLabel: { color: t.muted, formatter: (v: number) => "₹" + v.toLocaleString("en-IN") }, splitLine: { lineStyle: { color: t.rule } } },
    series: [
      {
        name: "Actual",
        type: "bar",
        barGap: "8%",
        barWidth: nar ? 14 : 26,
        // the year so far sits in the actual's place, lighter, next to the year's plan
        data: y.map((_, i) => (i === yi && yt ? { value: yt.value, itemStyle: { color: ytC } } : P.actual[i] ?? null)),
        itemStyle: { color: t.green, borderRadius: [3, 3, 0, 0] },
        label: { show: !nar, position: "top", color: t.ink, fontSize: 11, formatter: money },
      },
      {
        name: P.planLabel ?? "Note's plan",
        type: "bar",
        barWidth: nar ? 14 : 26,
        data: P.plan,
        itemStyle: { color: "transparent", borderColor: mixOver(t.grey, t.surface, 0.8), borderWidth: 1.5, borderType: "dashed", borderRadius: [3, 3, 0, 0] },
        label: { show: !nar, position: "top", color: t.muted, fontSize: 11, formatter: money },
      },
      // the year so far's legend entry only (a scatter takes no bar slot)
      ...(yt ? [{ name: yt.label, type: "scatter", data: [], itemStyle: { color: ytC } }] : []),
    ],
  };
}

/** Units kept, added and lost, quarter by quarter (the prototype's vAlluvial sankey) */
function alluvialOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const V = alluvialView(co);
  if (!V) return null;
  const { q, chain, add, lost, unit } = V;
  const n = q.length;
  const en = (x: number) => x.toLocaleString("en-IN");
  const qn = (i: number) => (i < n ? "Start " + q[i] : "End " + q[n - 1]);
  const nodes: { name: string; depth: number; itemStyle: Opt; v: number }[] = [];
  const links: { source: string; target: string; value: number }[] = [];
  for (let i = 0; i <= n; i++) nodes.push({ name: qn(i), depth: i, itemStyle: { color: t.s4, borderWidth: 0 }, v: chain[i] ?? 0 });
  for (let i = 0; i < n; i++) {
    const a = add[i] ?? 0;
    const l = lost[i] ?? 0;
    const an = `+${a} added ${q[i]}`;
    const ln = `−${l} lost ${q[i]}`;
    nodes.push({ name: an, depth: i, itemStyle: { color: t.green, borderWidth: 0 }, v: a });
    nodes.push({ name: ln, depth: i + 1, itemStyle: { color: t.coral, borderWidth: 0 }, v: l });
    links.push({ source: qn(i), target: qn(i + 1), value: (chain[i] ?? 0) - l }, { source: qn(i), target: ln, value: l }, { source: an, target: qn(i + 1), value: a });
  }
  const byName = new Map(nodes.map((x) => [x.name, x.v]));
  return {
    ...base(t),
    tooltip: {
      trigger: "item",
      ...tip(t),
      formatter: (p: { dataType?: string; name: string; data: { source?: string; target?: string; value?: number } }) =>
        p.dataType === "edge" ? `${esc(p.data.source ?? "")} → ${esc(p.data.target ?? "")}<br><b>${en(p.data.value ?? 0)} ${esc(unit)}</b>` : `<b>${esc(p.name)}</b><br>${en(byName.get(p.name) ?? 0)} ${esc(unit)}`,
    },
    series: [
      {
        type: "sankey",
        left: 6,
        right: nar ? 70 : 110,
        top: 10,
        bottom: 10,
        nodeWidth: 10,
        nodeGap: 10,
        layoutIterations: 0,
        draggable: false,
        data: nodes.map(({ name, depth, itemStyle }) => ({ name, depth, itemStyle })),
        links,
        lineStyle: { color: "gradient", opacity: 0.3, curveness: 0.5 },
        label: {
          color: t.ink2,
          fontSize: nar ? 9.5 : 11,
          lineHeight: nar ? 13 : 15,
          formatter: (p: { name: string }) =>
            /^(Start|End) /.test(p.name) ? (!nar || p.name === qn(n) ? p.name.replace(/^(Start|End) /, "") + "\n" + en(byName.get(p.name) ?? 0) : "") : nar ? "" : (p.name.split(" ")[0] ?? ""),
        },
      },
    ],
  };
}

/** Repeat buying: one row per month customers first bought. "since": one cell per month after, with the same month
 *  apart in grey; "cal": one cell per calendar month, so a season shows as a vertical band. On the right, the
 *  12-month repeat (customers) and the cohort's size. */
export function cohortOpt(co: AnalyseCo, mode: CohortMode, axis: CohortAxis, t: Tokens, nar: boolean): Opt | null {
  const V = cohortView(co, mode);
  if (!V) return null;
  const { rows, cells, cal, small, cap, calMonths, starts } = V;
  const isCal = axis === "cal" && V.calOk;
  const width = (cells[0] ?? []).length;
  const grey = mixOver(t.grey, t.surface, 0.3);
  const fade = 0.35;
  const L = nar ? 50 : 58;
  const W0 = isCal ? 0 : nar ? 30 : 44;
  const show12 = mode === "c" && V.m12.size > 0;
  const W12 = show12 ? (nar ? 34 : 56) : 0;
  const WS = nar ? 40 : 72;
  const gap = 6;
  const top = 42;
  const bottom = 40;
  const key = new Set<number>(COHORT_KEY);
  const keyLine = mixOver(t.ink, t.surface, 0.22);
  const m12Fill = mixOver(t.ink, t.surface, 0.07);
  // the main grid's cells: [x, row, value, value capped for the colour]
  const main: { value: [number, number, number, number]; itemStyle?: Record<string, unknown> }[] = [];
  const same: { value: [number, number, number]; itemStyle: Record<string, unknown> }[] = [];
  const fut: [number, number][] = [];
  rows.forEach((_, i) =>
    (cells[i] ?? []).forEach((v, k) => {
      const x = isCal ? (starts[i] ?? 0) + k : k - 1;
      if (k === 0) {
        if (v != null) same.push({ value: [isCal ? x : 0, i, v], itemStyle: { color: grey, opacity: small[i] ? fade : 1 } });
        return;
      }
      if (v == null) {
        if (!isCal) fut.push([x, i]);
        return;
      }
      const st: Record<string, unknown> = {};
      if (small[i]) st.opacity = fade;
      if (!isCal && key.has(k)) st.borderColor = keyLine;
      main.push({ value: [x, i, v, Math.min(v, cap)], ...(Object.keys(st).length ? { itemStyle: st } : {}) });
    }),
  );
  const xs = isCal ? calMonths : [...Array(Math.max(0, width - 1))].map((_, j) => String(j + 1));
  const sizeMax = Math.max(1, ...V.sizes);
  const what = mode === "c" ? "of them bought again" : "of their first-month revenue came back";
  const who = (i: number) => {
    const r = rows[i];
    if (!r) return "";
    return `<b>Joined ${esc(r[0])}</b> (${r[1].toLocaleString("en-IN")} new customers)${small[i] ? "<br><i>Small cohort, read with care</i>" : ""}`;
  };
  // grids left to right: same month (months-since view only), the months, 12-month repeat, cohort size
  const rightMain = WS + (show12 ? W12 + gap : 0) + gap + 4;
  const grids: Record<string, unknown>[] = [];
  const xAxes: Record<string, unknown>[] = [];
  const yAxes: Record<string, unknown>[] = [];
  const yCat = (labels: boolean) => ({ type: "category", inverse: true, data: rows.map((r) => r[0]), axisLabel: labels ? { color: t.ink2, fontSize: 11 } : { show: false }, axisLine: { show: false }, axisTick: { show: false } });
  const head = (data: string[], bold?: (k: number) => boolean) => ({
    type: "category",
    position: "top",
    data,
    // on a phone the months-since view names only the key months; the rest are on hover
    axisLabel: { color: t.muted, fontSize: 11, interval: isCal ? (calMonths.length > 18 || nar ? 2 : 1) : 0, lineHeight: 13, formatter: bold ? (s: string, k: number) => (bold(k) ? `{k|${s}}` : nar ? "" : s) : undefined, rich: { k: { color: t.ink, fontWeight: 600, fontSize: 11 } } },
    axisLine: { show: false },
    axisTick: { show: false },
  });
  const series: Record<string, unknown>[] = [];
  let g = 0;
  // 0: the months (the colour scale covers this series only)
  grids.push({ left: L + (W0 ? W0 + gap : 0), right: rightMain, top, bottom });
  xAxes.push({ ...head(xs, isCal ? undefined : (j) => key.has(j + 1)), gridIndex: g });
  yAxes.push({ ...yCat(!W0), gridIndex: g });
  series.push({
    type: "heatmap",
    xAxisIndex: g,
    yAxisIndex: g,
    data: main,
    itemStyle: { borderColor: t.surface, borderWidth: 2, borderRadius: 2 },
    emphasis: { itemStyle: { borderColor: t.ink, borderWidth: 1 } },
    label: { show: !isCal && !nar, fontSize: 9.5, color: t.ink, formatter: (p: { value: [number, number, number] }) => (key.has(p.value[0] + 1) ? p.value[2].toFixed(1) : "") },
    tooltip: {
      formatter: (p: { value: [number, number, number] }) => {
        const [x, i, v] = p.value;
        const r = rows[i];
        if (!r) return "";
        const k = isCal ? x - (starts[i] ?? 0) : x + 1;
        const when = isCal ? (calMonths[x] ?? "") : cal(r[0], k);
        return `${who(i)}<br>${v}% ${what} in ${esc(when)}, ${k} month${k > 1 ? "s" : ""} after the first buy`;
      },
    },
  });
  const greyIdx: number[] = [];
  const m12Idx: number[] = [];
  if (isCal && same.length) greyIdx.push(series.length);
  if (isCal && same.length)
    series.push({ type: "heatmap", xAxisIndex: g, yAxisIndex: g, data: same, itemStyle: { borderColor: t.surface, borderWidth: 2, borderRadius: 2 }, tooltip: { formatter: (p: { value: [number, number, number] }) => `${who(p.value[1])}<br>${p.value[2]}% ${what} in the same month (grey: not in the colour scale)` } });
  if (fut.length) series.push({ type: "scatter", xAxisIndex: g, yAxisIndex: g, silent: true, tooltip: { show: false }, symbol: "rect", symbolSize: [nar ? 6 : 10, 1.5], data: fut, itemStyle: { color: t.rule } });
  // the same month, apart
  if (W0) {
    g++;
    grids.push({ left: L, width: W0, top, bottom });
    xAxes.push({ ...head([nar ? "Same" : "Same\nmonth"]), gridIndex: g });
    yAxes.push({ ...yCat(true), gridIndex: g });
    greyIdx.push(series.length);
    series.push({
      type: "heatmap",
      xAxisIndex: g,
      yAxisIndex: g,
      data: same,
      itemStyle: { borderColor: t.surface, borderWidth: 2, borderRadius: 2 },
      label: { show: !nar, fontSize: 9.5, color: t.ink2, formatter: (p: { value: [number, number, number] }) => p.value[2].toFixed(1) },
      tooltip: { formatter: (p: { value: [number, number, number] }) => `${who(p.value[1])}<br>${p.value[2]}% ${what} in the same month (grey: not in the colour scale)` },
    });
  }
  // 12-month repeat (customers)
  if (show12) {
    g++;
    grids.push({ right: WS + gap + 4, width: W12, top, bottom });
    xAxes.push({ ...head([nar || isCal ? "12m" : "12 months"]), gridIndex: g });
    yAxes.push({ ...yCat(false), gridIndex: g });
    m12Idx.push(series.length);
    series.push({
      type: "heatmap",
      xAxisIndex: g,
      yAxisIndex: g,
      data: rows.flatMap((r, i) => {
        const v = V.m12.get(r[0]);
        return v == null ? [] : [{ value: [0, i, v], itemStyle: { color: m12Fill, opacity: small[i] ? fade : 1 } }];
      }),
      itemStyle: { borderColor: t.surface, borderWidth: 2, borderRadius: 2 },
      label: { show: true, fontSize: nar ? 8.5 : 10, color: t.ink, fontWeight: 600, formatter: (p: { value: [number, number, number] }) => p.value[2].toFixed(nar ? 0 : 1) },
      tooltip: { formatter: (p: { value: [number, number, number] }) => `${who(p.value[1])}<br>${p.value[2]}% bought again within 12 months` },
    });
  }
  // cohort size
  g++;
  grids.push({ right: 4, width: WS, top, bottom });
  xAxes.push({ type: "value", position: "top", gridIndex: g, max: sizeMax, axisLabel: { show: false }, splitLine: { show: false }, axisLine: { show: false }, axisTick: { show: false }, name: nar ? "New" : "New\ncustomers", nameLocation: "middle", nameGap: 18, nameTextStyle: { color: t.muted, fontSize: 11, lineHeight: 13 } });
  yAxes.push({ ...yCat(false), gridIndex: g });
  series.push({
    type: "bar",
    xAxisIndex: g,
    yAxisIndex: g,
    barWidth: "55%",
    data: rows.map((r, i) => ({ value: r[1], itemStyle: { color: mixOver(t.grey, t.surface, 0.55), opacity: small[i] ? fade : 1, borderRadius: [0, 2, 2, 0] } })),
    tooltip: { formatter: (p: { dataIndex: number }) => who(p.dataIndex) },
  });
  return {
    ...base(t),
    grid: grids,
    xAxis: xAxes,
    yAxis: yAxes,
    tooltip: { trigger: "item", ...tip(t) },
    // ECharts draws a heatmap only through a visual map: the months' scale (shown), and a fixed colour for the grey
    // same-month cells and the 12-month column (hidden)
    visualMap: [
      {
      show: true,
      type: "continuous",
      seriesIndex: 0,
      dimension: 3,
      min: 0,
      max: cap || 1,
      calculable: false,
      orient: "horizontal",
      left: L + (W0 ? W0 + gap : 0),
      bottom: 4,
      itemWidth: 10,
      itemHeight: nar ? 90 : 120,
      text: [`${cap.toFixed(1)}%${V.top > cap ? " or more" : ""}`, "0%"],
      textGap: 6,
      textStyle: { color: t.muted, fontSize: 11 },
      inRange: { color: [mixOver(t.green, t.surface, 0.08), mixOver(t.green, t.surface, 0.4), t.green] },
    },
      ...(greyIdx.length ? [{ show: false, type: "continuous", seriesIndex: greyIdx, dimension: 2, min: 0, max: 1000, inRange: { color: [grey, grey] } }] : []),
      ...(m12Idx.length ? [{ show: false, type: "continuous", seriesIndex: m12Idx, dimension: 2, min: 0, max: 1000, inRange: { color: [m12Fill, m12Fill] } }] : []),
    ],
    series,
  };
}
export const cohortHeight = (co: AnalyseCo, nar: boolean) => Math.max(420, (co.cohort?.rows.length ?? 0) * (nar ? 17 : 20) + 80);
/** The calendar view's least width, so it scrolls sideways inside its box on a phone */
export const cohortCalWidth = (co: AnalyseCo) => {
  const V = cohortView(co, "c");
  return V?.calOk ? 58 + V.calMonths.length * 18 + 56 + 72 + 24 : 0;
};

/** Newer cohorts against older ones: month-1, month-3 and month-6 repeat %, a point only once the cohort is old enough */
export function cohortTrendOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const V = cohortView(co, "c");
  const T = V?.trend;
  if (!T) return null;
  return {
    ...base(t),
    grid: { left: 40, right: 16, top: 30, bottom: 30 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number | null) => (v == null ? "–" : v + "%") },
    legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 3, textStyle: { color: t.muted, fontSize: nar ? 11 : 12 } },
    xAxis: { type: "category", data: T.months, boundaryGap: false, axisLabel: { color: t.muted, interval: nar ? 5 : 2 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: axisY(t, "{value}%"),
    series: (
      [
        ["Month 1", T.m1, mixOver(t.grey, t.surface, 0.75)],
        ["Month 3", T.m3, t.green],
        ["Month 6", T.m6, t.blue],
      ] as const
    )
      .map(([name, d, col]): Opt => ({ name, type: "line", data: d, connectNulls: false, symbol: "circle", symbolSize: 5, lineStyle: { width: name === "Month 3" ? 2.5 : 1.8, color: col }, itemStyle: { color: col } }))
      // each point's like-for-like reference: month 3 of the cohort from the same month a year earlier
      .concat([{ name: "Month 3, a year earlier", type: "line", data: T.m3prior, connectNulls: false, symbol: "emptyCircle", symbolSize: 4, lineStyle: { width: 1.5, type: "dotted", color: t.green }, itemStyle: { color: t.green } }]),
  };
}

/** The two first-purchase groups' repeat share, cohort by cohort */
export function cohortSplitOpt(co: AnalyseCo, t: Tokens, nar: boolean): Opt | null {
  const V = cohortView(co, "c");
  if (!V?.split.length) return null;
  const sp = V.split;
  return {
    ...base(t),
    grid: { left: 40, right: 28, top: 30, bottom: 30 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number) => v + "%" },
    legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 3, textStyle: { color: t.muted, fontSize: 12 } },
    xAxis: { type: "category", data: sp.map((r) => r.month), boundaryGap: false, axisLabel: { color: t.muted, interval: nar ? 5 : 2 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: axisY(t, "{value}%"),
    series: (
      [
        [V.names[0] + " first", sp.map((r) => r.a), t.green],
        [V.names[1] + " first", sp.map((r) => r.b), mixOver(t.grey, t.surface, 0.75)],
      ] as const
    ).map(([name, d, col]) => ({ name, type: "line", data: d, symbol: "circle", symbolSize: 5, lineStyle: { width: 2.5, color: col }, itemStyle: { color: col } })),
  };
}

/** One engine's base, quarter by quarter: the latest bar in green */
export function engineOpt(q: string[], v: (number | null)[], unit: string, t: Tokens): Opt {
  const n = q.length;
  return {
    ...base(t),
    grid: { left: 2, right: 2, top: 6, bottom: 18 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (x: number) => fU(+x, unit) },
    xAxis: { type: "category", data: q, axisLabel: { color: t.muted, fontSize: 10, interval: (k: number) => k === 0 || k === n - 1 }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    yAxis: { type: "value", show: false, min: 0 },
    series: [{ type: "bar", data: v.map((x, i) => ({ value: x, itemStyle: { color: i === n - 1 ? t.green : mixOver(t.green, t.surface, 0.45), borderRadius: [3, 3, 0, 0] } })), barWidth: "62%" }],
  };
}

/** A story chart's option, or null when the data can't draw it */
export function storyOption(co: AnalyseCo, k: ChartKey, t: Tokens, nar: boolean): Opt | null {
  switch (k) {
    case "path0":
      return pathOpt(co, 0, t, nar);
    case "path1":
      return pathOpt(co, 1, t, nar);
    case "slope":
      return slopeOpt(co, t, nar);
    case "dumb":
      return dumbOpt(co, t, nar);
    case "area": {
      const V = areaView(co);
      return stackOpt(t, nar, V.quarters, V.sh, V.mv);
    }
    case "category": {
      const V = categoryView(co);
      return stackOpt(t, nar, V.months, V.shares, V.top);
    }
    case "bump":
      return bumpOpt(co, t, nar);
    case "season":
      return seasonOpt(co, t, nar);
    case "leak":
      return leakOpt(co, t, nar);
    case "bridge":
      return bridgeOpt(co, t, nar);
    case "chmap":
      return chmapOpt(co, t, nar);
    case "twin":
    case "twin2":
    case "twin3":
      return twinOpt(co, k, t, nar);
    case "plan":
      return planOpt(co, t, nar);
    case "alluvial":
      return alluvialOpt(co, t, nar);
    case "cohort":
      return cohortOpt(co, "c", "since", t, nar);
    case "engine":
      return null; // drawn as one panel per engine (EnginePanels)
  }
}
/** A story chart's height in px */
export function storyHeight(co: AnalyseCo, k: ChartKey): number {
  if (k === "path0" || k === "path1") return 460;
  if (k === "slope") return Math.max(240, slopeView(co).lines.length * 36 + 30);
  if (k === "dumb") return Math.max(240, co.steps.length * 62);
  if (k === "bump") return Math.max(300, (co.mix?.items.length ?? co.revenue.length) * 34);
  if (k === "bridge") return 300;
  if (k === "chmap" || k === "twin" || k === "twin2" || k === "twin3") return 420;
  if (k === "area") return 380;
  if (k === "alluvial") return 420;
  if (k === "cohort") return cohortHeight(co, false);
  return 360;
}

// ─── The standard questions ("Also") ───────────────────────────────────────────────────────────────────────────

export function eatOption(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { ser, worst } = eatView(co);
  return {
    ...base(t),
    grid: { left: 44, right: nar ? 92 : 150, top: 18, bottom: 34 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number) => fPct(v) },
    xAxis: axisX(t, co.quarters, nar),
    yAxis: axisY(t, "{value}%"),
    series: ser.map((s) => ({
      name: s.name,
      type: "line",
      data: s.v.map((x) => +x.toFixed(1)),
      symbolSize: 6,
      lineStyle: { width: s.name === worst ? 3 : 2, color: s.name === worst ? t.coral : t.grey },
      itemStyle: { color: s.name === worst ? t.coral : t.grey },
      labelLayout: { moveOverlap: "shiftY" },
      endLabel: { show: true, color: s.name === worst ? t.ink : t.muted, fontSize: 12, fontWeight: s.name === worst ? 700 : 400, formatter: (p: { value: number }) => s.name + " " + p.value + "%" },
    })),
  };
}

export function movedOption(co: AnalyseCo, basis: MovedBasis | null, t: Tokens, nar: boolean): Opt {
  const { steps } = movedView(co, basis);
  let run = 0;
  const b0: number[] = [];
  const pos: number[] = [];
  const neg: number[] = [];
  const tot: number[] = [];
  const lab: number[] = [];
  for (const s of steps) {
    if (s.t) {
      tot.push(s.v);
      b0.push(0);
      pos.push(0);
      neg.push(0);
      run = s.v;
      lab.push(s.v);
    } else {
      const lo = Math.min(run, run + s.v);
      const hi = Math.max(run, run + s.v);
      let bb = 0;
      let p = 0;
      let g = 0;
      if (lo >= 0) {
        bb = lo;
        p = hi - lo;
      } else if (hi <= 0) {
        bb = hi;
        g = lo - hi;
      } else {
        p = hi;
        g = lo;
      }
      b0.push(bb);
      pos.push(p);
      neg.push(g);
      tot.push(0);
      lab.push(run + s.v);
      run += s.v;
    }
  }
  const col = (i: number) => (steps[i]?.t ? t.ink2 : (steps[i]?.v ?? 0) >= 0 ? t.green : t.coral);
  const dd = (arr: number[]) => arr.map((v, i) => ({ value: +v.toFixed(3), itemStyle: { color: col(i), borderRadius: 2 } }));
  return {
    ...base(t),
    grid: { left: nar ? 108 : 200, right: 64, top: 6, bottom: 24 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      ...tip(t),
      formatter: (ps: { dataIndex: number }[]) => {
        const s = steps[ps[0]?.dataIndex ?? 0];
        return s ? `<b>${esc(s.n)}</b><br>${s.t ? fCr(s.v, 2) : fSign(s.v) + " to EBITDA"}` : "";
      },
    },
    yAxis: { type: "category", inverse: true, data: steps.map((s) => s.n), axisLabel: { color: t.ink, fontSize: nar ? 11 : 13, width: nar ? 100 : 190, overflow: "truncate" }, axisLine: { lineStyle: { color: t.rule } }, axisTick: { show: false } },
    xAxis: axisY(t),
    series: [
      { type: "bar", stack: "w", data: b0, itemStyle: { color: "transparent" }, silent: true, barWidth: "60%" },
      { type: "bar", stack: "w", data: dd(pos), barWidth: "60%" },
      { type: "bar", stack: "w", data: dd(neg), barWidth: "60%" },
      { type: "bar", stack: "w", data: dd(tot), barWidth: "60%" },
      {
        type: "scatter",
        symbolSize: 0,
        itemStyle: { color: "transparent" },
        silent: true,
        z: 5,
        data: steps.map((s, i) => {
          let x: number;
          if (s.t) x = s.v;
          else {
            const pr = (lab[i] ?? 0) - s.v;
            x = Math.max(pr, pr + s.v);
          }
          return [Math.max(x, 0), i];
        }),
        label: {
          show: true,
          position: "right",
          color: t.ink,
          fontSize: 12,
          fontWeight: 600,
          formatter: (p: { dataIndex: number }) => {
            const s = steps[p.dataIndex];
            return !s ? "" : s.t ? (s.v < 0 ? "−" : "") + Math.abs(s.v).toFixed(1) : (s.v >= 0 ? "+" : "−") + Math.abs(s.v).toFixed(1);
          },
        },
      },
    ],
  };
}

export function unitOption(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { ser } = unitView(co);
  const cols = [t.green, mixOver(t.green, t.surface, 0.7), mixOver(t.green, t.surface, 0.5), t.coral];
  return {
    ...base(t),
    grid: { left: 44, right: nar ? 96 : 170, top: 18, bottom: 34 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (v: number) => fPct(v) },
    xAxis: axisX(t, co.quarters, nar),
    yAxis: axisY(t, "{value}%"),
    series: ser.map((s, k) => ({
      name: s.name,
      type: "line",
      data: s.v.map((x) => +x.toFixed(1)),
      symbolSize: 6,
      lineStyle: { width: k === ser.length - 1 ? 3 : 2, color: k === ser.length - 1 ? t.ink : cols[k % 4] },
      itemStyle: { color: k === ser.length - 1 ? t.ink : cols[k % 4] },
      markLine: k === 0 ? { silent: true, symbol: "none", data: [{ yAxis: 0 }], lineStyle: { color: t.muted, type: "solid", width: 1 }, label: { show: false } } : undefined,
      labelLayout: { moveOverlap: "shiftY" },
      endLabel: { show: true, color: t.ink, fontSize: 12, formatter: (p: { value: number }) => s.name + " " + p.value + "%" },
    })),
  };
}

export function growthOption(co: AnalyseCo, t: Tokens, nar: boolean): Opt {
  const { m } = growthView(co);
  const ramp = [t.green, mixOver(t.green, t.surface, 0.78), mixOver(t.green, t.surface, 0.6), mixOver(t.green, t.surface, 0.46), mixOver(t.green, t.surface, 0.36)];
  return {
    ...base(t),
    legend: co.revenue.length > 1 ? { top: 0, left: 0, itemWidth: 10, itemHeight: 10, data: co.revenue.map((r) => r[0]), textStyle: { color: t.muted, fontSize: 12 } } : undefined,
    grid: { left: 40, right: 8, top: co.revenue.length > 1 ? (nar ? 62 : 36) : 18, bottom: 34 },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, ...tip(t), valueFormatter: (v: number) => fCr(+v, 2) },
    xAxis: axisX(t, co.quarters, nar),
    yAxis: axisY(t),
    series: co.revenue
      .map((r, k) => ({ name: r[0], type: "bar", stack: "r", barWidth: "56%", itemStyle: { color: ramp[k % 5] }, data: r[1] }) as Record<string, unknown>)
      .concat([
        {
          name: "Total",
          type: "line",
          data: m.R.map((v) => +v.toFixed(1)),
          symbol: "circle",
          symbolSize: 1,
          lineStyle: { opacity: 0 },
          itemStyle: { opacity: 0 },
          label: { show: true, position: "top", color: t.ink, fontSize: 11, fontWeight: 600, formatter: (p: { value: number }) => p.value.toFixed(1) },
          tooltip: { show: false },
        },
      ]),
  };
}

/** A driver's small bars (growth's "Behind the revenue") */
export function sparkOption(co: AnalyseCo, v: (number | null)[], u: string, t: Tokens): Opt {
  return {
    animation: false,
    grid: { left: 2, right: 2, top: 8, bottom: 2 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: (x: number | null) => fU(x, u) },
    xAxis: { type: "category", data: co.quarters, show: false },
    yAxis: { type: "value", show: false, scale: u === "pct" },
    series: [{ type: "bar", data: v, barWidth: "55%", itemStyle: { color: mixOver(t.green, t.surface, 0.55), borderRadius: [2, 2, 0, 0] } }],
  };
}

/** Build your own: one chart for a set of series that share a unit */
export function ownOption(co: AnalyseCo, list: { label: string; unit: string; v: (number | null)[] }[], colourAt: (i: number) => number, t: Tokens, nar: boolean): Opt {
  const palette = [t.green, t.gold, t.blue, t.coral];
  const u = list[0]?.unit ?? "n";
  const bars = list.length === 1 && u === "cr";
  const fmt = (v: number | null) => (v == null ? "–" : u === "idx" ? v.toFixed(0) : u === "x" ? v.toFixed(2) + "×" : fU(v, u));
  return {
    ...base(t),
    legend: list.length > 1 ? { top: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: t.muted, fontSize: 12 } } : undefined,
    grid: { left: 54, right: 12, top: list.length > 1 ? (nar ? 54 : 32) : 14, bottom: 34 },
    tooltip: { trigger: "axis", ...tip(t), valueFormatter: fmt },
    xAxis: axisX(t, co.quarters, nar),
    yAxis: axisY(t, (v: number) => (u === "pct" ? v + "%" : u === "x" ? v + "×" : Math.abs(v) >= 1000 ? v / 1000 + "k" : String(v))),
    series: list.map((s, i) => {
      const c = palette[colourAt(i) % 4];
      return {
        name: s.label,
        type: bars ? "bar" : "line",
        data: s.v.map((x) => (x == null ? null : +x.toFixed(3))),
        barWidth: "50%",
        symbolSize: 6,
        connectNulls: false,
        lineStyle: { width: 2.5, color: c },
        itemStyle: { color: c, borderRadius: bars ? [3, 3, 0, 0] : 0 },
        label: bars ? { show: true, position: "top", color: t.ink, fontSize: 11, formatter: (p: { value: number }) => (+p.value).toFixed(1) } : undefined,
      };
    }),
  };
}

export { model };
