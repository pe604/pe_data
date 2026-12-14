// The automatic sentences of a result (SPEC §15.24), from the figures only, on fixed templates (no AI): Image 1's
// headline (revenue change, the biggest movers of the first mix, EBITDA's direction) and Image 2's essence line (what
// moved among the business metrics). Never states anything not in the figures on the image. Pure: unit-tested in
// tests/unit/resultHeadline.test.ts.
import { fmtNum } from "./resultChange";

export interface HeadlineCompare {
  /** "on last year", "on last quarter", "on the last half" */
  on: string;
  /** "from Q1" style, for EBITDA's second clause */
  from: string;
  revenue: number | null;
  ebitda: number | null;
  /** The first mix's parts' change against this compare, by ₹ */
  movers: { label: string; delta: number }[];
}

export interface HeadlineIn {
  revenue: number | null;
  ebitda: number | null;
  /** In the order the headline uses them: the main compare first */
  compares: HeadlineCompare[];
}

const cr = (n: number) => `₹${fmtNum(Math.abs(n), 1)}\u00a0Cr`;
/** Whole percent, one decimal under 1 ("up 0.3%"). */
function pctWord(a: number, b: number): string {
  const p = Math.abs(((a - b) / b) * 100);
  return `${p < 1 ? fmtNum(p, 1) : fmtNum(Math.round(p), 0)}%`;
}
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? (s[0] ?? "").toLowerCase() + s.slice(1) : s);
const and = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function revenueClause(cur: number, c: HeadlineCompare): string | null {
  if (c.revenue == null) return null;
  if (c.revenue <= 0) return `Revenue ${cr(cur)}, from ${cr(c.revenue)} ${c.on.replace(/^on /, "")}`;
  if (cur === c.revenue) return `Revenue flat ${c.on} at ${cr(cur)}`;
  return `Revenue ${cur > c.revenue ? "up" : "down"} ${pctWord(cur, c.revenue)} ${c.on} to ${cr(cur)}`;
}

function ebitdaMove(cur: number, base: number): { text: string; better: boolean } {
  if (cur < 0 && base < 0) return { text: Math.abs(cur) <= Math.abs(base) ? "narrowed" : "widened", better: Math.abs(cur) <= Math.abs(base) };
  if (cur > 0 && base > 0) return { text: cur >= base ? `up ${pctWord(cur, base)}` : `down ${pctWord(cur, base)}`, better: cur >= base };
  return { text: "", better: cur >= base };
}

function ebitdaSentence(cur: number, rev: number | null, main: HeadlineCompare, other: HeadlineCompare | undefined): string | null {
  const base = main.ebitda;
  if (base == null) {
    const m = rev && rev > 0 ? ` (${fmtNum((cur / rev) * 100, 1)}% margin)` : "";
    return cur < 0 ? `EBITDA a loss of ${cr(cur)}.` : `EBITDA ${cr(cur)}${m}.`;
  }
  let s: string;
  if (cur < 0 && base < 0) s = `EBITDA loss ${ebitdaMove(cur, base).text} to ${cr(cur)} from ${cr(base)}`;
  else if (cur < 0) s = `EBITDA turned to a loss of ${cr(cur)} from ${base === 0 ? "nil" : cr(base)}`;
  else if (base < 0) s = `EBITDA turned positive at ${cr(cur)} from a loss of ${cr(base)}`;
  else if (base === 0) s = `EBITDA ${cr(cur)}`;
  else s = `EBITDA ${ebitdaMove(cur, base).text} to ${cr(cur)}${rev && rev > 0 ? ` (${fmtNum((cur / rev) * 100, 1)}% margin)` : ""}`;
  // The other compare, when it went the other way ("but widened from Q1").
  if (other?.ebitda != null && Math.sign(cur) === Math.sign(other.ebitda) && Math.sign(base) === Math.sign(cur) && cur !== 0) {
    const a = ebitdaMove(cur, base);
    const b = ebitdaMove(cur, other.ebitda);
    if (a.better !== b.better && b.text) s += `, but ${b.text} ${cur < 0 ? other.from : other.on}`;
  }
  return `${s}.`;
}

/** The headline: one or two sentences. Empty when there is no revenue figure. */
export function autoHeadline(h: HeadlineIn): string {
  // Only compares with a revenue figure: a company with no figures for last year leads with last quarter.
  const [main, other] = h.compares.filter((c) => c.revenue != null);
  if (h.revenue == null || !main) return "";
  let first = revenueClause(h.revenue, main);
  if (!first) return "";
  // The second compare when it went the other way.
  if (other?.revenue != null && other.revenue > 0 && main.revenue != null && main.revenue > 0) {
    const a = Math.sign(h.revenue - main.revenue);
    const b = Math.sign(h.revenue - other.revenue);
    if (a !== 0 && b !== 0 && a !== b) first += `, but ${b > 0 ? "up" : "down"} ${pctWord(h.revenue, other.revenue)} ${other.on}`;
  }
  // The biggest one or two movers of the first mix, in the revenue's direction.
  if (main.revenue != null && h.revenue !== main.revenue) {
    const up = h.revenue > main.revenue;
    const movers = main.movers
      .filter((m) => (up ? m.delta > 0 : m.delta < 0))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 2)
      .map((m) => lower(m.label));
    if (movers.length) first += up ? `, led by ${and(movers)}` : `, with ${and(movers)} lower`;
  }
  const out = [`${first}.`];
  if (h.ebitda != null) {
    const e = ebitdaSentence(h.ebitda, h.revenue, main, other);
    if (e) out.push(e);
  }
  return out.join(" ");
}

export interface EssenceTile {
  label: string;
  value: string;
  /** The same metric's earlier figure, as shown ("26.6%"), and whether it rose */
  base: string | null;
  up: boolean | null;
}

/** Image 2's line: the first two business metrics that moved, "Occupancy rose to 60% from 50%; …". */
export function autoEssence(tiles: readonly EssenceTile[]): string {
  const moved = tiles.filter((t) => t.base != null && t.up != null && t.base !== t.value).slice(0, 2);
  if (!moved.length) return "";
  const parts = moved.map((t, i) => `${i === 0 ? t.label : lower(t.label)} ${t.up ? "rose" : "fell"} to ${t.value} from ${t.base}`);
  return `${parts.join("; ")}.`;
}
