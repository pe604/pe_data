"use client";

// Company numbers charts (SPEC §15.17, 2026-12-01): one chart engine for the Charts section. Bars for amounts (one
// series, or stacked parts), lines for percentages and days; one y-axis, always (two measures are two charts, lined
// up and sharing the hover). A light grid, thinned period labels, and a hover crosshair with a tooltip listing every
// series for that period (arrow keys move it). Colours only from the CSS variables, so light and dark both work.
import { useId, useState, type KeyboardEvent } from "react";

export interface Series {
  label: string;
  values: (number | null)[];
  /** A CSS colour, e.g. "var(--green)" */
  colour: string;
}

const PAD = { top: 10, right: 8, bottom: 22, left: 44 };

/** About 4 round steps covering lo..hi (0 always included). */
function ticks(lo: number, hi: number): number[] {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 5) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** "Q2 FY27" → "Q2 27", "Nov 2025" → "Nov 25". */
const short = (h: string) => h.replace(/^(Q\d) FY/, "$1 ").replace(/^([A-Z][a-z]{2}) 20(\d{2})$/, "$1 $2");

export function SeriesChart({
  title,
  headers,
  series,
  type,
  fmt,
  axisFmt,
  height = 200,
  hover,
  onHover,
  showX = true,
  onPick,
  noTip = false,
  tipExtra,
  vw = 600,
}: {
  /** viewBox width: smaller for small charts, so their text stays readable */
  vw?: number;
  /** No tooltip of its own (the chart above shows one for both) */
  noTip?: boolean;
  /** More rows for the tooltip (the lined-up chart's figures) */
  tipExtra?: (i: number) => { label: string; colour: string; text: string }[];
  /** For the text alternative */
  title: string;
  headers: string[];
  series: Series[];
  /** bar: one series as bars (negatives in red); stack: series stacked as bars; line: one line per series */
  type: "bar" | "stack" | "line";
  fmt: (v: number | null) => string;
  axisFmt?: (v: number) => string;
  height?: number;
  /** Shared hover (charts lined up under each other) */
  hover?: number | null;
  onHover?: (i: number | null) => void;
  showX?: boolean;
  /** Click on a period (drill to its months) */
  onPick?: (i: number) => void;
}) {
  const [own, setOwn] = useState<number | null>(null);
  const tipId = useId();
  const at = hover !== undefined ? hover : own;
  const setAt = (i: number | null) => (onHover ? onHover(i) : setOwn(i));
  const VW = vw;
  const n = headers.length;
  const VH = height;
  const bottom = showX ? PAD.bottom : 6;
  const plotH = VH - PAD.top - bottom;
  const plotW = VW - PAD.left - PAD.right;
  if (!n) return null;

  // Range: stacked bars use the positive stack; bars keep 0 in view; lines get some room.
  const all: number[] = [];
  if (type === "stack") headers.forEach((_, i) => all.push(series.reduce((s, x) => s + Math.max(x.values[i] ?? 0, 0), 0)));
  else for (const s of series) for (const v of s.values) if (v !== null) all.push(v);
  if (!all.length) return null;
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (type !== "line" || lo >= 0) lo = Math.min(lo, 0);
  if (type === "line" && lo < 0 && hi < 0) hi = 0;
  if (type === "line") {
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.1 || 1;
    hi += pad;
    if (lo !== 0) lo -= pad;
  }
  const tk = ticks(lo, hi);
  lo = Math.min(lo, tk[0] ?? lo);
  hi = Math.max(hi, tk[tk.length - 1] ?? hi);
  const y = (v: number) => PAD.top + ((hi - v) / (hi - lo || 1)) * plotH;
  const slot = plotW / n;
  const cx = (i: number) => PAD.left + slot * i + slot / 2;
  const bw = Math.min(slot * 0.62, 34);
  const every = Math.ceil(n / 8);
  const af = axisFmt ?? ((v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : `${Math.round(v * 10) / 10}`));

  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const cur = at ?? (e.key === "ArrowRight" ? -1 : n);
      setAt(Math.max(0, Math.min(n - 1, cur + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Escape") setAt(null);
    else if ((e.key === "Enter" || e.key === " ") && at !== null && onPick) {
      e.preventDefault();
      onPick(at);
    }
  };
  const alt = `${title}: ` + series.map((s) => `${s.label} ` + headers.map((h, i) => `${h} ${fmt(s.values[i] ?? null)}`).join(", ")).join("; ");

  return (
    <div className="sc" onMouseLeave={() => setAt(null)}>
      <svg
        className={"sc-svg" + (onPick ? " pick" : "")}
        viewBox={`0 0 ${VW} ${VH}`}
        role="img"
        aria-label={alt}
        aria-describedby={at !== null && !noTip ? tipId : undefined}
        tabIndex={0}
        onKeyDown={key}
        onBlur={() => setAt(null)}
      >
        {tk.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "sc-zero" : "sc-grid"} x1={PAD.left} x2={VW - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="sc-y" x={PAD.left - 6} y={y(t) + 3} textAnchor="end">
              {af(t)}
            </text>
          </g>
        ))}
        {at !== null && <rect className="sc-band" x={cx(at) - slot / 2} y={PAD.top} width={slot} height={plotH} />}
        {type === "bar" &&
          series[0]?.values.map((v, i) =>
            v === null ? null : (
              <rect
                key={i}
                className={"sc-bar" + (v < 0 ? " neg" : "") + (at !== null && at !== i ? " dim" : "")}
                x={cx(i) - bw / 2}
                y={Math.min(y(v), y(0))}
                width={bw}
                height={Math.max(Math.abs(y(v) - y(0)), v === 0 ? 0 : 1)}
                rx={3}
                style={v < 0 ? undefined : { fill: series[0]?.colour }}
              />
            ),
          )}
        {type === "stack" &&
          headers.map((_, i) => {
            let base = 0;
            return (
              <g key={i} className={at !== null && at !== i ? "dim" : undefined}>
                {series.map((s, k) => {
                  const v = Math.max(s.values[i] ?? 0, 0);
                  if (!v) return null;
                  const top = y(base + v);
                  const h = y(base) - top;
                  base += v;
                  // A 2px surface gap between segments.
                  return <rect key={k} className="sc-seg" x={cx(i) - bw / 2} y={top} width={bw} height={Math.max(h - 1, 0.5)} style={{ fill: s.colour }} />;
                })}
              </g>
            );
          })}
        {type === "line" &&
          series.map((s, k) => {
            const pts: string[][] = [[]];
            s.values.forEach((v, i) => {
              if (v === null) pts.push([]);
              else pts[pts.length - 1]?.push(`${cx(i).toFixed(1)},${y(v).toFixed(1)}`);
            });
            // A period with no figure is bridged by a dashed link, so the line reads on without inventing a point.
            const known = s.values.map((v, i) => (v === null ? null : { x: cx(i), y: y(v) })).filter((p): p is { x: number; y: number } => !!p);
            const links: { x1: number; y1: number; x2: number; y2: number }[] = [];
            let prev: { x: number; y: number; i: number } | null = null;
            s.values.forEach((v, i) => {
              if (v === null) return;
              if (prev && i - prev.i > 1) links.push({ x1: prev.x, y1: prev.y, x2: cx(i), y2: y(v) });
              prev = { x: cx(i), y: y(v), i };
            });
            return (
              <g key={k}>
                {links.map((l) => (
                  <line key={`${l.x1}-${l.x2}`} className="sc-link" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} style={{ stroke: s.colour }} />
                ))}
                {known.length > 0 &&
                  pts
                    .filter((p) => p.length > 1)
                    .map((p) => (
                      <polyline key={p[0]} className="sc-line" points={p.join(" ")} style={{ stroke: s.colour }} />
                    ))}
                {s.values.map((v, i) =>
                  v === null ? null : <circle key={i} className="sc-dot" cx={cx(i)} cy={y(v)} r={at === i ? 4.5 : 3} style={{ stroke: s.colour, fill: at === i ? s.colour : undefined }} />,
                )}
              </g>
            );
          })}
        {showX &&
          headers.map((h, i) =>
            (n - 1 - i) % every === 0 ? (
              <text key={h} className="sc-x" x={cx(i)} y={VH - 6} textAnchor="middle">
                {short(h)}
              </text>
            ) : null,
          )}
        {/* Hit areas: a whole period column, bigger than the mark. */}
        {headers.map((h, i) => (
          <rect
            key={h}
            className="sc-hit"
            x={cx(i) - slot / 2}
            y={0}
            width={slot}
            height={VH}
            onMouseEnter={() => setAt(i)}
            onClick={onPick ? () => onPick(i) : undefined}
          />
        ))}
      </svg>
      {at !== null && !noTip && (
        <div id={tipId} className={"sc-tip" + (at > n / 2 ? " left" : "")} style={{ left: `${(cx(at) / VW) * 100}%` }} role="status">
          <strong>{headers[at]}</strong>
          {series.map((s) => (
            <span key={s.label} className="sc-tip-row">
              <span className="sw" style={{ background: s.colour }} aria-hidden="true" />
              <span className="sc-tip-label">{s.label}</span>
              <span className="sc-tip-v">{fmt(s.values[at] ?? null)}</span>
            </span>
          ))}
          {tipExtra?.(at).map((r) => (
            <span key={r.label} className="sc-tip-row">
              <span className="sw" style={{ background: r.colour }} aria-hidden="true" />
              <span className="sc-tip-label">{r.label}</span>
              <span className="sc-tip-v">{r.text}</span>
            </span>
          ))}
          {onPick && <span className="sc-tip-hint">Click to see its months</span>}
        </div>
      )}
    </div>
  );
}

/** The legend for two or more series: swatch and name, in the text colour. */
export function SeriesLegend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <p className="sc-legend">
      {series.map((s) => (
        <span key={s.label}>
          <span className="sw" style={{ background: s.colour }} aria-hidden="true" />
          {s.label}
        </span>
      ))}
    </p>
  );
}

/** Two charts of one measure lined up (an amount, then its % under it), sharing the hover. */
export function PairChart({
  title,
  headers,
  top,
  bottom,
  onPick,
}: {
  title: string;
  headers: string[];
  top: { series: Series[]; type: "bar" | "stack"; fmt: (v: number | null) => string };
  bottom: { series: Series[]; fmt: (v: number | null) => string; axisFmt?: (v: number) => string } | null;
  onPick?: (i: number) => void;
}) {
  const [at, setAt] = useState<number | null>(null);
  return (
    <>
      <SeriesChart
        title={title}
        headers={headers}
        series={top.series}
        type={top.type}
        fmt={top.fmt}
        hover={at}
        onHover={setAt}
        showX={!bottom}
        onPick={onPick}
        height={190}
        tipExtra={bottom ? (i) => bottom.series.map((s) => ({ label: s.label, colour: s.colour, text: bottom.fmt(s.values[i] ?? null) })) : undefined}
      />
      {bottom && (
        <SeriesChart title={`${title}, %`} headers={headers} series={bottom.series} type="line" fmt={bottom.fmt} axisFmt={bottom.axisFmt} hover={at} onHover={setAt} height={96} noTip onPick={onPick} />
      )}
    </>
  );
}
