// Events radar (SPEC §15.14.1, 2026-12-15): pure helpers for the fund watchlist, reading event pages, the extra
// sources and the Top / Watch score. No React, no Prisma, no fetching. Unit-tested in tests/unit/eventRadar.test.ts.
// No fund name is written here: every name comes from the watchlist in the database.
import type { ListingItem } from "./eventListings";
import { articleBody } from "./fundingArticle";
import type { RawItem } from "./news";

// ─── The watchlist ───────────────────────────────────────────────────────────

export interface WatchFundLite {
  id: string;
  name: string;
  aliases: string[];
  star: boolean;
  /** The fund's website as given in the CSV (e.g. "example.com"), or null */
  source: string | null;
  group?: string | null;
}

export const WATCH_CSV_COLUMNS = ["name", "aliases", "group", "tier", "size", "size_date", "source", "stage", "sectors", "why_good", "flag"] as const;

export interface WatchRow {
  name: string;
  aliases: string[];
  group: string | null;
  star: boolean;
  size: string | null;
  sizeDate: string | null;
  source: string | null;
  stage: string | null;
  sectors: string | null;
  whyGood: string | null;
  flag: string | null;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

/** The team's watchlist CSV → rows. Throws on a missing column; skips rows without a name; one row per name. */
export function parseWatchlistCsv(text: string): WatchRow[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const col = head.map((h) => h.trim().toLowerCase());
  const missing = WATCH_CSV_COLUMNS.filter((c) => !col.includes(c));
  if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}`);
  const at = (r: string[], c: (typeof WATCH_CSV_COLUMNS)[number]) => r[col.indexOf(c)];
  const out: WatchRow[] = [];
  for (const r of rows) {
    const name = blank(at(r, "name"));
    if (!name || out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({
      name: name.slice(0, 120),
      aliases: cleanAliases((at(r, "aliases") ?? "").split(";"), name),
      group: blank(at(r, "group")),
      star: (at(r, "tier") ?? "").trim().toLowerCase() === "star",
      size: blank(at(r, "size")),
      sizeDate: blank(at(r, "size_date")),
      source: blank(at(r, "source")),
      stage: blank(at(r, "stage")),
      sectors: blank(at(r, "sectors")),
      whyGood: blank(at(r, "why_good")),
      flag: blank(at(r, "flag")),
    });
  }
  return out;
}

/** Trimmed, de-duplicated (ignoring case), not the name itself, at most 12 of 80 characters. */
export function cleanAliases(list: string[], name: string): string[] {
  const out: string[] = [];
  for (const a of list.map((x) => x.trim().replace(/\s+/g, " ").slice(0, 80))) {
    if (a && a.toLowerCase() !== name.trim().toLowerCase() && !out.some((o) => o.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  return out.slice(0, 12);
}

// ─── Matching a fund in text ─────────────────────────────────────────────────

/** Words ignored when matching a fund's name (SPEC §15.14.1). */
const SUFFIXES = new Set(["capital", "partners", "partner", "ventures", "venture", "fund", "funds", "advisors", "advisers", "llp", "pvt", "private", "ltd", "limited"]);

/**
 * Ordinary words and finance terms: a name that is only one of these, once the suffixes are gone, counts only in full
 * (the word followed by Capital, Ventures and so on). Generic English and finance words, not a list of funds.
 */
const ORDINARY = new Set(
  "better prime launch java titan elevate elevation fireside whiteboard together nexus matrix jungle transition advent paragon lighthouse alchemy multiples highway catalysts abacus helios minerva mela param phi theia unifi samara somerset tristar catamaran buoyant speciale aum nav cdc ibef sme ipo first global india growth alpha beta blue green north south east west peak summit equity asset assets investment investments holdings group family office angel angels network impact climate stellar orbit rise spring bridge horizon infinity insight lumen nova pioneer quest saga triumph unicorn vertex zenith".split(
    " ",
  ),
);

/** Lower case, "&" as "and", everything that isn't a letter or digit as one space. */
export const normFund = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export interface FundPattern {
  fundId: string;
  /** Normalised words, matched on word boundaries in normalised text */
  words: string;
  /** Matched as written, in the original text (a short alias) */
  exact?: string;
  /** One word: counts only with an investing word nearby (fund, investor, capital…) */
  single?: boolean;
}

/** Watchlist groups whose funds carry a parent's name (SPEC §15.14.1). */
export const PARENT_GROUPS = /corporate|government|family office/i;

const letters = (s: string) => s.replace(/[^a-z0-9]/gi, "").length;

/** Every form a fund counts under: its name and aliases in full, and their cores when they are distinctive enough. */
export function fundPatterns(f: WatchFundLite): FundPattern[] {
  const out: FundPattern[] = [];
  // A corporate, government or family office fund's one-word name is usually its parent (a bank, a company, a family),
  // which turns up in event pages for other reasons: only its full name or a longer alias counts.
  const parentNamed = PARENT_GROUPS.test(f.group ?? "");
  const add = (p: FundPattern) => {
    if (p.words && !out.some((o) => o.words === p.words && o.exact === p.exact)) out.push(p);
  };
  for (const raw of [f.name, ...f.aliases]) {
    const full = normFund(raw);
    if (!full) continue;
    const words = full.split(" ");
    const core = words.filter((w) => !SUFFIXES.has(w)).join(" ");
    // The name or alias in full. One word counts only near an investing word; a short one (3–4 letters) only as
    // written; an ordinary word or one under 3 letters never alone.
    if (words.length > 1) add({ fundId: f.id, words: full });
    else if (letters(full) >= 3 && !ORDINARY.has(full) && !parentNamed) add({ fundId: f.id, words: full, single: true, ...(letters(full) < 5 ? { exact: raw.trim() } : {}) });
    // The core, once Capital, Ventures and the like are gone: only when distinctive.
    if (core && core !== full) {
      if (core.includes(" ")) add({ fundId: f.id, words: core });
      else if (letters(core) >= 5 && !ORDINARY.has(core) && !parentNamed) add({ fundId: f.id, words: core, single: true });
    }
  }
  return out;
}

/** Words that put a one-word fund name in an investing context. */
const INVESTING = /\b(funds?|capital|ventures?|vcs?|pe|investors?|invest(s|ed|ing|ment)?|backers?|backed|portfolio|family offices?|private equity|lps?|gps?|angels?|limited partners?|sponsors?|partners?)\b/i;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type FundHow = "TEXT" | "SPEAKER" | "IMAGE_TEXT" | "LINK" | "IMAGE";
export const FUND_HOW_LABELS: Record<FundHow, string> = { TEXT: "named in the text", SPEAKER: "a speaker's firm", IMAGE_TEXT: "logo name", LINK: "link to its site", IMAGE: "logo read from an image" };

export interface FundHit {
  fundId: string;
  how: FundHow;
  /** The words matched, as written (at most 80 characters): never more of the page */
  evidence: string;
  sourceUrl: string | null;
}

/** A speaker's line just before the firm: "Partner, ", "Founder & MD at ", "Managing Director – ". */
const SPEAKER_BEFORE = /\b(partner|founder|co-founder|cofounder|managing director|managing partner|general partner|principal|director|vice president|vp|associate|ceo|cio|cfo|head|investment manager|investor)\b[^.;\n]{0,40}?(\bat\b|\bof\b|,|-|–|\|)\s*$/i;

/**
 * Watchlist funds named in a piece of text. `how` is TEXT, or SPEAKER when a speaker's title stands just before the
 * name. One hit per fund (the first; a speaker hit wins over plain text).
 */
export function matchFundsInText(text: string, patterns: FundPattern[], how: "TEXT" | "IMAGE_TEXT" | "IMAGE" = "TEXT", sourceUrl: string | null = null): FundHit[] {
  if (!text) return [];
  // Normalised text with a map back to the original, so speaker titles and exact forms are checked on what was written.
  const norm: string[] = [];
  const back: number[] = [];
  let space = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i].toLowerCase();
    if (ch === "&") {
      for (const c of space ? "and " : " and ") {
        norm.push(c);
        back.push(i);
      }
      space = true;
    } else if (/[a-z0-9]/.test(ch)) {
      norm.push(ch);
      back.push(i);
      space = false;
    } else if (!space) {
      norm.push(" ");
      back.push(i);
      space = true;
    }
  }
  const flat = ` ${norm.join("")} `;
  const hits = new Map<string, FundHit>();
  for (const p of patterns) {
    if (hits.get(p.fundId)?.how === "SPEAKER") continue;
    for (const m of flat.matchAll(new RegExp(` ${escapeRe(p.words)} `, "g"))) {
      // m.index is the space before the match, which is also the match's first position in `norm`.
      const k = m.index ?? 0;
      const start = back[k] ?? 0;
      const end = (back[k + p.words.length - 1] ?? start) + 1;
      const written = text.slice(start, end);
      if (p.exact && written !== p.exact) continue;
      if (p.single && how !== "IMAGE" && !INVESTING.test(text.slice(Math.max(0, start - 120), end + 120))) continue;
      const speaker = how === "TEXT" && SPEAKER_BEFORE.test(text.slice(Math.max(0, start - 70), start));
      const hit: FundHit = { fundId: p.fundId, how: speaker ? "SPEAKER" : how, evidence: written.replace(/\s+/g, " ").trim().slice(0, 80), sourceUrl };
      if (speaker) {
        hits.set(p.fundId, hit);
        break;
      }
      if (!hits.has(p.fundId)) hits.set(p.fundId, hit);
      if (how !== "TEXT") break; // only text is searched further, for a speaker's line
    }
  }
  return [...hits.values()];
}

/** The fund's own website host from the CSV's source column ("example.com", "https://www.example.com/x"), or null. */
export function fundHost(source: string | null): string | null {
  if (!source) return null;
  const m = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(source.trim());
  if (!m) return null;
  const host = m[1].toLowerCase();
  // Shared sites say nothing about the fund (a LinkedIn page, a news story, a filing).
  return /(^|\.)(linkedin\.com|twitter\.com|x\.com|crunchbase\.com|tracxn\.com|google\.com|wikipedia\.org|sebi\.gov\.in|economictimes\.indiatimes\.com|livemint\.com|vccircle\.com|inc42\.com|entrackr\.com|yourstory\.com|moneycontrol\.com)$/.test(host) ? null : host;
}

/**
 * A search result is about the event only when it names the event in full (its name without the year, as a phrase):
 * site searches return anything that shares a word or two ("growth", "summit").
 */
export function namesEvent(text: string, eventName: string): boolean {
  const bare = normFund(eventName.replace(/\b20\d{2}\b|['’]\d{2}\b/g, " "));
  if (bare.split(" ").length < 2 && bare.length < 8) return false;
  return ` ${normFund(text)} `.includes(` ${bare} `);
}

/** Funds whose website a page links to. */
export function matchFundLinks(hosts: string[], funds: WatchFundLite[], sourceUrl: string | null = null): FundHit[] {
  const out: FundHit[] = [];
  for (const f of funds) {
    const h = fundHost(f.source);
    if (!h) continue;
    const linked = hosts.find((x) => x === h || x.endsWith(`.${h}`));
    if (linked) out.push({ fundId: f.id, how: "LINK", evidence: linked.slice(0, 80), sourceUrl });
  }
  return out;
}

const HOW_RANK: Record<FundHow, number> = { SPEAKER: 5, TEXT: 4, LINK: 3, IMAGE_TEXT: 2, IMAGE: 1 };
/** One hit per fund, the most telling kept. */
export function mergeHits(lists: FundHit[][]): FundHit[] {
  const by = new Map<string, FundHit>();
  for (const h of lists.flat()) {
    const p = by.get(h.fundId);
    if (!p || HOW_RANK[h.how] > HOW_RANK[p.how]) by.set(h.fundId, h);
  }
  return [...by.values()];
}

// ─── Reading an event or article page ────────────────────────────────────────

export interface PageImage {
  src: string;
  alt: string;
  /** In a sponsor, partner, investor or logo block, or named like a logo */
  logoish: boolean;
}

export interface PageBits {
  /** The page's visible text, at most `max` characters */
  text: string;
  /** Image alt and title text, and logo file names as words */
  imageText: string;
  images: PageImage[];
  /** Hosts the page links to, lower case, without "www." */
  hosts: string[];
}

const ENT: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "–", mdash: "–", hellip: "…" };
export const decodeHtml = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => safeChar(Number(n)))
    .replace(/&([a-z]+);/gi, (m, e: string) => ENT[e.toLowerCase()] ?? " ");
const safeChar = (n: number) => (Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ");
const attr = (tag: string, name: string) => decodeHtml(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(2).find((x) => x !== undefined) ?? "");

const LOGO_WORDS = /logo|sponsor|partner|investor|fund|backer|associate|supporter|ecosystem|participat/i;

/** A logo's file name as words: "/img/acme-ventures-logo@2x.png" → "acme ventures". */
export function fileWords(src: string): string {
  let path = src;
  try {
    path = new URL(src, "https://x.invalid").pathname;
  } catch {
    // keep the raw text
  }
  const file = decodeURIComponent((path.split("/").pop() ?? "").replace(/%(?![0-9a-f]{2})/gi, "")).replace(/\.[a-z0-9]{2,5}$/i, "");
  return file
    .replace(/[@_\-.+]+/g, " ")
    .replace(/\b(logo|logos|img|image|icon|final|new|white|black|colou?r|transparent|png|jpg|svg|webp|\d+x|\d+px|\d{2,})\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Everything on a page that can name a fund, for free: the visible text, image alt and title text and logo file
 * names, the images that look like logos (for the paid step), and the hosts it links to.
 */
export function pageBits(html: string, base: string, max = 60_000): PageBits {
  // A news article: only its body counts, so the outlet's menus, ads and sidebars can't name a fund.
  const article = articleBody(html, max);
  if (article) return { text: article, imageText: "", images: [], hosts: [] };
  const body = html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const text = decodeHtml(body.replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section)>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
    .slice(0, max);
  const images: PageImage[] = [];
  const imageText: string[] = [];
  let lastHeading = "";
  for (const m of body.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>|<img\b[^>]*>/gi)) {
    if (m[1] !== undefined) {
      lastHeading = decodeHtml(m[1].replace(/<[^>]+>/g, " ")).slice(0, 120);
      continue;
    }
    const tag = m[0];
    const raw = attr(tag, "src") || attr(tag, "data-src") || attr(tag, "data-lazy-src");
    if (!raw || raw.startsWith("data:")) continue;
    let src: string;
    try {
      src = new URL(raw, base).toString();
    } catch {
      continue;
    }
    if (!/^https?:/i.test(src)) continue;
    const alt = [attr(tag, "alt"), attr(tag, "title")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 160);
    const words = fileWords(src);
    imageText.push([alt, words].filter(Boolean).join(" · "));
    const logoish = LOGO_WORDS.test(`${attr(tag, "class")} ${src} ${alt}`) || LOGO_WORDS.test(lastHeading);
    if (!images.some((i) => i.src === src)) images.push({ src, alt, logoish });
  }
  const hosts = new Set<string>();
  for (const m of body.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const u = new URL(decodeHtml(m[1]), base);
      if (u.protocol === "http:" || u.protocol === "https:") hosts.add(u.hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      // not a link
    }
  }
  return { text, imageText: imageText.filter(Boolean).join("\n").slice(0, 20_000), images: images.slice(0, 200), hosts: [...hosts].slice(0, 500) };
}

/** Funds on one page, text first: visible text (speakers too), image alt and file names, links to fund sites. */
export function fundsOnPage(bits: PageBits, funds: WatchFundLite[], patterns: FundPattern[], sourceUrl: string | null): FundHit[] {
  return mergeHits([matchFundsInText(bits.text, patterns, "TEXT", sourceUrl), matchFundsInText(bits.imageText, patterns, "IMAGE_TEXT", sourceUrl), matchFundLinks(bits.hosts, funds, sourceUrl)]);
}

/** Up to `max` images worth the paid step: logo-like ones first, no tracking pixels or icons by name. */
export function logoCandidates(images: PageImage[], max = 10): PageImage[] {
  const skip = /(favicon|sprite|pixel|tracking|avatar|gravatar|emoji|spinner|loader|arrow|icon-|\/icons?\/|placeholder|banner|hero|background|bg[-_])/i;
  return images.filter((i) => i.logoish && !skip.test(i.src) && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(i.src)).slice(0, max);
}

// ─── Extra sources ───────────────────────────────────────────────────────────

/** Bing News RSS, India: links straight to the publisher, so a kept item's article can be read. */
export const bingNewsUrl = (query: string) => `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&cc=IN&setlang=en-IN`;

const tagIn = (b: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(b);
  return (m?.[1] ?? "").replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1").trim();
};
const stripTags = (s: string) => decodeHtml(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Bing's link wraps the publisher's in a `url=` parameter. */
export function bingTarget(link: string): string | null {
  try {
    const u = new URL(decodeHtml(link));
    const inner = u.hostname.endsWith("bing.com") ? u.searchParams.get("url") : u.toString();
    if (!inner) return null;
    const t = new URL(inner);
    return t.protocol === "http:" || t.protocol === "https:" ? t.toString() : null;
  } catch {
    return null;
  }
}

export function parseBingNewsRss(xml: string): RawItem[] {
  const out: RawItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    const url = bingTarget(tagIn(b, "link"));
    const title = stripTags(tagIn(b, "title"));
    if (!url || !title) continue;
    const t = Date.parse(tagIn(b, "pubDate"));
    const outlet = stripTags(tagIn(b, "News:Source")) || hostOf(url);
    out.push({ title, url, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString(), outlet, text: stripTags(tagIn(b, "description")).slice(0, 500) });
  }
  return out;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** WordPress feeds with the full post (content:encoded): Start-Up Hyderabad, Inc42. */
export const EVENT_FEEDS = ["https://startuphyderabad.com/feed/", "https://inc42.com/feed/"] as const;

/** A WordPress site's own search, as a feed: free, and it finds posts the news searches don't index. */
export const wpSearchFeed = (feed: string, query: string) => `${new URL(feed).origin}/?s=${encodeURIComponent(query)}&feed=rss2`;
/** A WordPress site's posts of one day, as a feed (to replay a past day in the backtest). */
export const wpDayFeed = (feed: string, iso: string) => `${new URL(feed).origin}/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)}/feed/`;

/** A WordPress (RSS 2.0) feed: title, link, date and the post's text, at most `max` characters each. */
export function parseWpFeed(xml: string, max = 6000): RawItem[] {
  const out: RawItem[] = [];
  const channel = stripTags(tagIn(xml.replace(/<item>[\s\S]*$/i, ""), "title")) || null;
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    const url = stripTags(tagIn(b, "link"));
    const title = stripTags(tagIn(b, "title"));
    if (!/^https?:\/\//i.test(url) || !title) continue;
    const t = Date.parse(tagIn(b, "pubDate"));
    const body = tagIn(b, "content:encoded") || tagIn(b, "description");
    out.push({ title, url, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString(), outlet: channel, text: stripTags(body).slice(0, max) });
  }
  return out;
}

/** Listing pages read from their schema.org event data (SPEC §15.14.1). */
const CITIES = ["mumbai", "bengaluru", "delhi", "hyderabad", "pune", "chennai"] as const;
export const LUMA_PAGES = CITIES.map((c) => `https://luma.com/${c}`);
// AllEvents has no Pune business pages (404, 2026-12-15).
export const ALLEVENTS_PAGES = CITIES.filter((c) => c !== "pune").flatMap((c) => [`https://allevents.in/${c === "bengaluru" ? "bangalore" : c}/business`, `https://allevents.in/${c === "bengaluru" ? "bangalore" : c}/startups`]);
export const EVENTBRITE_RADAR_PAGES = ["ipo", "sme", "fundraising", "startup-investors", "investor-meet"].map((k) => `https://www.eventbrite.com/d/india/${k}/`);

type LdSite = "Luma" | "AllEvents" | "Eventbrite";

/** Every schema.org Event in a page's JSON-LD, in person and in India (or with no country given). */
export function parseJsonLdEvents(html: string, site: LdSite): ListingItem[] {
  const found: Record<string, unknown>[] = [];
  const walk = (o: unknown, depth: number) => {
    if (depth > 8 || !o || typeof o !== "object") return;
    if (Array.isArray(o)) {
      for (const x of o) walk(x, depth + 1);
      return;
    }
    const r = o as Record<string, unknown>;
    const t = r["@type"];
    if ((typeof t === "string" && /Event$/.test(t)) || (Array.isArray(t) && t.some((x) => typeof x === "string" && /Event$/.test(x)))) found.push(r);
    for (const v of Object.values(r)) if (v && typeof v === "object") walk(v, depth + 1);
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1] ?? ""), 0);
    } catch {
      // a broken block: skip it
    }
  }
  const out: ListingItem[] = [];
  const str = (x: unknown) => (typeof x === "string" ? stripTags(x) : "");
  for (const e of found) {
    const url = str(e.url);
    const name = str(e.name);
    const start = /^(\d{4}-\d{2}-\d{2})/.exec(str(e.startDate))?.[1];
    const end = /^(\d{4}-\d{2}-\d{2})/.exec(str(e.endDate))?.[1] ?? null;
    if (!/^https:\/\//.test(url) || !name || !start) continue;
    if (/Online/i.test(str(e.eventAttendanceMode)) && !/Mixed/i.test(str(e.eventAttendanceMode))) continue;
    const loc = (Array.isArray(e.location) ? e.location[0] : e.location) as Record<string, unknown> | undefined;
    const addr = (loc && typeof loc.address === "object" ? loc.address : {}) as Record<string, unknown>;
    const country = str(addr.addressCountry);
    if (country && !/^(IN|India)$/i.test(country)) continue;
    const org = (Array.isArray(e.organizer) ? e.organizer[0] : e.organizer) as Record<string, unknown> | undefined;
    out.push({
      url: url.split("?")[0],
      site,
      name: name.slice(0, 200),
      description: [str(e.description).slice(0, 400), org && str(org.name) ? `Organiser: ${str(org.name)}` : ""].filter(Boolean).join(". "),
      city: str(addr.addressLocality) || null,
      venue: (loc && str(loc.name)) || null,
      startDate: start,
      endDate: end && end !== start ? end : null,
    });
  }
  return out.filter((x, i) => out.findIndex((y) => y.url === x.url) === i);
}

/** Listings worth judging besides the tracked sectors' keywords: capital markets and investor events. */
export const RADAR_LISTING_WORDS = /\b(ipo|sme|nse|bse|pre-ipo|capital markets?|merchant bank\w*|family offices?|demo day|investors?|venture capital|private equity|vc|lps?|fund ?raising|angel)\b/i;

/** The tracked sectors' check, widened with the radar's words. */
export const radarRelevant = (sectors: RegExp) => new RegExp(`(?:${sectors.source})|(?:${RADAR_LISTING_WORDS.source})`, "i");

/**
 * The radar's own searches find events written up as news ("X to connect SMEs with 50 funds"), which name neither an
 * event word nor a date in the headline. They pass the free check when they name a gathering and investors.
 */
const GATHERING = /\b(connect|connects|face to face|meet|meets|meeting|breakfast|gathering|brings? together|host|hosts|hosting|pitch|showcase|roadshow|summit|conclave|forum|demo day|investor day)\b/i;
const INVESTORS = /\b(funds|investors|family offices|vcs|venture capital|private equity|pe funds|angel networks?|limited partners|lps)\b/i;
export const looksLikeGathering = (text: string) => GATHERING.test(text) && INVESTORS.test(text);

const DATEISH = /\b(\d{1,2}(st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(st|nd|rd|th)?|20\d{2})\b/i;
const EVENTISH = /\b(expo|exhibition|summit|conclave|conference|convention|forum|meet|breakfast|showcase|demo day|roadshow|venue|held|host|organi[sz]ed|register|funds|investors|family offices|exchange|nse|bse)\b/i;

/** The sentences of an article that say what, when and where, for the AI judge (at most `max` characters). */
export function keySentences(text: string, max = 900): string {
  const sentences = text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9"'‘“])/);
  const picked = sentences.filter((s) => DATEISH.test(s) && EVENTISH.test(s));
  const rest = sentences.filter((s) => !picked.includes(s) && EVENTISH.test(s));
  let out = "";
  for (const s of [...picked, ...rest]) {
    if (out.length + s.length + 1 > max) break;
    out += (out ? " " : "") + s;
  }
  return out;
}

// ─── Searches ────────────────────────────────────────────────────────────────

/** Capital markets, investor and deal, and policy searches (SPEC §15.14.1), on Google News and Bing News. */
export const RADAR_QUERIES = [
  // Capital markets
  "SME IPO summit OR conclave OR conference investors India",
  '"NSE Emerge" OR "BSE SME" summit OR conclave OR event OR meet',
  'NSE OR BSE "Exchange Plaza" OR "convention hall" summit OR conclave founders investors',
  "SME growth summit funds family offices investors India",
  "pre-IPO investor meet OR roadshow OR conclave India",
  "merchant banker conference OR summit SME IPO Pantomath OR Systematix OR Choice OR IIFL OR Motilal",
  "capital markets conclave OR summit India SEBI exchange 2027",
  // Investor and deal events
  '"demo day" India venture capital OR VC investors',
  "LP GP summit OR meet India private equity OR venture capital OR \"fund of funds\"",
  '"Venture Intelligence" OR IVCA OR VCCircle OR TiE summit OR conclave OR awards',
  "family office summit OR forum OR \"capital connect\" India founders",
  // Policy and ecosystem
  '"Startup India" OR DPIIT OR SEBI conclave OR summit startups investors',
  "global investors summit state India 2027 investors MoU",
] as const;

/** `n` watchlist funds for today's searches, in turn (starred first), so every fund comes round every few weeks. */
export function fundsForToday<T extends { name: string; star: boolean }>(funds: T[], dayNumber: number, n = 12): T[] {
  const order = [...funds].sort((a, b) => Number(b.star) - Number(a.star) || a.name.localeCompare(b.name));
  if (!order.length) return [];
  const start = (dayNumber * n) % order.length;
  return Array.from({ length: Math.min(n, order.length) }, (_, i) => order[(start + i) % order.length]);
}

export const fundQuery = (name: string) => `"${name.replace(/"/g, "")}" summit OR conclave OR "demo day" OR "investor meet" OR "fireside"`;

// ─── The score ───────────────────────────────────────────────────────────────

/** NSE, BSE or their venues in an event's text. */
export const AT_EXCHANGE = /\b(NSE|BSE|National Stock Exchange|Bombay Stock Exchange|Exchange Plaza|NSE Emerge|BSE SME|BSE International Convention)\b/;

/** Kinds that are kept with no fund information yet (Watch), because the kind itself is the signal. */
export const KEPT_KINDS: ReadonlySet<string> = new Set(["BANKER", "FAMILY_OFFICE", "OWN", "CAPITAL_MARKETS"]);

export interface ScoreInput {
  kind: string;
  /** The AI's tier */
  tier: string;
  /** Name, organiser, venue, city and description, for the NSE / BSE test */
  text: string;
  funds: { star: boolean }[];
}

/** Top: 3+ watchlist funds, any starred fund, or a capital markets event at NSE or BSE. Never lower than the AI's tier. */
export function radarTier(e: ScoreInput): "TOP" | "WORTH_A_LOOK" {
  if (e.tier === "TOP") return "TOP";
  if (e.funds.length >= 3 || e.funds.some((f) => f.star)) return "TOP";
  if (e.kind === "CAPITAL_MARKETS" && AT_EXCHANGE.test(e.text)) return "TOP";
  return "WORTH_A_LOOK";
}

/**
 * Kept by the radar (SPEC §15.14.1): the kinds that are a signal in themselves, anything with a watchlist fund, and
 * Top; sector expos keep §15.14's priority-sector rule. Networking and policy events need Top or a fund.
 */
export function keepRadar(v: { kind: string; tier: string; sector?: string | null }, funds: number, prioritySectors: ReadonlySet<string>): boolean {
  if (v.tier === "TOP" || funds > 0 || KEPT_KINDS.has(v.kind)) return true;
  return v.kind === "SECTOR_EXPO" && !!v.sector && prioritySectors.has(v.sector);
}

// ─── The image step's month ──────────────────────────────────────────────────

export interface VisionMonth {
  month: string;
  /** Events whose funds were looked for */
  checked: number;
  /** Events that went to the image step */
  viewed: number;
  imagesSent: number;
  cacheHits: number;
  /** Events marked Logos not read because the cap was reached */
  notRead: number;
}

export const emptyVisionMonth = (month: string): VisionMonth => ({ month, checked: 0, viewed: 0, imagesSent: 0, cacheHits: 0, notRead: 0 });

/** Share of logos served from the cache, 0–1, or null with none looked at. */
export const cacheHitRate = (v: Pick<VisionMonth, "imagesSent" | "cacheHits">) => (v.imagesSent + v.cacheHits ? v.cacheHits / (v.imagesSent + v.cacheHits) : null);

/** "2026-12" in IST. */
export const istMonth = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7);
