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
export type ScaleSource = "row" | "table" | "document" | "size" | "model" | "parts";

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

/** Above this a typical figure (₹ Cr) is not believable for the firm's companies: a stated unit that implies it is wrong. */
export const MAX_TYPICAL_CR = 10_000;

const median = (xs: number[]) => {
  const s = xs.filter((n) => Number.isFinite(n) && n !== 0).map(Math.abs).sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] ?? 0) : 0;
};

/**
 * Is a stated scale believable for these raw figures? A "(₹ in Lakhs)" heading over rupee figures makes a month's cash
 * a lakh crore: such a heading is not believed, and the size of the figures decides instead.
 */
export const believable = (scale: MoneyScale, raws: number[]) => median(raws) * TO_CR_FACTOR[scale] <= MAX_TYPICAL_CR;
/** Below this a whole table's typical figure (₹ Cr, i.e. ₹10,000) is not believable either: crore figures read as rupees. */
export const MIN_TYPICAL_CR = 0.001;
const believableTable = (scale: MoneyScale, raws: number[]) => {
  const m = median(raws) * TO_CR_FACTOR[scale];
  return m <= MAX_TYPICAL_CR && (m === 0 || m >= MIN_TYPICAL_CR);
};
const TO_CR_FACTOR: Record<MoneyScale, number> = { Rupees: 1e-7, Thousand: 1e-4, Lakh: 0.01, Mn: 0.1, Cr: 1, Bn: 100 };

/**
 * A money row's scale: the row's own words, else the table's (or document's) stated unit, else, for Excel cells with
 * no words at all, rupees when the figures are large whole numbers (an Indian MIS in thousands or lakhs says so), else
 * the model's tag.
 */
export function decideScale(o: {
  rowTexts: string[];
  tableTexts?: string[];
  documentScale?: MoneyScale | null;
  /** The table's raw money figures, for the size rule (Excel only) */
  tableRaws?: number[];
  /** This row's own raw figures: a scale must be believable for them too (a rupee row under a lakh heading) */
  rowRaws?: number[];
  model: MoneyScale | null;
}): { scale: MoneyScale; by: ScaleSource } {
  const raws0 = o.tableRaws ?? [];
  const own = o.rowRaws ?? [];
  // The table must be neither impossibly large nor impossibly small; a single row only not impossibly large (one small
  // expense line can be a few thousand rupees).
  const ok = (s: MoneyScale) => (!raws0.length || believableTable(s, raws0)) && (!own.length || believable(s, own));
  // Figures in the millions are rupees, however few there are (a balance row with one or two periods).
  const big = (xs: number[]) => xs.length > 0 && median(xs) >= 1_000_000;
  if (own.length && big(own) && !believable(oneScale(o.rowTexts) ?? "Cr", own)) {
    // The row's own size wins over any heading that would make it impossible.
    const words = [oneScale(o.rowTexts), oneScale(o.tableTexts ?? []), o.documentScale ?? null].find((s): s is MoneyScale => !!s && believable(s, own));
    return words ? { scale: words, by: "table" } : { scale: "Rupees", by: "size" };
  }
  const row = oneScale(o.rowTexts);
  if (row && ok(row)) return { scale: row, by: "row" };
  const table = oneScale(o.tableTexts ?? []);
  if (table && ok(table)) return { scale: table, by: "table" };
  if (o.documentScale && ok(o.documentScale)) return { scale: o.documentScale, by: "document" };
  const raws = (o.tableRaws ?? []).filter((n) => Number.isFinite(n) && n !== 0).map(Math.abs);
  if (raws.length >= 3) {
    const sorted = [...raws].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const whole = raws.filter((n) => Math.abs(n - Math.round(n)) < 1e-6).length / raws.length;
    // Figures in the millions are rupees (paise from formulas allowed); in the lakhs, only when mostly whole numbers.
    if (median >= 1_000_000 || (median >= 100_000 && whole >= 0.5)) return { scale: "Rupees", by: "size" };
  }
  // The model's tag, unless it too implies impossible figures. Then: rupees for figures in the lakhs or more (never
  // "thousands" by elimination: that turned a rupee cash row into ₹1,000s of Cr), else the largest believable scale.
  const model = o.model ?? "Cr";
  if (ok(model)) return { scale: model, by: "model" };
  const all = [...raws0, ...own];
  if (all.length && median(all) >= 100_000) return { scale: "Rupees", by: "size" };
  const fallback = (["Cr", "Mn", "Lakh", "Thousand", "Rupees"] as MoneyScale[]).find(ok) ?? "Rupees";
  return { scale: fallback, by: "size" };
}
