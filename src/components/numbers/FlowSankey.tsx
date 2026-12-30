"use client";

// The money flow Sankey (2026-12-11), drawn from one Flow: revenue on the left, each cost block peeling off, EBITDA and
// PAT on the right. Shared by Numbers → Money flow and the money flow in a read (2026-12-22), so both look the same.

import { useMemo, useRef } from "react";
import { periodLabel } from "@/lib/domain/misHistory";
import { fCr, flowGraph, type Flow, type FlowNode } from "@/lib/domain/moneyFlow";
import { mixOver, reducedMotion, useEChart } from "../charts/echarts";
import { useNames } from "./names";

export const SHORT: Record<string, string> = {
  "Loss, funded by investors": "Loss, funded",
  "Cost of materials consumed": "Materials",
  "People and overheads": "People, overheads",
  "Materials and direct costs": "Materials, direct",
  "Depreciation, interest and tax": "Dep., interest, tax",
  "Exceptional and other items": "Exceptional, other",
};

export function FlowSankey({
  flow,
  open,
  onToggle,
  manyWays = false,
  ariaLabel,
  compact = false,
}: {
  flow: Flow;
  /** The open boxes: "rev" (revenue split), "s<k>" (a cost block's parts), "pat" (costs below EBITDA) */
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Revenue opens more than one way, chosen outside the chart (the tooltip then doesn't offer a click on revenue) */
  manyWays?: boolean;
  ariaLabel: string;
  /** Shorter, for a chart inside a read card */
  compact?: boolean;
}) {
  // Short labels (SPEC §15.20): a node named as a stored line shows that line's shown label.
  const names = useNames();
  const graph = useMemo(
    () => (flow ? flowGraph(flow, open) : null),
    [flow, open],
  );
  const el = useRef<HTMLDivElement | null>(null);
  const expandable = (n: FlowNode | undefined): string | null => {
    if (!n || !flow) return null;
    if (n.kind === "revenue") return flow.split ? "rev" : null;
    if (n.kind === "below") return (flow.below?.costs.length ?? 0) > 1 ? "pat" : null;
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
        el.current.style.height = compact ? `${Math.max(nar ? 360 : 300, maxCol * (nar ? 66 : 64))}px` : `${Math.max(nar ? 420 : 380, maxCol * (nar ? 78 : 86))}px`;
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
                  : n.kind === "ebitda" || n.kind === "pat"
                    ? c.green
                    : n.kind === "income"
                      ? c.gold
                      : n.kind === "below"
                        ? mixOver(c.grey, c.surface, open.has("pat") ? 0.55 : 0.7)
                        : c.coral;
      const byName = new Map(graph.nodes.map((n) => [n.name, n]));
      const flowNames = names.many(graph.nodes.map((n) => ({ key: n.name, label: n.name.replace(/​/g, "") })));
      const name = (s: string) => flowNames.get(s)?.shown ?? s.replace(/​/g, "");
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
            return `<b>${esc(name(p.name))}: ${fCr(n?.value ?? 0, 2)}</b><br>${Math.round(((n?.value ?? 0) / R) * 100)}% of revenue, ${esc(periodLabel(flow.period))}${e && !(e === "rev" && manyWays) ? `<br><span style="opacity:.7">Click to ${open.has(e) ? "close" : "break down"}</span>` : ""}`;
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
            // In a read's shorter chart thin boxes sit close, so the gap alone must hold a two-line label
            nodeGap: compact ? (nar ? 30 : 36) : maxCol > 3 ? (nar ? 26 : 30) : nar ? 14 : 18,
            layoutIterations: 0,
            draggable: false,
            data: graph.nodes.map((n) => ({
              name: n.name,
              depth: n.depth,
              itemStyle: { color: colour(n), borderWidth: 0 },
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
    [flow, graph, open, names, compact],
    (p) => {
      if (p.dataType !== "node" || !p.name) return;
      const e = expandable(graph?.nodes.find((n) => n.name === p.name));
      if (e) onToggle(e);
    },
  );

  return <div ref={el} className="mf-chart" role="img" aria-label={ariaLabel} />;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ] ?? ch,
  );
