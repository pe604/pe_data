// The summary's growth line, worked out in code from the financials table (SPEC §9.2, 2026-12-12): the model never
// does the arithmetic. Pure: unit-tested in tests/unit/growth.test.ts.

/** Projected year: "FY27E", "FY28P", "2027E", "FY29 (P)", "FY30 Proj". */
export const PROJECTED = /(\d)\s*\(?\s*(e|p|f|est|proj|plan|bp)\b\.?\)?\s*$/i;
export const isProjected = (label: string) => PROJECTED.test(label.trim());

/** Part-year actual: "H1 FY27", "9M FY26", "Q1 FY27" (an actual, not a projection). */
const PART_YEAR = /^(?:H[12]|[1-9]M|Q[1-4])\s*FY\s*'?\d{2}\b/i;
export const isPartYear = (label: string) => PART_YEAR.test(label.trim()) && !isProjected(label);

/** The financial year a full-year column names ("FY25", "FY 25", "FY'25", "FY2025", "FY27E" → 2025/2027); null otherwise. */
export function fullYear(label: string): number | null {
  const t = label.trim();
  if (isPartYear(t)) return null;
  const m = /^FY\s*'?\s*(\d{4}|\d{2})(?!\d)/i.exec(t);
  if (!m) return null;
  return m[1].length === 4 ? Number(m[1]) : 2000 + Number(m[1]);
}

/** A table cell as a signed number ("2,080" → 2080, "(198.2)" → -198.2); null for blanks, percentages or anything else. */
export function signedFigure(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.replace(/₹|rs\.?|inr|usd|\$|cr|mn|bn/gi, "").replace(/\s+/g, "");
  const m = /^(\(|-|−)?(\d[\d,]*(?:\.\d+)?)\)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return m[1] ? -n : n;
}

/** The revenue row: a label naming revenue, sales or turnover, never a percentage or margin row. */
const REVENUE = /\b(revenue|sales|turnover|top ?line)\b/i;
const NOT_REVENUE = /%|margin|growth|mix|share/i;

interface Table {
  columns?: (string | null)[] | null;
  rows?: ({ label?: string | null; values?: (string | number | null)[] | null } | null)[] | null;
}

/** A CAGR the deck itself prints for the company's revenue, with the years it gives for it. */
export interface StatedCagr {
  percent?: string | null;
  from?: string | null;
  to?: string | null;
}

interface Part {
  pct: number;
  from: string;
  to: string;
  stated: boolean;
}

/** Compound annual growth between two values over `years`; null when either end is missing, zero or negative. */
export function cagr(start: number | null, end: number | null, years: number): number | null {
  if (start === null || end === null || start <= 0 || end <= 0 || years < 1) return null;
  return (Math.pow(end / start, 1 / years) - 1) * 100;
}

const whole = (pct: number) => {
  const r = Math.round(pct);
  return r < 0 ? `(${-r}%)` : `${r}%`;
};

/** "45%", "45.3 %", "(12%)" → 45, 45.3, -12; null if it isn't a percentage. */
function statedPct(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(\(|-|−)?\s*(\d+(?:\.\d+)?)\s*%\s*\)?\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] ? -n : n;
}

/**
 * The growth line (SPEC §9.2): "X% CAGR actual (FYa–FYb) vs Y% projected (FYc–FYd)", whole percentages.
 * - Actual: from the earliest to the latest full-year actual column of the Revenue row.
 * - Projected: from the latest full-year actual to the last projected column (from the first projected column when
 *   the table has no actual year).
 * - Never a part-year column (H1, 9M, Q1). A part is skipped when either end is missing, zero or negative, or the span
 *   is under one year; null when neither part can be worked out.
 * - A CAGR the deck itself states replaces the computed part it covers (actual or projected, by its end year) and is
 *   marked "deck states", so the summary never contradicts the deck. Only stated CAGRs found in the deck's text
 *   reach here (see statedInDeck in verify.ts).
 */
export function growthLine(t: Table | null | undefined, stated: StatedCagr[] | null | undefined = []): string | null {
  const cols = (t?.columns ?? []).map((c) => String(c ?? "").trim());
  const row = (t?.rows ?? []).find((r) => !!r && REVENUE.test(r.label ?? "") && !NOT_REVENUE.test(r.label ?? ""));
  const years = cols.map((c, i) => ({ i, label: c, year: fullYear(c), projected: isProjected(c) }));
  const value = (i: number) => (row ? signedFigure(row.values?.[i]) : null);

  const actual = years.filter((y) => y.year !== null && !y.projected);
  const projected = years.filter((y) => y.year !== null && y.projected);

  const part = (a: (typeof years)[number] | undefined, b: (typeof years)[number] | undefined): Part | null => {
    if (!a || !b || a.year === null || b.year === null) return null;
    const pct = cagr(value(a.i), value(b.i), b.year - a.year);
    return pct === null ? null : { pct, from: a.label, to: b.label, stated: false };
  };

  let act = part(actual[0], actual[actual.length - 1]);
  let proj = part(actual.length ? actual[actual.length - 1] : projected[0], projected[projected.length - 1]);

  for (const s of stated ?? []) {
    const pct = statedPct(s.percent);
    const from = String(s.from ?? "").trim();
    const to = String(s.to ?? "").trim();
    const fy = fullYear(from);
    const ty = fullYear(to);
    if (pct === null || fy === null || ty === null || ty - fy < 1) continue;
    const p: Part = { pct, from, to, stated: true };
    if (isProjected(to)) {
      if (!proj?.stated) proj = p;
    } else if (!act?.stated) act = p;
  }

  const fmt = (p: Part, kind: string) => `${whole(p.pct)} ${kind} (${p.from}–${p.to}${p.stated ? ", deck states" : ""})`;
  if (act && proj) return `${fmt(act, "CAGR actual")} vs ${fmt(proj, "projected")}`;
  if (act) return fmt(act, "CAGR actual");
  if (proj) return fmt(proj, "CAGR projected");
  return null;
}
