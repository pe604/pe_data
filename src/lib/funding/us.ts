import "server-only";
import { db } from "@/lib/db";
import { todayISO } from "@/lib/domain/dates";
import { FILED_ROUND, formDHq, formDKey, formDMatch, formDsOnly, formDSector, formIndexUrl, fullIndexUrl, dayFromFullIndex, isNoiseFormD, isUsState, issuerName, parseFormD, parseFormIndex, primaryDocUrl, type IndexEntry } from "@/lib/domain/formD";
import { daysBack, weekRange, weeksBack } from "@/lib/domain/funding";
import { resolveSector, type Taxonomy } from "@/lib/domain/fundingTaxonomy";
import { secUserAgent } from "@/lib/env";
import { addDaysISO, day, errCode, headlines, readAndStore } from "./collect";

// US rounds (SPEC §15.16.1): Google News for US outlets twice a day, and SEC Form D filings once a day. Free sources
// only. Logs counts, ids, tokens and cost only: never headlines, filings or AI output.

/** Weeks of US news and Form D filings read back, one week (or day) a tick; 13 = about 3 months (the team, 2026-12-04). */
export const BACKFILL_WEEKS = 13;
/** Form D filings read in one tick (the rest wait for the next; each is marked seen once read). */
const FORM_D_PER_TICK = 400;
/** Under 2 requests a second to sec.gov. */
const SEC_GAP_MS = 550;

async function claim(key: string): Promise<boolean> {
  const r = await db.appSetting.createMany({ data: [{ key, value: new Date().toISOString() }], skipDuplicates: true });
  return r.count > 0;
}
const has = async (key: string) => !!(await db.appSetting.findUnique({ where: { key } }));

/** The last few days of US news (after the India read, in the same tick). */
export async function collectUsRecent(now: Date, t: Taxonomy): Promise<void> {
  const today = todayISO(now);
  const r = await readAndStore(await headlines([{ days: 3 }], addDaysISO(today, -4), addDaysISO(today, 1), "US"), "US", t);
  console.log(`[funding] us recent: ${r.read} read, ${r.filtered} filtered out, ${r.added} added, ${r.merged} merged, ${r.dropped} dropped, ${r.tokens} tokens, US$${r.cost.toFixed(3)}`);
}

/** One unread week of the last 13, newest first. True when a week was read (so the tick does nothing else heavy). */
export async function backfillUsWeek(today: string, t: Taxonomy): Promise<boolean> {
  // The window is listed first, not stepped in the loop header: Next's server build left imported calls in a for
  // header's update clause unrewritten here ("weekOf is not defined" on every run, 2026-12-14).
  for (const w of weeksBack(today, BACKFILL_WEEKS)) {
    const key = `funding:us-backfill:${w}`;
    if (await has(key)) continue;
    const [from, to] = weekRange(w);
    const r = await readAndStore(await headlines([{ after: addDaysISO(from, -1), before: to }], from, to, "US"), "US", t);
    console.log(`[funding] us backfill ${w}: ${r.read} read, ${r.filtered} filtered out, ${r.added} added, ${r.merged} merged, ${r.dropped} dropped, ${r.tokens} tokens, US$${r.cost.toFixed(3)}`);
    await claim(key);
    return true;
  }
  return false;
}

// ─── SEC Form D ───

let lastSec = 0;
/** A sec.gov request with the declared User-Agent, spaced to stay under 2 a second. */
async function secFetch(url: string): Promise<Response> {
  const wait = lastSec + SEC_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSec = Date.now();
  return fetch(url, { headers: { "User-Agent": secUserAgent, Accept: "text/plain, application/xml" }, signal: AbortSignal.timeout(30_000) });
}

const isWeekday = (iso: string) => {
  const d = day(iso).getUTCDay();
  return d !== 0 && d !== 6;
};

/**
 * Form D, after 09:00 IST: the newest unread US business day of the last 13 weeks (yesterday or earlier), one a tick.
 * A day with no index yet is passed over for older ones (it never holds them up) and read on a later tick.
 * Nothing runs without SEC_USER_AGENT. True when a day was worked on (scripts/funding-us-backfill.mts loops on it).
 */
export async function readFormD(today: string, hour: number, t: Taxonomy): Promise<boolean> {
  if (!secUserAgent || hour < 9) return false;
  for (const d of daysBack(today, BACKFILL_WEEKS * 7)) {
    if (!isWeekday(d) || (await has(`funding:formd:${d}`))) continue;
    const r = await readFormDDay(d, t);
    if (r === "waiting") continue; // not published yet: try the older days
    if (r === "done") await claim(`funding:formd:${d}`);
    return true;
  }
  return false;
}

// The quarter's full index (tens of MB), kept a few hours: each day missing from the daily index reads it.
const FULL_INDEX_MS = 3 * 60 * 60_000;
let fullIndex: { url: string; at: number; rows: IndexEntry[] } | null = null;
/** Drops the kept full index (tests). */
export function forgetFullIndex(): void {
  fullIndex = null;
}
async function fullIndexRows(date: string): Promise<IndexEntry[]> {
  const url = fullIndexUrl(date);
  if (fullIndex?.url === url && Date.now() - fullIndex.at < FULL_INDEX_MS) return fullIndex.rows;
  const res = await secFetch(url);
  if (!res.ok) throw Object.assign(new Error("sec_http"), { status: res.status });
  const rows = formDsOnly(parseFormIndex(await res.text()));
  fullIndex = { url, at: Date.now(), rows };
  return rows;
}

/**
 * A day's Form D filings: from the daily index, else from the quarter's full index (SEC stopped publishing daily
 * index files after 4 Dec 2026; a missing one answers 403). "none": nothing filed that day (a holiday).
 */
async function dayFilings(date: string): Promise<IndexEntry[] | "none" | "waiting"> {
  const res = await secFetch(formIndexUrl(date));
  if (res.ok) return formDsOnly(parseFormIndex(await res.text()));
  if (res.status !== 404 && res.status !== 403) throw Object.assign(new Error("sec_http"), { status: res.status });
  return dayFromFullIndex(await fullIndexRows(date), date);
}

/**
 * One day's Form D filings. "done": the whole day is read, or nothing was filed (a holiday). "partial": more filings,
 * failures, or an unreadable index (sec.gov down) left for the next tick. "waiting": no index lists the day yet.
 */
async function readFormDDay(date: string, t: Taxonomy): Promise<"done" | "partial" | "waiting"> {
  let filings: IndexEntry[];
  try {
    const found = await dayFilings(date);
    if (found === "none") return "done";
    if (found === "waiting") return "waiting";
    filings = found;
  } catch (e) {
    console.error("[funding] form d index failed", errCode(e));
    return "partial";
  }
  const seen = new Set((await db.fundingSeen.findMany({ where: { url: { in: filings.map((f) => `sec:${f.accession}`) } }, select: { url: true } })).map((s) => s.url));
  const todo = filings.filter((f) => !seen.has(`sec:${f.accession}`));
  let added = 0;
  let matched = 0;
  let dropped = 0;
  let failed = 0;
  for (const f of todo.slice(0, FORM_D_PER_TICK)) {
    let xml: string;
    try {
      const res = await secFetch(primaryDocUrl(f.cik, f.accession));
      if (!res.ok) throw Object.assign(new Error("sec_http"), { status: res.status });
      xml = await res.text();
    } catch (e) {
      // 404/410: the SEC has no such document, and never will. Marked seen, or its day never finishes and every older
      // day waits behind it (2026-12-04: one missing filing on 25 Nov held the whole window for 264 tries).
      const status = (e as { status?: unknown }).status;
      if (status === 404 || status === 410) {
        dropped++;
        await db.fundingSeen.createMany({ data: [{ url: `sec:${f.accession}` }], skipDuplicates: true });
        continue;
      }
      failed++;
      if (failed <= 3) console.error("[funding] form d doc failed", f.accession, errCode(e));
      continue; // not marked seen: tried again next tick
    }
    const doc = parseFormD(xml);
    if (!doc || doc.isAmendment || !isUsState(doc.state) || isNoiseFormD(doc)) {
      dropped++;
      await db.fundingSeen.createMany({ data: [{ url: `sec:${f.accession}` }], skipDuplicates: true });
      continue;
    }
    const key = formDKey(doc.name);
    const near = await db.fundingDeal.findMany({
      where: { region: "US", kind: "EQUITY", date: { gte: day(addDaysISO(f.date, -45)), lte: day(addDaysISO(f.date, 45)) } },
      select: { id: true, key: true, date: true, origin: true, secAccession: true, hq: true },
    });
    const hit = near.find((n) => formDMatch({ key, date: f.date }, { key: n.key, date: n.date.toISOString().slice(0, 10) }));
    if (hit) {
      // The same deal: a news round gains the filing; a company already matched (a second filing) is left as it is.
      if (!hit.secAccession && hit.origin === "NEWS") await db.fundingDeal.update({ where: { id: hit.id }, data: { secAccession: f.accession, origin: "BOTH", hq: hit.hq ?? formDHq(doc) } });
      matched++;
    } else {
      const sold = doc.totalSold ?? 0;
      await db.fundingDeal.create({
        data: {
          company: issuerName(doc.name),
          key,
          amountUsdM: Math.round((sold / 1e6) * 10) / 10,
          round: FILED_ROUND,
          stage: "OTHER",
          kind: doc.equity || !doc.debt ? "EQUITY" : "DEBT",
          sector: resolveSector(formDSector(doc.industryGroup), t),
          subSector: null,
          businessModel: null,
          region: "US",
          origin: "FORM_D",
          secAccession: f.accession,
          hq: formDHq(doc),
          investors: [],
          date: day(f.date),
          sources: [{ outlet: "SEC Form D", url: `https://www.sec.gov/Archives/edgar/data/${Number(f.cik)}/${f.accession.replace(/-/g, "")}/`, title: "" }],
        },
      });
      added++;
    }
    await db.fundingSeen.createMany({ data: [{ url: `sec:${f.accession}` }], skipDuplicates: true });
  }
  console.log(`[funding] form d ${date}: ${todo.length} new filings, ${added} added, ${matched} matched, ${dropped} dropped, ${failed} failed`);
  return todo.length <= FORM_D_PER_TICK && failed === 0 ? "done" : "partial";
}
