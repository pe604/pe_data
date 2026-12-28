import "server-only";
import { writeLetterV3 } from "@/lib/ai/fundingLetterV3";
import { db } from "@/lib/db";
import { STAGE_LABELS, type Stage as PipeStage } from "@/lib/domain/constants";
import { addMonths, monthName, monthOf, monthRange, periodStats, sectorInfo, shortDate, weekOf, weekRange, type FundingDealItem } from "@/lib/domain/funding";
import { big, type OurCompany, type TrendPoint } from "@/lib/domain/fundingV3";
import { assemble, monthLong, prepare, promptBlocks, type LetterContext, type LetterV3 } from "@/lib/domain/fundingV3View";
import { dealsBetween, ourSectorCounts } from "./data";
import { loadTaxonomy } from "./taxonomy";

// Letters v3 (SPEC §15.16.3): loads a period's rows, has the note written, and builds the page that is stored with it.
// Logs counts, ids and cost only.

const dayBefore = (iso: string) => new Date(Date.parse(iso + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
const daysBefore = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dLong = (iso: string) => `${Number(iso.slice(8))} ${LONG[Number(iso.slice(5, 7)) - 1]}`;

/** "Week 51, 14 to 20 December 2026". */
export function weekTitle(week: string): string {
  const [a, b] = weekRange(week);
  const last = dayBefore(b);
  const n = Number(week.slice(6));
  return a.slice(5, 7) === last.slice(5, 7) ? `Week ${n}, ${Number(a.slice(8))} to ${dLong(last)} ${last.slice(0, 4)}` : `Week ${n}, ${dLong(a)} to ${dLong(last)} ${last.slice(0, 4)}`;
}

/** Everything a period's letter is written and drawn from. */
export async function letterContext(period: string, shared: boolean): Promise<LetterContext> {
  const month = !period.includes("W");
  const range = month ? monthRange(period) : weekRange(period);
  const prevRange: [string, string] = month ? monthRange(addMonths(period, -1)) : [daysBefore(range[0], 7), range[0]];
  // The trend: 12 weeks, or the months on record up to 12.
  const keys: string[] = [period];
  for (let i = 1; i < 12; i++) keys.unshift(month ? addMonths(keys[0] as string, -1) : weekOf(dayBefore(weekRange(keys[0] as string)[0])));
  const first = month ? monthRange(keys[0] as string)[0] : weekRange(keys[0] as string)[0];
  const poolFrom = daysBefore(range[0], 190);
  const t = await loadTaxonomy();
  const lastPeriod = month ? addMonths(period, -1) : weekOf(dayBefore(range[0]));
  const recent = new Date(Date.parse(range[1] + "T00:00:00Z") - 60 * 86_400_000);
  const [india, prev, span, pool, us, usSpan, heldRows, ours, people, counts, sectors, last, mine] = await Promise.all([
    dealsBetween(...range, { taxonomy: t }),
    dealsBetween(...prevRange, { taxonomy: t }),
    dealsBetween(first < poolFrom ? first : poolFrom, range[1], { taxonomy: t }),
    dealsBetween(poolFrom, range[0], { taxonomy: t }),
    dealsBetween(...range, { region: "US", taxonomy: t }),
    month ? dealsBetween(monthRange(addMonths(period, -5))[0], range[1], { region: "US", taxonomy: t }) : Promise.resolve([] as FundingDealItem[]),
    db.fundingDeal.findMany({ where: { held: { not: null }, date: { gte: new Date(range[0] + "T00:00:00Z"), lt: new Date(range[1] + "T00:00:00Z") } }, select: { company: true, amountUsdM: true, region: true, held: true } }),
    shared ? Promise.resolve([]) : db.company.findMany({ select: { name: true, status: true, stage: true, exitStage: true, dateReceived: true, exitAt: true, rejectReason: true } }),
    shared ? Promise.resolve([]) : db.teamMember.findMany({ select: { name: true } }),
    shared ? Promise.resolve({ decks: [], portfolio: [] }) : ourSectorCounts(),
    db.fundingSector.findMany({ select: { name: true, slug: true, icon: true } }),
    loadV3(lastPeriod, shared),
    // Team version (Prompt 19.1): For us names a deck or a holding.
    shared
      ? Promise.resolve([])
      : db.company.findMany({
          where: { OR: [{ status: { in: ["PIPELINE", "INVESTED"] } }, { status: "REJECTED", exitAt: { gte: recent } }] },
          select: { name: true, status: true, dateReceived: true, exitAt: true, sector: { select: { name: true } } },
          orderBy: { dateReceived: "desc" },
          take: 400,
        }),
  ]);
  const bucket = (d: FundingDealItem) => (month ? monthOf(d.date) : weekOf(d.date));
  const trend: TrendPoint[] = keys
    .map((k) => {
      const ds = span.filter((d) => bucket(d) === k);
      const st = periodStats(ds);
      const b = ds.filter(big);
      return { label: month ? monthName(k).slice(0, 3) : shortDate(weekRange(k)[0]), total: st.total, count: st.count, bigTotal: Math.round(b.reduce((x, d) => x + (d.amountUsdM ?? 0), 0) * 10) / 10, bigCount: b.length };
    })
    // Only periods on record: rounds are stored from September 2026, so earlier periods would read as zeros.
    .filter((p, i, all) => p.count > 0 || all.slice(0, i).some((x) => x.count > 0));
  const six = (list: FundingDealItem[]) =>
    keys.slice(-6).map((k) => ({ label: monthName(k).slice(0, 3), total: periodStats(list.filter((d) => monthOf(d.date) === k)).total }));
  const sectorSpark = month ? Object.fromEntries([...new Set(india.map((d) => d.sector))].map((s) => [s, keys.slice(-3).map((k) => periodStats(span.filter((d) => d.sector === s && monthOf(d.date) === k)).total)])) : null;
  const ourList: OurCompany[] = ours.map((o) => ({
    name: o.name,
    status: o.status,
    stage: (o.status === "REJECTED" ? o.exitStage : o.stage) ? STAGE_LABELS[(o.status === "REJECTED" ? o.exitStage : o.stage) as PipeStage] : null,
    dateReceived: o.dateReceived?.toISOString().slice(0, 10) ?? null,
    exitAt: o.exitAt?.toISOString().slice(0, 10) ?? null,
    rejectReason: o.rejectReason,
  }));
  return {
    kind: month ? "MONTH" : "WEEK",
    period,
    label: month ? monthLong(period) : weekTitle(period),
    footer: month ? `monthly funding letter, ${monthLong(period)}` : `weekly funding note, week ${Number(period.slice(6))}`,
    nextPeriod: month ? monthName(addMonths(period, 1)) : "the coming week",
    start: range[0],
    shared,
    india: india.map((d) => (shared ? { ...d, ours: null } : d)),
    prev,
    trend,
    pool,
    us,
    usTrend: month ? six(usSpan) : null,
    indiaTrend6: month ? six(span) : null,
    sectorSpark,
    held: heldRows.map((h) => ({ company: h.company, amountUsdM: h.amountUsdM, region: h.region, held: h.held ?? "" })),
    ours: ourList,
    people: people.map((p) => p.name),
    counts,
    looks: sectors.map((s) => ({ name: s.name, slug: s.slug, icon: s.icon })).map((s) => ({ ...s, ...sectorInfo(s.name, sectors) })),
    last: last ? { headline: last.headline, argument: last.argument, watch: last.watch } : null,
    decks: mine.flatMap((c) => (c.status === "PIPELINE" || c.status === "REJECTED" ? [{ name: c.name, sector: c.sector?.name ?? "-", status: c.status, date: (c.status === "REJECTED" ? c.exitAt : c.dateReceived)?.toISOString().slice(0, 10) ?? null }] : [])).slice(0, 150),
    holdings: mine.flatMap((c) => (c.status === "INVESTED" ? [{ name: c.name, sector: c.sector?.name ?? "-" }] : [])),
  };
}

/** Writes the v3 note for a period and returns the page and what to store. Never saves: the caller decides. */
export async function writeV3(period: string, shared: boolean): Promise<{ view: LetterV3; template: unknown; figures: Record<string, string>; unchecked: string[]; model: string } | null> {
  const ctx = await letterContext(period, shared);
  const p = prepare(ctx);
  if (p.stats.count < (ctx.kind === "MONTH" ? 10 : 3)) return null;
  const w = await writeLetterV3({ shared, month: ctx.kind === "MONTH", label: ctx.label, nextPeriod: ctx.nextPeriod, figures: p.figures, blocks: promptBlocks(p), sectors: p.sectors, rules: p.rules, period });
  const view = assemble(p, w.filled, { unchecked: w.unchecked, writer: w.model, writtenAt: new Date().toISOString().slice(0, 10) });
  return { view, template: w.data, figures: p.figures, unchecked: w.unchecked, model: w.model };
}

/** The stored v3 page for a period, or null (no note, or a note written before v3). */
export async function loadV3(period: string, shared: boolean): Promise<LetterV3 | null> {
  const note = await db.fundingNote.findUnique({ where: { period }, select: { data: true, publicData: true } });
  const v = (shared ? note?.publicData : note?.data) as { v?: number; view?: LetterV3 } | null | undefined;
  return v?.v === 3 && v.view ? v.view : null;
}
