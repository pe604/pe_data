"use server";

// Events tracker. SPEC §15.14.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { requireViewer } from "@/lib/server/access";
import { db } from "@/lib/db";
import { dateToISO, isISODate, todayISO } from "@/lib/domain/dates";
import { EVENT_KINDS, EVENT_STATUSES, EVENT_TIERS, safeEventUrl, type EventItem, type EventsView, type WatchFundItem } from "@/lib/domain/events";
import { cleanAliases } from "@/lib/domain/eventRadar";
import { eventsVisionCapUsd } from "@/lib/env";
import { visionMonth, visionSpend } from "@/lib/events/radarStats";
import { FUNDING_LAST, PRIORITY_SECTORS, STARTER_SECTORS } from "@/lib/domain/eventSectors";
import { run, runRead, UserError } from "@/lib/server/action";

const LAST_SCAN = "events:last-scan";
const id = z.string().min(1).max(40);
const isoDate = z.string().refine(isISODate, "Invalid date");
const day = (iso: string) => new Date(iso + "T00:00:00Z");
const text = (max: number) => z.string().trim().max(max).nullable();

const input = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: z.enum(EVENT_KINDS),
    sector: text(80),
    organiser: text(150),
    city: text(100),
    venue: text(200),
    description: text(600),
    startDate: isoDate.nullable(),
    endDate: isoDate.nullable(),
    dateNote: text(200),
    datesConfirmed: z.boolean(),
    url: text(500),
    tier: z.enum(EVENT_TIERS),
    why: text(300),
    status: z.enum(EVENT_STATUSES),
    attendees: z.array(z.string().trim().min(1).max(80)).max(30),
    notes: text(2000),
    assignee: text(80).optional(),
  })
  .refine((e) => !e.endDate || (!!e.startDate && e.endDate >= e.startDate), "End before start")
  .refine((e) => !e.url || !!safeEventUrl(e.url), "Invalid link");

async function view(): Promise<EventsView> {
  const [rows, scan, sectors, funding, pe, watch, month, spend] = await Promise.all([
    db.event.findMany({
      orderBy: { startDate: "asc" },
      include: {
        funds: { select: { how: true, sourceUrl: true, fund: { select: { id: true, name: true, star: true } } } },
        sources: { orderBy: { foundAt: "desc" }, take: 5, select: { url: true, site: true, foundAt: true } },
      },
    }),
    db.appSetting.findUnique({ where: { key: LAST_SCAN } }),
    db.eventSector.findMany({ orderBy: { createdAt: "asc" } }),
    db.appSetting.findUnique({ where: { key: FUNDING_LAST } }),
    db.teamMember.findMany({ where: { inPe: true }, orderBy: [{ peRank: { sort: "asc", nulls: "last" } }, { name: "asc" }], select: { name: true, whatsappNumber: true } }),
    db.watchFund.findMany({ orderBy: [{ group: "asc" }, { name: "asc" }], include: { events: { select: { event: { select: { startDate: true, endDate: true } } } } } }),
    visionMonth(),
    visionSpend(),
  ]);
  const today = todayISO();
  return {
    pe: pe.map((m) => ({ name: m.name, hasNumber: !!m.whatsappNumber })),
    // Before the first tick has stored the list, show the starting sectors.
    sectors: sectors.length
      ? sectors.map((s) => ({ name: s.name, enabled: s.enabled, priority: s.priority, source: s.source, why: s.why }))
      : STARTER_SECTORS.map((s) => ({ name: s.name, enabled: true, priority: PRIORITY_SECTORS.has(s.name), source: "STARTER", why: null })),
    funding: funding ? (JSON.parse(funding.value) as EventsView["funding"]) : null,
    list: rows.map(
      (e): EventItem => ({
        id: e.id,
        name: e.name,
        kind: e.kind as EventItem["kind"],
        sector: e.sector,
        organiser: e.organiser,
        city: e.city,
        venue: e.venue,
        description: e.description,
        startDate: dateToISO(e.startDate),
        endDate: dateToISO(e.endDate),
        dateNote: e.dateNote,
        datesConfirmed: e.datesConfirmed,
        url: safeEventUrl(e.url),
        tier: e.tier as EventItem["tier"],
        why: e.why,
        status: e.status as EventItem["status"],
        attendees: e.attendees,
        notes: e.notes,
        source: e.source,
        assignee: e.assignee,
        funds: e.funds
          .map((f) => ({ id: f.fund.id, name: f.fund.name, star: f.fund.star, how: f.how, sourceUrl: safeEventUrl(f.sourceUrl) }))
          .sort((a, b) => Number(b.star) - Number(a.star) || a.name.localeCompare(b.name)),
        sources: e.sources.flatMap((x) => {
          const url = safeEventUrl(x.url);
          return url ? [{ url, site: x.site, foundAt: x.foundAt.toISOString() }] : [];
        }),
        logosNotRead: e.logosNotRead,
        checkedAt: e.checkedAt?.toISOString() ?? null,
        checkNote: e.checkNote,
        radarAt: e.radarAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
      }),
    ),
    watchlist: watch.map(
      (f): WatchFundItem => ({
        id: f.id,
        name: f.name,
        aliases: f.aliases,
        group: f.group,
        star: f.star,
        size: f.size,
        sizeDate: f.sizeDate,
        source: f.source,
        stage: f.stage,
        sectors: f.sectors,
        whyGood: f.whyGood,
        flag: f.flag,
        events: f.events.filter((x) => (dateToISO(x.event.endDate) ?? dateToISO(x.event.startDate) ?? today) >= today).length,
      }),
    ),
    radar: { ...month, spendUsd: spend, capUsd: eventsVisionCapUsd },
    lastScan: scan ? (JSON.parse(scan.value) as EventsView["lastScan"]) : null,
  };
}

export async function listEvents() {
  return runRead<EventsView>(async () => {
    await requireViewer(); // Events are open to Research logins (SPEC §3.2)
    return view();
  });
}

export async function saveEvent(eventId: string | null, data: z.input<typeof input>) {
  return run<EventsView>(async () => {
    await requireRole();
    const eid = eventId === null ? null : id.parse(eventId);
    const p = input.parse(data);
    const row = { ...p, url: safeEventUrl(p.url), startDate: p.startDate ? day(p.startDate) : null, endDate: p.endDate ? day(p.endDate) : null };
    if (eid) {
      const before = await db.event.findUnique({ where: { id: eid }, select: { assignee: true, startDate: true } });
      if (!before) throw new UserError("That event no longer exists. Reload the page.");
      // A new owner or a new date gets its reminders afresh.
      const redated = (before.startDate?.getTime() ?? null) !== (row.startDate?.getTime() ?? null);
      const moved = redated || (p.assignee !== undefined && (p.assignee ?? null) !== before.assignee);
      // A new date: the group hears again 10 days before it.
      const r = await db.event.updateMany({ where: { id: eid }, data: { ...row, ...(moved ? { remind7At: null, remind2At: null } : {}), ...(redated ? { soonAlertedAt: null } : {}) } });
      if (!r.count) throw new UserError("That event no longer exists. Reload the page.");
    } else {
      await db.event.create({ data: { ...row, source: "MANUAL" } });
    }
    return view();
  });
}

export async function setEventStatus(eventId: string, status: EventItem["status"]) {
  return run<EventsView>(async () => {
    await requireRole();
    const r = await db.event.updateMany({ where: { id: id.parse(eventId) }, data: { status: z.enum(EVENT_STATUSES).parse(status) } });
    if (!r.count) throw new UserError("That event no longer exists. Reload the page.");
    return view();
  });
}

/** Someone checked the dates with the organiser. Only confirmed events go to the WhatsApp group. */
export async function confirmEventDates(eventId: string) {
  return run<EventsView>(async () => {
    await requireRole();
    const r = await db.event.updateMany({ where: { id: id.parse(eventId), startDate: { not: null } }, data: { datesConfirmed: true } });
    if (!r.count) throw new UserError("That event no longer exists or has no date. Reload the page.");
    return view();
  });
}

/** Assigns the event to someone in the PE team (null = nobody). Their reminders start afresh. */
export async function setEventAssignee(eventId: string, name: string | null) {
  return run<EventsView>(async () => {
    await requireRole();
    const who = name === null ? null : z.string().trim().min(1).max(80).parse(name);
    if (who && !(await db.teamMember.findFirst({ where: { name: who, inPe: true }, select: { id: true } }))) throw new UserError("Choose someone from the PE team.");
    const r = await db.event.updateMany({ where: { id: id.parse(eventId) }, data: { assignee: who, remind7At: null, remind2At: null } });
    if (!r.count) throw new UserError("That event no longer exists. Reload the page.");
    return view();
  });
}

/** Switched off, not deleted, so the funding check doesn't add it back. */
export async function setSectorEnabled(name: string, enabled: boolean) {
  return run<EventsView>(async () => {
    await requireRole();
    const r = await db.eventSector.updateMany({ where: { name: z.string().min(1).max(80).parse(name) }, data: { enabled: z.boolean().parse(enabled) } });
    if (!r.count) throw new UserError("That sector no longer exists. Reload the page.");
    return view();
  });
}

/** Top priority: every major show in the sector is looked for. Otherwise only its flagship event. */
export async function setSectorPriority(name: string, priority: boolean) {
  return run<EventsView>(async () => {
    await requireRole();
    const r = await db.eventSector.updateMany({ where: { name: z.string().min(1).max(80).parse(name) }, data: { priority: z.boolean().parse(priority) } });
    if (!r.count) throw new UserError("That sector no longer exists. Reload the page.");
    return view();
  });
}

export async function deleteEvent(eventId: string) {
  return run<EventsView>(async () => {
    await requireRole();
    await db.event.deleteMany({ where: { id: id.parse(eventId) } });
    return view();
  });
}

// ─── Fund watchlist (SPEC §15.14.1) ──────────────────────────────────────────

const fundInput = z.object({
  name: z.string().trim().min(1).max(120),
  aliases: z.array(z.string().max(80)).max(30),
  group: text(80),
  star: z.boolean(),
  size: text(120),
  sizeDate: text(40),
  source: text(200),
  stage: text(120),
  sectors: text(300),
  whyGood: text(400),
  flag: text(200),
});

/** Adds a fund (id null) or edits one. Names are unique, ignoring case. */
export async function saveWatchFund(fundId: string | null, data: z.input<typeof fundInput>) {
  return run<EventsView>(async () => {
    await requireRole();
    const fid = fundId === null ? null : id.parse(fundId);
    const p = fundInput.parse(data);
    const row = { ...p, aliases: cleanAliases(p.aliases, p.name) };
    const clash = await db.watchFund.findFirst({ where: { name: { equals: p.name, mode: "insensitive" }, ...(fid ? { NOT: { id: fid } } : {}) }, select: { id: true } });
    if (clash) throw new UserError("That fund is already on the watchlist.");
    if (fid) {
      const r = await db.watchFund.updateMany({ where: { id: fid }, data: row });
      if (!r.count) throw new UserError("That fund is no longer on the watchlist. Reload the page.");
    } else await db.watchFund.create({ data: row });
    return view();
  });
}

export async function setWatchFundStar(fundId: string, star: boolean) {
  return run<EventsView>(async () => {
    await requireRole();
    const r = await db.watchFund.updateMany({ where: { id: id.parse(fundId) }, data: { star: z.boolean().parse(star) } });
    if (!r.count) throw new UserError("That fund is no longer on the watchlist. Reload the page.");
    return view();
  });
}

/** Removes a fund; the events it was found at keep everything else. */
export async function deleteWatchFund(fundId: string) {
  return run<EventsView>(async () => {
    await requireRole();
    await db.watchFund.deleteMany({ where: { id: id.parse(fundId) } });
    return view();
  });
}
