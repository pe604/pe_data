// The geometry behind a read's visuals (SPEC §17.5, schema 4): tick marks, figures as text, wrapped labels and label
// positions that do not overlap. Pure and client-safe; unit-tested in tests/unit/readVisuals.test.ts.

/** 1163 → "1,163", -9 → "−9", 26.3 → "26.3" (Indian grouping, at most two decimals). */
export const fmtNum = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 }).replace("-", "−");

/** A figure with its unit the way it is said: "₹45 Cr", "26.3%", "12 months". */
export function withUnit(v: number, unit?: string): string {
  const u = unit?.trim() ?? "";
  if (!u) return fmtNum(v);
  const currency = /^[₹$€£]/.exec(u)?.[0];
  if (currency) {
    const rest = u.slice(1).trim();
    return `${v < 0 ? "−" : ""}${currency}${fmtNum(Math.abs(v))}${rest ? ` ${rest}` : ""}`;
  }
  return /^[%x×]/.test(u) ? `${fmtNum(v)}${u}` : `${fmtNum(v)} ${u}`;
}

/** Round tick marks that cover lo to hi: steps of 1, 2, 2.5 or 5 times a power of ten. */
export function ticks(lo: number, hi: number, about = 4): number[] {
  if (hi === lo) {
    const room = Math.abs(hi) || 1;
    lo -= lo === 0 ? 0 : room / 2;
    hi += room / 2;
  }
  const raw = (hi - lo) / about;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw * 0.999) ?? 10) * pow;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/** The range a scatter axis covers: from 0 when the figures start near it, else just around them. */
export function axisRange(values: number[]): [number, number] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.06;
  if (lo >= 0 && lo <= hi * 0.35) return [0, hi + pad];
  return [lo - pad, hi + pad];
}

/** A scatter's x axis turns logarithmic when its largest figure is over 20 times its smallest, so the small ones spread out. */
export const needsLog = (values: number[]) => Math.min(...values) > 0 && Math.max(...values) / Math.min(...values) > 20;

/** The range a log axis covers: just around the figures. */
export function logRange(values: number[]): [number, number] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi / lo) ** 0.06;
  return [lo / pad, hi * pad];
}

/** Round marks on a log axis (1, 2, 5, 10, 20…), thinned to 1, 10, 100 and so on when there are more than `most`. */
export function logTicks(lo: number, hi: number, most: number): number[] {
  const marks = (steps: number[]) => {
    const out: number[] = [];
    for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) for (const m of steps) out.push(Number((m * 10 ** k).toPrecision(12)));
    return out.filter((t) => t >= lo && t <= hi);
  };
  return [[1, 2, 5], [1, 3], [1]].map(marks).find((t) => t.length <= most) ?? marks([1]);
}

/** Labels under a bar, each centred on its part and kept inside `width`; one that would touch another drops a row. */
export function staggerLabels(labels: { at: number; w: number }[], width: number, gap = 12): { x: number; row: number }[] {
  const ends: number[] = []; // how far each row is filled
  return labels.map(({ at, w }) => {
    const x = Math.max(0, Math.min(at - w / 2, width - w));
    let row = ends.findIndex((end) => x >= end + gap);
    if (row < 0) row = ends.length;
    ends[row] = x + w;
    return { x, row };
  });
}

/** Whether a label's line, going down to its row, would run through a label above it. Then the labels read better as a list. */
export const linesCross = (labels: { at: number; w: number }[], spots: { x: number; row: number }[]) =>
  labels.some((a, i) => spots.some((s, k) => k !== i && s.row < (spots[i]?.row ?? 0) && a.at > s.x - 2 && a.at < s.x + (labels[k]?.w ?? 0) + 2));

/** About how wide text is at a font size (an average letter is a little over half its height). */
export const textWidth = (s: string, size: number) => [...s].length * size * 0.56;

/** Words wrapped to lines of at most `max` px; a word longer than a line is broken. */
export function wrapText(s: string, max: number, size: number): string[] {
  const fit = Math.max(1, Math.floor(max / (size * 0.56)));
  const out: string[] = [];
  let line = "";
  for (let word of s.split(/\s+/).filter(Boolean)) {
    while ([...word].length > fit) {
      if (line) out.push(line);
      line = "";
      out.push([...word].slice(0, fit).join(""));
      word = [...word].slice(fit).join("");
    }
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if ([...next].length <= fit) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PlacedLabel extends Box {
  /** Far enough from its point to need a thin line back to it */
  leader: boolean;
}
export const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Directions to try around a point, the easiest to read first. */
const DIRECTIONS: [number, number][] = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, -1], [-1, 1]];
/** Further out, more angles: flat ones and steep ones. */
const MORE: [number, number][] = [[3, -1], [3, 1], [-3, -1], [-3, 1], [0.3, -1], [0.3, 1], [-0.3, -1], [-0.3, 1], [6, -1], [6, 1], [-6, -1], [-6, 1]];

/**
 * A spot for each point's label, inside `area`, that covers no other label and no point. Highlighted points choose
 * first. The spots nearest the point are tried first, then further out (with a leader line); if every spot is taken,
 * the one that overlaps least.
 */
export function placeLabels(points: { x: number; y: number; w: number; highlight: boolean }[], area: Box, opts: { r: number; h: number }): PlacedLabel[] {
  const { r, h } = opts;
  const dots: Box[] = points.map((p) => ({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 }));
  const out: PlacedLabel[] = [];
  const placed: Box[] = [];
  const order = points.map((_, i) => i).sort((a, b) => Number(points[b]?.highlight) - Number(points[a]?.highlight));
  for (const i of order) {
    const p = points[i];
    if (!p) continue;
    let best: PlacedLabel | null = null;
    let bestCost = Infinity;
    for (let ring = 0; ring < 18 && bestCost > 0; ring++) {
      const gap = r + 3 + ring * (h * 0.75);
      for (const [dx, dy] of ring > 1 ? [...DIRECTIONS, ...MORE] : DIRECTIONS) {
        const box = {
          x: dx === 0 ? p.x - p.w / 2 : dx > 0 ? p.x + gap * dx : p.x + gap * dx - p.w,
          y: dy === 0 ? p.y - h / 2 : dy > 0 ? p.y + gap : p.y - gap - h,
          w: p.w,
          h,
        };
        const outside = p.w * h - overlap(box, area);
        const cost = outside * 4 + [...placed, ...dots].reduce((s, b) => s + overlap(box, b), 0);
        if (cost < bestCost - 0.01) {
          best = { ...box, leader: ring > 0 };
          bestCost = cost < 0.01 ? 0 : cost;
        }
        if (bestCost === 0) break;
      }
    }
    if (best) {
      out[i] = best;
      placed.push(best);
    }
  }
  return out;
}

/**
 * Squares for a mix (2026-12-21): each value's share of a box as a rectangle, as close to square as the shares allow
 * (the squarified layout of Bruls, Huizing and van Wijk). Returns fractions of the box (0 to 1), in the order given,
 * so the caller can draw them at any size. Values must be positive; sort largest first for the squarest result.
 */
export function squarify(values: number[], aspect = 1): { x: number; y: number; w: number; h: number }[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (!values.length || total <= 0) return [];
  let x = 0;
  let y = 0;
  let w = aspect; // work in a box aspect wide and 1 high, then scale back
  let h = 1;
  const areas = values.map((v) => (v / total) * aspect);
  const out: { x: number; y: number; w: number; h: number }[] = [];
  const worst = (row: number[], side: number) => {
    const s = row.reduce((a, b) => a + b, 0);
    return Math.max(...row.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a))));
  };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    let row = [areas[i] as number];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j] as number], side) <= worst(row, side)) row = [...row, areas[j++] as number];
    const s = row.reduce((a, b) => a + b, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      for (const a of row) {
        out.push({ x: x / aspect, y: yy, w: cw / aspect, h: a / cw });
        yy += a / cw;
      }
      x += cw;
      w -= cw;
    } else {
      const ch = s / w;
      let xx = x;
      for (const a of row) {
        out.push({ x: xx / aspect, y, w: a / ch / aspect, h: ch });
        xx += a / ch;
      }
      y += ch;
      h -= ch;
    }
    i = j;
  }
  return out;
}

/** A waterfall's bars (2026-12-21): START and TOTAL stand on the base; a STEP floats from the running total. */
export function waterfallBars(steps: { value: number; kind: "START" | "STEP" | "TOTAL" }[]): { from: number; to: number; shown: number }[] {
  let run = 0;
  return steps.map((s) => {
    if (s.kind === "START") {
      run = s.value;
      return { from: 0, to: s.value, shown: s.value };
    }
    if (s.kind === "TOTAL") return { from: 0, to: run, shown: run };
    const from = run;
    run += s.value;
    return { from, to: run, shown: s.value };
  });
}
