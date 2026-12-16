"use server";

// The analyst read's actions (SPEC §17.8–17.11). Every one starts with requireRole() and a zod schema.
// A read is returned to the page only; never logged. Loading a read goes through POST /api/reads.
// Team scores were withdrawn on 2026-11-28 (§17.9): there is no score to adjust. FitInput rows stay, unread.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { accessFor, requireCompany } from "@/lib/server/access";
import { db } from "@/lib/db";
import { isViewStage, MIN_REASON, shownRead, storedAnyZ, type ShownRead, type StoredAny, type ViewStage } from "@/lib/domain/read";
import type { CompanyRow } from "@/lib/domain/types";
import { run, runRead, UserError } from "@/lib/server/action";
import { audit, getRow } from "@/lib/server/company";
import { currentThesis } from "@/lib/server/thesis";
import type { Prisma } from "@/generated/prisma/client";

const id = z.string().min(1).max(40);

export interface ReadView {
  id: string;
  /** The read as the Read tab shows it: a schema 1 read without its scores */
  read: ShownRead;
  thesisVersion: number;
  thesisLabel: string;
  loadedBy: string;
  loadedAt: string;
}

export interface EarlierRead {
  id: string;
  readAt: string;
  /** The AI view, or null for a read in the earlier format */
  stage: ViewStage | null;
  loadedBy: string;
  loadedAt: string;
}

export interface ReadDetail {
  active: ReadView | null;
  earlier: EarlierRead[];
  /** Current principle code → text, for "Against the thesis" */
  principles: Record<string, string>;
}

type ReadRecord = Prisma.AnalystReadGetPayload<{ include: { loadedBy: { select: { name: true } } } }>;

async function view(r: ReadRecord): Promise<ReadView> {
  const label = (await db.thesisVersion.findUnique({ where: { version: r.thesisVersion } }))?.label ?? String(r.thesisVersion);
  return { id: r.id, read: shownRead(storedAnyZ.parse(r.body)), thesisVersion: r.thesisVersion, thesisLabel: label, loadedBy: r.loadedBy.name, loadedAt: r.loadedAt.toISOString() };
}

/** Everything the Read tab shows (SPEC §17.10). */
export async function getReadDetail(companyId: string) {
  return runRead<ReadDetail>(async () => {
    const cid = id.parse(companyId);
    const me = await requireCompany(cid);
    const c = await db.company.findUnique({
      where: { id: cid },
      select: {
        activeRead: { include: { loadedBy: { select: { name: true } } } },
        reads: { orderBy: { loadedAt: "desc" }, select: { id: true, readAt: true, stage: true, loadedAt: true, loadedBy: { select: { name: true } } } },
      },
    });
    if (!c) throw new UserError("That company no longer exists. Reload the page.");
    // The thesis itself stays with the PE team (SPEC §3.2): a Research login sees the read without the principles' text.
    const rows = (await accessFor(me)).thesis ? await currentThesis() : [];
    return {
      active: c.activeRead ? await view(c.activeRead) : null,
      earlier: c.reads
        .filter((r) => r.id !== c.activeRead?.id)
        .map((r) => ({ id: r.id, readAt: r.readAt.toISOString().slice(0, 10), stage: isViewStage(r.stage) ? r.stage : null, loadedBy: r.loadedBy.name, loadedAt: r.loadedAt.toISOString() })),
      principles: Object.fromEntries(rows.flatMap((r) => (r.kind === "PRINCIPLE" ? [[r.code, r.data.text]] : []))),
    };
  });
}

/** An earlier read, shown read-only. */
export async function getEarlierRead(companyId: string, readId: string) {
  return runRead<ReadView>(async () => {
    const cid = id.parse(companyId);
    await requireCompany(cid);
    const r = await db.analystRead.findFirst({ where: { id: id.parse(readId), companyId: cid }, include: { loadedBy: { select: { name: true } } } });
    if (!r) throw new UserError("That read no longer exists.");
    return view(r);
  });
}

/** Marks the sweet spot as checked, with a note (SPEC §17.8, H01). Kept on the read and carried to later reads. */
export async function checkSweetSpot(companyId: string, note: string) {
  return run<CompanyRow>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const n = z.string().trim().min(MIN_REASON, `Say how it was checked, in at least ${MIN_REASON} characters.`).max(1000).safeParse(note);
    if (!n.success) throw new UserError(n.error.issues[0]?.message ?? "That value is not valid.");
    return db.$transaction(async (tx) => {
      const c = await tx.company.findUniqueOrThrow({ where: { id: cid }, select: { activeRead: { select: { id: true, body: true } } } });
      const r = c.activeRead;
      const body = r ? storedAnyZ.parse(r.body) : null;
      if (!r || !body || body.schema === 3 || body.schema === 4 || !body.highlights.some((h) => h.code === "H01")) throw new UserError("This company has no small qualified vendor highlight to check.");
      const next: StoredAny = { ...body, sweetCheck: { note: n.data, by: me.name, at: new Date().toISOString() } };
      await tx.analystRead.update({ where: { id: r.id }, data: { body: next as unknown as Prisma.InputJsonValue } });
      await audit(tx, cid, me.id, [{ note: `Small qualified vendor marked as checked. ${n.data}` }]);
      return getRow(cid, tx);
    });
  });
}
