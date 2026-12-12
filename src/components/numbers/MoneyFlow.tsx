"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { periodLabel } from "@/lib/domain/misHistory";
import type { Headline } from "@/lib/domain/headline";
import type { PnlSpec } from "@/lib/domain/pnlSpec";
import {
  quarterOfMonth,
  type Grain,
  type StatementLine,
} from "@/lib/domain/statements";
import { todayISO } from "@/lib/domain/dates";
import type { FlowMap } from "@/lib/domain/moneyFlowMaps";
import {
  CONCEPT_NAMES,
  comparePeriod,
  companyFlows,
  fCr,
  flowGraph,
  flowHeadline,
  insights,
  splitChoiceName,
  splitChoices,
  tieText,
  type OneSourceYears,
  type FlowNode,
} from "@/lib/domain/moneyFlow";
import {
  mixOver,
  reducedMotion,
  useEChart,
  type EChartEvent,
} from "../charts/echarts";

// Numbers → Money flow (2026-12-11): one period's revenue through each cost block to EBITDA, rebuilt from the lines
// through the company's map and checked against its EBITDA line. It follows the page's period control (the latest
// period in range; the quarter of the month picked on Monthly) and has its own picker.

const SHORT: Record<string, string> = {
  "Loss, funded by investors": "Loss, funded",
  "Cost of materials consumed": "Materials",
  "People and overheads": "People, overheads",
  "Materials and direct costs": "Materials, direct",
};

/** A share of revenue, one decimal. */
const pctOf = (v: number, r: number) =>
  r
    ? `${v / r < -0.0005 ? "−" : ""}${Math.abs((v / r) * 100).toFixed(1)}%`
    : "–";

export function MoneyFlow({
  company,
  ownMap,
  lines,
  spec,
  headline,
  grain,
  shown,
  years,
}: {
  company: string;
  /** The company's stored map (AppSetting "moneyflow:<id>"); null for none, "unreadable" when it doesn't read */
  ownMap: FlowMap | "unreadable" | null;
  lines: StatementLine[];
  spec: PnlSpec | null;
  headline: Headline | null;
  grain: Grain;
  /** The periods in the page's From/To range */
  shown: string[];
  /** The year columns Numbers reads from one file, with its Operating profit for each (group view only) */
  years?: OneSourceYears | null;
}) {
  // Quarters (years on Annual, or where the company has only years), each with a flow. A map whose revenue PE Desk
  // doesn't hold yet falls back to the standard lines, so every company gets a money flow.
  const { flows, map, standard, unmapped } = useMemo(
    () =>
      companyFlows(
        ownMap === "unreadable" ? null : ownMap,
        lines,
        spec,
        headline,
        grain,
        todayISO().slice(0, 7),
        years ?? undefined,
      ),
    [ownMap, lines, spec, headline, grain, years],
  );
  const periods = useMemo(() => flows.map((f) => f.period), [flows]);
  // The page's period: the latest in range; on Monthly the quarter of the last month in range.
  const target = useMemo(() => {
    const last = shown[shown.length - 1] ?? "";
    const t =
      grain === "M" && /^\d{4}-\d{2}$/.test(last) ? quarterOfMonth(last) : last;
    const inRange = grain === "M" ? [t] : shown;
    return (
      [...periods].reverse().find((p) => inRange.includes(p)) ??
      [...periods].reverse().find((p) => p <= t) ??
      periods[periods.length - 1] ??
      ""
    );
  }, [shown, grain, periods]);
  const [pick, setPick] = useState<{ for: string; p: string } | null>(null);
  // Its own pick lasts until the page's period control changes (grain or range).
  const pageKey = `${grain}|${shown[0] ?? ""}|${shown[shown.length - 1] ?? ""}|${target}`;
  const at =
    pick && pick.for === pageKey && periods.includes(pick.p) ? pick.p : target;
  const own = flows.find((f) => f.period === at) ?? null;
  // Revenue can open more than one way (by category, by channel): category first, the reader's pick kept across periods
  // where the period has it.
  const choices = useMemo(() => (own ? splitChoices(own) : []), [own]);
  const [by, setBy] = useState<string | null>(null);
  // The floating list of ways, shown while the pointer is on + Revenue (the chip or the chart's Revenue) or it has focus
  const [menu, setMenu] = useState<
    null | { at: "chip" } | { at: "chart"; x: number; y: number }
  >(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revWrap = useRef<HTMLSpanElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const flow = useMemo(
    () =>
      own
        ? {
            ...own,
            split: choices.find((x) => x.label === by) ?? choices[0] ?? null,
          }
        : null,
    [own, choices, by],
  );
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const showMenu = (m: NonNullable<typeof menu>) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (choices.length > 1) setMenu(m);
  };
  const hideSoon = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setMenu(null), 220);
  };
  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );
  // A tap or click elsewhere closes it (phones have no pointer to move away)
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!revWrap.current?.contains(t) && !stage.current?.contains(t))
        setMenu(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menu]);
  // + Revenue opens the first way (by category where there is one); − Revenue closes it
  const clickRevenue = () => {
    if (open.has("rev")) {
      toggle("rev");
      setMenu(null);
    } else toggle("rev");
  };
  const choose = (label: string) => {
    setBy(label);
    setMenu(null);
    setOpen((s) => new Set(s).add("rev"));
  };

  const graph = useMemo(
    () => (flow ? flowGraph(flow, open) : null),
    [flow, open],
  );
  const el = useRef<HTMLDivElement | null>(null);
  const expandable = (n: FlowNode | undefined): string | null => {
    if (!n || !flow) return null;
    if (n.kind === "revenue") return flow.split ? "rev" : null;
    if (
      (n.kind === "cost" || n.kind === "part") &&
      n.index !== undefined &&
      (flow.steps[n.index]?.parts.length ?? 0) > 1
    )
      return `s${n.index}`;
    return null;
  };
  useEChart(
    el,
    (c, w) => {
      if (!flow || !graph) return null;
      const nar = w < 640;
      const R = flow.revenue;
      const cols = Math.max(...graph.nodes.map((n) => n.depth)) + 1;
      const maxCol = Math.max(
        ...Array.from(
          { length: cols },
          (_, d) => graph.nodes.filter((n) => n.depth === d).length,
        ),
      );
      if (el.current)
        el.current.style.height = `${Math.max(nar ? 420 : 380, maxCol * (nar ? 78 : 86))}px`;
      const gap = (w - 4 - (nar ? 96 : 190)) / Math.max(1, cols - 1);
      const tight = nar || gap < 175;
      const ramp = [
        c.green,
        mixOver(c.green, c.surface, 0.78),
        mixOver(c.green, c.surface, 0.6),
        mixOver(c.green, c.surface, 0.46),
        mixOver(c.green, c.surface, 0.36),
        mixOver(c.green, c.surface, 0.3),
      ];
      const catCol = [
        c.green,
        c.gold,
        c.blue,
        c.s3,
        mixOver(c.coral, c.surface, 0.8),
        mixOver(c.grey, c.surface, 0.5),
        mixOver(c.green, c.surface, 0.5),
      ];
      const colour = (n: FlowNode) =>
        n.kind === "revenue"
          ? c.ink2
          : n.kind === "split"
            ? (flow.split?.kind === "category" ? catCol : ramp)[
                (n.index ?? 0) % (flow.split?.kind === "category" ? 7 : 6)
              ]
            : n.kind === "cost"
              ? mixOver(c.grey, c.surface, 0.7)
              : n.kind === "part"
                ? mixOver(c.grey, c.surface, 0.55)
                : n.kind === "sub"
                  ? c.s4
                  : n.kind === "ebitda"
                    ? c.green
                    : c.coral;
      const byName = new Map(graph.nodes.map((n) => [n.name, n]));
      const name = (s: string) => s.replace(/​/g, "");
      return {
        animation: !reducedMotion(),
        animationDuration: 450,
        textStyle: { fontFamily: c.sans },
        tooltip: {
          trigger: "item",
          backgroundColor: c.surface,
          borderColor: c.rule,
          textStyle: { color: c.ink, fontFamily: c.sans, fontSize: 13 },
          extraCssText: "max-width:320px;white-space:normal;border-radius:8px",
          formatter: (p: {
            dataType: string;
            name: string;
            data: { source?: string; target?: string; value?: number };
          }) => {
            if (p.dataType === "edge")
              return `${esc(name(p.data.source ?? ""))} → ${esc(name(p.data.target ?? ""))}<br><b>${fCr(p.data.value ?? 0, 2)}</b>, ${Math.round(((p.data.value ?? 0) / R) * 100)}% of revenue`;
            const n = byName.get(p.name);
            const e = expandable(n);
            return `<b>${esc(name(p.name))}: ${fCr(n?.value ?? 0, 2)}</b><br>${Math.round(((n?.value ?? 0) / R) * 100)}% of revenue, ${esc(periodLabel(flow.period))}${e && !(e === "rev" && choices.length > 1) ? `<br><span style="opacity:.7">Click to ${open.has(e) ? "close" : "break down"}</span>` : ""}`;
          },
        },
        series: [
          {
            type: "sankey",
            left: 4,
            right: nar ? 96 : 190,
            top: 18,
            bottom: 10,
            nodeWidth: nar ? 10 : 14,
            nodeGap: maxCol > 3 ? (nar ? 26 : 30) : nar ? 14 : 18,
            layoutIterations: 0,
            draggable: false,
            data: graph.nodes.map((n) => ({
              name: n.name,
              depth: n.depth,
              itemStyle: { color: colour(n), borderWidth: 0 },
              // Revenue that opens more than one way shows the floating list of ways instead of a tooltip
              ...(n.kind === "revenue" && choices.length > 1 ? { tooltip: { show: false } } : {}),
            })),
            links: graph.links,
            lineStyle: { color: "gradient", opacity: 0.28, curveness: 0.5 },
            emphasis: { focus: "adjacency", lineStyle: { opacity: 0.5 } },
            label: {
              color: c.ink,
              formatter: (p: { name: string }) => {
                const n = byName.get(p.name);
                const v = n?.value ?? 0;
                if (
                  Math.abs(v) <
                    R * (nar && cols > 6 ? 0.09 : nar ? 0.012 : 0.003) &&
                  n?.kind !== "revenue"
                )
                  return "";
                const e = expandable(n);
                const nm = name(p.name);
                return `{n|${tight && SHORT[nm] ? SHORT[nm] : nm}}${e ? (open.has(e) ? "  {x|−}" : "  {x|+}") : ""}\n{v|${fCr(v)}}${tight ? "" : `{p|  ${Math.round((v / R) * 100)}%}`}`;
              },
              width: Math.max(70, gap - 22),
              overflow: "truncate",
              rich: {
                n: {
                  fontSize: nar ? 11 : 13,
                  fontWeight: 600,
                  color: c.ink,
                  lineHeight: nar ? 15 : 18,
                  fontFamily: c.sans,
                },
                v: {
                  fontSize: nar ? 12 : 15,
                  fontWeight: 600,
                  color: c.ink,
                  lineHeight: nar ? 16 : 20,
                  fontFamily: c.display,
                },
                p: {
                  fontSize: nar ? 10 : 12,
                  color: c.muted,
                  fontFamily: c.sans,
                },
                x: {
                  fontSize: 12,
                  fontWeight: 700,
                  color: c.onGreen,
                  backgroundColor: c.green,
                  borderRadius: 4,
                  padding: [1, 5],
                  lineHeight: 16,
                },
              },
            },
          },
        ],
      };
    },
    [flow, graph, open, choices],
    (p) => {
      if (p.dataType !== "node" || !p.name) return;
      const e = expandable(graph?.nodes.find((n) => n.name === p.name));
      if (e === "rev") clickRevenue();
      else if (e) toggle(e);
    },
    (p: EChartEvent | null) => {
      const n =
        p?.dataType === "node" && p.name
          ? graph?.nodes.find((x) => x.name === p.name)
          : undefined;
      if (n?.kind === "revenue" && choices.length > 1) {
        const w = stage.current?.clientWidth ?? 0;
        showMenu({
          at: "chart",
          x: Math.min(
            Math.max(0, (p?.event?.offsetX ?? 0) + 14),
            Math.max(0, w - 190),
          ),
          y: Math.max(0, (p?.event?.offsetY ?? 0) - 12),
        });
      } else if (menu?.at === "chart") hideSoon();
    },
  );
  const ways = (
    <div
      className="mf-menu"
      role="menu"
      aria-label="Break revenue down"
      onMouseEnter={() => hideTimer.current && clearTimeout(hideTimer.current)}
      onMouseLeave={hideSoon}
    >
      {choices.map((x) => {
        const on = open.has("rev") && x.label === flow?.split?.label;
        return (
          <button
            key={x.label}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            onClick={() => choose(x.label)}
          >
            {splitChoiceName(x.label)}
            {on && <span aria-hidden="true">✓</span>}
          </button>
        );
      })}
    </div>
  );

  if (!flow) {
    return (
      <div className="mf-card">
        <p className="muted">
          No period has both revenue and costs to draw yet.
        </p>
      </div>
    );
  }
  const label = periodLabel(flow.period);
  const base = comparePeriod(periods, flow.period, map.model);
  const baseFlow = base ? flows.find((f) => f.period === base) : null;
  const means = baseFlow
    ? insights(
        baseFlow,
        flow,
        { a: periodLabel(baseFlow.period), b: label },
        company,
      )
    : [];
  const biggest = [...flow.steps].sort((a, b) => b.total - a.total)[0];
  const negatives = flow.steps.flatMap((s, k) =>
    open.has(`s${k}`) ? s.parts.filter((p) => p.value < -0.004) : [],
  );
  const t = flow.tie;
  const yearly = /^FY\d{2}$/.test(flow.period);

  return (
    <div className="mf-card">
      <div className="mf-bar">
        <h4 className="mf-h">{flowHeadline(flow, label)}</h4>
        {periods.length > 1 && (
          <label className="mf-per">
            {yearly ? "Year" : "Quarter"}
            <select
              className="sel sm"
              value={flow.period}
              onChange={(e) => setPick({ for: pageKey, p: e.target.value })}
            >
              {periods.map((p) => (
                <option key={p} value={p}>
                  {periodLabel(p)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {(flow.split || flow.steps.some((s) => s.parts.length > 1)) && (
        <div className="mf-chips" role="group" aria-label="Break down">
          <span>Break down:</span>
          {flow.split && choices.length < 2 && (
            <button
              type="button"
              aria-pressed={open.has("rev")}
              onClick={() => toggle("rev")}
            >
              <i aria-hidden="true">{open.has("rev") ? "−" : "+"}</i>
              {flow.split.label}
            </button>
          )}
          {choices.length > 1 && (
            <span
              ref={revWrap}
              className="mf-rev"
              onMouseEnter={() => showMenu({ at: "chip" })}
              onMouseLeave={hideSoon}
              onFocus={() => showMenu({ at: "chip" })}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  setMenu(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setMenu(null);
              }}
            >
              <button
                type="button"
                aria-pressed={open.has("rev")}
                aria-haspopup="menu"
                aria-expanded={menu?.at === "chip"}
                onClick={clickRevenue}
              >
                <i aria-hidden="true">{open.has("rev") ? "−" : "+"}</i>
                {open.has("rev") && flow.split ? flow.split.label : "Revenue"}
              </button>
              {menu?.at === "chip" && ways}
            </span>
          )}
          {flow.steps.map((s, k) =>
            s.parts.length > 1 ? (
              <button
                key={s.block}
                type="button"
                aria-pressed={open.has(`s${k}`)}
                onClick={() => toggle(`s${k}`)}
              >
                <i aria-hidden="true">{open.has(`s${k}`) ? "−" : "+"}</i>
                {s.block}
              </button>
            ) : null,
          )}
        </div>
      )}
      <div ref={stage} className="mf-stage">
        <div
          ref={el}
          className="mf-chart"
          role="img"
          aria-label={`Money flow for ${label}: revenue ${fCr(flow.revenue)} through ${flow.steps.map((s) => `${s.block} ${fCr(s.total)}`).join(", ")} to ${flow.ebitda < 0 ? `a loss of ${fCr(-flow.ebitda)}` : `EBITDA of ${fCr(flow.ebitda)}`}`}
        />
        {menu?.at === "chart" && (
          <div style={{ position: "absolute", left: menu.x, top: menu.y }}>
            {ways}
          </div>
        )}
      </div>
      {negatives.length > 0 && (
        <p className="mf-note">
          {negatives.map((p) => `${p.name} (${fCr(p.value, 2)})`).join(", ")} is
          netted against the rest of its block.
        </p>
      )}
      <div className="mf-reads">
        {flow.steps.map((s) => (
          <div key={s.block}>
            <span>{s.after}</span>
            <b>{fCr(s.sub)}</b>
            <em>{pctOf(s.sub, flow.revenue)} of revenue</em>
          </div>
        ))}
        {biggest && (
          <div>
            <span>Biggest cost</span>
            <b>{biggest.block}</b>
            <em>{pctOf(biggest.total, flow.revenue)} of revenue</em>
          </div>
        )}
      </div>
      {means.length > 0 && baseFlow && (
        <div className="mf-means">
          <h5>
            What it means, {periodLabel(baseFlow.period)} to {label}
          </h5>
          {means.map((m) => (
            <p key={m.c + m.t.slice(0, 20)}>
              <span className="chip">{CONCEPT_NAMES[m.c]}</span> {m.t}
            </p>
          ))}
        </div>
      )}
      <p className="mf-tie">
        {t.status === "ok" && (
          <span className="mf-ok" aria-hidden="true">
            ✓{" "}
          </span>
        )}
        {t.status === "worked" && (
          <span className="mf-warn" aria-hidden="true">
            ✓{" "}
          </span>
        )}
        {t.status === "issue" ? (
          <span className="mf-issue">Data issue</span>
        ) : (
          tieText(t, t.against)
        )}
        {flow.notes.map((n) => ` ${n}.`).join("")}
        {standard &&
          (ownMap === "unreadable"
            ? " Built from the standard P&L lines: this company's money flow map doesn't read. Load it again."
            : unmapped
              ? " Built from the standard P&L lines: the lines this company's money flow map names have no figures for these periods."
              : " Built from the standard P&L lines: this company has no money flow map yet.")}
      </p>
      {flow.issues.length > 0 && (
        <ul className="mf-issues">
          {flow.issues.map((x) => (
            <li key={x}>{x}.</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ] ?? ch,
  );
