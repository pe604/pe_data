// Events tracker (SPEC §15.14): pure helpers. Unit-tested in tests/unit/events.test.ts.
import { fmtDate } from "./dates";
import { STARTER_SECTORS, type FundingSnapshot } from "./eventSectors";
import { isDuplicateName } from "./names";

// CAPITAL_MARKETS and POLICY added 2026-12-15 (SPEC §15.14.1).
export const EVENT_KINDS = ["NETWORKING", "BANKER", "FAMILY_OFFICE", "SECTOR_EXPO", "OWN", "CAPITAL_MARKETS", "POLICY"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENT_KIND_LABELS: Record<EventKind, string> = {
  NETWORKING: "Investor and founder networking",
  BANKER: "Investment banker",
  FAMILY_OFFICE: "Family office",
  SECTOR_EXPO: "Sector expo",
  OWN: "Our event",
  CAPITAL_MARKETS: "Capital markets",
  POLICY: "Policy and ecosystem",
};

export const EVENT_TIERS = ["TOP", "WORTH_A_LOOK"] as const;
export type EventTier = (typeof EVENT_TIERS)[number];
export const EVENT_TIER_LABELS: Record<EventTier, string> = { TOP: "Top", WORTH_A_LOOK: "Worth a look" };

export const EVENT_STATUSES = ["NEW", "INTERESTED", "GOING", "SKIPPED", "ATTENDED"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  NEW: "New",
  INTERESTED: "Interested",
  GOING: "Going",
  SKIPPED: "Skipped",
  ATTENDED: "Attended",
};

/** The starting sectors. The live list is in the database and grows with the funding check (SPEC §15.15). */
export const EVENT_SECTORS = STARTER_SECTORS.map((s) => s.name);

export interface EventItem {
  id: string;
  name: string;
  kind: EventKind;
  sector: string | null;
  organiser: string | null;
  city: string | null;
  venue: string | null;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  dateNote: string | null;
  datesConfirmed: boolean;
  url: string | null;
  tier: EventTier;
  why: string | null;
  status: EventStatus;
  attendees: string[];
  notes: string | null;
  source: string;
  /** The PE team member who owns it; reminded on WhatsApp 7 and 2 days before */
  assignee: string | null;
  /** Watchlist funds found at it (SPEC §15.14.1), starred first */
  funds?: { id: string; name: string; star: boolean; how: string; sourceUrl: string | null }[];
  /** Where it was found, latest first (at most 5) */
  sources?: { url: string; site: string | null; foundAt: string }[];
  /** The image step was skipped because the month's cap was reached */
  logosNotRead?: boolean;
  /** Added by the events radar (from 2026-12-15) */
  radarAt?: string | null;
  createdAt?: string;
}

/** A fund on the watchlist (SPEC §15.14.1). */
export interface WatchFundItem {
  id: string;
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
  /** Upcoming events it was found at */
  events: number;
}

/** This month's image step against its cap (SPEC §15.14.1). */
export interface RadarStats {
  month: string;
  checked: number;
  viewed: number;
  imagesSent: number;
  cacheHits: number;
  notRead: number;
  spendUsd: number;
  capUsd: number;
}

export interface EventsView {
  list: EventItem[];
  /** The PE team, for assigning; `hasNumber` false = no WhatsApp number, so no reminders */
  pe: { name: string; hasNumber: boolean }[];
  /** When the weekly scan last ran (ISO), and what it did */
  lastScan: { at: string; items: number; judged: number; added: number } | null;
  sectors: { name: string; enabled: boolean; priority: boolean; source: string; why: string | null }[];
  /** The latest monthly funding check */
  funding: FundingSnapshot | null;
  watchlist?: WatchFundItem[];
  radar?: RadarStats;
}

/** Only http(s) links are stored or rendered. */
export function safeEventUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const p = new URL(u.trim());
    return p.protocol === "http:" || p.protocol === "https:" ? p.toString() : null;
  } catch {
    return null;
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** "17–19 Nov 2026", "28 Feb – 2 Mar 2027", "5 Feb 2027", or "Date to be confirmed". */
export function eventDateLabel(e: Pick<EventItem, "startDate" | "endDate">): string {
  if (!e.startDate) return "Date to be confirmed";
  if (!e.endDate || e.endDate === e.startDate) return fmtDate(e.startDate);
  if (e.startDate.slice(0, 7) === e.endDate.slice(0, 7)) return `${Number(e.startDate.slice(8))}–${fmtDate(e.endDate)}`;
  return `${fmtDate(e.startDate)} – ${fmtDate(e.endDate)}`;
}

export interface EventGroups {
  months: { label: string; items: EventItem[] }[];
  undated: EventItem[];
  past: EventItem[];
}

/** Upcoming by month (soonest first), then undated (Top first), then past (latest first). */
export function groupEvents(list: EventItem[], today: string): EventGroups {
  const dated = list.filter((e) => e.startDate).sort((a, b) => (a.startDate as string).localeCompare(b.startDate as string));
  const isPast = (e: EventItem) => (e.endDate ?? (e.startDate as string)) < today;
  const months: EventGroups["months"] = [];
  for (const e of dated.filter((x) => !isPast(x))) {
    const label = monthLabel(e.startDate as string);
    const m = months[months.length - 1];
    if (m?.label === label) m.items.push(e);
    else months.push({ label, items: [e] });
  }
  const undated = list
    .filter((e) => !e.startDate)
    .sort((a, b) => Number(b.tier === "TOP") - Number(a.tier === "TOP") || a.name.localeCompare(b.name));
  return { months, undated, past: dated.filter(isPast).reverse() };
}

const year = (name: string) => /\b(20\d{2})\b/.exec(name)?.[1] ?? null;
const bareName = (name: string) =>
  name
    .replace(/\b20\d{2}\b/g, " ")
    .replace(/\b\d+(st|nd|rd|th)\s+(edition|annual)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * New top events in the next `days` days (SPEC §15.14.1): Top, still New, under way or starting by then. Soonest first.
 */
export function newTopSoon(list: EventItem[], today: string, days = 30): EventItem[] {
  const until = new Date(Date.parse(today + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
  return list
    .filter((e) => e.tier === "TOP" && e.status === "NEW" && !!e.startDate && e.startDate <= until && (e.endDate ?? e.startDate) >= today)
    .sort((a, b) => (a.startDate as string).localeCompare(b.startDate as string));
}

/** Same event: the name matches once years and editions are dropped, and the years don't differ. */
export function sameEvent(a: Pick<EventItem, "name" | "startDate">, b: Pick<EventItem, "name" | "startDate">): boolean {
  const ya = a.startDate?.slice(0, 4) ?? year(a.name);
  const yb = b.startDate?.slice(0, 4) ?? year(b.name);
  if (ya && yb && ya !== yb) return false;
  return isDuplicateName(bareName(a.name), bareName(b.name));
}

/** The message for the PE Events group: a new event, or dates found for one already on the list. */
/** Days from today to an event's start, or null without a date. */
export const daysUntil = (startDate: string | null, today: string) => (startDate ? Math.round((Date.parse(startDate + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000) : null);
/** The PE Events group hears again this many days before an event. */
export const SOON_DAYS = 10;
export const isSoon = (startDate: string | null, today: string) => {
  const d = daysUntil(startDate, today);
  return d !== null && d >= 0 && d <= SOON_DAYS;
};
const soonHead = (days: number) => (days === 0 ? "⏳ *HAPPENING TODAY*" : days === 1 ? "⏳ *COMING UP TOMORROW*" : `⏳ *COMING UP IN ${days} DAYS*`);

type TextEvent = Pick<EventItem, "name" | "kind" | "sector" | "tier" | "city" | "venue" | "description" | "startDate" | "endDate" | "why" | "url"> & {
  datesConfirmed?: boolean;
  assignee?: string | null;
  /** Watchlist funds found at it (SPEC §15.14.1), starred first */
  funds?: { name: string; star: boolean }[];
};

/** "🏦 Watchlist funds: ★ A, B, C and 2 more" (at most 6 named). */
export function fundsLine(funds: { name: string; star: boolean }[] | undefined): string {
  if (!funds?.length) return "";
  const sorted = [...funds].sort((a, b) => Number(b.star) - Number(a.star) || a.name.localeCompare(b.name));
  const named = sorted.slice(0, 6).map((f) => `${f.star ? "★ " : ""}${f.name}`);
  return `🏦 Watchlist funds: ${named.join(", ")}${sorted.length > 6 ? ` and ${sorted.length - 6} more` : ""}`;
}

/**
 * The PE Events group message. `today` given and the event within 10 days: it leads with the countdown, and a new
 * event found that late carries both ("⏳ COMING UP IN 6 DAYS · NEW EVENT").
 */
export function eventText(e: TextEvent, isNew: boolean, today?: string): string {
  const base = isNew ? (e.tier === "TOP" ? "⭐ *NEW TOP EVENT*" : "🆕 *NEW EVENT*") : "🔄 *UPDATED EVENT*";
  const days = today && isSoon(e.startDate, today) ? daysUntil(e.startDate, today) : null;
  const head = days === null ? base : isNew ? `${soonHead(days)} · ${base.replace(/^\S+ /, "")}` : soonHead(days);
  const place = [
    `📅 ${eventDateLabel(e)}${e.startDate && e.datesConfirmed === false ? " (check dates)" : ""}`,
    e.city ? `🏙️ ${e.city}` : "",
    e.venue ? `📍 ${e.venue}` : "",
    e.assignee ? `👤 ${e.assignee}` : "",
  ];
  const blocks = [
    `${head}\n*${e.name}*`,
    place.filter(Boolean).join("\n"),
    `🏷️ ${[EVENT_KIND_LABELS[e.kind], e.sector].filter(Boolean).join(" · ")}`,
    e.description ?? "",
    e.why ? `💡 ${e.why}` : "",
    fundsLine(e.funds),
    e.url ? `🔗 ${e.url}` : "",
  ];
  return blocks.filter(Boolean).join("\n\n");
}

// ─── Reminders to the assignee (SPEC §15.14) ────────────────────────────────

const dayNo = (iso: string) => Date.parse(iso + "T00:00:00Z") / 86_400_000;

/**
 * Which reminder is due: "7" from 7 days out, "2" from 2 days out (to the day itself). A reminder missed (the event was
 * assigned late, or the app was down) is sent at the next check; one assigned within 2 days gets only the 2-day one.
 */
export function eventReminderDue(startDate: string | null, today: string, sent7: boolean, sent2: boolean): "7" | "2" | null {
  if (!startDate) return null;
  const days = dayNo(startDate) - dayNo(today);
  if (days < 0) return null;
  if (days <= 2) return sent2 ? null : "2";
  if (days <= 7) return sent7 ? null : "7";
  return null;
}

export function eventReminderText(
  person: string,
  e: Pick<EventItem, "name" | "city" | "venue" | "startDate" | "endDate" | "url">,
  today: string,
): string {
  const days = e.startDate ? dayNo(e.startDate) - dayNo(today) : null;
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  const lines = [
    `⏰ *Event reminder*`,
    `Hi ${person.split(" ")[0]}, *${e.name}* is ${when}.`,
    [`📅 ${eventDateLabel(e)}`, e.city ? `🏙️ ${e.city}` : "", e.venue ? `📍 ${e.venue}` : ""].filter(Boolean).join("\n"),
    e.url ? `🔗 ${e.url}` : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

/** One message for the first read of the listing sites, instead of one message per event. */
export function eventDigestText(added: Pick<EventItem, "name" | "tier" | "city" | "startDate" | "endDate">[]): string {
  const top = added
    .filter((e) => e.tier === "TOP" && e.startDate)
    .sort((a, b) => (a.startDate as string).localeCompare(b.startDate as string))
    .slice(0, 15)
    .map((e) => `⭐ ${eventDateLabel(e)}: ${e.name}${e.city ? `, ${e.city}` : ""}`);
  return [`📅 *${added.length} upcoming events added to the Events tab*`, top.join("\n"), "From now on, only new events are posted here."].filter(Boolean).join("\n\n");
}

// ─── Weekly scan ─────────────────────────────────────────────────────────────

/**
 * Targeted Google News searches: free, but what they return is what the AI step has to pay for.
 * These are the investor ones. Each tracked sector adds its own.
 */
export const INVESTOR_QUERIES = [
  "India private equity venture capital conclave OR summit founders investors",
  "India family office summit OR forum OR conclave",
  "investment bank conference India founders investors Equirus OR Avendus OR Motilal",
  "India startup investor summit OR conclave deep tech",
] as const;

/** Extra searches for the priority sectors (2026-11-04): series the sector searches miss. Free. */
export const PRIORITY_QUERIES = [
  "W.Media CDC cloud datacenter convention India",
  "India AI infrastructure GPU data centre summit OR conclave",
  "CPHI OR CDMO OR CRDMO India pharma conference OR summit",
  // 2026-12-05: Raksha Expo was missed. Government and Hindi-named defence and space shows.
  'Raksha Expo OR "defence expo" India',
  "DRDO OR iDEX OR DPSU OR HAL conclave OR expo OR exhibition India",
  "ISRO OR IN-SPACe space conclave OR expo OR summit India",
  // 2026-12-11: cyber security, tracked closely by the team.
  'nullcon OR c0c0n OR "Information Security Summit" OR "CyberSec India" India',
] as const;

/** Organisers whose LinkedIn pages are worth a look each week. Each slug was checked against a live page. */
export const EVENT_LINKEDIN_PAGES = [
  "niveshaay",
  "equirus",
  "avendus",
  "vccircle",
  "venture-intelligence",
  "tie-delhi-ncr",
  "family-office-summit",
  "campden-wealth",
  "india-energy-storage-alliance",
  "semi-india",
].map((slug) => `https://www.linkedin.com/company/${slug}`);

export function eventNewsUrl(query: string, days: number): string {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${days}d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
}

/** The same search between two dates (YYYY-MM-DD), for the backtest (SPEC §15.14.1). */
export function eventNewsUrlBetween(query: string, after: string, before: string): string {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} after:${after} before:${before}`)}&hl=en-IN&gl=IN&ceid=IN:en`;
}

const EVENT_WORDS = /\b(expo|exhibition|summit|conclave|conference|convention|congress|forum|show|colloquium|meet|meetup|showcase|demo day|investor day|trade fair|tiecon|roadshow|cdc)\b/i;
const FORWARD_WORDS = /\b(upcoming|to be held|will be held|will host|to host|scheduled|register|registration|save the date|join us|see you|invite|invited|from \d|on \d|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|20\d{2})\b/i;

/** Keyword check before any AI: names an event and points at a date. Everything else costs nothing. */
export const looksLikeEvent = (text: string) => EVENT_WORDS.test(text) && FORWARD_WORDS.test(text);

/** Already tracked with a date: nothing to learn from another story about it, so no AI is spent on it. */
export function mentionsTracked(text: string, tracked: Pick<EventItem, "name" | "startDate">[]): boolean {
  const t = text.toLowerCase();
  return tracked.some((e) => !!e.startDate && t.includes(bareName(e.name).toLowerCase()));
}

/** One from each list in turn, so a busy search can't use up the run's cap. */
export function roundRobin<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/** The scan is due every day from 09:00 IST (SPEC §15.14.1; was Mondays and Thursdays). */
export const isScanDue = (_weekday: string, hour: number) => hour >= 9;

// ─── 2026-12-11: events under way, organiser sites, alerts on finding (SPEC §15.14) ─────────────────────────────

/**
 * Still worth adding: not over yet. An event under way counts (news mostly covers an expo while it runs). With no end
 * date, a start up to 3 days ago still counts, since most shows run 2 to 4 days.
 */
export function notOver(startDate: string | null, endDate: string | null, today: string): boolean {
  if (endDate) return endDate >= today;
  if (!startDate) return true;
  return addDaysISO(startDate, 3) >= today;
}

const addDaysISO = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/** Links that are not an organiser's own site: news redirects and listing pages say nothing more about the dates. */
const NOT_ORGANISER = /(^|\.)(news\.google\.com|eventbrite\.[a-z.]+|tradeindia\.com|eventseye\.com|linkedin\.com|pib\.gov\.in)$/i;
export function organiserSite(url: string | null): string | null {
  const safe = safeEventUrl(url);
  if (!safe) return null;
  return NOT_ORGANISER.test(new URL(safe).hostname) ? null : safe;
}

const DATE_LIKE =
  /\b\d{1,2}(?:st|nd|rd|th)?(?:\s*(?:-|–|—|to|and|&)\s*\d{1,2}(?:st|nd|rd|th)?)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*20\d{2}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*(?:-|–|—|to|and|&)\s*\d{1,2}(?:st|nd|rd|th)?)?,?\s*20\d{2}\b/gi;
const ENT: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&ndash;": "–", "&mdash;": "—", "&#x27;": "'" };

/**
 * What an organiser's page says about dates, for the AI to read: the page title and the text around each date.
 * Empty when the page names no date at all, so no AI is spent on it. Kept short (cheap model, small prompt).
 */
export function siteDateText(html: string, max = 1500): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const body = html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ");
  const text = (s: string) => s.replace(/&[a-z#0-9]+;/gi, (e) => ENT[e.toLowerCase()] ?? " ").replace(/\s+/g, " ").trim();
  const flat = text(body);
  const bits: string[] = [];
  for (const m of flat.matchAll(DATE_LIKE)) {
    const at = m.index ?? 0;
    bits.push(flat.slice(Math.max(0, at - 120), at + m[0].length + 80));
  }
  const t = text(title);
  if (!bits.length && !new RegExp(DATE_LIKE.source, "i").test(t)) return "";
  return [`Page title: ${t}`, ...bits.map((b) => `… ${b} …`)].join("\n").slice(0, max);
}
