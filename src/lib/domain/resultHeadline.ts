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
  /** The compared period is on another basis: the revenue change carries an asterisk (the footnote says why) */
  star?: boolean;
  /** Across another basis, the like-for-like part ("Home revenue", its figures now and then): said instead */
  lfl?: { label: string; cur: number; base: number } | null;
}

export interface HeadlineIn {
  revenue: number | null;
  ebitda: number | null;
  /** In the order the headline uses them: the main compare first */
  compares: HeadlineCompare[];
  /** The EBITDA row is an adjusted figure: never "turned positive" or "turned to a loss" on it */
  ebitdaAdjusted?: boolean;
  /** The EBITDA row's name ("EBITDA", "Adjusted EBITDA", "Reported EBITDA") */
  ebitdaLabel?: string;
}

/** A change of this many percent or more is said in ₹ ("up ₹12.4 Cr"), not as a % (2026-12-14). */
export const HEADLINE_PCT_CAP = 500;

const cr = (n: number) => `₹${fmtNum(Math.abs(n), 1)}\u00a0Cr`;
/** Whole percent, one decimal under 1 ("up 0.3%"). */
function pctWord(a: number, b: number): string {
  const p = Math.abs(((a - b) / b) * 100);
  return `${p < 1 ? fmtNum(p, 1) : fmtNum(Math.round(p), 0)}%`;
}
// Sentence case inside a sentence: capitalised common words lower-cased ("Room Revenue" → "room revenue"), codes kept
// ("F&B", "D2C"), places kept, and a one-word name that isn't a common word kept as a name (a marketplace's brand).
const PROPER = /^(India|Indian|Europe|European|Africa|African|Asia|Asian|America|American|Dubai|Mumbai|Delhi|Bengaluru|Bangalore|Chennai|Kolkata|Hyderabad|Pune|Gujarat|Maharashtra|Karnataka)$/;
const COMMON = new Set(
  "website online offline retail wholesale marketplace marketplaces store stores export exports domestic international product products service services revenue revenues sales income other others phase meters meter goods modern trade institutional government distributor distributors distribution dealer dealers channel channels direct indirect subscription subscriptions transaction transactions fee fees interest room rooms villa villas food beverages experiences apparel footwear accessories bags shoes socks stockings perfume jewellery men women kids skincare haircare hair care colour cosmetics partner value added quick commerce stay projects project spares installation".split(" "),
);
const lower = (s: string) => {
  const words = s.match(/\b[A-Z][a-z]+\b/g) ?? [];
  return s.replace(/\b[A-Z][a-z]+\b/g, (w) => (PROPER.test(w) || (words.length === 1 && !COMMON.has(w.toLowerCase())) ? w : w.toLowerCase()));
};
const bigPct = (a: number, b: number) => b !== 0 && Math.abs(((a - b) / b) * 100) >= HEADLINE_PCT_CAP;
/** "up 12%", or "up ₹12.4 Cr" from 500%. */
const upBy = (a: number, b: number, star = "") => `${a > b ? "up" : "down"} ${bigPct(a, b) ? cr(a - b) : `${pctWord(a, b)}${star}`}`;
const and = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function revenueClause(cur: number, c: HeadlineCompare): string | null {
  if (c.revenue == null) return null;
  // Across another basis: the like-for-like part when there is one, else the change with its asterisk.
  if (c.star && c.lfl && c.lfl.base > 0 && c.lfl.cur > 0) return `Revenue ${cr(cur)}; ${c.lfl.label} ${upBy(c.lfl.cur, c.lfl.base)} ${c.on} like for like`;
  if (c.revenue <= 0) return `Revenue ${cr(cur)}, from ${cr(c.revenue)} ${c.on.replace(/^on /, "")}`;
  if (cur === c.revenue) return `Revenue flat ${c.on} at ${cr(cur)}`;
  return `Revenue ${upBy(cur, c.revenue, c.star ? "*" : "")} ${c.on} to ${cr(cur)}`;
}

function ebitdaMove(cur: number, base: number): { text: string; better: boolean } {
  if (cur < 0 && base < 0) return { text: Math.abs(cur) <= Math.abs(base) ? "narrowed" : "widened", better: Math.abs(cur) <= Math.abs(base) };
  if (cur > 0 && base > 0) return { text: upBy(cur, base), better: cur >= base };
  return { text: "", better: cur >= base };
}

function ebitdaSentence(cur: number, rev: number | null, main: HeadlineCompare, other: HeadlineCompare | undefined, name: string, adjusted: boolean): string | null {
  const base = main.ebitda;
  if (base == null) {
    const m = rev && rev > 0 ? ` (${fmtNum((cur / rev) * 100, 1)}% margin)` : "";
    return cur < 0 ? `${name} a loss of ${cr(cur)}.` : `${name} ${cr(cur)}${m}.`;
  }
  let s: string;
  if (cur < 0 && base < 0) s = `${name} loss ${ebitdaMove(cur, base).text} to ${cr(cur)} from ${cr(base)}`;
  // An adjusted figure that crossed zero: both figures, never "turned" (2026-12-14).
  else if (adjusted && (cur < 0 || base < 0)) s = `${name} ${cur < 0 ? `a loss of ${cr(cur)}` : cr(cur)}, against ${base < 0 ? `a loss of ${cr(base)}` : base === 0 ? "nil" : cr(base)} ${main.on.replace(/^on /, "")}`;
  else if (cur < 0) s = `${name} turned to a loss of ${cr(cur)} from ${base === 0 ? "nil" : cr(base)}`;
  else if (base < 0) s = `${name} turned positive at ${cr(cur)} from a loss of ${cr(base)}`;
  else if (base === 0) s = `${name} ${cr(cur)}`;
  else s = `${name} ${ebitdaMove(cur, base).text} to ${cr(cur)}${rev && rev > 0 ? ` (${fmtNum((cur / rev) * 100, 1)}% margin)` : ""}`;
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
    if (a !== 0 && b !== 0 && a !== b && !main.lfl) first += `, but ${upBy(h.revenue, other.revenue, other.star ? "*" : "")} ${other.on}`;
  }
  // The biggest one or two movers of the first mix, in the revenue's direction (never across another basis).
  if (main.revenue != null && h.revenue !== main.revenue && !main.star) {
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
    // EBITDA against the first compare on the same basis (its figure is null across another basis).
    const withE = h.compares.filter((c) => c.ebitda != null);
    const e = ebitdaSentence(h.ebitda, h.revenue, withE[0] ?? main, withE[1], h.ebitdaLabel ?? "EBITDA", !!h.ebitdaAdjusted);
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
