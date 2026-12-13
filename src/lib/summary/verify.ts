// Checks the financials table of an AI summary against the deck's own text, so misread or rescaled figures
// (e.g. ₹ 2,080 Cr written as 208.0) are caught instead of shown as fact. Pure: unit-tested in tests/unit/verify.test.ts.
import { isPartYear, PROJECTED } from "./growth";
import { MAX_COLUMNS, MAX_ROWS, type SummaryJson } from "./markdown";
import { modelScales } from "@/lib/domain/modelText";

export { isPartYear };

/** Too little text (e.g. a scanned PDF) to check anything against. */
const MIN_TEXT = 300;

/** Every number printed in the deck text, as absolute values ("1,407" → 1407, "(150.3)" → 150.3). */
export function deckNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, "").replace(/\.$/, ""));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Number in a table cell ("(198.2)", "2,080", "12.8%", "₹ 59.7") as an absolute value, or null for blanks. */
export function parseFigure(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const m = /\d[\d,]*(?:\.\d+)?/.exec(String(v));
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * Factors by which the deck's numbers may legitimately be rescaled into ₹ Cr: only for rupee units the deck
 * itself states. A deck already in Cr gets factor 1 only, so "2,080 → 208.0" is flagged.
 */
export function allowedScales(text: string): number[] {
  const scales = [1];
  if (/(?:INR|Rs\.?|₹)\s*(?:in\s+)?(?:mn|million|mio)\b|\b(?:mn|million)\s*(?:INR|₹)/i.test(text)) scales.push(0.1);
  if (/(?:INR|Rs\.?|₹)\s*(?:in\s+)?(?:lakhs?|lacs?)\b|\b(?:lakhs?|lacs?)\s*(?:INR|₹)/i.test(text)) scales.push(0.01);
  if (/(?:INR|Rs\.?|₹)\s*(?:in\s+)?(?:bn|billion)\b|\b(?:bn|billion)\s*(?:INR|₹)/i.test(text)) scales.push(100);
  return scales;
}

/** A financials row must be a metric (Revenue, EBITDA, PAT…), never another company's name. */
const METRIC = /revenue|sales|turnover|income|ebitda|\bebit\b|\bpat\b|profit|loss|margin|gross|\bgm\b|\bcm ?1\b|contribution|\bgmv\b|\barr\b|\bmrr\b|\baum\b|order ?book|book ?size|net ?worth|cash|burn|opex|capex|expenses|cost|debt|bookings|disbursement|premium/i;
const COMPANY_NAME = /\b(ltd|limited|pvt|private|inc|llp|corp|corporation|plc|gmbh|s\.?p\.?a)\b/i;

export function isMetricLabel(label: unknown): boolean {
  const l = String(label ?? "").trim();
  return !!l && METRIC.test(l) && !COMPANY_NAME.test(l);
}

/**
 * Keeps only rows labelled as a financial metric. A table whose rows are company names (a peer comparison copied
 * from the deck) ends up empty, so the financials are dropped rather than shown as the company's own.
 */
export function cleanFinancials<T extends SummaryJson>(j: T): T {
  const f = j.financials;
  if (!f) return j;
  const rows = (f.rows ?? [])
    .filter((r): r is NonNullable<typeof r> => !!r && isMetricLabel(r.label))
    .slice(0, MAX_ROWS);
  if (!rows.length) return { ...j, financials: null };
  const keep = pickColumns((f.columns ?? []).map((c) => String(c ?? "")));
  return {
    ...j,
    financials: {
      ...f,
      columns: keep.map((i) => f.columns?.[i] ?? ""),
      rows: rows.map((r) => ({ ...r, values: keep.map((i) => r.values?.[i] ?? null) })),
    },
  };
}

/**
 * Indices of the columns to keep, in order (SPEC §9.2). At most one part-year actual (the latest). Within `max`:
 * the earliest actual year and the part-year column always, then the latest actual years (up to half of what is
 * left) and the nearest projections. Long decks (e.g. FY21–FY31E) are trimmed instead of failing validation.
 */
export function pickColumns(cols: string[], max = MAX_COLUMNS): number[] {
  const all = cols.map((_, i) => i);
  const projected = all.filter((i) => PROJECTED.test(cols[i].trim()));
  const part = all.filter((i) => isPartYear(cols[i])).slice(-1);
  const full = all.filter((i) => !projected.includes(i) && !isPartYear(cols[i]));
  if (full.length + part.length + projected.length <= max) return [...full, ...part, ...projected].sort((a, b) => a - b);
  const keep = new Set<number>([...full.slice(0, 1), ...part]);
  const later = full.slice(1);
  const room = max - keep.size;
  const nProj = Math.min(projected.length, room - Math.min(later.length, Math.ceil(room / 2)));
  const nAct = Math.min(later.length, room - nProj);
  for (const i of [...later.slice(later.length - nAct), ...projected.slice(0, nProj)]) keep.add(i);
  return [...keep].sort((a, b) => a - b);
}

/**
 * The deck pages (or slides) whose text contains the table's figures, most matches first: the context for checking
 * that the figures are the company's own. Expects "[Page n]" / "[Slide n]" markers, as deck.ts writes them.
 */
export function pagesWithFigures(j: SummaryJson, deckText: string, max = 6): string[] {
  const values = (j.financials?.rows ?? [])
    .flatMap((r) => r?.values ?? [])
    .map(parseFigure)
    .filter((v): v is number => v !== null && v !== 0);
  if (!values.length) return [];
  const pages = deckText.split(/(?=\[(?:Page|Slide) \d+\])/).filter((p) => p.trim());
  return pages
    .map((p) => {
      const nums = deckNumbers(p);
      return { p, hits: values.filter((v) => nums.some((n) => close(n, v))).length };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, max)
    .map((x) => x.p.trim());
}

/** Two figures match: within rounding of the last printed digit. Shared with the fit reading's number check (§17.6). */
export const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.051, Math.abs(b) * 0.002);

/** A figure appears in the deck text, allowing only the rescaling the deck's own units permit (as for the summary). */
export function figureInDeck(v: number, deckText: string): boolean {
  const nums = deckNumbers(deckText);
  const scales = allowedScales(deckText);
  const a = Math.abs(v);
  return nums.some((n) => scales.some((s) => close(n * s, a)));
}

/** Enough text to check anything against (a scanned deck has none). */
export const hasTextLayer = (deckText: string) => deckText.replace(/\s+/g, "").length >= MIN_TEXT;

/** The deck text split into pages (or slides) at its "[Page n]" / "[Slide n]" markers; the whole text if it has none. */
export function deckPages(deckText: string): string[] {
  const pages = deckText.split(/(?=\[(?:Page|Slide) \d+\])/).filter((p) => p.trim());
  return pages.length ? pages : [deckText];
}

/**
 * Whether a page prints the year a column label names: "FY25" as FY25, FY 25, FY'25, FY2025, 2024-25, 2025 or its March
 * year end (2025-03-31, 31-03-2025, Mar-25, as Excel models print it, SPEC §9.7); a
 * part-year column ("H1 FY27") also needs its period (H1) on the page. Null for a label with no FY year ("CY26",
 * "Year 3"): not checked.
 */
export function yearOnPage(label: string, page: string): boolean | null {
  const m = /FY\s*'?\s*(?:20)?(\d{2})(?!\d)/i.exec(label);
  if (!m) return null;
  const yy = m[1];
  const prev = String((Number(yy) + 99) % 100).padStart(2, "0");
  const year = [
    new RegExp(`FY\\s*'?\\s*(?:20)?${yy}(?!\\d)`, "i"),
    new RegExp(`(?<!\\d)(?:20)?${prev}\\s*[-–/]\\s*(?:20)?${yy}(?!\\d)`),
    new RegExp(`(?<![\\d–/-]\\s*)20${yy}(?!\\d)(?!\\s*[-–/]\\s*\\d)`), // a bare year, not the start of "2025-26"
    // A March year end, as Excel models print it: 2025-03-31, 31-03-2025, 31/03/2025, Mar-25, Mar'25, March 2025.
    new RegExp(`(?<!\\d)20${yy}-0?3-31(?!\\d)|(?<!\\d)31[-/.]0?3[-/.]20${yy}(?!\\d)|\\bMar(?:ch)?\\s*['’-]?\\s*(?:20)?${yy}(?!\\d)`, "i"),
  ].some((r) => r.test(page));
  const part = /^\s*(H[12]|[1-9]M|Q[1-4])\b/i.exec(label);
  return year && (!part || new RegExp(`(?<![A-Za-z0-9])${part[1]}(?![A-Za-z0-9])`, "i").test(page));
}

/**
 * Financial figures that can't be found in the deck text, as "FY26 Revenue 208.0".
 * Returns null when the deck has too little text to check (nothing is flagged then).
 * Percentages pass if printed in the deck or if they equal the ratio of two other rows in the same column.
 * A figure printed in the deck must also be on a page that shows its column's year label (SPEC §9.2, 2026-12-12);
 * one that isn't is listed as "FY24 Gross margin % 24.1% (year not on its page)".
 */
export function unverifiedFigures(j: SummaryJson, deckText: string, scales: number[] = allowedScales(deckText), minText = MIN_TEXT): string[] | null {
  if (deckText.replace(/\s+/g, "").length < minText) return null;
  const f = j.financials;
  const cols = (f?.columns ?? []).map((c) => String(c ?? "").trim());
  const rows = (f?.rows ?? []).filter((r): r is NonNullable<typeof r> => !!r);
  if (!cols.length || !rows.length) return [];

  const nums = deckNumbers(deckText);
  const inDeck = (v: number) => nums.some((n) => scales.some((s) => close(n * s, v)));
  const pages = deckPages(deckText).map((text) => ({ text, nums: deckNumbers(text) }));
  /** The figure is on a page that also shows the column's year (true when the label has no FY year to check). */
  const withYear = (v: number, col: string) =>
    pages.some((p) => p.nums.some((n) => scales.some((s) => close(n * s, v))) && yearOnPage(col, p.text) !== false);

  const out: string[] = [];
  rows.forEach((r, ri) => {
    const label = String(r.label ?? "").trim();
    (r.values ?? []).slice(0, cols.length).forEach((raw, ci) => {
      const v = parseFigure(raw);
      if (v === null || v === 0) return;
      if (inDeck(v)) {
        if (!withYear(v, cols[ci])) out.push(`${cols[ci]} ${label} ${String(raw).trim()} (year not on its page)`);
        return;
      }
      const isPct = /%/.test(String(raw)) || /%|margin/i.test(label);
      if (isPct) {
        const others = rows
          .filter((_, k) => k !== ri)
          .map((o) => parseFigure(o.values?.[ci]))
          .filter((x): x is number => x !== null && x !== 0);
        const derived = others.some((a) => others.some((b) => a !== b && Math.abs((a / b) * 100 - v) <= 0.15));
        if (derived) return;
      }
      out.push(`${cols[ci]} ${label} ${String(raw).trim()}`);
    });
  });
  return out;
}

/**
 * Keeps only the CAGRs the deck states (financials.statedCagrs) whose percentage is printed in the deck's text, so a
 * misread one never replaces the computed growth (SPEC §9.2). A deck with too little text keeps none: the growth line
 * is then worked out from the table.
 */
export function statedInDeck<T extends SummaryJson>(j: T, deckText: string): T {
  const f = j.financials;
  if (!f?.statedCagrs?.length) return j;
  const nums = hasTextLayer(deckText) ? deckNumbers(deckText) : [];
  const kept = f.statedCagrs.filter((c) => {
    const v = parseFigure(c?.percent);
    return v !== null && nums.some((n) => close(n, v));
  });
  return { ...j, financials: { ...f, statedCagrs: kept } };
}

// ─── The Excel model (SPEC §9.7) ─────────────────────────────────────────────

const baseKey = (s: string) => s.replace(/ \(year not on its page\)$/, "");

/**
 * Figures found in neither the deck nor the model: with a model, the table's figures may come from either (the model
 * first). Null when neither has text to check against.
 */
export function unverifiedAcross(j: SummaryJson, deckText: string, modelText: string | null): string[] | null {
  const deck = unverifiedFigures(j, deckText);
  if (!modelText) return deck;
  // A model is checked however short it is (a small model is still the company's own sheet).
  const model = unverifiedFigures(j, modelText, modelScales(modelText), 1);
  if (deck === null) return model;
  if (model === null) return deck;
  const missingInModel = new Set(model.map(baseKey));
  return deck.filter((s) => missingInModel.has(baseKey(s)));
}

/** Where the table's figures were found: "model", "both" (some from the model, some only in the deck), or null. */
export function tableSource(j: SummaryJson, deckText: string, modelText: string | null): "model" | "both" | null {
  if (!modelText) return null;
  const values = (j.financials?.rows ?? [])
    .flatMap((r) => r?.values ?? [])
    .map(parseFigure)
    .filter((v): v is number => v !== null && v !== 0);
  if (!values.length) return null;
  const mNums = deckNumbers(modelText);
  const mScales = modelScales(modelText);
  const inModel = (v: number) => mNums.some((n) => mScales.some((s) => close(n * s, v)));
  const fromModel = values.filter(inModel).length;
  if (!fromModel) return null;
  return fromModel === values.length || !hasTextLayer(deckText) || !values.some((v) => !inModel(v) && figureInDeck(v, deckText)) ? "model" : "both";
}
