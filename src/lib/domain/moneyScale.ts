// Money scale decided by code, not by the reading model (SPEC §15.17, 2026-12-02). The model tags each row's scale
// (Rupees, Thousand, Lakh, Mn, Cr, Bn) and has been seen to tag rupee rows "Lakh" or "Bn" in the same file, so the
// file's own words win: a row's label or unit cell, then the table's header, then (Excel only) the size of the cells.
// Pure: no React, Prisma or AI.
import type { MoneyScale } from "./misHistory";

const FAMILIES: [MoneyScale, RegExp][] = [
  ["Cr", /\b(crores?|crs?)\b\.?/],
  ["Lakh", /\b(lakhs?|lacs?|lakh|lkhs?)\b/],
  ["Mn", /\b(mn|mln|millions?)\b/],
  ["Bn", /\b(bn|billions?)\b/],
  ["Thousand", /(\bthousands?\b|'000|’000|\(000s?\)|\b000s\b|\bin 000\b)/],
];
const CURRENCY = /(₹|\brs\b\.?|\binr\b|\brupees?\b)/;
// Counts, not money: "# lakhs", "lakh units", "mn users".
const COUNT = /(#|\bunits?\b|\bnos?\b\.?|\bnumbers?\b|\busers?\b|\bcustomers?\b|\borders?\b|\bkg\b|\btonnes?\b|\bmw\b|\bsq\.? ?ft\b|\bpcs\b)/;

/** The money scale a short text states ("Rs in lakhs", "(₹ Cr)", "INR mn", "Amount in Rs"), or null. */
export function scaleInText(textIn: string): MoneyScale | null {
  const t = textIn.toLowerCase();
  if (COUNT.test(t)) return null;
  const found = FAMILIES.filter(([, re]) => re.test(t)).map(([s]) => s);
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1) return null;
  // A currency with no scale word ("Amount in Rs", "(INR)", "₹") means rupees.
  return /\bin\b/.test(t) && CURRENCY.test(t) ? "Rupees" : /^\(?\s*(₹|rs\.?|inr)\s*\)?$/.test(t.trim()) ? "Rupees" : null;
}

/** The one scale a set of texts states, or null when none or more than one. */
export function oneScale(texts: string[]): MoneyScale | null {
  const found = new Set(texts.map(scaleInText).filter((s): s is MoneyScale => s !== null));
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/**
 * A document's stated unit ("(₹ in lakhs)", "Rs. in Crores", "All amounts in INR million"), for PDFs with a text layer:
 * the one scale such statements agree on, or null. Narrative mentions ("2 lakh customers") do not count.
 */
export function statedScale(text: string): MoneyScale | null {
  const re = /(?:₹|\brs\b\.?|\binr\b|\bamounts?\b|\bfigures\b|\bcurrency\b)[^\n]{0,24}?\bin\b[^\n]{0,8}?(crores?|crs?\b|lakhs?|lacs?|mn\b|millions?|bn\b|billions?|thousands?|'000|’000)/gi;
  const hits = [...text.matchAll(re)].map((m) => scaleInText(m[0]));
  const head = /\((?:₹|rs\.?|inr)\s*(crores?|cr|lakhs?|mn|bn|'000)\)/gi;
  const more = [...text.matchAll(head)].map((m) => scaleInText(m[0]));
  return oneScale([...hits, ...more].filter((s): s is MoneyScale => s !== null));
}

/** parts: the row's parts in the same file add up to it and agree on a scale (business map, 2026-12-03) */
export type ScaleSource = "row" | "table" | "document" | "size" | "model" | "parts" | "profile";

/**
 * A money row whose figures are 10,000x smaller than the document's typical money figure: a misread (a fragment copied
 * in place of a total), when the document has enough figures to judge. Raw figures, before any unit.
 */
export function misreadSmall(row: number[], doc: number[]): boolean {
  const d = doc.filter((n) => n !== 0).map(Math.abs);
  const r = row.filter((n) => n !== 0).map(Math.abs);
  if (d.length < 6 || !r.length) return false;
  const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
  const md = sorted(d)[Math.floor(d.length / 2)] ?? 0;
  const mr = sorted(r)[Math.floor(r.length / 2)] ?? 0;
  return md > 0 && mr * 10_000 < md;
}

const median = (xs: number[]) => {
  const s = xs.filter((n) => Number.isFinite(n) && n !== 0).map(Math.abs).sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] ?? 0) : 0;
};

/** A scale the file states (row, column, table header or document), as opposed to one taken from size or the model. */
export const stated = (by: ScaleSource) => by === "row" || by === "table" || by === "document" || by === "profile";

/**
 * May a row's figures be rescaled to the scale its parts agree on (they add up to it only at that scale)? Only when the
 * file states no unit for it, on the row, over any of its columns or in the table's header (2026-12-03: a stated unit is
 * never bent, however large the figures it gives; a platform's ₹42,500 Cr of assets would be cut by ten; made-up figures).
 */
export const rescalable = (by: ScaleSource, columnStated: boolean) => !stated(by) && by !== "parts" && !columnStated;

/**
 * A money row's scale: the row's own words, else the table's (or document's) stated unit, always as the file states it
 * (2026-12-03: no plausibility cap; a figure that looks too large is a data issue, not a reason to rescale). With no
 * stated unit: rupees when the figures are large (in the millions; in the lakhs when mostly whole numbers, as an
 * Indian MIS in thousands or lakhs says so), else the model's tag. A row with no stated unit may later take its parts'
 * scale (see rescalable).
 */
export function decideScale(o: {
  rowTexts: string[];
  tableTexts?: string[];
  documentScale?: MoneyScale | null;
  /** The table's raw money figures, for the size rule (Excel only) */
  tableRaws?: number[];
  /** This row's own raw figures, for the size rule when nothing is stated (a balance row with one or two periods) */
  rowRaws?: number[];
  model: MoneyScale | null;
}): { scale: MoneyScale; by: ScaleSource } {
  const row = oneScale(o.rowTexts);
  if (row) return { scale: row, by: "row" };
  const table = oneScale(o.tableTexts ?? []);
  if (table) return { scale: table, by: "table" };
  if (o.documentScale) return { scale: o.documentScale, by: "document" };
  // Nothing stated. Figures in the millions are rupees, however few the row has.
  const own = o.rowRaws ?? [];
  if (own.length && median(own) >= 1_000_000) return { scale: "Rupees", by: "size" };
  const raws = (o.tableRaws ?? []).filter((n) => Number.isFinite(n) && n !== 0).map(Math.abs);
  if (raws.length >= 3) {
    const m = median(raws);
    const whole = raws.filter((n) => Math.abs(n - Math.round(n)) < 1e-6).length / raws.length;
    // Figures in the millions are rupees (paise from formulas allowed); in the lakhs, only when mostly whole numbers.
    if (m >= 1_000_000 || (m >= 100_000 && whole >= 0.5)) return { scale: "Rupees", by: "size" };
  }
  return { scale: o.model ?? "Cr", by: "model" };
}
