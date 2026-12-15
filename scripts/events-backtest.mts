// SPEC §15.14.1: would the events radar have flagged an event in time? Reruns the news searches as they stood on a
// date (Google News before:, Bing results published by then), the AI judge (cheap model, a few US cents) and the fund
// match against the watchlist CSV. Writes nothing to the database apart from the usual AI cost rows.
//   npx tsx --conditions=react-server scripts/events-backtest.mts --as-of 2026-12-05 --expect "<words in the event's name>" [--csv thesis/good_funds_watchlist.csv] [--days 21]
// No event or fund name is written here: the event comes from --expect, the funds from the CSV.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { judgeEvents, type EventCandidate } from "../src/lib/ai/events";
import { addDays } from "../src/lib/domain/dates";
import { EVENT_FEEDS, keepRadar, looksLikeGathering, parseWatchlistCsv, parseWpFeed, RADAR_QUERIES, radarTier, wpDayFeed } from "../src/lib/domain/eventRadar";
import { eventNewsUrlBetween, INVESTOR_QUERIES, looksLikeEvent, roundRobin } from "../src/lib/domain/events";
import { PRIORITY_SECTORS, STARTER_SECTORS } from "../src/lib/domain/eventSectors";
import { parseGoogleNewsRss } from "../src/lib/domain/news";
import { db } from "../src/lib/db";
import { bingNews, findFunds, readBeforeJudging, watchFrom } from "../src/lib/events/radar";

const args = process.argv.slice(2);
const valueOf = (flag: string) => (args.indexOf(flag) >= 0 ? args[args.indexOf(flag) + 1] : undefined);
const asOf = valueOf("--as-of");
const expect = valueOf("--expect");
const csv = valueOf("--csv") ?? "thesis/good_funds_watchlist.csv";
const days = Number(valueOf("--days") ?? 21);
if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !expect) {
  console.error('Usage: scripts/events-backtest.mts --as-of YYYY-MM-DD --expect "<words>" [--csv file] [--days 21]');
  process.exit(1);
}
const after = addDays(asOf, -days);
const UA = "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)";

const rows = parseWatchlistCsv(readFileSync(csv, "utf8"));
const watch = watchFrom(rows.map((r, i) => ({ id: `F${i}`, name: r.name, aliases: r.aliases, star: r.star, source: r.source, group: r.group })));
const words = expect.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
const isExpected = (t: string) => words.filter((w) => t.toLowerCase().includes(w)).length >= Math.ceil(words.length * 0.6);

try {
  // 1. The searches as they stood: Google News between the dates, Bing published in the window.
  const queries = [...INVESTOR_QUERIES, ...RADAR_QUERIES];
  const lists: (EventCandidate & { query: string })[][] = [];
  for (const q of RADAR_QUERIES) {
    const bing = (await bingNews(q, asOf)).filter((r) => !r.publishedAt || r.publishedAt.slice(0, 10) >= after);
    lists.push(bing.map((r) => ({ ...r, source: "NEWS" as const, key: "", radar: true, query: `Bing: ${q}` })));
  }
  for (const q of queries) {
    try {
      const res = await fetch(eventNewsUrlBetween(q, after, asOf), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
      const radar = (RADAR_QUERIES as readonly string[]).includes(q);
      lists.push(res.ok ? parseGoogleNewsRss(await res.text()).map((r) => ({ ...r, source: "NEWS" as const, key: "", radar, query: `Google: ${q}` })) : []);
    } catch {
      lists.push([]);
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  // The feeds as the daily scan read them: each day's posts, from the sites' date archives.
  for (const f of EVENT_FEEDS) {
    const posts: (EventCandidate & { query: string })[] = [];
    for (let d = after; d <= asOf; d = addDays(d, 1)) {
      try {
        const res = await fetch(wpDayFeed(f, d), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
        if (res.ok) posts.push(...parseWpFeed(await res.text()).map((r) => ({ ...r, source: "NEWS" as const, key: "", radar: true, query: `Feed: ${new URL(f).hostname} ${d}` })));
      } catch {
        // a day that fails is skipped
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    lists.push(posts);
  }
  const all = roundRobin(lists);
  const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const unique = all.filter((r, i) => all.findIndex((x) => x.url === r.url || key(x.title) === key(r.title)) === i);
  // The same free checks as the scan: the keyword check, or for the radar's own searches a gathering of investors.
  const passes = (u: (typeof unique)[number]) => looksLikeEvent(`${u.title} ${u.text}`) || (!!u.radar && looksLikeGathering(`${u.title} ${u.text}`));
  const todo = (await readBeforeJudging(unique.filter(passes).slice(0, 240), 80)).map((u, i) => ({ ...u, key: `E${i + 1}` }));
  const hitsExpected = unique.filter((u) => isExpected(`${u.title} ${u.text}`));
  console.log(JSON.stringify({ asOf, window: `${after} to ${asOf}`, searches: queries.length + RADAR_QUERIES.length, feeds: EVENT_FEEDS.length, items: unique.length, toJudge: todo.length, itemsNamingIt: hitsExpected.length }));
  for (const h of hitsExpected) console.log(`  seen: ${h.publishedAt?.slice(0, 10) ?? "no date"} | ${h.outlet ?? ""} | ${h.query} | free check ${passes(h) ? "passed" : "FAILED"}`);

  // 2. The AI judge, in batches of 8 as the scan does.
  const sectors = STARTER_SECTORS.map((s) => ({ name: s.name, priority: PRIORITY_SECTORS.has(s.name) }));
  const priority = new Set(sectors.filter((s) => s.priority).map((s) => s.name));
  const kept: { item: (typeof todo)[number]; v: Awaited<ReturnType<typeof judgeEvents>>[number] }[] = [];
  for (let b = 0; b < todo.length; b += 8) {
    const batch = todo.slice(b, b + 8);
    for (const v of await judgeEvents(asOf, batch, [], sectors)) {
      const item = batch.find((x) => x.key === v.key);
      if (item) kept.push({ item, v });
    }
  }
  console.log(JSON.stringify({ judged: todo.length, keptByAi: kept.length }));
  for (const k of kept) console.log(`  kept: ${k.v.name} | ${k.v.kind} | ${k.v.start_date ?? "no date"} | ${k.item.query} (${k.item.publishedAt?.slice(0, 10) ?? "?"})`);

  // 3. Funds from text, then keep and score, for the expected event.
  let pass = false;
  const isIt = (k: (typeof kept)[number]) => words.every((w) => k.v.name.toLowerCase().includes(w));
  for (const { item, v } of kept.filter(isIt)) {
    const found = await findFunds({ name: v.name, url: item.url }, item, watch, { asOf });
    const funds = found.hits.map((h) => ({ ...watch.byId.get(h.fundId), how: h.how, from: h.sourceUrl }));
    const tier = radarTier({ kind: v.kind, tier: v.tier, text: [v.name, v.organiser, v.venue, v.city, v.description, item.title, item.text].filter(Boolean).join(" "), funds: funds.map((f) => ({ star: !!f.star })) });
    const keep = keepRadar(v, funds.length, priority);
    console.log(`\nFound: ${v.name} | ${v.kind} | AI tier ${v.tier} | radar tier ${tier} | kept ${keep} | dates ${v.start_date ?? "?"} | ${v.city ?? ""} | from ${item.query} (${item.publishedAt?.slice(0, 10) ?? "no date"})`);
    console.log(`  pages read ${found.pagesRead}, sources ${found.sources.length}, logo-like images ${found.logos.length}`);
    for (const f of funds) console.log(`  ${f.star ? "*" : " "} ${f.name} | ${f.how} | ${f.from ?? ""}`);
    const ok = keep && tier === "TOP" && funds.length >= 3;
    console.log(ok ? "  PASS: Top with 3 or more watchlist funds, from text" : "  FAIL");
    pass ||= ok;
  }
  if (!kept.some(isIt)) console.log("\nThe expected event was not kept by the AI judge (or never found).");
  console.log(pass ? "\nBACKTEST PASSED" : "\nBACKTEST FAILED");
  process.exitCode = pass ? 0 : 1;
} finally {
  await db.$disconnect();
}
