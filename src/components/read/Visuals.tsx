"use client";

// A read's visuals (SPEC §17.5, schema 4): a flow of boxes, bars, stacked bars, a scatter, squares for a mix or a waterfall, each with its takeaway as
// the title and its source underneath. Plain SVG drawn at the figure's real width, so text stays the same
// size on a phone; the flow's boxes are HTML so their words wrap. The company is the accent, everything else grey.
// Every string is rendered as text. Geometry lives in lib/domain/readVisuals.ts.
import { Fragment, useEffect, useRef, useState } from "react";
import type { ReadVisual } from "@/lib/domain/read";
import { ReadMoneyFlow } from "./ReadMoneyFlow";
import { axisRange, fmtNum, logRange, logTicks, needsLog, placeLabels, linesCross, squarify, staggerLabels, textWidth, ticks, waterfallBars, withUnit, wrapText } from "@/lib/domain/readVisuals";

type Of<K extends ReadVisual["kind"]> = Extract<ReadVisual, { kind: K }>;
interface Tip {
  x: number;
  y: number;
  head: string;
  lines: string[];
}
type ShowTip = (t: Tip | null) => void;

const FONT = 11;

export function ReadVisualCard({ v }: { v: ReadVisual }) {
  return (
    <figure className="viz" aria-label={v.title}>
      <p className="viz-title">{v.title}</p>
      {v.kind === "FLOW" ? <Flow v={v} /> : v.kind === "MONEYFLOW" ? <ReadMoneyFlow v={v} /> : v.kind === "TREEMAP" ? <Treemap v={v} /> : v.kind === "DONUT" ? <Donut v={v} /> : <Plot v={v} />}
      <figcaption className="viz-source">Source: {v.source.replace(/^source:\s*/i, "")}</figcaption>
    </figure>
  );
}

// ─── Flow ───────────────────────────────────────────────────────────────────

/** Rows of boxes joined by arrows; on a narrow card a row turns into a column (globals.css, .viz-flow). */
function Flow({ v }: { v: Of<"FLOW"> }) {
  return (
    <div className="viz-flows">
      {v.rows.map((row, i) => (
        <ol key={i} className={`viz-flow viz-n${row.length}`}>
          {row.map((n, j) => (
            <li key={j}>
              {j > 0 && (
                <svg className="viz-arrow" width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
                  <path d="M1 6h14M11 2l4.5 4L11 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              <div className={`viz-node${n.highlight ? " on" : ""}`}>
                <b>{n.label}</b>
                {(n.sub ?? []).map((s, k) => (
                  <span key={k}>{s}</span>
                ))}
              </div>
            </li>
          ))}
        </ol>
      ))}
      {v.note && <p className="viz-note">{v.note}</p>}
    </div>
  );
}

// ─── Charts ─────────────────────────────────────────────────────────────────

/** Measures the card, draws the chart at that width and shows one tooltip for the mark under the pointer or in focus. */
function Plot({ v }: { v: Exclude<ReadVisual, { kind: "FLOW" | "TREEMAP" | "DONUT" | "MONEYFLOW" }> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<Tip | null>(null);
  // How far a crowded chart is scrolled sideways, so the tooltip stays over its mark.
  const [scrolled, setScrolled] = useState(0);
  const at = (tip?.x ?? 0) - scrolled;
  const scroll = (left: number) => {
    if (left === scrolled) return;
    setScrolled(left);
    setTip(null);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      setWidth(Math.floor(e?.contentRect.width ?? 0));
      setTip(null); // it was placed for the old width
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // One stack on its own reads better lying down, and its labels name every part, so it needs no legend.
  const single = v.kind === "STACKED_BARS" && v.categories.length === 1;
  return (
    <>
      {(v.kind === "BARS" || v.kind === "STACKED_BARS" || v.kind === "LINE") && !single && v.series.length > 1 && (
        <ul className="viz-legend">
          {v.series.map((s, i) => (
            <li key={i}>
              <span className={`viz-key ${tone(v.series, i)}`} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="viz-plot" onPointerLeave={() => setTip(null)}>
        {width > 0 &&
          (v.kind === "SCATTER" ? (
            <Scatter v={v} width={width} tip={setTip} />
          ) : v.kind === "WATERFALL" ? (
            <Waterfall v={v} width={width} tip={setTip} />
          ) : v.kind === "LINE" ? (
            <Lines v={v} width={width} tip={setTip} />
          ) : v.kind === "DUMBBELL" ? (
            <Dumbbell v={v} width={width} tip={setTip} />
          ) : single ? (
            <ShareBar v={v as Of<"STACKED_BARS">} width={width} tip={setTip} />
          ) : (
            <Bars v={v} width={width} tip={setTip} onScroll={scroll} />
          ))}
        {tip && (
          <div className="viz-tip" role="presentation" style={{ top: tip.y, left: at, transform: `translate(${at < 90 ? "0" : at > width - 90 ? "-100%" : "-50%"}, calc(-100% - 8px))` }}>
            <b>{tip.head}</b>
            {tip.lines.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The company's series is the accent; the others take greys in order. A second highlighted series is a lighter accent. */
function tone(series: { highlight?: boolean }[], i: number): string {
  const same = series.slice(0, i).filter((s) => !!s.highlight === !!series[i]?.highlight).length;
  return `${series[i]?.highlight ? "viz-on" : "viz-off"}${Math.min(same, 2)}`;
}

/** What makes a mark hoverable, tappable and reachable by keyboard, with the same words for all three. */
const markProps = (t: Tip, show: ShowTip) => ({
  tabIndex: 0,
  role: "img",
  "aria-label": [t.head, ...t.lines].join(", "),
  className: "viz-mark",
  onPointerEnter: () => show(t),
  onPointerMove: () => show(t),
  onPointerDown: () => show(t),
  onFocus: () => show(t),
  onBlur: () => show(null),
});

/** A bar from the baseline to its end: 4px corners at the end, square at the baseline. */
function barPath(x: number, w: number, from: number, to: number): string {
  const r = Math.min(4, w / 2, Math.abs(to - from));
  const d = to < from ? 1 : -1; // up or down
  return `M${x} ${from}V${to + d * r}Q${x} ${to} ${x + r} ${to}H${x + w - r}Q${x + w} ${to} ${x + w} ${to + d * r}V${from}Z`;
}

function Bars({ v, width, tip, onScroll }: { v: Of<"BARS"> | Of<"STACKED_BARS">; width: number; tip: ShowTip; onScroll: (left: number) => void }) {
  const stacked = v.kind === "STACKED_BARS";
  const n = v.categories.length;
  const cols = stacked ? 1 : v.series.length;
  const totals = v.categories.map((_, i) => v.series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const all = stacked ? totals : v.series.flatMap((s) => s.values);
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all) || (lo < 0 ? 0 : 1);
  const T = ticks(lo, hi).filter((t) => t >= lo && t <= hi);

  // Room for every label: the longest word of a category, and every bar's figure. A crowded chart scrolls sideways.
  const left = Math.max(...T.map((t) => textWidth(fmtNum(t), FONT))) + 10;
  const word = Math.max(...v.categories.flatMap((c) => c.split(/\s+/)).map((w) => Math.min(textWidth(w, FONT), 80)));
  const figure = Math.max(...all.map((x) => textWidth(fmtNum(x), FONT)));
  const slot = Math.max(Math.floor((width - left - 4) / n), word + 8, cols * Math.max(12, figure + 4) + 10);
  const W = Math.max(width, left + slot * n + 4);
  const bar = Math.min(24, (slot - 10) / cols - 2);
  const pitch = Math.max(bar + 2, Math.min(figure + 4, (slot - 10) / cols));

  const labels = v.categories.map((c) => wrapText(c, slot - 6, FONT));
  const top = 22;
  const plot = 170;
  const bottom = Math.max(...labels.map((l) => l.length)) * 14 + 8;
  const under = lo < 0 ? 14 : 0; // a negative bar's figure sits under its end
  const y = (x: number) => top + ((hi - x) / (hi - lo)) * plot;
  const H = top + plot + under + bottom;

  return (
    <div className="viz-scroll" onScroll={(e) => onScroll(e.currentTarget.scrollLeft)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${v.title} (${v.unit})`}>
        <text className="viz-unit" x={0} y={10}>
          {v.unit}
        </text>
        {T.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "viz-base" : "viz-grid"} x1={left} x2={W} y1={y(t)} y2={y(t)} />
            <text className="viz-tick" x={left - 6} y={y(t) + 4} textAnchor="end">
              {fmtNum(t)}
            </text>
          </g>
        ))}
        {v.categories.map((c, i) => {
          const cx = left + slot * i + slot / 2;
          let up = 0;
          return (
            <Fragment key={i}>
              {v.series.map((s, j) => {
                const x = s.values[i] ?? 0;
                const from = stacked ? up : 0;
                up += x;
                const bx = stacked ? cx - bar / 2 : cx - (pitch * cols) / 2 + pitch * j + (pitch - bar) / 2;
                const y0 = y(from);
                const y1 = y(from + x);
                // A gap of 2px separates stacked parts; only the top part has the rounded end.
                const last = !stacked || v.series.slice(j + 1).every((z) => !z.values[i]);
                const lift = stacked && from > 0 && y0 - y1 > 3 ? 2 : 0;
                const t: Tip = {
                  x: bx + bar / 2,
                  // Above the figure on the bar's end, never over it.
                  y: Math.min(y0, y1) - (last && x >= 0 ? 12 : 0),
                  head: withUnit(x, v.unit),
                  lines: [v.series.length > 1 ? `${s.name}, ${c}` : c, ...(stacked && v.series.length > 1 ? [`Total ${withUnit(totals[i] ?? 0, v.unit)}`] : [])],
                };
                const inside = stacked && v.series.length > 1 && y0 - y1 >= 18 && textWidth(fmtNum(x), 10) <= bar - 2;
                return (
                  <g key={j} {...markProps(t, tip)}>
                    <rect className="viz-hit" x={bx - 2} width={bar + 4} y={Math.min(y0, y1) - (stacked ? 0 : 6)} height={Math.abs(y1 - y0) + (stacked ? 0 : 12)} />
                    {x !== 0 && (
                      <path
                        className={`viz-bar ${x < 0 ? "viz-neg" : tone(v.series, j)}`}
                        d={last ? barPath(bx, bar, y0 - lift, y1) : `M${bx} ${y0 - lift}H${bx + bar}V${y1}H${bx}Z`}
                      />
                    )}
                    {inside && (
                      <text className={`viz-in ${tone(v.series, j)}`} x={bx + bar / 2} y={(y0 - lift + y1) / 2 + 3.5} textAnchor="middle">
                        {fmtNum(x)}
                      </text>
                    )}
                    {!stacked && (
                      <text className="viz-val" x={bx + bar / 2} y={x < 0 ? y1 + 14 : y1 - 5} textAnchor="middle">
                        {fmtNum(x)}
                      </text>
                    )}
                  </g>
                );
              })}
              {stacked && (
                <text className="viz-val" x={cx} y={y(totals[i] ?? 0) - 5} textAnchor="middle">
                  {fmtNum(totals[i] ?? 0)}
                </text>
              )}
              <text className="viz-cat" textAnchor="middle">
                {(labels[i] ?? []).map((l, k) => (
                  <tspan key={k} x={cx} y={top + plot + under + 16 + k * 14}>
                    {l}
                  </tspan>
                ))}
              </text>
            </Fragment>
          );
        })}
      </svg>
    </div>
  );
}

/** A stack with one category: one bar lying down, filled to 100%, its labels staggered underneath. */
function ShareBar({ v, width, tip }: { v: Of<"STACKED_BARS">; width: number; tip: ShowTip }) {
  const category = v.categories[0] ?? "";
  const sum = v.series.reduce((s, x) => s + (x.values[0] ?? 0), 0);
  // Figures already in % that stop short of 100 leave the rest of the bar empty instead of being stretched.
  const percent = v.unit.trim().startsWith("%");
  const whole = percent ? Math.max(sum, sum > 99 ? 0 : 100) : sum;
  const share = (x: number) => (whole ? x / whole : 0);
  const top = 22;
  const bar = 30;
  const parts = v.series.map((s, i) => {
    const value = s.values[0] ?? 0;
    const x = v.series.slice(0, i).reduce((a, z) => a + share(z.values[0] ?? 0), 0) * width;
    const figure = percent ? withUnit(value, v.unit) : `${withUnit(value, v.unit)} (${fmtNum(Math.round(share(value) * 100))}%)`;
    const lines = wrapText(`${s.name}: ${figure}`, Math.min(width - 18, 260), 12);
    return { name: s.name, value, figure, x, w: share(value) * width, lines };
  });
  const labels = parts.map((p) => ({ at: p.x + p.w / 2, w: Math.max(...p.lines.map((l) => textWidth(l, 12.5))) }));
  const staggered = staggerLabels(labels, width);
  // Where lines would run through words (a narrow card), the labels become a list keyed by colour.
  const list = linesCross(labels, staggered);
  const spots = list ? labels.map((_, row) => ({ x: 18, row })) : staggered;
  const rowH = Math.max(...parts.map((p) => p.lines.length)) * 15 + 8;
  const under = top + bar + 12;
  const H = under + (Math.max(...spots.map((s) => s.row)) + 1) * rowH;
  return (
    <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={`${v.title} (${v.unit})`}>
      <text className="viz-unit" x={0} y={10}>
        {percent ? `${category}, ${v.unit}` : `${category}, total ${withUnit(sum, v.unit)}`}
      </text>
      <rect className="viz-track" x={0} y={top} width={width} height={bar} />
      {parts.map((p, i) => {
        const spot = spots[i];
        if (!spot) return null;
        const y = under + spot.row * rowH;
        const at = p.x + p.w / 2;
        const t: Tip = { x: at, y: top, head: p.figure, lines: [`${p.name}, ${category}`] };
        return (
          <g key={i} {...markProps(t, tip)}>
            {p.value > 0 && <rect className={`viz-bar ${tone(v.series, i)}`} x={p.x + (i > 0 ? 1 : 0)} y={top} width={Math.max(1, p.w - (i > 0 ? 2 : 1))} height={bar} />}
            {list ? (
              <rect className={`viz-bar ${tone(v.series, i)}`} x={0} y={y + 2} width={10} height={10} rx={2} />
            ) : (
              <line className="viz-leader" x1={at} x2={at} y1={top + bar} y2={y} />
            )}
            <text className={`viz-pt${v.series[i]?.highlight ? " on" : ""}`}>
              {p.lines.map((l, k) => (
                <tspan key={k} x={spot.x} y={y + 12 + k * 15}>
                  {l}
                </tspan>
              ))}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Scatter({ v, width, tip }: { v: Of<"SCATTER">; width: number; tip: ShowTip }) {
  const xs = v.points.map((p) => p.x);
  const log = needsLog(xs);
  const [x0, x1] = log ? logRange(xs) : axisRange(xs);
  const [y0, y1] = axisRange(v.points.map((p) => p.y));
  const tx = log ? logTicks(x0, x1, width < 420 ? 5 : 9) : ticks(x0, x1, width < 420 ? 4 : 6).filter((t) => t >= x0 && t <= x1);
  const ty = ticks(y0, y1, 5).filter((t) => t >= y0 && t <= y1);
  const left = Math.max(...ty.map((t) => textWidth(fmtNum(t), FONT))) + 10;
  const area = { x: left, y: 24, w: width - left - 12, h: 180 };
  const H = area.y + area.h + 40;
  const px = (x: number) => area.x + (log ? Math.log(x / x0) / Math.log(x1 / x0) : (x - x0) / (x1 - x0)) * area.w;
  const py = (y: number) => area.y + ((y1 - y) / (y1 - y0)) * area.h;
  const pts = v.points.map((p) => ({ x: px(p.x), y: py(p.y), w: textWidth(p.label, 12) + 4, highlight: !!p.highlight }));
  const spots = placeLabels(pts, area, { r: 6, h: 15 });
  // The company is drawn last, on top of a neighbour it touches.
  const order = v.points.map((_, i) => i).sort((a, b) => Number(!!v.points[a]?.highlight) - Number(!!v.points[b]?.highlight));
  const named = (a: { label: string; unit?: string }) => (a.unit ? `${a.label} (${a.unit})` : a.label);
  const across = log ? `${v.x.label}${v.x.unit ? `, ${v.x.unit}` : ""} (log scale)` : named(v.x);
  return (
    <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={`${v.title}. ${named(v.y)} against ${across}`}>
      <text className="viz-unit" x={0} y={10}>
        {named(v.y)}
      </text>
      {ty.map((t) => (
        <g key={t}>
          <line className="viz-grid" x1={area.x} x2={area.x + area.w} y1={py(t)} y2={py(t)} />
          <text className="viz-tick" x={left - 6} y={py(t) + 4} textAnchor="end">
            {fmtNum(t)}
          </text>
        </g>
      ))}
      <line className="viz-base" x1={area.x} x2={area.x + area.w} y1={area.y + area.h} y2={area.y + area.h} />
      {tx.map((t) => (
        <text key={t} className="viz-tick" x={px(t)} y={area.y + area.h + 16} textAnchor={px(t) > width - 20 ? "end" : "middle"}>
          {fmtNum(t)}
        </text>
      ))}
      <text className="viz-unit" x={area.x + area.w} y={H - 6} textAnchor="end">
        {across}
      </text>
      {spots.map((l, i) => {
        const at = pts[i];
        if (!at || !l.leader) return null;
        // From the point to the nearest edge of its label, under every word.
        return <line key={i} className="viz-leader" x1={at.x} y1={at.y} x2={Math.min(Math.max(at.x, l.x), l.x + l.w)} y2={Math.min(Math.max(at.y, l.y + 2), l.y + l.h - 2)} />;
      })}
      {order.map((i) => {
        const p = v.points[i];
        const at = pts[i];
        const l = spots[i];
        if (!p || !at || !l) return null;
        const t: Tip = { x: at.x, y: at.y - 6, head: p.label, lines: [`${v.x.label}: ${withUnit(p.x, v.x.unit)}`, `${v.y.label}: ${withUnit(p.y, v.y.unit)}`] };
        // The words start at the edge nearest the point, so they sit close to it.
        const side = l.x > at.x ? "start" : l.x + l.w < at.x ? "end" : "middle";
        return (
          <g key={i} {...markProps(t, tip)}>
            <circle className="viz-hit" cx={at.x} cy={at.y} r={12} />
            <circle className={`viz-dot ${p.highlight ? "viz-on0" : "viz-off0"}`} cx={at.x} cy={at.y} r={p.highlight ? 6 : 5} />
            <text className={`viz-pt${p.highlight ? " on" : ""}`} x={side === "start" ? l.x : side === "end" ? l.x + l.w : l.x + l.w / 2} y={l.y + 11.5} textAnchor={side}>
              {p.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ─── Squares and waterfall (2026-12-21) ─────────────────────────────────────

/**
 * Squares for a mix: each group (segments, channels, a market and its players) is a box cut into tiles by share. The
 * tiles are HTML so their words wrap; a tile too small for words shows its share, and is named in the line under the box.
 */
function Treemap({ v }: { v: Of<"TREEMAP"> }) {
  return (
    <div className={`viz-tm viz-tm${v.groups.length}`}>
      {v.groups.map((g, gi) => {
        const tiles = [...g.tiles].sort((a, b) => b.value - a.value);
        const sum = tiles.reduce((a, t) => a + t.value, 0);
        // Figures already in % that add up to about 100 are shown as given, not re-based.
        const asGiven = v.unit.trim().startsWith("%") && sum >= 95 && sum <= 105;
        const pct = (x: number) => Math.round(asGiven ? x : (x / sum) * 100);
        const boxes = squarify(tiles.map((t) => t.value), 2);
        const small = tiles.filter((_, i) => (boxes[i]?.w ?? 0) * (boxes[i]?.h ?? 0) < 0.045);
        let off = 0;
        return (
          <div key={gi} className="viz-tm-group">
            <p className="viz-tm-head">
              <b>{g.name}</b>
              {g.total && <span>{g.total}</span>}
            </p>
            <div className="viz-tm-box" role="list" aria-label={`${g.name}, ${v.unit}`}>
              {tiles.map((t, i) => {
                const b = boxes[i];
                if (!b) return null;
                const tiny = small.includes(t);
                const tone = t.highlight ? "on" : `off${off++ % 3}`;
                return (
                  <div
                    key={i}
                    role="listitem"
                    className={`viz-tile viz-t-${tone}${tiny ? " tiny" : ""}`}
                    style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                    title={`${t.label}: ${withUnit(t.value, v.unit)} (${pct(t.value)}%)`}
                    aria-label={`${t.label}: ${withUnit(t.value, v.unit)}, ${pct(t.value)}%`}
                  >
                    {!tiny && <span className="viz-tile-l">{t.label}</span>}
                    <span className="viz-tile-p">{pct(t.value)}%</span>
                    {!tiny && t.note && b.h * b.w > 0.12 && <span className="viz-tile-n">{t.note}</span>}
                  </div>
                );
              })}
            </div>
            {small.length > 0 && <p className="viz-tm-rest">{small.map((t) => `${t.label} ${pct(t.value)}%`).join(", ")}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** A value walked down: START and TOTAL stand on the base, each step floats from the running total, losses in brick. */
function Waterfall({ v, width, tip }: { v: Of<"WATERFALL">; width: number; tip: ShowTip }) {
  const bars = waterfallBars(v.steps);
  const all = bars.flatMap((b) => [b.from, b.to]);
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all) || 1;
  const n = v.steps.length;
  const slot = Math.max(width / n, 64);
  const W = Math.max(width, slot * n);
  const bar = Math.min(72, slot * 0.6);
  const labels = v.steps.map((s) => wrapText(s.label, slot - 6, FONT));
  const top = 24;
  const plot = 150;
  const y = (x: number) => top + ((hi - x) / (hi - lo)) * plot;
  const H = top + plot + 16 + Math.max(...labels.map((l) => l.length)) * 14 + 6;
  return (
    <div className="viz-scroll">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${v.title} (${v.unit})`}>
        <text className="viz-unit" x={0} y={10}>
          {v.unit}
        </text>
        <line className="viz-base" x1={0} x2={W} y1={y(0)} y2={y(0)} />
        {v.steps.map((s, i) => {
          const b = bars[i];
          if (!b) return null;
          const cx = slot * i + slot / 2;
          const y0 = y(Math.max(b.from, b.to));
          const y1 = y(Math.min(b.from, b.to));
          const stands = s.kind !== "STEP";
          const tone = s.highlight || (s.kind === "TOTAL" && i === n - 1) ? "viz-on0" : stands ? "viz-off0" : b.shown < 0 ? "viz-neg" : "viz-off1";
          const next = bars[i + 1];
          const figure = `${!stands && b.shown > 0 ? "+" : ""}${fmtNum(b.shown)}`;
          const t: Tip = { x: cx, y: y0 - 12, head: withUnit(b.shown, v.unit), lines: [s.label] };
          return (
            <g key={i} {...markProps(t, tip)}>
              <rect className="viz-hit" x={cx - bar / 2 - 2} width={bar + 4} y={y0 - 14} height={Math.max(y1 - y0, 2) + 14} />
              <rect className={`viz-bar ${tone}`} x={cx - bar / 2} width={bar} y={y0} height={Math.max(y1 - y0, 2)} rx={3} />
              {next && i < n - 1 && <line className="viz-leader" strokeDasharray="3 3" x1={cx + bar / 2} x2={cx + slot - bar / 2} y1={y(b.to)} y2={y(b.to)} />}
              <text className="viz-val" x={cx} y={y0 - 5} textAnchor="middle">
                {figure}
              </text>
              <text className="viz-cat" textAnchor="middle">
                {(labels[i] ?? []).map((l, k) => (
                  <tspan key={k} x={cx} y={top + plot + 16 + k * 14}>
                    {l}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ─── Donut, line and dumbbell (2026-12-21) ──────────────────────────────────

/** A slice of a ring from angle a0 to a1 (radians, 0 at twelve o'clock), outer radius r, inner radius ri. */
function arc(cx: number, cy: number, r: number, ri: number, a0: number, a1: number): string {
  const p = (rad: number, a: number) => `${cx + rad * Math.sin(a)} ${cy - rad * Math.cos(a)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r, a0)}A${r} ${r} 0 ${big} 1 ${p(r, a1)}L${p(ri, a1)}A${ri} ${ri} 0 ${big} 0 ${p(ri, a0)}Z`;
}

/** Shares of one whole: a small ring beside a list of its parts with their shares. The company's slice is the accent. */
function Donut({ v }: { v: Extract<ReadVisual, { kind: "DONUT" }> }) {
  const sum = v.slices.reduce((a, s) => a + s.value, 0);
  const asGiven = v.unit.trim().startsWith("%") && sum >= 95 && sum <= 105;
  const pct = (x: number) => Math.round(asGiven ? x : (x / sum) * 100);
  const size = 168;
  const c = size / 2;
  const ends = v.slices.map((_, i) => (v.slices.slice(0, i + 1).reduce((a, s) => a + s.value, 0) / sum) * Math.PI * 2);
  const parts = v.slices.map((s, i) => {
    const greys = v.slices.slice(0, i).filter((x) => !x.highlight).length;
    const tone = s.highlight ? "on" : `off${greys % 3}`;
    return { s, a0: i ? (ends[i - 1] ?? 0) : 0, a1: Math.min(ends[i] ?? 0, Math.PI * 2 - 1e-4), tone };
  });
  return (
    <div className="viz-donut">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${v.title}: ${v.slices.map((s) => `${s.label} ${pct(s.value)}%`).join(", ")}`}>
        {parts.map((p, i) => (
          <path key={i} className={`viz-slice viz-t-${p.tone}`} d={arc(c, c, c - 2, c * 0.58, p.a0, p.a1)}>
            <title>{`${p.s.label}: ${withUnit(p.s.value, v.unit)} (${pct(p.s.value)}%)`}</title>
          </path>
        ))}
        {v.center && (
          <text className="viz-donut-c" x={c} y={c + 5} textAnchor="middle">
            {v.center}
          </text>
        )}
      </svg>
      <ul className="viz-donut-list">
        {parts.map((p, i) => (
          <li key={i} className={p.s.highlight ? "on" : ""}>
            <span className={`viz-donut-key viz-t-${p.tone}`} aria-hidden="true" />
            <span className="viz-donut-l">{p.s.label}</span>
            <b>{pct(p.s.value)}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Up to four series over time on one axis, each named at its end; the company's line is the accent. */
function Lines({ v, width, tip }: { v: Extract<ReadVisual, { kind: "LINE" }>; width: number; tip: ShowTip }) {
  const all = v.series.flatMap((s) => s.values);
  const lo = Math.min(0, ...all);
  const hi = Math.max(...all) || 1;
  const T = ticks(lo, hi).filter((t) => t >= lo && t <= hi);
  const left = Math.max(...T.map((t) => textWidth(fmtNum(t), FONT))) + 10;
  const right = Math.min(130, Math.max(...v.series.map((s) => textWidth(s.name, 12))) + 14);
  const n = v.categories.length;
  const W = Math.max(width, left + right + n * 34);
  const top = 22;
  const plot = 160;
  const x = (i: number) => left + 8 + (i * (W - left - right - 16)) / Math.max(n - 1, 1);
  const y = (val: number) => top + ((hi - val) / (hi - lo || 1)) * plot;
  const H = top + plot + 30;
  const step = Math.ceil(n / Math.max(2, Math.floor((W - left - right) / 56)));
  return (
    <div className="viz-scroll">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${v.title} (${v.unit})`}>
        <text className="viz-unit" x={0} y={10}>
          {v.unit}
        </text>
        {T.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "viz-base" : "viz-grid"} x1={left} x2={W - right} y1={y(t)} y2={y(t)} />
            <text className="viz-tick" x={left - 6} y={y(t) + 4} textAnchor="end">
              {fmtNum(t)}
            </text>
          </g>
        ))}
        {v.categories.map((c, i) =>
          i % step === 0 || i === n - 1 ? (
            <text key={i} className="viz-cat" x={x(i)} y={top + plot + 18} textAnchor="middle">
              {c}
            </text>
          ) : null,
        )}
        {v.series.map((s, j) => {
          const tone = tone4(v.series, j);
          const last = s.values[s.values.length - 1] ?? 0;
          return (
            <g key={j}>
              <path className={`viz-line ${tone}`} d={s.values.map((val, i) => `${i ? "L" : "M"}${x(i)} ${y(val)}`).join("")} />
              {s.values.map((val, i) => (
                <circle
                  key={i}
                  {...markProps({ x: x(i), y: y(val) - 6, head: withUnit(val, v.unit), lines: [v.series.length > 1 ? `${s.name}, ${v.categories[i] ?? ""}` : (v.categories[i] ?? "")] }, tip)}
                  className={`viz-mark viz-dot ${tone}`}
                  cx={x(i)}
                  cy={y(val)}
                  r={s.highlight ? 3.5 : 2.5}
                />
              ))}
              <text className={`viz-pt${s.highlight ? " on" : ""}`} x={x(n - 1) + 8} y={y(last) + 4}>
                {s.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const tone4 = (series: { highlight?: boolean }[], i: number) => (series[i]?.highlight ? "viz-on0" : `viz-off${Math.min(series.slice(0, i).filter((s) => !s.highlight).length, 2)}`);

/** Each row moved from one figure to another: a grey dot for the first, an accent or dark dot for the second. */
function Dumbbell({ v, width, tip }: { v: Extract<ReadVisual, { kind: "DUMBBELL" }>; width: number; tip: ShowTip }) {
  const all = v.rows.flatMap((r) => [r.a, r.b]);
  const lo = Math.min(0, ...all);
  const hi = Math.max(...all) || 1;
  const T = ticks(lo, hi).filter((t) => t >= lo && t <= hi);
  const label = Math.min(170, Math.max(...v.rows.map((r) => textWidth(r.label, 12))) + 12);
  const left = label;
  const right = 16;
  const rowH = 26;
  const top = 26;
  const x = (val: number) => left + ((val - lo) / (hi - lo || 1)) * (width - left - right);
  const H = top + v.rows.length * rowH + 22;
  return (
    <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="group" aria-label={`${v.title} (${v.unit})`}>
      <text className="viz-unit" x={0} y={10}>
        {v.unit}
      </text>
      <g className="viz-dkey">
        <circle className="viz-dot viz-off0" cx={width - 150} cy={7} r={4} />
        <text className="viz-tick" x={width - 142} y={11}>
          {v.from}
        </text>
        <circle className="viz-dot viz-on0" cx={width - 72} cy={7} r={4} />
        <text className="viz-tick" x={width - 64} y={11}>
          {v.to}
        </text>
      </g>
      {T.map((t) => (
        <g key={t}>
          <line className={t === 0 ? "viz-base" : "viz-grid"} x1={x(t)} x2={x(t)} y1={top - 6} y2={top + v.rows.length * rowH} />
          <text className="viz-tick" x={x(t)} y={H - 4} textAnchor="middle">
            {fmtNum(t)}
          </text>
        </g>
      ))}
      {v.rows.map((r, i) => {
        const cy = top + i * rowH + rowH / 2;
        const t: Tip = { x: x(r.b), y: cy - 8, head: r.label, lines: [`${v.from}: ${withUnit(r.a, v.unit)}`, `${v.to}: ${withUnit(r.b, v.unit)}`] };
        return (
          <g key={i} {...markProps(t, tip)}>
            <rect className="viz-hit" x={0} y={cy - rowH / 2} width={width} height={rowH} />
            <text className={`viz-pt${r.highlight ? " on" : ""}`} x={0} y={cy + 4}>
              {r.label}
            </text>
            <line className="viz-leader" x1={x(r.a)} x2={x(r.b)} y1={cy} y2={cy} strokeWidth={2} />
            <circle className="viz-dot viz-off0" cx={x(r.a)} cy={cy} r={5} />
            <circle className={`viz-dot ${r.highlight ? "viz-on0" : "viz-off2"}`} cx={x(r.b)} cy={cy} r={5.5} />
          </g>
        );
      })}
    </svg>
  );
}
