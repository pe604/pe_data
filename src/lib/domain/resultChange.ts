// Changes on a result (SPEC §15.24): % for money when both periods are positive, a signed ₹ Cr change when either is a
// loss or zero, basis points for margins and ratios, and a tone that says good or bad for the business (a cost going up
// is bad), not up or down. Pure: unit-tested in tests/unit/resultChange.test.ts.

/** What a row's figures are: money (₹ Cr), a percentage (margins, ratios, "% of revenue") or a count. */
export type FigureKind = "money" | "pct" | "count";
/** Which way is good for the business: up (revenue, profit, margins), down (costs), or none (balances, plain counts). */
export type GoodWay = "up" | "down" | "none";
export type Tone = "good" | "bad" | "neutral";
export type LossChange = "abs" | "nm" | "calc";

export interface Change {
  text: string;
  tone: Tone;
}

export const MINUS = "−";
/** A change of this many percent or more is shown in ₹ Cr instead (a table row; mix legends keep the %). */
export const PCT_CAP = 500;
export const NA = "n.a.";
/** A change between periods on different bases (2026-12-14): shown instead of a number, explained in the footnote. */
export const NOT_LFL = "not LFL";

const group = (n: number, decimals: number) => n.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** A number with a real minus sign and Indian grouping: −3.10, 1,250.00. Rounds −0.001 to 0.00 (no "−0.00"). */
export function fmtNum(n: number, decimals = 2): string {
  const r = Number(n.toFixed(decimals));
  const s = group(Math.abs(r), decimals);
  return r < 0 ? `${MINUS}${s}` : s;
}

/** A signed number: +2.50, −2.10, and 0.00 without a sign. */
export function fmtSigned(n: number, decimals = 2): string {
  const r = Number(n.toFixed(decimals));
  if (r === 0) return group(0, decimals);
  return `${r > 0 ? "+" : MINUS}${group(Math.abs(r), decimals)}`;
}

/** A percentage for a table cell: 40.0%, −5.5%. */
export const fmtPct = (n: number, decimals = 1) => `${fmtNum(n, decimals)}%`;

function toneOf(delta: number, good: GoodWay): Tone {
  if (good === "none" || delta === 0) return "neutral";
  return (delta > 0) === (good === "up") ? "good" : "bad";
}

export interface ChangeOptions {
  /** Decimals of a % change (1 in the table: "+4.3%"; 0 in mix legends: "+37%") */
  pctDecimals?: number;
  /** Show a change of PCT_CAP % or more in ₹ Cr (the table); false keeps the % (mix legends) */
  cap?: boolean;
  /** Unit after an absolute change: " Cr" for money, "" for counts */
  absUnit?: string;
}

/**
 * The change from b (the earlier period) to a (this one). Missing figure on either side: "n.a.".
 * - pct: basis points, "+310 bps", "−3,326 bps".
 * - money and counts: % when both are positive ("+4.3%"); when either is a loss or zero, the change in ₹ Cr with a sign
 *   ("+2.25 Cr") with lossChange "abs", "NM" with "nm", and a % on the base's size with "calc" (NM over a zero base).
 *   A % change of PCT_CAP or more shows as ₹ Cr too (cap).
 */
export function changeText(kind: FigureKind, a: number | null | undefined, b: number | null | undefined, lossChange: LossChange, good: GoodWay = "up", opts: ChangeOptions = {}): Change {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return { text: NA, tone: "neutral" };
  const delta = a - b;
  if (kind === "pct") {
    const bps = Math.round(delta * 100);
    return { text: `${bps === 0 ? "0" : fmtSigned(bps, 0)} bps`, tone: toneOf(bps, good) };
  }
  const unit = opts.absUnit ?? (kind === "money" ? " Cr" : "");
  const abs = (): Change => {
    const r = Number(delta.toFixed(2));
    return { text: `${fmtSigned(r, 2)}${unit}`, tone: toneOf(r, good) };
  };
  const pctDecimals = opts.pctDecimals ?? 1;
  const pct = (base: number): Change => {
    const p = (delta / base) * 100;
    if ((opts.cap ?? true) && Math.abs(Number(p.toFixed(6))) >= PCT_CAP) return abs();
    const r = Number(p.toFixed(pctDecimals));
    return { text: `${r === 0 ? group(0, pctDecimals) : fmtSigned(r, pctDecimals)}%`, tone: toneOf(r, good) };
  };
  if (a > 0 && b > 0) return pct(b);
  if (lossChange === "nm") return { text: "NM", tone: "neutral" };
  if (lossChange === "calc") return b === 0 ? { text: "NM", tone: "neutral" } : pct(Math.abs(b));
  return abs();
}

/** A tile's or a legend's change: "+3.5%" under 10%, whole above ("+37%"); pts for percentages ("+4.9 pts"). */
export function shortChange(kind: FigureKind, a: number | null | undefined, b: number | null | undefined, good: GoodWay = "up"): Change {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return { text: NA, tone: "neutral" };
  if (kind === "pct") {
    const pts = Number((a - b).toFixed(1));
    return { text: `${pts === 0 ? "0.0" : fmtSigned(pts, 1)} pts`, tone: toneOf(pts, good) };
  }
  if (a > 0 && b > 0) {
    const p = ((a - b) / b) * 100;
    return changeText(kind, a, b, "abs", good, { cap: false, pctDecimals: Math.abs(p) < 10 ? 1 : 0 });
  }
  return changeText(kind, a, b, "abs", good, { absUnit: kind === "money" ? " Cr" : "" });
}
