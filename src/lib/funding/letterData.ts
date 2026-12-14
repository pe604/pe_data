import "server-only";
import { db } from "@/lib/db";
import {
  addMonths,
  monthLabel,
  monthName,
  monthOf,
  periodStats,
  shortDate,
  weekLabel,
  weekOf,
  weekRange,
  monthRange,
  type Benchmark,
  type FundingColumn,
  type FundingDealItem,
  type FundingWeekNote,
  type PeriodStats,
} from "@/lib/domain/funding";
import { secondariesOut } from "@/lib/domain/fundingLetter";
import { dealsBetween } from "./data";

// What the funding letter PDF needs (SPEC §15.16): the note, the period's figures and every equity round.

export interface LetterData {
  kind: "MONTH" | "WEEK";
  period: string;
  /** "October 2026" or "26 Oct – 1 Nov" */
  label: string;
  column: FundingColumn | null;
  week: FundingWeekNote | null;
  writer: string;
  writtenAt: string;
  stats: PeriodStats;
  /** Visible equity rounds, largest first */
  deals: FundingDealItem[];
  prev: { label: string; total: number; count: number } | null;
  bench: Benchmark | null;
  unchecked: string[];
  /** The shareable version (funding-only deployment): no "us", no team-only wording */
  shared: boolean;
  /** Secondary sales left out of the totals (public news, so in both versions) */
  secondaries: { count: number; total: number };
  /** India equity by period, oldest first, this period last: 6 months for the letter, 8 weeks for the note */
  trend: { label: string; total: number; count: number }[];
  /** The US rounds of the same period (public news, so in both versions); null when fewer than 3 */
  us: { stats: PeriodStats; deals: FundingDealItem[]; prevTotal: number | null } | null;
}

const dayBefore = (iso: string) => new Date(Date.parse(iso + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);

/** The letter for a written note, or null when that period has no note yet. */
export async function loadLetter(period: string, opts: { shareable?: boolean } = {}): Promise<LetterData | null> {
  const note = await db.fundingNote.findUnique({ where: { period } });
  // Shared outside the team: only the version written without our own data.
  const text = opts.shareable ? note?.publicData : note?.data;
  if (!note || !text) return null;
  const month = note.kind === "MONTH";
  const range = month ? monthRange(period) : weekRange(period);
  const prevKey = month ? addMonths(period, -1) : weekOf(dayBefore(range[0]));
  const [all, prevDeals, bench] = await Promise.all([
    dealsBetween(...range),
    dealsBetween(...(month ? monthRange(prevKey) : weekRange(prevKey))),
    month ? db.appSetting.findUnique({ where: { key: `funding:benchmark:${period}` } }) : null,
  ]);
  const ps = periodStats(prevDeals);
  const min = month ? 10 : 3;
  // The trend: one query back to the first period shown, bucketed by month or week.
  const keys: string[] = [period];
  for (let i = 1; i < (month ? 6 : 8); i++) keys.unshift(month ? addMonths(keys[0], -1) : weekOf(dayBefore(weekRange(keys[0])[0])));
  const first = month ? monthRange(keys[0])[0] : weekRange(keys[0])[0];
  const [span, usDeals, usPrev] = await Promise.all([
    dealsBetween(first, range[1]),
    dealsBetween(...range, { region: "US" }),
    dealsBetween(...(month ? monthRange(prevKey) : weekRange(prevKey)), { region: "US" }),
  ]);
  const trend = keys.map((k) => {
    const st = periodStats(span.filter((d) => (month ? monthOf(d.date) : weekOf(d.date)) === k));
    return { label: month ? monthName(k).slice(0, 3) : shortDate(weekRange(k)[0]), total: st.total, count: st.count };
  });
  const usStats = periodStats(usDeals);
  const usPs = periodStats(usPrev);
  return {
    kind: month ? "MONTH" : "WEEK",
    period,
    label: month ? monthLabel(period) : weekLabel(period),
    column: month ? (text as unknown as FundingColumn) : null,
    week: month ? null : (text as unknown as FundingWeekNote),
    writer: note.model,
    writtenAt: note.createdAt.toISOString().slice(0, 10),
    stats: periodStats(all),
    // Shared outside the team: which companies we have seen stays private.
    deals: all.filter((d) => d.kind === "EQUITY" && !d.hidden).map((d) => (opts.shareable ? { ...d, ours: null } : d)),
    prev: ps.count >= min ? { label: month ? monthLabel(prevKey) : "the week before", total: ps.total, count: ps.count } : null,
    bench: bench ? (JSON.parse(bench.value) as Benchmark) : null,
    unchecked: opts.shareable ? note.publicUnchecked : note.unchecked,
    shared: !!opts.shareable,
    secondaries: secondariesOut(all),
    trend,
    us: usStats.count >= 3 ? { stats: usStats, deals: usDeals.filter((d) => d.kind === "EQUITY" && !d.hidden), prevTotal: usPs.count >= 3 ? usPs.total : null } : null,
  };
}
