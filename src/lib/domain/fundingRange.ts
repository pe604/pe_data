import { z } from "zod";

// Funding over a period (SPEC §15.16.2): rolling ranges ending today, year to date and custom dates, beside the
// month and week keys. Pure and client-safe. Dates are ISO calendar dates (Asia/Kolkata "today" comes from the
// caller); a range is [from, to) with `to` the day after its last day, like monthRange and weekRange.

export const QUICK_RANGES = [
  { key: "L30", label: "Last 30 days", days: 30, before: "the 30 days before" },
  { key: "L90", label: "Last 3 months", days: 90, before: "the 3 months before" },
  { key: "L180", label: "Last 6 months", days: 182, before: "the 6 months before" },
  { key: "YTD", label: "Year to date", days: 0, before: "the same dates last year" },
] as const;
export type QuickRange = (typeof QUICK_RANGES)[number]["key"];
export const DEFAULT_RANGE: QuickRange = "L90";
/** Longest custom range, in days. */
export const MAX_CUSTOM_DAYS = 730;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const CUSTOM = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;
const MONTH_OR_WEEK = /^\d{4}-(\d{2}|W\d{2})$/;

/** Any period key the Funding tab accepts: a month, a week, a quick range or a custom range (checked again by rangeOf). */
export const fundingPeriodZ = z
  .string()
  .max(22)
  .refine((s) => MONTH_OR_WEEK.test(s) || QUICK_RANGES.some((r) => r.key === s) || CUSTOM.test(s), "Unknown period");

const ms = (iso: string) => Date.parse(iso + "T00:00:00Z");
const realDate = (iso: string) => ISO.test(iso) && new Date(ms(iso)).toISOString().slice(0, 10) === iso;
export const addDays = (iso: string, n: number) => new Date(ms(iso) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / 86_400_000);
const addYears = (iso: string, n: number) => {
  const d = new Date(ms(iso));
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return d.toISOString().slice(0, 10);
};

/** True for a range key (quick or custom), false for a month or week. */
export const isRangeKey = (key: string) => QUICK_RANGES.some((r) => r.key === key) || CUSTOM.test(key);

export const customKey = (from: string, to: string) => `${from}..${to}`;

/** Why a custom from/to pair can't be used, or null when it can. */
export function customProblem(from: string, to: string, today: string): string | null {
  if (!realDate(from) || !realDate(to)) return "Pick both dates.";
  if (from > to) return "Pick a from date on or before the to date.";
  if (to > today) return "Pick a to date no later than today.";
  if (daysBetween(from, to) + 1 > MAX_CUSTOM_DAYS) return "Pick a range of at most two years.";
  return null;
}

/** [from, to) for a range key, or null when it isn't a usable range. */
export function rangeOf(key: string, today: string): [string, string] | null {
  const end = addDays(today, 1);
  const q = QUICK_RANGES.find((r) => r.key === key);
  if (q) return [q.key === "YTD" ? `${today.slice(0, 4)}-01-01` : addDays(today, 1 - q.days), end];
  const m = key.match(CUSTOM);
  if (!m || customProblem(m[1], m[2], today)) return null;
  return [m[1], addDays(m[2], 1)];
}

/** The window a range is compared with: the same number of days just before, or for year to date the same dates last year. */
export function prevRangeOf(key: string, [from, to]: [string, string]): [string, string] {
  if (key === "YTD") return [addYears(from, -1), addYears(to, -1)];
  const n = daysBetween(from, to);
  return [addDays(from, -n), from];
}

/** The `n` windows of the same length before a range, newest first (the theme radar's history). */
export function windowsBefore([from, to]: [string, string], n: number): [string, string][] {
  const len = daysBetween(from, to);
  const out: [string, string][] = [];
  for (let i = 1; i <= n; i++) out.push([addDays(from, -len * i), addDays(from, -len * (i - 1))]);
  return out;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "1 Sep 2026", or "1 Sep" without the year. */
export const dayLabel = (iso: string, year = true) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}${year ? ` ${iso.slice(0, 4)}` : ""}`;

/** "Last 3 months", or for a custom range "1 Sep – 10 Dec 2026" (en dash, SPEC §11 copy rules). */
export function rangeLabel(key: string): string {
  const q = QUICK_RANGES.find((r) => r.key === key);
  if (q) return q.label;
  const m = key.match(CUSTOM);
  if (!m) return key;
  return m[1] === m[2] ? dayLabel(m[1]) : `${dayLabel(m[1], m[1].slice(0, 4) !== m[2].slice(0, 4))} – ${dayLabel(m[2])}`;
}

/** What a range's change figures are measured against: "the 3 months before", "the 45 days before". */
export function prevRangeLabel(key: string, range: [string, string]): string {
  const q = QUICK_RANGES.find((r) => r.key === key);
  if (q) return q.before;
  const n = daysBetween(...range);
  return n === 1 ? "the day before" : `the ${n} days before`;
}

/** The period key in a page's query string ("?view=funding&period=L90"), or null when absent or unknown. */
export function periodFromQuery(query: string): string | null {
  const p = new URLSearchParams(query).get("period");
  return p && fundingPeriodZ.safeParse(p).success ? p : null;
}
