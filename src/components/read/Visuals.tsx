"use client";

// A read's visuals (SPEC §17.5, schema 4): a flow of boxes, bars, stacked bars or a scatter, each with its takeaway as
// the title and its source underneath. Plain SVG drawn at the figure's real width, so text stays the same
// size on a phone; the flow's boxes are HTML so their words wrap. The company is the accent, everything else grey.
// Every string is rendered as text. Geometry lives in lib/domain/readVisuals.ts.
import { Fragment, useEffect, useRef, useState } from "react";
import type { ReadVisual } from "@/lib/domain/read";
import { axisRange, fmtNum, logRange, logTicks, needsLog, placeLabels, linesCross, staggerLabels, textWidth, ticks, withUnit, wrapText } from "@/lib/domain/readVisuals";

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
      {v.kind === "FLOW" ? <Flow v={v} /> : <Plot v={v} />}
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
function Plot({ v }: { v: Exclude<ReadVisual, { kind: "FLOW" }> }) {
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
      {v.kind !== "SCATTER" && !single && v.series.length > 1 && (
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
        {width > 0 && (v.kind === "SCATTER" ? <Scatter v={v} width={width} tip={setTip} /> : single ? <ShareBar v={v} width={width} tip={setTip} /> : <Bars v={v} width={width} tip={setTip} onScroll={scroll} />)}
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
  const area = { x: left, y: 24, w: width - left - 12, h: 210 };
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
