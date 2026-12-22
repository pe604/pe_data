import "server-only";
import type { LetterV3 } from "@/lib/domain/fundingV3View";
import { db } from "@/lib/db";
import { todayISO } from "@/lib/domain/dates";
import {
  addMonths,
  lastFullWeek,
  monthLabel,
  monthOf,
  periodRange,
  periodStats,
  weekLabel,
  weekOf,
  weekRange,
  type Benchmark,
  type FundingColumn,
  type FundingDealItem,
  type FundingWeekNote,
} from "@/lib/domain/funding";
import { echoCounts, RADAR_HISTORY, type RadarDeal } from "@/lib/domain/fundingRadar";
import { DEFAULT_RANGE, prevRangeLabel, prevRangeOf, rangeLabel, rangeOf, windowsBefore } from "@/lib/domain/fundingRange";
import { activeSectors, liveSubs, resolveSector, resolveSub, subStatus, type Region, type Taxonomy } from "@/lib/domain/fundingTaxonomy";
import { dealsBetween } from "./data";
import { loadTaxonomy } from "./taxonomy";

// What the Funding tab shows for a period and region (SPEC §15.16, §15.16.1, §15.16.2). Server-only: the actions call it after
// checking who is asking.

export interface FundingPeriod {
  key: string;
  label: string;
  /** RANGE: a rolling range, year to date or custom dates (SPEC §15.16.2); its key is the range key */
  kind: "MONTH" | "WEEK" | "RANGE";
}
export interface SectorOption {
  id: string;
  name: string;
  slug: string;
  icon: string;
  locked: boolean;
  subs: { id: string; name: string; status: "ACTIVE" | "NEW"; locked: boolean }[];
}
export interface TaxonomyChangeItem {
  id: string;
  month: string;
  kind: string;
  from: string[];
  to: string[];
  roundsMoved: number;
  reason: string;
  status: "APPLIED" | "OPEN" | "DISMISSED";
}
/** A stored note written from v3 carries its page (SPEC §15.16.3). */
const isV3 = (t: unknown): t is { v: 3; view: LetterV3 } => !!t && typeof t === "object" && (t as { v?: unknown }).v === 3 && !!(t as { view?: unknown }).view;

export interface FundingView {
  periods: FundingPeriod[];
  period: FundingPeriod;
  region: Region;
  /** Includes hidden deals (shown greyed in tables, left out of figures) */
  deals: FundingDealItem[];
  column: FundingColumn | null;
  week: FundingWeekNote | null;
  /** A note written from v3 (SPEC §15.16.3): its stored page, shown as it is in the PDF; column and week are then null */
  v3: LetterV3 | null;
  /** When the note is a weekly note shown for a month still in progress, its week */
  weekOf: string | null;
  unchecked: string[];
  writtenAt: string | null;
  /** The model that wrote the note, e.g. "anthropic/claude-opus-5.5" */
  writer: string | null;
  prev: { label: string; total: number; count: number } | null;
  bench: Benchmark | null;
  /** First month with deals in this region; nothing before it has been read */
  since: string | null;
  /** The period on screen as [from, to): `to` is the day after its last day */
  range: [string, string];
  /** Date of the earliest stored round in this region (the "Data from" note, SPEC §15.16.2) */
  dataFrom: string | null;
  /** The funding-only deployment: no edits, nothing from our own pipeline */
  readOnly: boolean;
  /** The current sectors and sub-sectors (colours, icons, the edit lists) */
  sectors: SectorOption[];
  /** The 3 periods before, newest first, for the theme radar */
  history: RadarDeal[][];
  /** At least 3 periods of history read: momentum can be called */
  historyEnough: boolean;
  /** "sector|sub-sector" → first seen, for sub-sectors the review added */
  firstSeen: Record<string, string>;
  /** Rounds in the other region over 6 months, by sub-sector key (echo lines) */
  echo: Record<string, number>;
  /** This month's changes and open sector proposals (main app only) */
  changes: TaxonomyChangeItem[];
  isAdmin: boolean;
}

const day = (iso: string) => new Date(iso + "T00:00:00Z");
const addDaysISO = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const dayBefore = (iso: string) => addDaysISO(iso, -1);
const prevPeriod = (p: FundingPeriod): string => (p.kind === "MONTH" ? addMonths(p.key, -1) : weekOf(dayBefore(periodRange(p.key)[0])));

function sectorOptions(t: Taxonomy, today: string): SectorOption[] {
  return activeSectors(t).map((s) => ({
    id: s.id,
    name: s.name,
    slug: s.slug,
    icon: s.icon,
    locked: s.locked,
    subs: liveSubs(t, s.name).map((x) => ({ id: x.id, name: x.name, status: subStatus(x, today) === "NEW" ? "NEW" : "ACTIVE", locked: x.locked })),
  }));
}

/** A range key's [from, to); the default range when the key can't be used (rangeOf always accepts DEFAULT_RANGE). */
function rangeOrDefault(key: string, today: string): [string, string] {
  const r = rangeOf(key, today) ?? rangeOf(DEFAULT_RANGE, today);
  if (!r) throw new Error("funding_default_range");
  return r;
}

const lite = (d: FundingDealItem): RadarDeal => ({ sector: d.sector, subSector: d.subSector, amountUsdM: d.amountUsdM, lead: d.lead, date: d.date, kind: d.kind, hidden: d.hidden, origin: d.origin, indiaPull: d.indiaPull, indiaNote: d.indiaNote });

export async function buildView(want: string | null, region: Region, opts: { shareable: boolean; isAdmin: boolean }): Promise<FundingView> {
  const { shareable } = opts;
  const today = todayISO();
  const month = monthOf(today);
  const t = await loadTaxonomy();
  const first = await db.fundingDeal.findFirst({ where: { region }, orderBy: { date: "asc" }, select: { date: true } });
  const since = first ? monthOf(first.date.toISOString().slice(0, 10)) : null;
  const months: FundingPeriod[] = [];
  for (let m = month, i = 0; i < 12 && (!since || m >= since); m = addMonths(m, -1), i++) months.push({ key: m, label: monthLabel(m), kind: "MONTH" });
  const weeks: FundingPeriod[] = [];
  for (let w = lastFullWeek(today), i = 0; i < 4; w = weekOf(dayBefore(weekRange(w)[0])), i++) weeks.push({ key: w, label: weekLabel(w), kind: "WEEK" });
  const periods = [...months, ...weeks];
  const dataFrom = first ? first.date.toISOString().slice(0, 10) : null;

  // A listed month or week, else a range (SPEC §15.16.2): the one asked for, or Last 3 months by default and for
  // anything unknown or unusable.
  const listed = want ? periods.find((p) => p.key === want) : undefined;
  const rangeKey = want && !listed && rangeOf(want, today) ? want : DEFAULT_RANGE;
  const period: FundingPeriod = listed ?? { key: rangeKey, label: rangeLabel(rangeKey), kind: "RANGE" };
  const ranged = period.kind === "RANGE";
  const span: [string, string] = ranged ? rangeOrDefault(rangeKey, today) : periodRange(period.key);
  const [from, to] = span;
  // What change figures compare with, and the 3 periods before for momentum.
  const prevKey = ranged ? null : prevPeriod(period);
  const histKeys: string[] = [];
  if (prevKey) for (let k = prevKey, i = 0; i < RADAR_HISTORY; i++, k = prevPeriod({ ...period, key: k })) histKeys.push(k);
  const prevSpan: [string, string] = prevKey ? periodRange(prevKey) : prevRangeOf(rangeKey, span);
  const histSpans: [string, string][] = ranged ? windowsBefore(span, RADAR_HISTORY) : histKeys.map((k) => periodRange(k));
  const india = region === "IN";
  const [deals, prevDeals, history, note, bench, other] = await Promise.all([
    dealsBetween(from, to, { withHidden: true, region, taxonomy: t }),
    dealsBetween(...prevSpan, { region, taxonomy: t }),
    Promise.all(histSpans.map((s) => dealsBetween(...s, { region, taxonomy: t }))),
    // The letter column and notes are India-only (SPEC §15.16.1), and belong to a month or week, never a range (§15.16.2).
    india && !ranged ? db.fundingNote.findUnique({ where: { period: period.key } }) : null,
    india && period.kind === "MONTH" ? db.appSetting.findUnique({ where: { key: `funding:benchmark:${period.key}` } }) : null,
    db.fundingDeal.findMany({
      // The other region's rounds over the last 6 months, for the echo lines.
      where: { region: india ? "US" : "IN", date: { gte: day(addDaysISO(today, -183)) } },
      select: { sector: true, subSector: true, kind: true, hidden: true, origin: true },
    }),
  ]);
  // A month still in progress has no column yet: show its latest weekly note instead.
  const weekNote = india && !note && period.kind === "MONTH" ? await db.fundingNote.findFirst({ where: { kind: "WEEK", createdAt: { gte: new Date(from + "T00:00:00Z") } }, orderBy: { period: "desc" } }) : null;
  const found = note ?? weekNote;
  // Shared outside the team: only the version written without our own data, never the team version.
  const text = found ? (shareable ? found.publicData : found.data) : null;
  const shown = found && text ? found : null;
  const ps = periodStats(prevDeals);
  // A range's earlier window must lie wholly within the stored data, or the change figure would mislead ("–" instead).
  const prevEnough = ranged
    ? ps.count >= 10 && !!dataFrom && prevSpan[0] >= dataFrom
    : ps.count >= (period.kind === "MONTH" ? 10 : 3) && (!since || (prevKey ?? "").slice(0, 7) >= since);
  const oldest = histSpans[histSpans.length - 1][0];
  const firstSeen: Record<string, string> = {};
  for (const s of t.subs) {
    if (s.createdBy === "SEED") continue;
    const sec = t.sectors.find((x) => x.id === s.sectorId);
    if (sec) firstSeen[`${sec.name}|${s.name}`] = s.firstSeen;
  }
  const changes = shareable
    ? []
    : (
        await db.fundingTaxonomyChange.findMany({
          where: { OR: [{ month }, { kind: "SECTOR_PROPOSAL", appliedAt: null, appliedBy: null }] },
          orderBy: { createdAt: "desc" },
          take: 30,
        })
      ).map((c): TaxonomyChangeItem => ({
        id: c.id,
        month: c.month,
        kind: c.kind,
        from: c.from,
        to: c.to,
        roundsMoved: c.roundsMoved,
        reason: c.reason,
        status: c.appliedAt ? "APPLIED" : c.appliedBy ? "DISMISSED" : "OPEN",
      }));
  return {
    periods,
    period,
    region,
    // Shared outside the team: which companies we have seen stays private.
    deals: shareable ? deals.filter((d) => !d.hidden).map((d) => ({ ...d, ours: null, suggestion: null })) : deals,
    readOnly: shareable,
    column: shown?.kind === "MONTH" && !isV3(text) ? (text as unknown as FundingColumn) : null,
    week: shown?.kind === "WEEK" && !isV3(text) ? (text as unknown as FundingWeekNote) : null,
    v3: isV3(text) ? text.view : null,
    weekOf: shown && weekNote ? weekLabel(weekNote.period) : null,
    unchecked: (shareable ? shown?.publicUnchecked : shown?.unchecked) ?? [],
    writtenAt: shown ? shown.createdAt.toISOString() : null,
    writer: shown?.model ?? null,
    prev: prevEnough
      ? { label: ranged || !prevKey ? prevRangeLabel(rangeKey, span) : period.kind === "MONTH" ? monthLabel(prevKey) : "the week before", total: ps.total, count: ps.count }
      : null,
    bench: bench ? (JSON.parse(bench.value) as Benchmark) : null,
    since,
    range: span,
    dataFrom,
    sectors: sectorOptions(t, today),
    history: history.map((h) => h.map(lite)),
    historyEnough: !!dataFrom && dataFrom <= oldest,
    firstSeen,
    echo: echoCounts(other.map((o) => {
      const sector = resolveSector(o.sector, t);
      return { ...o, subSector: resolveSub(sector, o.subSector, t) };
    })),
    changes,
    isAdmin: !shareable && opts.isAdmin,
  };
}
