"use client";

// ECharts for the money flow and Analyse (2026-12-11): the core with the SVG renderer, loaded only where a chart is on
// screen. Colours are read from the CSS tokens at draw time, so light and dark both work; the chart redraws when the
// theme or its width changes.

import { useEffect, useRef, useState, type RefObject } from "react";
import type { EChartsType } from "echarts/core";

type ECore = typeof import("echarts/core");
let loading: Promise<ECore> | null = null;
function loadECharts(): Promise<ECore> {
  loading ??= Promise.all([import("echarts/core"), import("echarts/charts"), import("echarts/components"), import("echarts/renderers")]).then(([core, charts, comps, renderers]) => {
    core.use([charts.SankeyChart, charts.BarChart, charts.LineChart, charts.ScatterChart, charts.CustomChart, charts.HeatmapChart, comps.VisualMapComponent, comps.TooltipComponent, comps.GridComponent, comps.LegendComponent, comps.MarkLineComponent, comps.MarkAreaComponent, comps.AxisPointerComponent, renderers.SVGRenderer]);
    return core;
  });
  return loading;
}

/** The tokens charts use, as computed colours ("rgb(…)"). */
export interface Tokens {
  ink: string;
  ink2: string;
  muted: string;
  rule: string;
  paper: string;
  surface: string;
  green: string;
  onGreen: string;
  s3: string;
  s4: string;
  coral: string;
  gold: string;
  blue: string;
  grey: string;
  sans: string;
  display: string;
}

/** A token's computed colour, read through a hidden probe so color-mix and dark mode resolve. */
export function readTokens(el: HTMLElement): Tokens {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.appendChild(probe);
  const c = (v: string) => {
    probe.style.color = `var(${v})`;
    return getComputedStyle(probe).color;
  };
  const cs = getComputedStyle(el);
  const t: Tokens = {
    ink: c("--ink"),
    ink2: c("--ink-2"),
    muted: c("--muted"),
    rule: c("--rule"),
    paper: c("--paper"),
    surface: c("--surface"),
    green: c("--green"),
    onGreen: c("--on-green"),
    s3: c("--s3"),
    s4: c("--s4"),
    coral: c("--coral"),
    gold: c("--gold-fill"),
    blue: c("--fs-dt"),
    grey: c("--fs-mfg"),
    sans: cs.getPropertyValue("--sans").trim() || "system-ui, sans-serif",
    display: cs.getPropertyValue("--display").trim() || cs.getPropertyValue("--sans").trim() || "system-ui, sans-serif",
  };
  probe.remove();
  return t;
}

/** A colour at `a` of its strength over the surface (the prototype's mix()), from two computed rgb() colours. */
export function mixOver(colour: string, surface: string, a: number): string {
  const p = (s: string) => (s.match(/[\d.]+/g) ?? ["0", "0", "0"]).slice(0, 3).map(Number);
  const x = p(colour);
  const y = p(surface);
  return `rgb(${x.map((v, i) => Math.round(v * a + (y[i] ?? 0) * (1 - a))).join(",")})`;
}

/** Redraws on a theme switch (the app's data-theme or the system's) as well as on width. */
function useThemeTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const bump = () => setTick((n) => n + 1);
    mq.addEventListener("change", bump);
    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      mq.removeEventListener("change", bump);
      mo.disconnect();
    };
  }, []);
  return tick;
}

/** What a click or hover on a chart item tells: the item, and where the pointer is inside the chart. */
export type EChartEvent = { dataType?: string; name?: string; event?: { offsetX?: number; offsetY?: number } };

/**
 * Draws `build(tokens, width)` into the element; `onClick` gets ECharts' click params, `onHover` the item the pointer
 * goes onto (null when it leaves one). The option is rebuilt when `deps` change, the theme changes or the width changes.
 */
export function useEChart(
  ref: RefObject<HTMLDivElement | null>,
  build: (t: Tokens, width: number) => Record<string, unknown> | null,
  deps: readonly unknown[],
  onClick?: (p: EChartEvent) => void,
  onHover?: (p: EChartEvent | null) => void,
): void {
  const chart = useRef<EChartsType | null>(null);
  const [width, setWidth] = useState(0);
  const theme = useThemeTick();
  const click = useRef(onClick);
  const hover = useRef(onHover);
  useEffect(() => {
    click.current = onClick;
    hover.current = onHover;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  useEffect(() => {
    const el = ref.current;
    if (!el || width === 0) return;
    let gone = false;
    void loadECharts().then((ec) => {
      if (gone || !ref.current) return;
      const opt = build(readTokens(el), width);
      if (!opt) return;
      let c = chart.current;
      if (!c || c.isDisposed()) {
        c = ec.init(el, null, { renderer: "svg" });
        chart.current = c;
        c.on("click", (p) => click.current?.(p as EChartEvent));
        c.on("mouseover", (p) => hover.current?.(p as EChartEvent));
        c.on("mouseout", () => hover.current?.(null));
      }
      c.setOption(opt, { notMerge: true });
      c.resize();
    });
    return () => {
      gone = true;
    };
    // build is a fresh closure each render; deps name what it reads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, width, theme]);
  useEffect(
    () => () => {
      chart.current?.dispose();
      chart.current = null;
    },
    [],
  );
}

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
