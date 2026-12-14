// A mix on Image 2 (SPEC §15.24): a total's parts for the latest period, top 5 plus "Others", each with its share and
// change, offered only when the parts tie to the total within 2% in both periods shown. Pure: unit-tested in
// tests/unit/resultMix.test.ts.
import { changeText, type Change, fmtNum } from "./resultChange";

/** A legend's change: whole percent, never capped ("+37%", "+620%"); ₹ Cr when either period has none. */
const legendChange = (a: number | null, b: number | null): Change => changeText("money", a, b, "abs", "up", { cap: false, pctDecimals: 0 });

/** Parts and total tie when they agree within this share of the total (the business map's proof, §15.18). */
export const MIX_TIE = 0.02;
export const MIX_TOP = 5;
/** A part under this share of the total goes to Others. */
export const MIX_MIN_SHARE = 1;
/** A mix where one part is this share of it or more says nothing: it is not drawn (2026-12-14). */
export const MIX_ONE_PART = 90;

export interface MixPartIn {
  id: string;
  label: string;
  cur: number | null;
  base: number | null;
}

export interface MixPart {
  /** The part's line id, or "others" */
  id: string;
  label: string;
  value: number;
  /** Share of the parts' sum, in percent */
  share: number;
  change: Change;
  /** The part's share in the earlier period, in percent (null when it had no figure) */
  baseShare: number | null;
}

export interface BuiltMix {
  /** Whether it is drawn: the parts tie to the total in both periods, and no one part is MIX_ONE_PART % or more */
  ties: boolean;
  /**
   * Why not, in words, naming the period and what is wrong ("no figures for the parts in Q2 FY27", "no total for Q2 FY27",
   * "the parts are 12% under the total in Q2 FY27", "one part is 99% of it")
   */
  why: string | null;
  /** The parts' sum this period (the donut's centre) */
  sum: number;
  parts: MixPart[];
  /** Total minus the parts' sum, when it is 0.01 or more (named in the footnote as unallocated) */
  unallocated: number | null;
  /** The biggest share moves in points ("Website share up 6.9 pts to 38%") */
  shift: string;
}

const ties = (sum: number, total: number | null) => total != null && total !== 0 && Math.abs(sum - total) <= Math.abs(total) * MIX_TIE;

/**
 * The mix of a total for the current period against an earlier one. `curLabel` names the current period ("Q2 FY27") and
 * `baseLabel` the earlier one, for the reason a mix doesn't tie. A part with no figure this period is left out.
 */
export function mixFor(parts: readonly MixPartIn[], total: { cur: number | null; base: number | null }, curLabel: string, baseLabel: string): BuiltMix {
  const live = parts.filter((p): p is MixPartIn & { cur: number } => p.cur != null && p.cur > 0);
  const sum = live.reduce((s, p) => s + p.cur, 0);
  const baseParts = parts.filter((p) => p.base != null && p.base > 0);
  const baseSum = baseParts.reduce((s, p) => s + (p.base ?? 0), 0);
  const share = (v: number, of: number) => (of > 0 ? (v / of) * 100 : 0);
  // What is wrong, in words: the period, and whether the parts or the total are missing or the parts are off it.
  const off = (s: number, t: number, label: string) => {
    const pct = Math.round(Math.abs((s - t) / t) * 100);
    return `the parts are ${pct < 1 ? "under 1" : pct}% ${s > t ? "over" : "under"} the total in ${label}`;
  };
  let why: string | null = null;
  if (!live.length) why = `no figures for the parts in ${curLabel}`;
  else if (total.cur == null || total.cur === 0) why = `no total for ${curLabel}`;
  else if (!ties(sum, total.cur)) why = off(sum, total.cur, curLabel);
  else if (baseParts.length && total.base != null && total.base !== 0 && !ties(baseSum, total.base)) why = off(baseSum, total.base, baseLabel);
  else {
    const top = Math.max(...live.map((p) => share(p.cur, sum)));
    if (top >= MIX_ONE_PART) why = `one part is ${Math.floor(top)}% of it`;
  }

  const sorted = [...live].sort((a, b) => b.cur - a.cur);
  const small = sorted.filter((p) => share(p.cur, sum) < MIX_MIN_SHARE);
  const big = sorted.filter((p) => share(p.cur, sum) >= MIX_MIN_SHARE);
  let keep = big.slice(0, MIX_TOP);
  let rest = [...big.slice(MIX_TOP), ...small];
  // One part left over is shown as itself rather than as "Others".
  if (rest.length === 1 && big.length > MIX_TOP) {
    keep = big.slice(0, MIX_TOP + 1);
    rest = small;
  }
  const part = (p: MixPartIn & { cur: number }): MixPart => ({
    id: p.id,
    label: p.label,
    value: p.cur,
    share: share(p.cur, sum),
    change: legendChange(p.cur, p.base),
    baseShare: p.base != null && baseSum > 0 ? share(p.base, baseSum) : null,
  });
  const out = keep.map(part);
  if (rest.length) {
    const cur = rest.reduce((s, p) => s + p.cur, 0);
    const hasBase = rest.some((p) => p.base != null);
    const base = hasBase ? rest.reduce((s, p) => s + (p.base ?? 0), 0) : null;
    out.push({
      id: "others",
      // Named when there are 2–4 small parts ("Rewards app, MT, EBO, kids"), else "Others".
      label: rest.length >= 2 && rest.length <= 4 ? rest.map((p) => p.label).join(", ") : rest.length > 4 ? `Others (${rest.length})` : "Others",
      value: cur,
      share: share(cur, sum),
      change: legendChange(cur, base),
      baseShare: base != null && baseSum > 0 ? share(base, baseSum) : null,
    });
  }
  const gap = total.cur != null ? total.cur - sum : 0;
  return { ties: why === null, why, sum, parts: out, unallocated: Math.abs(gap) >= 0.01 && why === null ? gap : null, shift: shiftLine(out) };
}

const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]?.toLowerCase() + s.slice(1) : s);

/** "Website share up 5.0 pts to 40%; quick commerce up 2.0 pts." from the two biggest moves of 1 point or more. */
export function shiftLine(parts: readonly MixPart[]): string {
  const moves = parts
    .filter((p) => p.baseShare != null)
    .map((p) => ({ p, d: p.share - (p.baseShare ?? 0) }))
    .filter((m) => Math.abs(m.d) >= 1)
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, 2);
  const [first, second] = moves;
  if (!first) return "";
  const dir = (d: number) => (d > 0 ? "up" : "down");
  let s = `${first.p.label} share ${dir(first.d)} ${fmtNum(Math.abs(first.d), 1)}\u00a0pts to ${fmtNum(first.p.share, 0)}%`;
  if (second) s += `, ${lower(second.p.label)} ${dir(second.d)} ${fmtNum(Math.abs(second.d), 1)}\u00a0pts`;
  return `${s}.`;
}
