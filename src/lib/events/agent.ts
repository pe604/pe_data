import "server-only";
import { db } from "@/lib/db";
import { datesFromSite, judgeEvents, type EventCandidate, type JudgeSector } from "@/lib/ai/events";
import { todayISO } from "@/lib/domain/dates";
import { usableListings, type ListingItem } from "@/lib/domain/eventListings";
import { EVENT_FEEDS, fundQuery, looksLikeGathering, radarRelevant, fundsForToday, istMonth, keepRadar, parseWpFeed, RADAR_QUERIES, radarTier, type FundHit } from "@/lib/domain/eventRadar";
import { heldByDeals, HOT_DAYS, hotThemes, LISTINGS_READ, NO_VC_TRACTION, planHot, PRIORITY_SECTORS, sectorRegex, STARTER_SECTORS, THEME_SETUPS, updatedSector, type HotState } from "@/lib/domain/eventSectors";
import { EVENT_LINKEDIN_PAGES, INVESTOR_QUERIES, PRIORITY_QUERIES, eventReminderDue, eventReminderText, eventNewsUrl, eventText, isScanDue, isSoon, looksLikeEvent, mentionsTracked, notOver, organiserSite, roundRobin, safeEventUrl, sameEvent, siteDateText, type EventKind, type EventTier } from "@/lib/domain/events";
import { EVENT_SEEDS } from "@/lib/domain/eventSeeds";
import { parseGoogleNewsRss, type RawItem } from "@/lib/domain/news";
import { aiConfigured, apifyConfigured, eventsWhatsappTo, whatsappConfigured } from "@/lib/env";
import { fetchLinkedinPosts } from "@/lib/news/agent";
import { sendText } from "@/lib/whatsapp/evolution";
import { fundingTick } from "./funding";
import { fetchListings } from "./listings";
import { bingNews, findFunds, fundsFromLogos, loadWatch, readBeforeJudging, type Watch } from "./radar";
import { countVision, visionMonth, visionSpend } from "./radarStats";

// Events tracker (SPEC §15.14). Built to stay cheap: Google News and the listing sites are free, Apify is capped per
// page, and a keyword check runs before any AI. Logs counts and error codes only: never article text, posts or AI output.

const SEEDED = "events:seeded:v1";
export const LAST_SCAN = "events:last-scan";
const FIRST_LISTINGS = 250;
const SCAN_LISTINGS = 40;
type Added = { name: string; tier: EventTier; city: string | null; startDate: string | null; endDate: string | null };
// 2026-12-05: was 4 days and 40 items. Scans run Mon and Thu, so a 4-day window gave each story one chance, and links
// over the cap were never seen again. 7 days overlaps the scans; EventSeen stops anything being judged (paid for) twice.
const NEWS_DAYS = 7;
const LINKEDIN_POSTS = 5;
// 2026-12-15: daily, with the radar's searches (SPEC §15.14.1). EventSeen still stops anything being judged twice.
const MAX_ITEMS = 80;
const BATCH = 8;
const MAX_BATCHES = 10;
/** Watchlist funds searched each day, in turn. */
const FUNDS_A_DAY = 12;
const WINDOW_MS = NEWS_DAYS * 86_400_000;
/** One-time look back after the 2026-12-05 fix, so priority events dropped by the old rules are judged again. */
const BACKFILL = "events:priority-backfill:v1";
const BACKFILL_DAYS = 45;
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40);
const day = (iso: string) => new Date(iso + "T00:00:00Z");
const isoOrNull = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

async function claim(key: string): Promise<boolean> {
  const r = await db.appSetting.createMany({ data: [{ key, value: new Date().toISOString() }], skipDuplicates: true });
  return r.count > 0;
}

/** Adds the researched starting list once. All or nothing, so a failure is retried at the next tick. */
export async function seedEvents(): Promise<void> {
  await db.$transaction(async (tx) => {
    const r = await tx.appSetting.createMany({ data: [{ key: SEEDED, value: new Date().toISOString() }], skipDuplicates: true });
    if (!r.count) return;
    await tx.event.createMany({
      data: EVENT_SEEDS.map((s) => ({
        ...s,
        startDate: s.startDate ? day(s.startDate) : null,
        endDate: s.endDate ? day(s.endDate) : null,
        source: "SEED",
      })),
    });
  });
}

const liveSectors = () => db.eventSector.findMany({ where: { enabled: true } });

/** One list per search, plus one per Bing search, one per feed and one for LinkedIn. */
async function gather(queries: string[], days = NEWS_DAYS, linkedin = true, bing: string[] = []): Promise<EventCandidate[][]> {
  const radar = new Set(bing); // the radar's own searches (SPEC §15.14.1): a looser free check, the article read first
  const out: EventCandidate[][] = [];
  const since = Date.now() - days * 86_400_000;
  const recent = (r: RawItem) => !r.publishedAt || Date.parse(r.publishedAt) >= since;
  // Bing links straight to the publisher, so a kept item's article can be read for funds (SPEC §15.14.1).
  for (const q of bing) {
    out.push((await bingNews(q)).filter(recent).map((r) => ({ ...r, source: "NEWS" as const, key: "", radar: true })));
    await new Promise((r) => setTimeout(r, 500));
  }
  for (const f of linkedin ? EVENT_FEEDS : []) {
    try {
      const res = await fetch(f, { headers: { "User-Agent": "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)", Accept: "application/rss+xml, application/xml" }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw Object.assign(new Error("feed_http"), { status: res.status });
      // Radar items: the post itself is read before judging (readBeforeJudging).
      out.push(parseWpFeed(await res.text()).filter(recent).map((r) => ({ ...r, source: "NEWS" as const, key: "", radar: true })));
    } catch (e) {
      console.error("[events] feed failed", errCode(e));
    }
  }
  for (const q of queries) {
    try {
      const res = await fetch(eventNewsUrl(q, days), {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)", Accept: "application/rss+xml, application/xml" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw Object.assign(new Error("news_http"), { status: res.status });
      out.push(parseGoogleNewsRss(await res.text()).map((r) => ({ ...r, source: "NEWS" as const, key: "", ...(radar.has(q) ? { radar: true } : {}) })));
    } catch (e) {
      console.error("[events] news failed", errCode(e));
    }
  }
  if (linkedin && apifyConfigured && EVENT_LINKEDIN_PAGES.length) {
    try {
      const posts = await fetchLinkedinPosts(EVENT_LINKEDIN_PAGES, Date.now() - WINDOW_MS, LINKEDIN_POSTS);
      const all: RawItem[] = [...posts.values()].flat();
      out.push(all.map((r) => ({ ...r, source: "LINKEDIN" as const, key: "" })));
    } catch (e) {
      console.error("[events] linkedin failed", errCode(e));
    }
  }
  return out;
}

const asISO = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const loadKnown = () => db.event.findMany({ select: { id: true, name: true, tier: true, status: true, startDate: true, endDate: true, city: true, venue: true, description: true, organiser: true, url: true, radarAt: true } });

/** One scan of news and LinkedIn: gather, drop what isn't worth paying for, judge, add what's new. */
export async function scanEvents(opts: { backfill?: boolean } = {}): Promise<{ items: number; judged: number; added: number }> {
  const sectors = await liveSectors();
  const watch = await loadWatch();
  // Backfill: priority searches only, a longer window, no LinkedIn, and links judged before are judged again.
  // Each day 12 watchlist funds are searched too, in turn (SPEC §15.14.1): names from the database, never from code.
  const fundSearches = fundsForToday(watch.funds, Math.floor(Date.now() / 86_400_000), FUNDS_A_DAY).map((f) => fundQuery(f.name));
  const queries = opts.backfill
    ? [...PRIORITY_QUERIES, ...sectors.flatMap((s) => (s.priority && s.query ? [s.query] : []))]
    : [...INVESTOR_QUERIES, ...PRIORITY_QUERIES, ...RADAR_QUERIES, ...fundSearches, ...sectors.flatMap((s) => (s.query ? [s.query] : []))];
  const all = roundRobin(await gather(queries, opts.backfill ? BACKFILL_DAYS : NEWS_DAYS, !opts.backfill, opts.backfill ? [] : [...RADAR_QUERIES, ...fundSearches]));
  // The same story from Bing and Google News (different links) is judged once: the first, Bing's direct link, is kept.
  const titleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const unique = all.filter((r, i) => all.findIndex((x) => x.url === r.url || titleKey(x.title) === titleKey(r.title)) === i);
  const seen = opts.backfill ? new Set<string>() : new Set((await db.eventSeen.findMany({ where: { url: { in: unique.map((u) => u.url) } }, select: { url: true } })).map((s) => s.url));
  const fresh = unique.filter((u) => !seen.has(u.url));
  const known = await loadKnown();
  const tracked = known.map((k) => ({ name: k.name, startDate: asISO(k.startDate) }));
  const worthJudging = (f: EventCandidate) => (looksLikeEvent(`${f.title} ${f.text}`) || (!!f.radar && looksLikeGathering(`${f.title} ${f.text}`))) && !mentionsTracked(f.title, tracked);
  // Links dropped here are recorded too, so they aren't looked at again.
  const skip = fresh.filter((f) => !worthJudging(f));
  const todo = (await readBeforeJudging(fresh.filter(worthJudging).slice(0, MAX_ITEMS))).map((f, i) => ({ ...f, key: `E${i + 1}` }));
  if (skip.length) await db.eventSeen.createMany({ data: skip.map((s) => ({ url: s.url })), skipDuplicates: true });
  const r = await judgeAndAdd(todo, known, sectors, watch, { quiet: false, maxBatches: MAX_BATCHES });
  return { items: fresh.length, judged: r.judged, added: r.added.length };
}

/** One read of the listing sites. Free up to the AI step; `cap` limits what reaches it, soonest events first. */
export async function scanListings(opts: { quiet: boolean; cap: number; rejudge?: RegExp }): Promise<{ listed: number; items: number; judged: number; added: Added[] }> {
  const listed = await fetchListings();
  const same = (a: { name: string; startDate: string | null }, b: { name: string; startDate: string | null }) => sameEvent({ name: a.name, startDate: a.startDate }, { name: b.name, startDate: b.startDate });
  const sectors = await liveSectors();
  const usable = usableListings(listed, todayISO(), radarRelevant(sectorRegex(sectors)), same);
  const seen = new Set((await db.eventSeen.findMany({ where: { url: { in: usable.map((u) => u.url) } }, select: { url: true } })).map((s) => s.url));
  // A sector that just turned hot (followFunding) has its listings judged again, even ones judged before.
  const fresh = usable.filter((u) => !seen.has(u.url) || !!opts.rejudge?.test(`${u.name} ${u.description}`));
  const known = await loadKnown();
  const isTracked = (l: ListingItem) => known.some((k) => k.url === l.url || (k.startDate && same({ name: k.name, startDate: asISO(k.startDate) }, l)));
  const skip = fresh.filter(isTracked);
  if (skip.length) await db.eventSeen.createMany({ data: skip.map((s) => ({ url: s.url })), skipDuplicates: true });
  const todo = fresh
    .filter((l) => !isTracked(l))
    .slice(0, opts.cap)
    .map(
      (l, i): EventCandidate => ({
        key: `E${i + 1}`,
        source: "LISTING",
        listing: l,
        title: l.name,
        text: [l.description, `Dates: ${l.startDate}${l.endDate ? ` to ${l.endDate}` : ""}`, l.city ? `City: ${l.city}` : "", l.venue ? `Venue: ${l.venue}` : ""].filter(Boolean).join(". "),
        url: l.url,
        publishedAt: null,
        outlet: l.site,
      }),
    );
  const r = await judgeAndAdd(todo, known, sectors, await loadWatch(), { quiet: opts.quiet, maxBatches: Math.ceil(opts.cap / BATCH) });
  return { listed: listed.length, items: fresh.length, judged: r.judged, added: r.added };
}

type Known = Awaited<ReturnType<typeof loadKnown>>[number];

/**
 * Judges in batches and adds what's new. `quiet` adds without a message each. Since 2026-12-15 (SPEC §15.14.1) every
 * item the AI keeps has its watchlist funds looked for (text first, logos last) before the code keeps it and scores it.
 */
async function judgeAndAdd(todo: EventCandidate[], known: Known[], sectors: JudgeSector[], watch: Watch, opts: { quiet: boolean; maxBatches: number }): Promise<{ judged: number; added: Added[] }> {
  const today = todayISO();
  const now = new Date();
  const priority = new Set(sectors.filter((s) => s.priority).map((s) => s.name));
  let judged = 0;
  const added: Added[] = [];
  for (let b = 0; b < opts.maxBatches; b++) {
    const batch = todo.slice(b * BATCH, (b + 1) * BATCH);
    if (!batch.length) break;
    let verdicts;
    // Rebuilt for each batch, so an event added by an earlier batch counts as tracked.
    const byKey = new Map(known.map((k, i) => [`K${i + 1}`, k]));
    const list = [...byKey]
      .filter(([, k]) => (asISO(k.endDate) ?? asISO(k.startDate) ?? today) >= today)
      .map(([key, k]) => ({ key, name: k.name, date: asISO(k.startDate), city: k.city }));
    try {
      verdicts = await judgeEvents(today, batch, list, sectors);
    } catch (e) {
      console.error("[events] judge failed", errCode(e)); // not marked seen, so the next scan retries these
      continue;
    }
    judged += batch.length;
    await db.eventSeen.createMany({ data: batch.map((x) => ({ url: x.url })), skipDuplicates: true });
    for (const v of verdicts) {
      const item = batch.find((x) => x.key === v.key);
      const name = v.name.trim().slice(0, 200);
      if (!item || !name) continue;
      // A listing's own dates and place, never the model's reading of them.
      const start = item.listing ? item.listing.startDate : isoOrNull(v.start_date);
      const end = item.listing ? item.listing.endDate : isoOrNull(v.end_date);
      if (!notOver(start, end, today)) continue; // an event under way is still added (2026-12-11)
      const city = (item.listing?.city ?? v.city)?.trim().slice(0, 100) || null;
      const venue = (item.listing?.venue ?? v.venue)?.trim().slice(0, 200) || null;
      const description = v.description.trim().slice(0, 300) || null;
      const match = (v.same_as ? byKey.get(v.same_as) : undefined) ?? known.find((k) => sameEvent({ name: k.name, startDate: asISO(k.startDate) }, { name, startDate: start }));
      // Who attends, text first (free). Logos only for an event that is kept anyway and named no watchlist fund.
      const found = await findFunds({ name, url: match?.url ?? safeEventUrl(item.url) }, item, watch);
      let hits: FundHit[] = found.hits;
      let notRead = false;
      await countVision({ checked: 1 });
      if (!keepRadar(v, hits.length, priority)) continue;
      if (!hits.length && found.logos.length) {
        const seen = await fundsFromLogos(found.logos, watch, now);
        hits = seen.hits;
        notRead = seen.notRead;
        await countVision({ viewed: 1, imagesSent: seen.sent, cacheHits: seen.cached, notRead: seen.notRead ? 1 : 0 });
      }
      const fundsIn = hits.map((h) => watch.byId.get(h.fundId)).filter((f) => !!f);
      // NSE / BSE from the event's own details and the start of its text (key sentences first), not a passing mention.
      const tier = radarTier({ kind: v.kind, tier: v.tier, text: [name, v.organiser, venue, city, description, item.title, item.text.slice(0, 600)].filter(Boolean).join(" "), funds: fundsIn });
      const sources = [{ url: item.url, site: item.outlet ?? null }, ...found.sources];
      if (match) {
        await recordRadar(match.id, sources, hits);
        // Only events the radar added are scored again, and only upwards (SPEC §15.14.1): older events keep their tier.
        if (match.radarAt && tier === "TOP" && match.tier !== "TOP") {
          await db.event.update({ where: { id: match.id }, data: { tier: "TOP", ...(match.status !== "SKIPPED" && !opts.quiet ? { alertPending: true } : {}) } });
          match.tier = "TOP";
        }
        if (notRead && match.radarAt) await db.event.update({ where: { id: match.id }, data: { logosNotRead: true } });
        // Only fill in what is blank: never overwrite the team's edits.
        if (!match.startDate && start) {
          const data = {
            startDate: day(start),
            endDate: end ? day(end) : null,
            dateNote: null,
            city: match.city ?? city,
            venue: match.venue ?? venue,
            description: match.description ?? description,
            organiser: match.organiser ?? v.organiser,
            url: match.url ?? safeEventUrl(item.url),
          };
          // Dates found: a top event is posted now (sendFoundAlerts), and every event 10 days before (sendSoonAlerts).
          // A listing site's dates count as confirmed (2026-12-11).
          const tell = match.tier === "TOP" && match.status !== "SKIPPED";
          await db.event.update({ where: { id: match.id }, data: { ...data, soonAlertedAt: null, ...(item.listing ? { datesConfirmed: true } : {}), ...(tell ? { alertPending: true } : {}) } });
          Object.assign(match, data);
        }
        continue;
      }
      const c = await db.event.create({
        data: {
          name,
          kind: v.kind,
          sector: v.sector,
          tier,
          startDate: start ? day(start) : null,
          endDate: end ? day(end) : null,
          city,
          venue,
          description,
          organiser: v.organiser?.trim().slice(0, 150) || null,
          why: v.why.trim().slice(0, 300) || null,
          url: safeEventUrl(item.url),
          source: item.source,
          // A listing site's own dates count as confirmed (2026-12-11); dates the AI read from news still need a check.
          datesConfirmed: !!item.listing,
          // A new top event is posted to the PE Events group at once (2026-12-11); a quiet read posts nothing.
          alertPending: !opts.quiet && tier === "TOP",
          radarAt: now,
          logosNotRead: notRead,
        },
      });
      await recordRadar(c.id, sources, hits);
      known.push({ id: c.id, name, tier: c.tier, status: c.status, startDate: c.startDate, endDate: c.endDate, city, venue, description, organiser: c.organiser, url: c.url, radarAt: c.radarAt });
      added.push({ name, tier, city, startDate: start, endDate: end });
    }
  }
  return { judged, added };
}

/** Where an event was found (each link once) and the watchlist funds found there (each fund once, first find kept). */
async function recordRadar(eventId: string, sources: { url: string; site: string | null }[], hits: FundHit[]): Promise<void> {
  const safe = sources.map((s) => ({ url: safeEventUrl(s.url), site: s.site?.slice(0, 100) ?? null })).filter((s): s is { url: string; site: string | null } => !!s.url);
  if (safe.length) await db.eventSource.createMany({ data: safe.map((s) => ({ eventId, url: s.url, site: s.site })), skipDuplicates: true });
  if (hits.length) await db.eventFund.createMany({ data: hits.map((h) => ({ eventId, fundId: h.fundId, how: h.how, evidence: h.evidence.slice(0, 80), sourceUrl: safeEventUrl(h.sourceUrl) })), skipDuplicates: true });
}

/**
 * A new top event, or dates found for a top event, goes to the PE Events group at once (SPEC §15.14, 2026-12-11).
 * Marked told before the message goes; only a send that clearly failed is put back, so nobody hears it twice. One
 * found inside the 10 days also counts as its 10-day message.
 */
export async function sendFoundAlerts(now = new Date()): Promise<number> {
  if (!whatsappConfigured || !eventsWhatsappTo) return 0;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(now)) % 24;
  if (hour < 9 || hour >= 21) return 0; // waits for the morning, never a message at night
  const today = todayISO(now);
  const due = await db.event.findMany({ where: { alertPending: true }, orderBy: [{ startDate: { sort: "asc", nulls: "last" } }], include: { funds: { select: { fund: { select: { name: true, star: true } } } } } });
  let sent = 0;
  for (const e of due) {
    const startDate = asISO(e.startDate);
    const endDate = asISO(e.endDate);
    const confirmed = e.datesConfirmed || e.source === "LISTING";
    const tell = e.status !== "SKIPPED" && e.tier === "TOP" && notOver(startDate, endDate, today);
    const soon = tell && confirmed && isSoon(startDate, today);
    const taken = await db.event.updateMany({ where: { id: e.id, alertPending: true }, data: { alertPending: false, ...(tell ? { alertedAt: now } : {}), ...(soon ? { soonAlertedAt: now } : {}) } });
    if (!taken.count || !tell) continue;
    const isNew = !e.alertedAt && now.getTime() - e.createdAt.getTime() < 7 * 86_400_000;
    try {
      await sendText(eventsWhatsappTo, eventText({ ...e, kind: e.kind as EventKind, tier: "TOP", startDate, endDate, datesConfirmed: confirmed, url: safeEventUrl(e.url), funds: e.funds.map((f) => f.fund) }, isNew, today));
      sent++;
      await new Promise((r) => setTimeout(r, 2000));
    } catch (err) {
      console.error("[events] found alert failed", e.id, errCode(err));
      if ((err as Error).name !== "TimeoutError") await db.event.updateMany({ where: { id: e.id }, data: { alertPending: true, alertedAt: e.alertedAt, ...(soon ? { soonAlertedAt: null } : {}) } });
    }
  }
  return sent;
}

/**
 * Tracked events with no dates yet: their organiser's own page is read for the next edition's dates (2026-12-11).
 * Free up to the AI step, which runs only on a page that names a date. Official dates count as confirmed.
 */
export async function checkOrganiserSites(now = new Date()): Promise<number> {
  const today = todayISO(now);
  const undated = await db.event.findMany({ where: { startDate: null, status: { not: "SKIPPED" }, url: { not: null } } });
  let found = 0;
  for (const e of undated) {
    const site = organiserSite(e.url);
    if (!site) continue;
    try {
      const res = await fetch(site, { headers: { "User-Agent": "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)", Accept: "text/html" }, signal: AbortSignal.timeout(20_000) });
      const text = res.ok ? siteDateText(await res.text()) : "";
      await new Promise((r) => setTimeout(r, 1000));
      if (!text) continue;
      const d = await datesFromSite(today, e, text);
      const start = isoOrNull(d.start_date);
      const end = isoOrNull(d.end_date);
      const nameYear = /\b(20\d{2})\b/.exec(e.name)?.[1];
      // Only the edition the row is about: not over, and the year in its name when it has one.
      if (!start || (end && end < start) || !notOver(start, end, today) || (nameYear && start.slice(0, 4) !== nameYear)) continue;
      const tell = e.tier === "TOP";
      await db.event.update({
        where: { id: e.id },
        data: {
          startDate: day(start),
          endDate: end && end !== start ? day(end) : null,
          dateNote: null,
          datesConfirmed: true,
          city: e.city ?? (d.city?.trim().slice(0, 100) || null),
          venue: e.venue ?? (d.venue?.trim().slice(0, 200) || null),
          soonAlertedAt: null,
          ...(tell ? { alertPending: true } : {}),
        },
      });
      found++;
    } catch (err) {
      console.error("[events] organiser site failed", e.id, errCode(err));
    }
  }
  return found;
}

/**
 * The 10-day message to the PE Events group (SPEC §15.14, 2026-11-17): 10 days before it starts, from
 * 09:00 IST, once per event and date, and only when its dates are confirmed. Skipped events are left out.
 */
export async function sendSoonAlerts(now = new Date()): Promise<number> {
  if (!whatsappConfigured || !eventsWhatsappTo) return 0;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(now)) % 24;
  if (hour < 9) return 0;
  const today = todayISO(now);
  const due = await db.event.findMany({
    // A listing site's own dates count as confirmed (2026-12-11), so these don't wait for someone to click Check dates.
    where: { soonAlertedAt: null, OR: [{ datesConfirmed: true }, { source: "LISTING" }], status: { not: "SKIPPED" }, startDate: { gte: day(today), lte: day(addDaysISO(today, 10)) } },
    orderBy: { startDate: "asc" },
    include: { funds: { select: { fund: { select: { name: true, star: true } } } } },
  });
  let sent = 0;
  for (const e of due) {
    const taken = await db.event.updateMany({ where: { id: e.id, soonAlertedAt: null }, data: { soonAlertedAt: now } });
    if (!taken.count) continue;
    try {
      await sendText(eventsWhatsappTo, eventText({ ...e, kind: e.kind as EventKind, tier: e.tier as "TOP" | "WORTH_A_LOOK", startDate: asISO(e.startDate), endDate: asISO(e.endDate), url: safeEventUrl(e.url), funds: e.funds.map((f) => f.fund) }, false, today));
      sent++;
      await new Promise((r) => setTimeout(r, 2000));
    } catch (err) {
      console.error("[events] soon failed", e.id, errCode(err));
      if ((err as Error).name !== "TimeoutError") await db.event.updateMany({ where: { id: e.id }, data: { soonAlertedAt: null } });
    }
  }
  return sent;
}

/**
 * Reminds each event's owner on WhatsApp 7 days and 2 days before it starts (SPEC §15.14), from 09:00 IST. Marked sent
 * before the message goes; only a send that clearly failed is put back, so nobody is reminded twice.
 */
export async function sendEventReminders(now = new Date()): Promise<number> {
  if (!whatsappConfigured) return 0;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(now)) % 24;
  if (hour < 9) return 0;
  const today = todayISO(now);
  const events = await db.event.findMany({ where: { assignee: { not: null }, startDate: { gte: day(today), lte: day(addDaysISO(today, 7)) }, status: { not: "SKIPPED" } } });
  if (!events.length) return 0;
  const team = await db.teamMember.findMany({ where: { whatsappNumber: { not: null } }, select: { name: true, whatsappNumber: true } });
  let sent = 0;
  for (const e of events) {
    const startDate = asISO(e.startDate);
    const due = eventReminderDue(startDate, today, !!e.remind7At, !!e.remind2At);
    const to = team.find((m) => m.name === e.assignee)?.whatsappNumber;
    if (!due || !to || !e.assignee) continue;
    const field = due === "7" ? "remind7At" : "remind2At";
    // The 2-day reminder also stands in for a missed 7-day one.
    const taken = await db.event.updateMany({ where: { id: e.id, [field]: null }, data: due === "2" ? { remind2At: now, remind7At: e.remind7At ?? now } : { remind7At: now } });
    if (!taken.count) continue;
    try {
      await sendText(to, eventReminderText(e.assignee, { ...e, startDate, endDate: asISO(e.endDate), url: safeEventUrl(e.url) }, today));
      sent++;
      await new Promise((r) => setTimeout(r, 2000));
    } catch (err) {
      console.error("[events] reminder failed", e.id, errCode(err));
      if ((err as Error).name !== "TimeoutError") await db.event.updateMany({ where: { id: e.id }, data: { [field]: null, ...(due === "2" ? { remind7At: e.remind7At } : {}) } });
    }
  }
  return sent;
}

const addDaysISO = (iso: string, n: number) => new Date(day(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);

const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", hour12: false });

/** The scan, daily from 09:00 IST since 2026-12-15 (SPEC §15.14.1; was Mondays and Thursdays). */
async function dailyScan(now: Date): Promise<void> {
  if (!aiConfigured) return;
  const parts = fmt.formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  if (!isScanDue(weekday, hour)) return;
  if (!(await claim(`events:scan:${todayISO(now)}`))) return;
  const newlyHot = await followFunding(now);
  const r = await scanEvents();
  const l = await scanListings(newlyHot.length ? { quiet: false, cap: REJUDGE_LISTINGS, rejudge: sectorRegex(newlyHot) } : { quiet: false, cap: SCAN_LISTINGS });
  const dated = await checkOrganiserSites(now);
  const sum = { items: r.items + l.items, judged: r.judged + l.judged, added: r.added + l.added.length };
  await saveLastScan(now, sum);
  console.log(`[events] scan: ${r.items} new links, ${l.items} new listings, ${sum.judged} judged, ${sum.added} added, ${dated} dated from organiser sites`);
}

const HOT = "events:hot-sectors";
const REJUDGE_LISTINGS = 160;

/**
 * Hot funding themes go on the radar (SPEC §15.15, 2026-12-11): from the Funding tab's Indian equity rounds over the
 * last 90 days, a theme with enough deals or money becomes a priority events sector (added if missing). When it cools,
 * only the priority the tracker gave is taken back; the team's own switches are never undone. Free: a database count.
 * Returns the sectors that just turned priority, whose listings are then judged again.
 */
export async function followFunding(now = new Date()): Promise<{ name: string; keywords: string[] }[]> {
  const since = day(addDaysISO(todayISO(now), -HOT_DAYS));
  const rows = await db.fundingDeal.groupBy({ by: ["sector", "subSector"], where: { region: "IN", kind: "EQUITY", hidden: false, date: { gte: since } }, _count: true, _sum: { amountUsdM: true } });
  const funded = hotThemes(rows.map((r) => ({ sector: r.sector, subSector: r.subSector, deals: r._count, usdM: r._sum.amountUsdM ?? 0 })));
  // 2026-12-12: our own P1 deals and portfolio companies hold a sector too, whatever its funding does.
  const deals = await db.company.findMany({
    where: { OR: [{ status: "PIPELINE", priority: 1 }, { status: "INVESTED" }] },
    select: { status: true, priority: true, subSector: true, sector: { select: { name: true } } },
  });
  const held = heldByDeals(deals.map((d) => ({ sector: d.sector?.name ?? null, subSector: d.subSector, p1: d.status === "PIPELINE" && d.priority === 1, invested: d.status === "INVESTED" })));
  const hot = [...funded, ...held.filter((h) => !funded.some((f) => f.name === h.name)).map((h) => ({ name: h.name, deals: 0, usdM: 0 }))];
  const saved = await db.appSetting.findUnique({ where: { key: HOT } });
  const prev: HotState = saved ? (JSON.parse(saved.value) as HotState) : { at: null, auto: [], off: [], hot: [] };
  const sectors = await db.eventSector.findMany();
  const plan = planHot(hot, sectors, prev);
  const whyOf = (name: string) => {
    const f = funded.find((x) => x.name === name);
    const h = held.find((x) => x.name === name);
    const parts = [
      f ? `Hot in Indian funding: ${f.deals} equity rounds, about US$${f.usdM}M in the last 90 days (Funding tab).` : "",
      h ? `Our deals: ${h.p1} P1 in the pipeline, ${h.invested} in the portfolio.` : "",
    ];
    return parts.filter(Boolean).join(" ") || null;
  };
  for (const name of plan.create) {
    const setup = STARTER_SECTORS.find((x) => x.name === name) ?? THEME_SETUPS.find((x) => x.name === name) ?? { name, keywords: [name.toLowerCase()], query: `India ${name} summit OR expo OR conclave` };
    await db.eventSector.createMany({ data: [{ ...setup, priority: false, source: "FUNDING", why: whyOf(name) }], skipDuplicates: true });
  }
  if (plan.on.length) await db.eventSector.updateMany({ where: { name: { in: plan.on } }, data: { priority: true } });
  for (const name of plan.on) await db.eventSector.updateMany({ where: { name, source: "FUNDING" }, data: { why: whyOf(name) } });
  if (plan.cool.length) await db.eventSector.updateMany({ where: { name: { in: plan.cool } }, data: { priority: false } });
  const state: HotState = { at: now.toISOString(), auto: plan.auto, off: plan.off, hot, held };
  await db.appSetting.upsert({ where: { key: HOT }, create: { key: HOT, value: JSON.stringify(state) }, update: { value: JSON.stringify(state) } });
  if (plan.on.length || plan.cool.length) console.log(`[events] funding themes: ${plan.on.length} now priority, ${plan.cool.length} cooled`);
  const fresh = await db.eventSector.findMany({ where: { name: { in: plan.on } }, select: { name: true, keywords: true } });
  return fresh;
}

/** Once a month, the last month's image step in the log: events checked, images sent, cache hits, spend (counts only). */
async function logVisionMonth(now: Date): Promise<void> {
  const prev = istMonth(new Date(Date.parse(`${istMonth(now)}-01T00:00:00+05:30`) - 86_400_000));
  if (!(await claim(`events:vision-log:${prev}`))) return;
  const at = new Date(Date.parse(`${prev}-15T00:00:00+05:30`));
  const v = await visionMonth(at);
  const spend = await visionSpend(at);
  console.log(`[events] radar ${prev}: ${v.checked} events checked, ${v.viewed} to the image step, ${v.imagesSent} images sent, ${v.cacheHits} cache hits, ${v.notRead} not read (cap), US$${spend.toFixed(3)}`);
}

const saveLastScan = async (now: Date, r: { items: number; judged: number; added: number }) => {
  const value = JSON.stringify({ at: now.toISOString(), ...r });
  await db.appSetting.upsert({ where: { key: LAST_SCAN }, create: { key: LAST_SCAN, value }, update: { value } });
};

/** Once, after the 2026-12-05 fix: priority searches over the last 45 days, judged again under the new rules. */
async function priorityBackfill(now: Date): Promise<void> {
  if (!aiConfigured || (await db.appSetting.findUnique({ where: { key: BACKFILL } }))) return;
  const r = await scanEvents({ backfill: true });
  if (!r.judged || !(await claim(BACKFILL))) return; // nothing judged (AI or news down): try again at the next tick
  await saveLastScan(now, r);
  console.log(`[events] priority backfill: ${r.items} links, ${r.judged} judged, ${r.added} added`);
}

/** Once: fills the list from the listing sites straight away. No message: the group hears 10 days before each event. */
async function firstListingRead(now: Date): Promise<void> {
  if (!aiConfigured || (await db.appSetting.findUnique({ where: { key: LISTINGS_READ } }))) return;
  const r = await scanListings({ quiet: true, cap: FIRST_LISTINGS });
  if (!r.judged || !(await claim(LISTINGS_READ))) return; // read or AI failed: try again at the next tick
  await saveLastScan(now, { items: r.items, judged: r.judged, added: r.added.length });
  console.log(`[events] first listing read: ${r.listed} listed, ${r.judged} judged, ${r.added.length} added`);
}

export async function eventsTick(now = new Date()): Promise<void> {
  await seedEvents();
  await db.eventSector.createMany({ data: STARTER_SECTORS.map((s) => ({ ...s, priority: PRIORITY_SECTORS.has(s.name) })), skipDuplicates: true }); // a switched-off sector stays off
  // Once: sectors with no VC money behind them are switched off. The team can switch them back on.
  if (await claim("events:no-vc-traction:v1")) await db.eventSector.updateMany({ where: { name: { in: [...NO_VC_TRACTION] } }, data: { enabled: false } });
  // Once (2026-12-05): new defence and space keywords and searches reach the live sector rows.
  if (await claim("events:sector-update:v2")) {
    for (const row of await db.eventSector.findMany()) {
      const upd = updatedSector(row);
      if (upd) await db.eventSector.update({ where: { name: row.name }, data: upd });
    }
  }
  await fundingTick(now, claim);
  await firstListingRead(now);
  await priorityBackfill(now);
  await dailyScan(now);
  await logVisionMonth(now);
  // Once, straight after the hot-themes deploy: funding themes go on the radar, and their listings (and the new
  // Cybersecurity sector's) are judged again. Quiet: the team gets a list in the report, not a message per event.
  if (aiConfigured && (await claim("events:hot-themes:v1"))) {
    const newlyHot = await followFunding(now);
    const cyber = await db.eventSector.findMany({ where: { name: "Cybersecurity" }, select: { name: true, keywords: true } });
    const l = await scanListings({ quiet: true, cap: REJUDGE_LISTINGS, rejudge: sectorRegex([...newlyHot, ...cyber]) });
    console.log(`[events] hot themes: ${newlyHot.length} now priority; ${l.judged} listings judged again, ${l.added.length} added`);
  }
  // Once, straight after the 2026-12-11 deploy: undated events get their dates from their organiser sites.
  if (aiConfigured && (await claim("events:organiser-sites:v1"))) {
    const n = await checkOrganiserSites(now);
    console.log(`[events] organiser sites: ${n} dated`);
  }
  const told = await sendFoundAlerts(now);
  if (told) console.log(`[events] ${told} found-event messages sent`);
  const soon = await sendSoonAlerts(now);
  if (soon) console.log(`[events] ${soon} coming-up messages sent`);
  const reminded = await sendEventReminders(now);
  if (reminded) console.log(`[events] ${reminded} reminders sent`);
}

const g = globalThis as unknown as { __events?: { timer: NodeJS.Timeout; running: boolean } };

export function startEventsScheduler() {
  if (g.__events) return;
  const state = { running: false, timer: undefined as unknown as NodeJS.Timeout };
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    try {
      await eventsTick();
    } catch (e) {
      console.error("[events] tick failed", errCode(e));
    } finally {
      state.running = false;
    }
  };
  state.timer = setInterval(tick, 30 * 60 * 1000);
  g.__events = state;
  void tick();
}
