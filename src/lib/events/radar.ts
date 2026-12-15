import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { readLogoStrip } from "@/lib/ai/eventLogos";
import { articleBody, openableUrl } from "@/lib/domain/fundingArticle";
import {
  bingNewsUrl,
  EVENT_FEEDS,
  parseWpFeed,
  wpSearchFeed,
  fundPatterns,
  fundsOnPage,
  keySentences,
  logoCandidates,
  matchFundsInText,
  mergeHits,
  namesEvent,
  pageBits,
  parseBingNewsRss,
  type FundHit,
  type FundPattern,
  type PageImage,
  type WatchFundLite,
} from "@/lib/domain/eventRadar";
import type { RawItem } from "@/lib/domain/news";
import { eventsVisionCapUsd } from "@/lib/env";
import { getPage } from "@/lib/funding/articles";
import { visionSpend } from "./radarStats";

// Events radar (SPEC §15.14.1): who attends an event, text first, images last. Pages are opened with the same checked
// fetch as the funding briefs (public http(s) only, every redirect checked). Never logs page text, images or AI output.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).name;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Watch {
  funds: WatchFundLite[];
  patterns: FundPattern[];
  byId: Map<string, WatchFundLite>;
}

export function watchFrom(funds: WatchFundLite[]): Watch {
  return { funds, patterns: funds.flatMap(fundPatterns), byId: new Map(funds.map((f) => [f.id, f])) };
}

export async function loadWatch(): Promise<Watch> {
  const rows = await db.watchFund.findMany({ select: { id: true, name: true, aliases: true, star: true, source: true, group: true } });
  return watchFrom(rows);
}

/** The feed sites' own search for an event's name (free). */
async function wpSearch(query: string, asOf?: string): Promise<RawItem[]> {
  const out: RawItem[] = [];
  for (const f of EVENT_FEEDS) {
    try {
      const res = await fetch(wpSearchFeed(f, query), { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml" }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) out.push(...parseWpFeed(await res.text()).slice(0, 5).filter((i) => !asOf || (i.publishedAt && i.publishedAt.slice(0, 10) <= asOf)));
    } catch {
      // a site that fails is skipped
    }
  }
  return out;
}

/** Bing News for one search (free). `asOf` (YYYY-MM-DD) keeps only items published by then, for the backtest. */
export async function bingNews(query: string, asOf?: string): Promise<RawItem[]> {
  try {
    const res = await fetch(bingNewsUrl(query), { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw Object.assign(new Error("bing_http"), { status: res.status });
    const items = parseBingNewsRss(await res.text());
    return asOf ? items.filter((i) => i.publishedAt && i.publishedAt.slice(0, 10) <= asOf) : items;
  } catch (e) {
    console.error("[events] bing failed", errCode(e));
    return [];
  }
}

const NOT_A_PAGE = /(^|\.)(news\.google\.com|linkedin\.com)$/i;
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
};

export interface FundsFound {
  hits: FundHit[];
  /** Articles and pages read that named the event, to store as its sources */
  sources: { url: string; site: string | null }[];
  /** Logo-like images on the event's pages, for the paid step */
  logos: PageImage[];
  pagesRead: number;
}

/**
 * Watchlist funds at an event, from free text only: the item's own text, the page behind it, the event's own link,
 * and up to 3 news articles found by searching Bing News for the event's name. At most 5 pages.
 */
export async function findFunds(
  ev: { name: string; url: string | null },
  item: { title: string; text: string; url: string },
  watch: Watch,
  opts: { asOf?: string } = {},
): Promise<FundsFound> {
  const lists: FundHit[][] = [matchFundsInText(`${item.title}\n${item.text}`, watch.patterns, "TEXT", item.url)];
  const sources: FundsFound["sources"] = [];
  const logos: PageImage[] = [];
  const bare = ev.name.replace(/\b20\d{2}\b|['’]\d{2}\b/g, " ").replace(/\s+/g, " ").trim();
  // Bing News, then the feed sites' own search (they cover events the news searches don't index). Published by `asOf`.
  const search = bare.length >= 6 ? [...(await bingNews(`"${bare}"`, opts.asOf)).slice(0, 6), ...(await wpSearch(bare, opts.asOf))] : [];
  const found = search.filter((s) => namesEvent(`${s.title} ${s.text}`, ev.name)).map((s) => s.url);
  const urls = [item.url, ev.url, ...found].filter((u): u is string => !!u && !!openableUrl(u) && !NOT_A_PAGE.test(new URL(u).hostname));
  const todo = urls.filter((u, i) => urls.indexOf(u) === i).slice(0, 6);
  let pagesRead = 0;
  for (const u of todo) {
    try {
      const html = await getPage(u);
      if (!html) continue;
      pagesRead++;
      const bits = pageBits(html, u);
      const hits = fundsOnPage(bits, watch.funds, watch.patterns, u);
      lists.push(hits);
      if (u !== item.url && (u === ev.url || namesEvent(bits.text, ev.name))) sources.push({ url: u, site: hostOf(u) });
      for (const l of logoCandidates(bits.images)) if (!logos.some((x) => x.src === l.src)) logos.push(l);
    } catch {
      // a page that fails is skipped
    }
    await pause(500);
  }
  return { hits: mergeHits(lists), sources, logos: logos.slice(0, 10), pagesRead };
}

/**
 * Radar items with a publisher's link (Bing, feeds) are read before judging: the headline rarely says when or where,
 * the article does. Free. The text goes only to the AI judge and the fund match, never stored or logged.
 */
export async function readBeforeJudging<T extends { url: string; title: string; text: string; radar?: boolean }>(items: T[], max = 40): Promise<T[]> {
  let read = 0;
  const out: T[] = [];
  for (const it of items) {
    if (!it.radar || read >= max || !openableUrl(it.url) || NOT_A_PAGE.test(new URL(it.url).hostname)) {
      out.push(it);
      continue;
    }
    read++;
    try {
      const html = await getPage(it.url);
      const body = html ? (articleBody(html, 20_000) ?? pageBits(html, it.url, 20_000).text) : "";
      const key = keySentences(body);
      out.push(key ? { ...it, text: `${key}\n${it.text}`.slice(0, 6000) } : it);
    } catch {
      out.push(it);
    }
    await pause(400);
  }
  return out;
}

// ─── The paid image step ─────────────────────────────────────────────────────

const MAX_IMAGE_BYTES = 2_000_000;
const TILE_W = 240;
const TILE_H = 120;
const COLS = 5;

/** An image from a public address, every redirect checked, at most 2 MB. Null on any failure. */
async function getImage(raw: string): Promise<Buffer | null> {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    const u = openableUrl(url);
    if (!u) return null;
    const res = await fetch(u, { redirect: "manual", headers: { "User-Agent": UA, Accept: "image/*" }, signal: AbortSignal.timeout(15_000) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      url = new URL(next, u).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    if (Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > MAX_IMAGE_BYTES ? null : buf;
  }
  return null;
}

/** Each logo shrunk into its own box, in one PNG strip (5 to a row), so one call reads up to 10. */
export async function logoStrip(images: Buffer[]): Promise<Buffer> {
  const tiles = await Promise.all(images.map((b) => sharp(b, { limitInputPixels: 25_000_000 }).flatten({ background: "#ffffff" }).resize(TILE_W - 16, TILE_H - 16, { fit: "contain", background: "#ffffff" }).extend({ top: 8, bottom: 8, left: 8, right: 8, background: "#ffffff" }).png().toBuffer()));
  const rows = Math.ceil(tiles.length / COLS);
  return sharp({ create: { width: TILE_W * Math.min(COLS, tiles.length), height: TILE_H * rows, channels: 3, background: "#ffffff" } })
    .composite(tiles.map((t, i) => ({ input: t, left: (i % COLS) * TILE_W, top: Math.floor(i / COLS) * TILE_H })))
    .png()
    .toBuffer();
}

export type VisionResult = { hits: FundHit[]; notRead: boolean; sent: number; cached: number };

/**
 * Logos read from images, only when text found no watchlist fund (the caller checks). Logos already read (by link or
 * by image hash) cost nothing; the rest go in one strip to the cheapest vision model, unless the month's cap is spent.
 */
export async function fundsFromLogos(logos: PageImage[], watch: Watch, now = new Date()): Promise<VisionResult> {
  const out: VisionResult = { hits: [], notRead: false, sent: 0, cached: 0 };
  if (!logos.length) return out;
  const names: { names: string[]; src: string }[] = [];
  const cachedByUrl = new Map((await db.eventLogo.findMany({ where: { url: { in: logos.map((l) => l.src) } } })).map((r) => [r.url, r.names]));
  const toRead: { src: string; hash: string; data: Buffer }[] = [];
  for (const l of logos) {
    const c = cachedByUrl.get(l.src);
    if (c) {
      names.push({ names: c, src: l.src });
      out.cached++;
      continue;
    }
    try {
      const data = await getImage(l.src);
      if (!data) continue;
      const hash = createHash("sha256").update(data).digest("hex");
      const same = await db.eventLogo.findFirst({ where: { hash } });
      if (same) {
        names.push({ names: same.names, src: l.src });
        await db.eventLogo.createMany({ data: [{ url: l.src, hash, names: same.names }], skipDuplicates: true });
        out.cached++;
      } else if (!toRead.some((t) => t.hash === hash)) toRead.push({ src: l.src, hash, data });
    } catch {
      // an image that fails is skipped
    }
  }
  if (toRead.length) {
    if (eventsVisionCapUsd <= 0 || (await visionSpend(now)) >= eventsVisionCapUsd) out.notRead = true;
    else {
      try {
        const usable: typeof toRead = [];
        for (const t of toRead) {
          // Only images sharp can read go in the strip (an SVG or a broken file is skipped).
          if (await sharp(t.data).metadata().then(() => true, () => false)) usable.push(t);
        }
        if (usable.length) {
          const read = await readLogoStrip(await logoStrip(usable.map((u) => u.data)), usable.length);
          out.sent = usable.length;
          for (const [i, u] of usable.entries()) {
            const n = read[i] ?? [];
            names.push({ names: n, src: u.src });
            await db.eventLogo.createMany({ data: [{ url: u.src, hash: u.hash, names: n }], skipDuplicates: true });
          }
        }
      } catch (e) {
        console.error("[events] logo read failed", errCode(e));
      }
    }
  }
  out.hits = mergeHits(names.map((n) => matchFundsInText(n.names.join("\n"), watch.patterns, "IMAGE", n.src)));
  return out;
}
