import "server-only";
import { db } from "@/lib/db";
import { readOrganiserPage } from "@/lib/ai/events";
import { bingWebUrl, checkDue, statedIn, checkPlan, isThirdParty, organiserLinks, organiserText, registrationLink, searchName, type CheckPatch, type CheckResult, type CheckedEvent } from "@/lib/domain/eventCheck";
import { parseBingNewsRss } from "@/lib/domain/eventRadar";
import { safeEventUrl } from "@/lib/domain/events";
import { todayISO } from "@/lib/domain/dates";
import { getPage } from "@/lib/funding/articles";

// The organiser check (SPEC §15.14.2): every event that is not over is looked up on its organiser's own site, which
// alone confirms dates and gives the link. Free up to the AI step (one cheap call per page read, at most 5 pages an
// event). Pages are opened with the funding briefs' checked fetch. Never logs page text or AI output: ids and codes.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).name;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const asISO = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** How many events are checked a day: new ones first, then the oldest checks. */
export const CHECKS_A_DAY = 25;
const MAX_PAGES = 6;

interface Row extends CheckedEvent {
  id: string;
  organiser: string | null;
  sources: string[];
}

async function bingWeb(q: string): Promise<string[]> {
  try {
    const res = await fetch(bingWebUrl(q), { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml" }, signal: AbortSignal.timeout(20_000) });
    return res.ok ? parseBingNewsRss(await res.text()).map((i) => i.url) : [];
  } catch {
    return [];
  }
}

const key = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return u;
  }
};

/**
 * Finds the organiser's page for an event and reads it. Candidates, in order: the event's own link when it is not a
 * third-party page; the organiser links on the pages it was found on (a listing's "website" field); a web search
 * for its name. The first page the AI calls the event's own (or its organiser's own) site wins.
 */
export async function findOrganiser(e: Row, today: string): Promise<CheckResult> {
  const candidates: string[] = [];
  const add = (u: string | null) => {
    const safe = safeEventUrl(u);
    if (safe && !isThirdParty(safe) && !candidates.some((c) => key(c) === key(safe))) candidates.push(safe);
  };
  add(e.url);
  const ownLink = candidates[0] ?? null;
  // Discovery pages (not Google News redirects): the organiser's site is often linked there.
  for (const s of [e.url, ...e.sources].filter((u): u is string => !!u && isThirdParty(u) && !/news\.google\./.test(u)).slice(0, 2)) {
    const html = await getPage(s).catch(() => null);
    if (html) for (const l of organiserLinks(html, s)) add(l);
  }
  const name = searchName(e.name);
  for (const q of [name, `${name} ${e.city ?? "India"}`, `${name} official website`]) {
    if (candidates.length >= MAX_PAGES) break;
    for (const u of (await bingWeb(q)).slice(0, 6)) add(u);
    await pause(800);
  }
  let readAny = false;
  let organiserHome: string | null = null;
  for (const pageUrl of candidates.slice(0, MAX_PAGES)) {
    const html = await getPage(pageUrl).catch(() => null);
    const text = html ? organiserText(html) : "";
    if (!html || !text) continue;
    readAny = true;
    let r;
    try {
      r = await readOrganiserPage(today, e, pageUrl, text);
    } catch (err) {
      console.error("[events] organiser read failed", e.id, errCode(err));
      return { kind: "UNREADABLE" };
    }
    if (r.page_is === "EVENT") {
      // A date the page doesn't state (day and month) is dropped: never the model's guess.
      const ok = !!r.start_date && statedIn(text, r.start_date) && (!r.end_date || statedIn(text, r.end_date));
      return { kind: "FOUND", read: { pageUrl, signupUrl: registrationLink(html, pageUrl), start: ok ? r.start_date : null, end: ok ? r.end_date : null, month: r.month, city: r.city, venue: r.venue } };
    }
    if (r.page_is === "ORGANISER" && !organiserHome) organiserHome = pageUrl;
  }
  // The organiser's own site, with nothing yet about this edition: its link, no dates, and no sign-up link (one on
  // that page is for another of its events).
  if (organiserHome) return { kind: "FOUND", read: { pageUrl: organiserHome, signupUrl: null, start: null, end: null, month: null, city: null, venue: null } };
  // The event's own link could not be opened: the site may be down or block us. Its link stays.
  if (ownLink && !readAny) return { kind: "UNREADABLE" };
  return { kind: "NOT_FOUND" };
}

export interface CheckOutcome {
  id: string;
  name: string;
  result: CheckResult["kind"];
  before: CheckedEvent;
  patch: CheckPatch;
}

/** Writes one event's check: the patch, the old third-party link as a source, and the time of the check. */
async function writeCheck(e: Row, patch: CheckPatch, now: Date, quiet: boolean): Promise<void> {
  const tell = !quiet && patch.datesChanged && patch.datesConfirmed && e.tier === "TOP" && e.status !== "SKIPPED";
  await db.$transaction(async (tx) => {
    await tx.event.update({
      where: { id: e.id },
      data: {
        url: patch.url,
        startDate: patch.startDate ? day(patch.startDate) : null,
        endDate: patch.endDate ? day(patch.endDate) : null,
        dateNote: patch.dateNote,
        datesConfirmed: patch.datesConfirmed,
        city: patch.city,
        venue: patch.venue,
        checkNote: patch.checkNote,
        checkedAt: now,
        ...(patch.datesChanged ? { soonAlertedAt: null, remind7At: null, remind2At: null } : {}),
        ...(tell ? { alertPending: true } : {}),
      },
    });
    const old = safeEventUrl(patch.oldLinkToSources);
    if (old) await tx.eventSource.createMany({ data: [{ eventId: e.id, url: old, site: new URL(old).hostname.replace(/^www\./, "").slice(0, 100) }], skipDuplicates: true });
  });
}

/**
 * The day's checks (SPEC §15.14.2): events not over and not skipped, never checked first, then those due again
 * (weekly, daily in their last 30 days). `dryRun` reads and plans but writes nothing. `quiet` posts nothing.
 */
export async function checkEvents(opts: { now?: Date; limit?: number; dryRun?: boolean; quiet?: boolean; ids?: string[] } = {}): Promise<CheckOutcome[]> {
  const now = opts.now ?? new Date();
  const today = todayISO(now);
  const rows = await db.event.findMany({
    where: {
      status: { not: "SKIPPED" },
      kind: { not: "OWN" },
      ...(opts.ids ? { id: { in: opts.ids } } : {}),
      OR: [{ endDate: { gte: day(today) } }, { endDate: null, startDate: { gte: day(today) } }, { startDate: null, endDate: null }],
    },
    orderBy: { startDate: { sort: "asc", nulls: "last" } },
    select: { id: true, name: true, tier: true, status: true, startDate: true, endDate: true, dateNote: true, datesConfirmed: true, url: true, city: true, venue: true, organiser: true, sources: { select: { url: true }, orderBy: { foundAt: "desc" }, take: 3 } },
  });
  // A dry run from a laptop works before the migration is live: it reads no check times, so every event is due.
  const checked = opts.dryRun ? new Map<string, string | null>() : new Map((await db.event.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, checkedAt: true } })).map((r) => [r.id, r.checkedAt?.toISOString() ?? null]));
  const due = rows
    .map((r) => ({ ...r, checkedAt: checked.get(r.id) ?? null }))
    .filter((r) => checkDue(r.checkedAt, asISO(r.startDate), today))
    .sort((a, b) => (a.checkedAt ?? "").localeCompare(b.checkedAt ?? "")) // never checked first, then the oldest
    .slice(0, opts.limit ?? CHECKS_A_DAY);
  const out: CheckOutcome[] = [];
  for (const r of due) {
    const e: Row = { ...r, startDate: asISO(r.startDate), endDate: asISO(r.endDate), sources: r.sources.map((s) => s.url) };
    try {
      const result = await findOrganiser(e, today);
      const patch = checkPlan(e, result, today);
      if (!opts.dryRun) await writeCheck(e, patch, now, !!opts.quiet);
      out.push({ id: e.id, name: e.name, result: result.kind, before: e, patch });
    } catch (err) {
      console.error("[events] organiser check failed", e.id, errCode(err));
    }
  }
  return out;
}
