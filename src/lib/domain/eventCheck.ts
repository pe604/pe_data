// The organiser check (SPEC §15.14.2, 2026-12-28): an event's dates and its link on the dashboard come only from the
// organiser's own site. News, listing and ticket sites are where events are found; what they say stays "not verified"
// until the organiser's page says it too. Pure helpers: no fetching, no AI, no Prisma. Tested in eventCheck.test.ts.
import { decodeHtml } from "./eventRadar";
import { notOver, safeEventUrl } from "./events";

// ─── Which sites are not an organiser's own ─────────────────────────────────────────────────────────────────────────

/** News sites, listing and directory sites, social networks and search: discovery only, never the organiser. */
const THIRD_PARTY =
  /(^|\.)(news\.google\.com|google\.com|bing\.com|msn\.com|yahoo\.com|eventbrite\.[a-z.]+|tradeindia\.com|eventseye\.com|10times\.com|allevents\.in|allevents\.com|luma\.com|lu\.ma|townscript\.com|konfhub\.com|insider\.in|bookmyshow\.com|meetup\.com|conferencealerts\.[a-z.]+|conferenceindex\.org|expotobi\.com|tradefairdates\.com|nferias\.com|expopromoter\.com|visitexpo\.in|theexpoco\.com|globalexpohub\.in|startupgrantsindia\.com|unstop\.com|german-pavilion\.com|linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|youtube\.com|wikipedia\.org|pib\.gov\.in|economictimes\.com|indiatimes\.com|livemint\.com|business-standard\.com|moneycontrol\.com|financialexpress\.com|thehindu\.com|thehindubusinessline\.com|hindustantimes\.com|ndtv\.com|ndtvprofit\.com|news18\.com|yourstory\.com|inc42\.com|entrackr\.com|techcrunch\.com|devdiscourse\.com|newsbytesapp\.com|business-standard\.in|outlookbusiness\.com|entrepreneur\.com|analyticsindiamag\.com|startuphyderabad\.com|medium\.com|prnewswire\.com|businesswire\.com|aninews\.in|ptinews\.com)$/i;

/** Ticket and registration platforms an organiser uses for its own sign-up: fine as the link when the organiser's
 * own page points to them, never found on their own. */
const SIGNUP_HOSTS = /(^|\.)(eventbrite\.[a-z.]+|luma\.com|lu\.ma|townscript\.com|konfhub\.com|insider\.in|dreamcast\.co|hubilo\.com|airmeet\.com|cvent\.com|zohobackstage\.[a-z.]+|backstage\.zoho\.[a-z.]+|typeform\.com|tally\.so|docs\.google\.com|forms\.gle|forms\.office\.com|allevents\.in|eventsair\.com|swapcard\.com|bizzabo\.com|regfox\.com|ticketleap\.com)$/i;

const hostOf = (u: string): string | null => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** True for a news, listing, directory, social or search site: a link from one is never the event's main link. */
export function isThirdParty(url: string | null | undefined): boolean {
  const safe = safeEventUrl(url);
  const host = safe ? hostOf(safe) : null;
  return !host || THIRD_PARTY.test(host);
}

/** The site part of a host: "visitor.example.co.in" → "example.co.in", "www.example.com" → "example.com". */
export function siteOf(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  const two = parts.slice(-2).join(".");
  return /^(co|com|org|net|gov|ac|edu|res|gen|firm|ind)\.[a-z]{2}$/.test(two) && parts.length > 2 ? parts.slice(-3).join(".") : two;
}

// ─── Reading pages ────────────────────────────────────────────────────────────────────────────────────────────────

const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const SEP = "\\s*(?:-|–|—|to|and|&)\\s*";
/** "11–13 January 2027", "11-12-13 January 2027", "Jan 11-13, 2027", "11 Jan to 2 Feb 2027", "March, 2027". */
const DATE_BITS = new RegExp(
  [
    `\\b${DAY}(?:${SEP}${DAY})*(?:\\s+${MON})?(?:${SEP}${DAY}(?:${SEP}${DAY})*)?\\s+${MON},?\\s*20\\d{2}\\b`,
    `\\b${MON}\\s+${DAY}(?:${SEP}(?:${MON}\\s+)?${DAY})*,?\\s*20\\d{2}\\b`,
    `\\b${MON},?\\s+20\\d{2}\\b`,
  ].join("|"),
  "gi",
);

const textOf = (html: string) =>
  decodeHtml(
    html
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

const attr = (html: string, re: RegExp) => decodeHtml(re.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();

/**
 * What a page says about itself and its dates, for the AI to read: title, description, headings, the start of the
 * text and the text around every date (a month and year counts). Empty for a page with no text. Kept short.
 */
export function organiserText(html: string, max = 3000): string {
  const title = attr(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  const desc = attr(html, /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]*content=["']([^"']*)["']/i);
  const ogTitle = attr(html, /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i);
  const heads = [...html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)].map((m) => textOf(m[1] ?? "")).filter((h) => h && h.length < 160).slice(0, 8);
  const flat = textOf(html);
  if (!flat && !title) return "";
  const bits: string[] = [];
  for (const m of flat.matchAll(DATE_BITS)) {
    const at = m.index ?? 0;
    const bit = flat.slice(Math.max(0, at - 120), at + m[0].length + 100);
    if (!bits.some((b) => b.includes(m[0]))) bits.push(bit);
    if (bits.length >= 12) break;
  }
  return [
    `Page title: ${title}`,
    ogTitle && ogTitle !== title ? `Share title: ${ogTitle}` : "",
    desc ? `Description: ${desc}` : "",
    heads.length ? `Headings: ${heads.join(" | ")}` : "",
    `Start of the page: ${flat.slice(0, 700)}`,
    ...bits.map((b) => `… ${b} …`),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, max);
}

interface Anchor {
  href: string;
  text: string;
}

function anchors(html: string, base: string): Anchor[] {
  const out: Anchor[] = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,400}?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(m[1] ?? "")?.[1];
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href.trim())) continue;
    try {
      const u = new URL(decodeHtml(href.trim()), base);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      const title = /\b(?:title|aria-label)\s*=\s*["']([^"']+)["']/i.exec(m[1] ?? "")?.[1] ?? "";
      out.push({ href: u.toString(), text: `${textOf(m[2] ?? "")} ${decodeHtml(title)}`.replace(/\s+/g, " ").trim() });
    } catch {
      // a broken link: skip it
    }
  }
  return out;
}

const SIGNUP_WORDS = /\b(visitor regist\w*|delegate regist\w*|delegate pass\w*|register now|register here|registration|register|regist\w*|get (?:your )?(?:tickets?|pass(?:es)?)|book (?:your )?(?:tickets?|seat|pass(?:es)?)|buy (?:tickets?|pass(?:es)?)|rsvp|apply to attend|request an? invite|attend)\b/i;
const NOT_SIGNUP = /\b(exhibit\w*|book (?:my |a |your )?(?:space|stall|booth|stand)|space booking|stall|booth|sponsor\w*|partner\w*|log ?in|sign ?in|member login|award nomination|nominat\w*|speaker|media regist\w*|press regist\w*|download)\b/i;

/**
 * The organiser's own sign-up link on its page: a visitor or delegate registration, on its own site or on the
 * ticket platform it links to. Exhibitor, sponsor and login links, and PDF forms, are left out. Null when none.
 */
export function registrationLink(html: string, pageUrl: string): string | null {
  const pageHost = hostOf(pageUrl);
  if (!pageHost) return null;
  const site = siteOf(pageHost);
  let best: { href: string; score: number } | null = null;
  for (const a of anchors(html, pageUrl)) {
    if (!SIGNUP_WORDS.test(a.text) || NOT_SIGNUP.test(a.text)) continue;
    if (/\.(pdf|docx?|xlsx?|zip)(\?|$)/i.test(a.href) || /exhibit|space-?book|sponsor|login/i.test(a.href)) continue;
    const host = hostOf(a.href);
    if (!host) continue;
    const own = siteOf(host) === site;
    if (!own && !SIGNUP_HOSTS.test(host)) continue;
    if (own && new URL(a.href).pathname.replace(/\/+$/, "") === new URL(pageUrl).pathname.replace(/\/+$/, "")) continue;
    const score = (/visitor|delegate/i.test(a.text) ? 3 : 0) + (/register now|registration|regist/i.test(a.text) ? 2 : 0) + (own ? 1 : 0);
    if (!best || score > best.score) best = { href: a.href, score };
  }
  return best?.href ?? null;
}

/**
 * Links on a discovery page (a listing or directory) that may be the organiser's site: the event's website field,
 * links named "website" or "official", and outbound links. Third-party sites and the page's own site are left out.
 */
export function organiserLinks(html: string, pageUrl: string, max = 3): string[] {
  const pageHost = hostOf(pageUrl);
  const site = pageHost ? siteOf(pageHost) : "";
  const out: { href: string; score: number }[] = [];
  const sameAs = (a: string, b: string) => a.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "") === b.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
  const push = (raw: string, score: number) => {
    const href = safeEventUrl(raw);
    const host = href ? hostOf(href) : null;
    if (!href || !host || siteOf(host) === site || isThirdParty(href) || SIGNUP_HOSTS.test(host)) return;
    const prev = out.find((o) => sameAs(o.href, href));
    if (prev) prev.score = Math.max(prev.score, score);
    else out.push({ href, score });
  };
  // schema.org Event: organizer.url, url, sameAs
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const u of (m[1] ?? "").matchAll(/"(?:url|sameAs)"\s*:\s*"(https?:[^"]+)"/gi)) push((u[1] ?? "").replace(/\\\//g, "/"), 3);
  }
  for (const a of anchors(html, pageUrl)) push(a.href, /official|website|visit (?:the )?site|organi[sz]er|event site|web ?site/i.test(a.text) ? 2 : 1);
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((o) => o.href);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Whether a page's text states a date: its day number and its month (name or short name). Guards against a date the
 * model worked out rather than read. "2027-09-16" is stated by "16th, 17th and 18th September 2027" or "Sep 16-18".
 */
export function statedIn(text: string, iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month || !text.includes(m[1] ?? "")) return false;
  const dayNum = String(Number(m[3]));
  return new RegExp(`\\b${month.slice(0, 3)}`, "i").test(text) && new RegExp(`(^|[^0-9])0?${dayNum}(st|nd|rd|th)?([^0-9]|$)`).test(text);
}

/** The event's name for a web search: no punctuation that search engines trip on. */
export const searchName = (name: string) => name.replace(/[&|:"'()\[\]]/g, " ").replace(/\s+/g, " ").trim();

/** Bing's web search as RSS (free, no key). */
export const bingWebUrl = (q: string) => `https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}`;

// ─── What changes ───────────────────────────────────────────────────────────────────────────────────────────────

export interface CheckedEvent {
  name: string;
  tier: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  dateNote: string | null;
  datesConfirmed: boolean;
  url: string | null;
  city: string | null;
  venue: string | null;
}

/** What the organiser's page says, as the AI read it. month: "YYYY-MM" when the page gives only a month. */
export interface OrganiserRead {
  pageUrl: string;
  signupUrl: string | null;
  start: string | null;
  end: string | null;
  month: string | null;
  city: string | null;
  venue: string | null;
}

export type CheckResult = { kind: "FOUND"; read: OrganiserRead } | { kind: "NOT_FOUND" } | { kind: "UNREADABLE" };

export interface CheckPatch {
  url: string | null;
  startDate: string | null;
  endDate: string | null;
  dateNote: string | null;
  datesConfirmed: boolean;
  city: string | null;
  venue: string | null;
  checkNote: string | null;
  /** The old link, when it was a third-party page: kept as a source ("Found in"), not lost. */
  oldLinkToSources: string | null;
  /** The dates changed: the "coming up" message is due again, and a top event is posted. */
  datesChanged: boolean;
}

const isoDay = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null);
const isoMonth = (s: string | null) => (s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : null);

export const NOTE_NOT_FOUND = "Not verified: the organiser's site wasn't found";
export const NOTE_UNREADABLE = "Not verified: the organiser's site couldn't be read";
export const NOTE_NO_DATE = "Not verified: the organiser's site gives no date yet";
export const noteMonth = (m: string) => `The organiser's site gives ${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}, no exact dates yet`;

/**
 * What the check writes (SPEC §15.14.2). The organiser's dates win over anything a listing or the news said; only
 * they count as confirmed. Its page (its sign-up page when it links one) becomes the link. A third-party link is moved
 * to the sources. Nothing else about the event is touched: tier, status, owner and notes stay.
 */
export function checkPlan(e: CheckedEvent, r: CheckResult, today: string): CheckPatch {
  const oldThird = e.url && isThirdParty(e.url) ? e.url : null;
  const same = { startDate: e.startDate, endDate: e.endDate, dateNote: e.dateNote, city: e.city, venue: e.venue, datesChanged: false };
  if (r.kind === "UNREADABLE") {
    // The organiser's own link stays (the site may be down for a day); its dates stay, but not as confirmed.
    return { ...same, url: oldThird ? null : e.url, datesConfirmed: false, checkNote: NOTE_UNREADABLE, oldLinkToSources: oldThird };
  }
  if (r.kind === "NOT_FOUND") return { ...same, url: null, datesConfirmed: false, checkNote: NOTE_NOT_FOUND, oldLinkToSources: e.url && !oldThird ? e.url : oldThird };
  const read = r.read;
  const url = safeEventUrl(read.signupUrl) ?? safeEventUrl(read.pageUrl);
  const city = read.city?.trim().slice(0, 100) || e.city;
  const venue = read.venue?.trim().slice(0, 200) || e.venue;
  const moved = e.url && e.url !== url ? e.url : null;
  let start = isoDay(read.start);
  let end = isoDay(read.end);
  if (end && start && end < start) end = null;
  if (end === start) end = null;
  const nameYear = /\b(20\d{2})\b/.exec(e.name)?.[1];
  // Only the edition the row is about: not over, and the year in its name when it has one.
  if (start && (!notOver(start, end, today) || (nameYear && start.slice(0, 4) !== nameYear))) start = end = null;
  if (start) {
    const changed = start !== e.startDate || (end ?? null) !== (e.endDate ?? null);
    return { url, startDate: start, endDate: end, dateNote: null, datesConfirmed: true, city, venue, checkNote: null, oldLinkToSources: moved, datesChanged: changed };
  }
  const month = isoMonth(read.month);
  if (month && month >= today.slice(0, 7) && (!nameYear || month.startsWith(nameYear))) {
    // A month only: a date in that month from a listing or the news can stay (not confirmed); any other date goes.
    const keep = e.startDate?.startsWith(month) ? e.startDate : null;
    return {
      url,
      startDate: keep,
      endDate: keep ? e.endDate : null,
      dateNote: noteMonth(month),
      datesConfirmed: false,
      city,
      venue,
      checkNote: noteMonth(month),
      oldLinkToSources: moved,
      datesChanged: keep !== e.startDate,
    };
  }
  return { ...same, url, city, venue, datesConfirmed: false, checkNote: NOTE_NO_DATE, oldLinkToSources: moved };
}

/** How often an event is checked again: weekly, daily in its last month (dates and links move close to the day). */
export function checkDue(checkedAt: string | null, startDate: string | null, today: string): boolean {
  if (!checkedAt) return true;
  const days = (Date.parse(today) - Date.parse(checkedAt.slice(0, 10))) / 86_400_000;
  const soon = startDate && (Date.parse(startDate) - Date.parse(today)) / 86_400_000 <= 30;
  return days >= (soon ? 1 : 7);
}
