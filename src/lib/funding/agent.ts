import "server-only";
import { writeColumn, writeUsTake, writeWeekNote } from "@/lib/ai/fundingColumn";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { todayISO } from "@/lib/domain/dates";
import {
  addMonths,
  lastFullWeek,
  monthLabel,
  monthName,
  monthOf,
  monthRange,
  monthWhatsapp,
  parseBenchmark,
  periodStats,
  weekLabel,
  weekRange,
  weekWhatsapp,
  type Benchmark,
  type FundingColumn,
  type FundingWeekNote,
  type PeriodStats,
} from "@/lib/domain/funding";
import { parseGoogleNewsRss } from "@/lib/domain/news";
import { aiConfigured, appUrl, fundingModel, fundingWhatsappTo, whatsappConfigured } from "@/lib/env";
import { sendDocument, sendText } from "@/lib/whatsapp/evolution";
import { addDaysISO, errCode, headlines, readAndStore } from "./collect";
import { dealsBetween, ourSectorCounts } from "./data";
import { briefNewRounds } from "./briefs";
import { dedupeRounds } from "./dedupe";
import { fillGaps } from "./fill";
import { letterCaption, letterFileName, renderLetter } from "./letter";
import { loadLetter } from "./letterData";
import { loadTaxonomy, taxonomyTick } from "./taxonomy";
import { backfillUsWeek, collectUsRecent, readFormD } from "./us";

// Funding tracker (SPEC §15.16, §15.16.1). Google News and SEC EDGAR are free; one cheap AI call reads 60 headlines (India) or 150 (US);
// the column costs about $0.20 a month and the weekly note about $0.05. The letter, notes and WhatsApp are India-only.
// Logs counts, ids, tokens, cost and error codes only: never headlines, filings or AI output.

const istDate = (ts: string) => todayISO(new Date(ts));
const benchKey = (month: string) => `funding:benchmark:${month}`;

async function claim(key: string): Promise<boolean> {
  const r = await db.appSetting.createMany({ data: [{ key, value: new Date().toISOString() }], skipDuplicates: true });
  return r.count > 0;
}
const has = async (key: string) => !!(await db.appSetting.findUnique({ where: { key } }));

/** The last few days, twice a day, then the gaps those rounds left. */
export async function collectRecent(now = new Date()): Promise<void> {
  const today = todayISO(now);
  const t = await loadTaxonomy();
  const r = await readAndStore(await headlines([{ days: 3 }], addDaysISO(today, -4), addDaysISO(today, 1)), "IN", t);
  console.log(`[funding] recent: ${r.read} read, ${r.added} added, ${r.merged} merged, ${r.dropped} dropped, ${r.tokens} tokens, US$${r.cost.toFixed(3)}`);
  await fillGaps(today);
}

/** A whole month, a week at a time (Google News returns about 100 items a search). */
export async function backfillMonth(month: string, today: string): Promise<void> {
  const [from, to] = monthRange(month);
  const end = to < today ? to : addDaysISO(today, 1);
  const windows: { after: string; before: string }[] = [];
  for (let a = from; a < end; a = addDaysISO(a, 7)) windows.push({ after: addDaysISO(a, -1), before: addDaysISO(a, 8) < end ? addDaysISO(a, 8) : end });
  const r = await readAndStore(await headlines(windows, from, end), "IN", await loadTaxonomy());
  console.log(`[funding] backfill ${month}: ${r.read} read, ${r.added} added, ${r.merged} merged, ${r.dropped} dropped, ${r.tokens} tokens, US$${r.cost.toFixed(3)}`);
}

/** Entrackr's monthly report headline, for the benchmark. Stored once found. */
async function findBenchmark(month: string): Promise<Benchmark | null> {
  const saved = await db.appSetting.findUnique({ where: { key: benchKey(month) } });
  if (saved) return JSON.parse(saved.value) as Benchmark;
  const q = `site:entrackr.com startup funding ${monthName(month)} ${month.slice(0, 4)}`;
  try {
    const res = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const [from] = monthRange(addMonths(month, 1));
    for (const r of parseGoogleNewsRss(await res.text())) {
      if (!r.publishedAt || istDate(r.publishedAt) < from || !/startup|funding/i.test(r.title)) continue;
      const p = parseBenchmark(r.title, month);
      if (!p) continue;
      const b: Benchmark = { outlet: "Entrackr", ...p, url: r.url };
      await db.appSetting.upsert({ where: { key: benchKey(month) }, create: { key: benchKey(month), value: JSON.stringify(b) }, update: { value: JSON.stringify(b) } });
      return b;
    }
  } catch (e) {
    console.error("[funding] benchmark failed", errCode(e));
  }
  return null;
}

/**
 * The US take for a note (SPEC §15.16, "The letter"). The team version writes it; the shareable version reuses the
 * team note's text (it carries none of our own data), so it is paid for once. Never blocks the note: on a failure
 * or too few US rounds the note goes without it.
 */
async function usTake(period: string, label: string, range: [string, string], prevRange: [string, string], india: PeriodStats, shared: boolean): Promise<{ us?: string; unchecked: string[] }> {
  if (shared) {
    const note = await db.fundingNote.findUnique({ where: { period }, select: { data: true } });
    const us = (note?.data as { us?: unknown } | null)?.us;
    return typeof us === "string" ? { us, unchecked: [] } : { unchecked: [] };
  }
  try {
    const [deals, prev] = await Promise.all([dealsBetween(...range, { region: "US" }), dealsBetween(...prevRange, { region: "US" })]);
    const stats = periodStats(deals);
    if (stats.count < 3) return { unchecked: [] };
    const ps = periodStats(prev);
    const r = await writeUsTake({ label, deals, stats, prevTotal: ps.count >= 3 ? ps.total : null, india });
    return { us: r.text, unchecked: r.unchecked };
  } catch (e) {
    console.error("[funding] US take failed", errCode(e));
    return { unchecked: [] };
  }
}

/** Writes the column for a finished month; `shared` writes the shareable version into the existing note. */
export async function writeMonth(month: string, shared = false): Promise<boolean> {
  const [from, to] = monthRange(month);
  const [deals, prev, counts, bench] = await Promise.all([dealsBetween(from, to), dealsBetween(...monthRange(addMonths(month, -1))), ourSectorCounts(), findBenchmark(month)]);
  const stats = periodStats(deals);
  if (stats.count < 10) return false; // too little read to write about
  const ps = periodStats(prev);
  const r = await writeColumn({ label: monthLabel(month), nextMonth: monthName(addMonths(month, 1)), deals, stats, prevTotal: ps.count >= 10 ? ps.total : null, prevCount: ps.count >= 10 ? ps.count : null, bench, ...counts, shared });
  const sectors = new Set(stats.sectors.map((s) => s.name));
  const u = await usTake(month, monthLabel(month), [from, to], monthRange(addMonths(month, -1)), stats, shared);
  const data: FundingColumn = { ...r.data, sectors: r.data.sectors.filter((s) => sectors.has(s.name as never)), ...(u.us ? { us: u.us } : {}) };
  const unchecked = [...r.unchecked, ...u.unchecked];
  if (shared) return savePublic(month, data, unchecked);
  await db.fundingNote.upsert({ where: { period: month }, create: { period: month, kind: "MONTH", data: data as object, model: fundingModel, unchecked }, update: { data: data as object, model: fundingModel, unchecked, sentAt: null } });
  console.log(`[funding] column ${month} written, ${unchecked.length} unchecked figures`);
  return true;
}

/** Writes the note for a finished week; `shared` writes the shareable version into the existing note. */
export async function writeWeek(week: string, shared = false): Promise<boolean> {
  const [from, to] = weekRange(week);
  const [deals, prev, counts] = await Promise.all([dealsBetween(from, to), dealsBetween(addDaysISO(from, -7), from), ourSectorCounts()]);
  const stats = periodStats(deals);
  if (stats.count < 3) return false;
  const ps = periodStats(prev);
  const r = await writeWeekNote({ label: weekLabel(week), deals, stats, prevTotal: ps.count >= 3 ? ps.total : null, prevCount: ps.count >= 3 ? ps.count : null, ...counts, shared });
  const u = await usTake(week, weekLabel(week), [from, to], [addDaysISO(from, -7), from], stats, shared);
  const data: FundingWeekNote = { ...r.data, ...(u.us ? { us: u.us } : {}) };
  const unchecked = [...r.unchecked, ...u.unchecked];
  if (shared) return savePublic(week, data, unchecked);
  await db.fundingNote.upsert({ where: { period: week }, create: { period: week, kind: "WEEK", data: data as object, model: fundingModel, unchecked }, update: { data: data as object, model: fundingModel, unchecked, sentAt: null } });
  console.log(`[funding] week ${week} written, ${unchecked.length} unchecked figures`);
  return true;
}

async function savePublic(period: string, data: object, unchecked: string[]): Promise<boolean> {
  const r = await db.fundingNote.updateMany({ where: { period }, data: { publicData: data, publicUnchecked: unchecked } });
  console.log(`[funding] shareable ${period} written, ${unchecked.length} unchecked figures`);
  return r.count > 0;
}

/**
 * The shareable version of each recent note (SPEC §15.16), for the funding-only deployment: one try a day per note.
 * Written separately with none of our own data, never by editing the team version.
 */
async function writePublicVersions(today: string): Promise<void> {
  const missing = await db.fundingNote.findMany({ where: { publicData: { equals: Prisma.DbNull }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { period: true, kind: true } });
  for (const n of missing) {
    if (!(await claim(`funding:public-try:${n.period}:${today}`))) continue;
    try {
      await (n.kind === "MONTH" ? writeMonth(n.period, true) : writeWeek(n.period, true));
    } catch (e) {
      console.error("[funding] shareable failed", n.period, errCode(e));
    }
  }
}

/**
 * Posts notes not yet sent, once each: marked sent before the message goes, and put back only when the send clearly
 * failed, so a restart can never post twice. Notes older than ten days are never posted.
 */
export async function sendFundingNotes(): Promise<number> {
  if (!whatsappConfigured || !fundingWhatsappTo) return 0;
  const notes = await db.fundingNote.findMany({ where: { sentAt: null, createdAt: { gte: new Date(Date.now() - 10 * 86_400_000) } }, orderBy: { createdAt: "asc" } });
  let sent = 0;
  for (const n of notes) {
    const taken = await db.fundingNote.updateMany({ where: { period: n.period, sentAt: null }, data: { sentAt: new Date() } });
    if (!taken.count) continue;
    const link = appUrl ? `${appUrl}/?view=funding` : null;
    try {
      // The letter as a PDF, with a short caption; the plain text message only if the PDF can't be made.
      const letter = await loadLetter(n.period);
      const pdf = letter ? await renderLetter(letter).catch((e) => (console.error("[funding] pdf failed", n.period, errCode(e)), null)) : null;
      if (letter && pdf) {
        await sendDocument(fundingWhatsappTo, { data: pdf, fileName: letterFileName(letter), mime: "application/pdf", caption: letterCaption(letter) + (link ? `\n\n🔗 ${link}` : "") });
      } else if (n.kind === "MONTH") {
        const [deals, prev] = await Promise.all([dealsBetween(...monthRange(n.period)), dealsBetween(...monthRange(addMonths(n.period, -1)))]);
        const ps = periodStats(prev);
        await sendText(fundingWhatsappTo, monthWhatsapp(monthLabel(n.period), n.data as unknown as FundingColumn, periodStats(deals), ps.count >= 10 ? ps.total : null, link));
      } else {
        const deals = await dealsBetween(...weekRange(n.period));
        const eq = deals.filter((d) => d.kind === "EQUITY");
        const top = eq.filter((d) => d.amountUsdM != null).slice(0, 5);
        await sendText(fundingWhatsappTo, weekWhatsapp(weekLabel(n.period), n.data as unknown as FundingWeekNote, periodStats(deals), top, eq.filter((d) => d.ours), link));
      }
      sent++;
    } catch (e) {
      console.error("[funding] send failed", n.period, errCode(e));
      if ((e as Error).name !== "TimeoutError") await db.fundingNote.updateMany({ where: { period: n.period }, data: { sentAt: null } });
    }
  }
  return sent;
}

const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", hour12: false });

export async function fundingTick(now = new Date()): Promise<void> {
  if (!aiConfigured) return;
  const today = todayISO(now);
  const hour = Number(fmt.formatToParts(now).find((p) => p.type === "hour")?.value ?? 0) % 24;
  const month = monthOf(today);
  const last = addMonths(month, -1);

  // First start: last month, the month before (for comparison) and this month so far, one per tick.
  for (const m of [last, addMonths(month, -2), month]) {
    const key = `funding:backfill:${m}`;
    if (await has(key)) continue;
    await backfillMonth(m, today);
    await claim(key);
    return;
  }

  // The last few days, twice a day: India first, then the US in the same tick (SPEC §15.16.1).
  const slot = hour >= 18 ? "pm" : hour >= 8 ? "am" : null;
  if (slot && (await claim(`funding:collect:${today}:${slot}`))) {
    await collectRecent(now);
    try {
      await collectUsRecent(now, await loadTaxonomy());
    } catch (e) {
      console.error("[funding] us read failed", errCode(e));
    }
    // A round stored twice (reported again weeks later, under another kind or name) is folded into one (SPEC §15.16).
    for (const region of ["IN", "US"] as const) {
      try {
        await dedupeRounds(region, today);
      } catch (e) {
        console.error("[funding] dedupe failed", region, errCode(e));
      }
    }
    // New India rounds: their articles read once for a brief; secondary sales left out (SPEC §15.16).
    try {
      await briefNewRounds();
    } catch (e) {
      console.error("[funding] briefs failed", errCode(e));
    }
  }

  // US news 13 weeks back on first start (one week a tick), SEC Form D once a day, the sub-sector review on the 1st.
  try {
    const t = await loadTaxonomy();
    if (!(await backfillUsWeek(today, t))) await readFormD(today, hour, t);
  } catch (e) {
    console.error("[funding] us backfill or form d failed", errCode(e));
  }
  await taxonomyTick(today, hour);

  // The column for last month: from the 3rd (when Entrackr's report is out), or earlier once the benchmark is found.
  if (hour >= 10 && !(await db.fundingNote.findUnique({ where: { period: last } }))) {
    const dayOfMonth = Number(today.slice(8));
    if ((dayOfMonth >= 3 || (await findBenchmark(last))) && (await claim(`funding:column-try:${today}`))) {
      try {
        await writeMonth(last);
      } catch (e) {
        console.error("[funding] column failed", errCode(e));
      }
    }
  }

  // The weekly note for last week: Mondays from 10, or the first day after that it is still missing (e.g. after a deploy).
  const week = lastFullWeek(today);
  if (hour >= 10 && !(await db.fundingNote.findUnique({ where: { period: week } })) && (await claim(`funding:week-try:${today}`))) {
    try {
      await writeWeek(week);
    } catch (e) {
      console.error("[funding] week note failed", errCode(e));
    }
  }

  const sent = await sendFundingNotes();
  if (sent) console.log(`[funding] ${sent} sent`);
  await writePublicVersions(today);
}

const g = globalThis as unknown as { __funding?: { timer: NodeJS.Timeout; running: boolean } };

export function startFundingScheduler() {
  if (g.__funding) return;
  const state = { running: false, timer: undefined as unknown as NodeJS.Timeout };
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    try {
      await fundingTick();
    } catch (e) {
      console.error("[funding] tick failed", errCode(e));
    } finally {
      state.running = false;
    }
  };
  state.timer = setInterval(tick, 20 * 60 * 1000);
  g.__funding = state;
  setTimeout(() => void tick(), 90_000); // after the events tracker's first tick
}
