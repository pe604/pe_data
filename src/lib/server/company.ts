import "server-only";
import { loadBankerLinks } from "./bankers";
import { accessFor, visibleCompanyIds } from "./access";
import { emptyBankerLinks } from "@/lib/domain/bankers";
import { db, type Tx } from "@/lib/db";
import { PERSON_ROLES, type PersonRole } from "@/lib/domain/constants";
import { dateToISO } from "@/lib/domain/dates";
import { rejectedByOf } from "@/lib/domain/login";
import { nameKey, titleCase } from "@/lib/domain/names";
import type { CompanyRow, DashboardData, FileItem, Me, TeamMemberOption } from "@/lib/domain/types";
import { safeHref } from "@/lib/domain/onedrive";
import { FUNDS, holdingOf, type Fund, type RoundType } from "@/lib/domain/portfolio";
import { themeOptions } from "@/lib/domain/thesis";
import { highlightsOf, isViewStage, plainWords, readStale, rowReadBodyZ, viewHidden } from "@/lib/domain/read";
import { todayISO } from "@/lib/domain/dates";
import { currentThesis } from "@/lib/server/thesis";

/** DB text → Fund (null for rounds entered before funds existed). */
export const asFund = (f: string | null): Fund | null => (FUNDS as readonly string[]).includes(f ?? "") ? (f as Fund) : null;
/** Stored round type; anything unexpected reads as a primary (the column has a CHECK, so this is belt and braces). */
export const asRoundType = (t: string): RoundType => (t === "SECONDARY" ? "SECONDARY" : "PRIMARY");
import { aiConfigured, env } from "@/lib/env";
import { Prisma } from "@/generated/prisma/client";
import { loadHome } from "./home";

/** The shape of a row's sources (built by loadRowSources, which loads each relation as its own query). */
export const rowInclude = {
  sector: { select: { name: true } },
  people: { include: { teamMember: { select: { name: true } } }, orderBy: { position: "asc" } },
  comments: {
    select: { text: true, createdAt: true, author: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  },
  _count: { select: { files: true } },
  rounds: { select: { date: true, amount: true, fund: true, type: true, typeChecked: true } },
  // Newest first: the latest shows in the Invested table; all are searchable.
  updates: {
    select: { date: true, text: true, createdBy: { select: { name: true } } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  },
  // Newest first: who rejected it last (a restored company keeps its earlier rows).
  rejections: { select: { by: { select: { name: true, email: true } } }, orderBy: { at: "desc" } },
  // Analyst read (SPEC §17.10): the stage and its line. `body` holds only the highlights and the check (rowReadBodyZ),
  // never sent to the table. `overall` (schema 1) is not selected: no number from a read reaches the page.
  activeRead: { select: { stage: true, reason: true, readAt: true, loadedAt: true, thesisVersion: true, body: true } },
  // The newest deck, for staleness and the waiting list (SPEC §17.3, §17.7).
  // The newest deck and the newest model: a read is out of date after either (SPEC §17.7).
  files: { where: { kind: { in: ["DECK", "MODEL"] } }, select: { uploadedAt: true, kind: true }, orderBy: { uploadedAt: "desc" } },
} satisfies Prisma.CompanyInclude;

/** What a row needs beyond the company: the current thesis version and priority themes, and today (Asia/Kolkata). */
export interface RowContext {
  thesisVersion: number | null;
  priorityThemes: Set<string>;
  today: string;
}

export async function rowContext(tx: Tx | typeof db = db): Promise<RowContext> {
  const [latest, themes] = await Promise.all([
    tx.thesisVersion.findFirst({ orderBy: { version: "desc" }, select: { version: true } }),
    tx.thesisRow.findMany({ where: { kind: "THEME", toVersion: null }, select: { code: true, data: true } }),
  ]);
  return {
    thesisVersion: latest?.version ?? null,
    priorityThemes: new Set(themes.filter((t) => (t.data as { priority?: unknown } | null)?.priority === true).map((t) => t.code)),
    today: todayISO(),
  };
}

/** A company file as the lists show it: only the fields shown (no storage key). */
export const fileItemSelect = {
  id: true,
  originalName: true,
  kind: true,
  mime: true,
  sizeBytes: true,
  uploadedAt: true,
  quarter: true,
  via: true,
  uploadedBy: { select: { name: true } },
} satisfies Prisma.FileSelect;

export const toFileItem = (f: Prisma.FileGetPayload<{ select: typeof fileItemSelect }>): FileItem => ({
  id: f.id,
  originalName: f.originalName,
  kind: f.kind,
  mime: f.mime,
  sizeBytes: f.sizeBytes,
  uploadedBy: f.uploadedBy.name,
  uploadedAt: f.uploadedAt.toISOString(),
  quarter: f.quarter,
  via: f.via === "WHATSAPP" ? "WHATSAPP" : null,
});

/** Prisma Decimal | null → number | null. */
export const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));

type RowSource = Prisma.CompanyGetPayload<{ include: typeof rowInclude }>;

export function toRow(c: RowSource, ctx: RowContext): CompanyRow {
  const people = (role: PersonRole) =>
    c.people.filter((p) => p.role === role).map((p) => p.teamMember.name);
  const latest = c.comments[0];
  const r = c.activeRead;
  const parsed = r ? rowReadBodyZ.safeParse(r.body) : null;
  const body = parsed?.success ? parsed.data : null;
  const lastDeck = c.files.find((f) => f.kind === "DECK")?.uploadedAt ?? null;
  const lastModel = c.files.find((f) => f.kind === "MODEL")?.uploadedAt ?? null;
  return {
    id: c.id,
    name: c.name,
    sectorId: c.sectorId,
    sector: c.sector?.name ?? null,
    subSector: c.subSector,
    stage: c.stage,
    priority: c.priority,
    status: c.status,
    dateReceived: dateToISO(c.dateReceived),
    exitAt: dateToISO(c.exitAt),
    listedAt: dateToISO(c.listedAt),
    exitStage: c.exitStage,
    directInvested: c.directInvested,
    holding:
      c.status === "INVESTED"
        ? holdingOf(
            c.rounds.map((r) => ({
              date: dateToISO(r.date) ?? "",
              amount: Number(r.amount),
              fund: asFund(r.fund),
              type: asRoundType(r.type),
              typeChecked: r.typeChecked,
            })),
          )
        : null,
    rejectReason: c.rejectReason,
    rejectedBy: rejectedByOf(c.status, c.rejections),
    oneDriveUrl: safeHref(c.oneDriveUrl),
    pe: people("PE"),
    research: people("RESEARCH"),
    via: people("VIA"),
    latestComment: latest
      ? { text: latest.text, author: latest.author.name, at: latest.createdAt.toISOString() }
      : null,
    commentCount: c.comments.length,
    latestUpdate: c.updates[0] ? { text: c.updates[0].text, date: dateToISO(c.updates[0].date) ?? "", author: c.updates[0].createdBy.name } : null,
    updateCount: c.updates.length,
    fileCount: c._count.files,
    commentSearch: [...c.comments.map((x) => x.text), ...c.updates.map((u) => u.text)].join("\n").toLowerCase(),
    themeCode: c.themeCode,
    themeEdited: c.themeEdited,
    read: r
      ? {
          stage: isViewStage(r.stage) ? r.stage : null,
          reason: r.reason === null ? null : plainWords(r.reason),
          hidden: viewHidden(c.priority),
          stale: readStale(
            { readAt: dateToISO(r.readAt) ?? ctx.today, loadedAt: r.loadedAt.toISOString(), thesisVersion: r.thesisVersion },
            { lastDeckAt: lastDeck?.toISOString() ?? null, lastModelAt: lastModel?.toISOString() ?? null, thesisVersion: ctx.thesisVersion, today: ctx.today },
          ),
        }
      : null,
    highlights: c.status === "INVESTED" ? [] : highlightsOf(body, !!c.themeCode && ctx.priorityThemes.has(c.themeCode)),
    hasDeck: !!lastDeck,
  };
}

const groupBy = <T extends { companyId: string | null }>(rows: T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.companyId) continue;
    const a = m.get(r.companyId);
    if (a) a.push(r);
    else m.set(r.companyId, [r]);
  }
  return m;
};

/**
 * Rows' sources in the shape of `rowInclude`, loaded as separate queries side by side (one or two round trips) rather
 * than one nested query (one round trip per relation, one after another). A read's body is not loaded: only its
 * highlights and sweet spot check, picked out in SQL. `ids` null = every company.
 */
async function loadRowSources(ids: string[] | null, tx: Tx | typeof db): Promise<RowSource[]> {
  // A login with no companies (SPEC §3.2): nothing to load, and the SQL below can't take an empty list.
  if (ids && !ids.length) return [];
  const byCo = ids ? { companyId: { in: ids } } : {};
  const [companies, people, comments, files, rounds, updates, rejections, reads, bodies] = await Promise.all([
    tx.company.findMany({ where: ids ? { id: { in: ids } } : {}, include: { sector: { select: { name: true } } } }),
    tx.companyPerson.findMany({ where: byCo, include: rowInclude.people.include, orderBy: rowInclude.people.orderBy }),
    tx.comment.findMany({ where: byCo, select: { companyId: true, ...rowInclude.comments.select }, orderBy: rowInclude.comments.orderBy }),
    tx.file.groupBy({ by: ["companyId", "kind"], where: ids ? byCo : { companyId: { not: null } }, _count: { _all: true }, _max: { uploadedAt: true } }),
    tx.investmentRound.findMany({ where: byCo, select: { companyId: true, ...rowInclude.rounds.select } }),
    tx.companyUpdate.findMany({ where: byCo, select: { companyId: true, ...rowInclude.updates.select }, orderBy: rowInclude.updates.orderBy }),
    tx.rejection.findMany({ where: byCo, select: { companyId: true, ...rowInclude.rejections.select }, orderBy: rowInclude.rejections.orderBy }),
    tx.analystRead.findMany({
      where: { activeFor: ids ? { is: { id: { in: ids } } } : { isNot: null } },
      select: { companyId: true, stage: true, reason: true, readAt: true, loadedAt: true, thesisVersion: true },
    }),
    tx.$queryRaw<{ companyId: string; highlights: unknown; sweetCheck: unknown }[]>`
      SELECT r."companyId", r.body->'highlights' AS highlights, r.body->'sweetCheck' AS "sweetCheck"
      FROM "AnalystRead" r JOIN "Company" c ON c."activeReadId" = r.id
      ${ids ? Prisma.sql`WHERE c.id IN (${Prisma.join(ids)})` : Prisma.empty}`,
  ]);
  const [peopleBy, commentsBy, filesBy, roundsBy, updatesBy, rejectionsBy] = [groupBy(people), groupBy(comments), groupBy(files), groupBy(rounds), groupBy(updates), groupBy(rejections)];
  const readBy = new Map(reads.map((r) => [r.companyId, r]));
  const bodyBy = new Map(bodies.map((b) => [b.companyId, { highlights: b.highlights, sweetCheck: b.sweetCheck ?? undefined }]));
  return companies.map((c) => {
    const f = filesBy.get(c.id) ?? [];
    const lastDeck = f.find((x) => x.kind === "DECK")?._max.uploadedAt ?? null;
    const lastModel = f.find((x) => x.kind === "MODEL")?._max.uploadedAt ?? null;
    const r = readBy.get(c.id);
    return {
      ...c,
      people: peopleBy.get(c.id) ?? [],
      comments: commentsBy.get(c.id) ?? [],
      _count: { files: f.reduce((n, x) => n + x._count._all, 0) },
      rounds: roundsBy.get(c.id) ?? [],
      updates: updatesBy.get(c.id) ?? [],
      rejections: rejectionsBy.get(c.id) ?? [],
      activeRead: r ? { ...r, body: (bodyBy.get(c.id) ?? null) as Prisma.JsonValue } : null,
      files: [
        ...(lastDeck ? [{ uploadedAt: lastDeck, kind: "DECK" as const }] : []),
        ...(lastModel ? [{ uploadedAt: lastModel, kind: "MODEL" as const }] : []),
      ],
    };
  });
}

export async function getRow(id: string, tx: Tx | typeof db = db): Promise<CompanyRow> {
  const [[c], ctx] = await Promise.all([loadRowSources([id], tx), rowContext(tx)]);
  // Same as findUniqueOrThrow: run() and the routes turn P2025 into "That company no longer exists".
  if (!c) throw Object.assign(new Error("Company not found"), { code: "P2025" });
  return toRow(c, ctx);
}

/** Every company's row (the dashboard, the Excel export). */
export async function loadAllRows(ids: string[] | null = null): Promise<CompanyRow[]> {
  const [sources, ctx] = await Promise.all([loadRowSources(ids, db), rowContext()]);
  return sources.map((c) => toRow(c, ctx));
}

/**
 * Everything the page starts with. A Research login (SPEC §3.2) gets only its own companies, no themes and no banker
 * links: what it can't see is never sent to its browser.
 */
export async function loadDashboard(me: Me): Promise<DashboardData> {
  const visible = await visibleCompanyIds(me);
  const access = await accessFor(me, visible);
  const ids = visible ? [...visible] : null;
  const [companies, sectors, team, peLog, thesis, bankerLinks, home] = await Promise.all([
    loadAllRows(ids),
    db.sector.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.teamMember.findMany({ orderBy: { name: "asc" } }),
    db.auditLog.findFirst({
      where: { companyId: null, field: "peTeam" },
      orderBy: { at: "desc" },
      include: { actor: { select: { name: true } } },
    }),
    access.thesis ? currentThesis() : Promise.resolve(null),
    access.bankers ? loadBankerLinks() : Promise.resolve(emptyBankerLinks()),
    loadHome(me),
  ]);
  return {
    companies,
    sectors: sectors.map((s) => ({ id: s.id, name: s.name })),
    themes: thesis ? themeOptions(thesis) : [],
    team: team.map(toTeamOption),
    peMeta: peLog ? { by: peLog.actor.name, at: peLog.at.toISOString() } : null,
    me,
    aiEnabled: aiConfigured,
    maxUploadMb: env.MAX_UPLOAD_MB,
    bankerLinks,
    access,
    home,
  };
}

// ─── Audit ───────────────────────────────────────────────────────────────────

export interface Change {
  field: string;
  from: string | null;
  to: string | null;
}

export async function audit(
  tx: Tx,
  companyId: string | null,
  actorId: string,
  entries: (Change | { note: string })[],
) {
  const rows = entries
    .filter((e) => ("note" in e ? true : (e.from ?? "") !== (e.to ?? "")))
    .map((e) =>
      "note" in e
        ? { companyId, actorId, note: e.note }
        : { companyId, actorId, field: e.field, fromValue: e.from, toValue: e.to },
    );
  if (rows.length) await tx.auditLog.createMany({ data: rows });
}

// ─── People ──────────────────────────────────────────────────────────────────

const LIST_FLAG = {
  PE: { inPe: true },
  RESEARCH: { inResearch: true },
  VIA: { inVia: true },
} as const satisfies Record<PersonRole, Prisma.TeamMemberUpdateInput>;

export const toTeamOption = (t: {
  id: string;
  name: string;
  peRank: number | null;
  inPe: boolean;
  inResearch: boolean;
  inVia: boolean;
}): TeamMemberOption => ({ id: t.id, name: t.name, peRank: t.peRank, inPe: t.inPe, inResearch: t.inResearch, inVia: t.inVia });

/**
 * Finds or creates TeamMembers (Title Case, case-insensitive unique) and adds them to `role`'s name list.
 * Returns them in input order.
 */
export async function ensureTeamMembers(
  tx: Tx,
  names: string[],
  role: PersonRole,
): Promise<{ id: string; name: string; peRank: number | null }[]> {
  const out: { id: string; name: string; peRank: number | null }[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const key = nameKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const m = await tx.teamMember.upsert({
      where: { nameKey: key },
      create: { name: titleCase(raw), nameKey: key, ...LIST_FLAG[role] },
      update: LIST_FLAG[role],
    });
    out.push({ id: m.id, name: m.name, peRank: m.peRank });
  }
  return out;
}

export async function replacePeople(tx: Tx, companyId: string, role: PersonRole, names: string[]) {
  const members = await ensureTeamMembers(tx, names, role);
  const previous = new Set(
    (await tx.companyPerson.findMany({ where: { companyId, role }, select: { teamMemberId: true } })).map((p) => p.teamMemberId),
  );
  // A name newly assigned as PE joins the end of the PE team bar. Names already on this company don't, so
  // someone removed from the bar via Manage isn't re-added just because this company's PE list was edited.
  if (role === "PE") {
    for (const m of members) {
      if (m.peRank !== null || previous.has(m.id)) continue;
      const max = (await tx.teamMember.aggregate({ _max: { peRank: true } }))._max.peRank ?? -1;
      await tx.teamMember.update({ where: { id: m.id }, data: { peRank: max + 1 } });
    }
  }
  await tx.companyPerson.deleteMany({ where: { companyId, role } });
  if (members.length) {
    await tx.companyPerson.createMany({
      data: members.map((m, i) => ({ companyId, teamMemberId: m.id, role, position: i })),
    });
  }
  return members.map((m) => m.name);
}

export async function peopleOf(tx: Tx, companyId: string) {
  const rows = await tx.companyPerson.findMany({
    where: { companyId },
    include: { teamMember: { select: { name: true } } },
    orderBy: { position: "asc" },
  });
  const by = Object.fromEntries(PERSON_ROLES.map((r) => [r, [] as string[]])) as Record<PersonRole, string[]>;
  for (const r of rows) by[r.role].push(r.teamMember.name);
  return by;
}

export const listText = (a: string[]) => (a.length ? a.join(", ") : null);
