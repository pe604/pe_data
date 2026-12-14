"use server";

// Result maker (SPEC §15.24): the company default (versioned), this quarter's own format, reset and restore, lock.
// Every write: requireRole() (Editors and Admins), zod on the input, refused while the format is locked, and an
// AuditLog row in the same transaction. Never logs figures or formats.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import type { BasisSetting } from "@/lib/domain/basis";
import type { LinkItem } from "@/lib/domain/lineLinks";
import { parseQuarter } from "@/lib/domain/resultCalc";
import { carryForward, defaultDiff, diffSummary, isQuarterOnlyLabel } from "@/lib/domain/resultDefaults";
import { parseFormat, resultFormatV2Z, type MixDef, type ResultFormatV2, type ResultFormatV2Input } from "@/lib/domain/resultFormat";
import type { StatementLine } from "@/lib/domain/statements";
import { requireCompany } from "@/lib/server/access";
import { run, runRead, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { addVersion, defaultVersions, isLocked, makerData, refuseIfLocked, type DefaultVersion } from "@/lib/server/resultDefaults";
import { investedCompany } from "@/lib/server/results";
import { refreshReviews } from "@/lib/wacloud/flow";

const id = z.string().min(1).max(40);
const quarter = z.string().refine((q) => parseQuarter(q) !== null, "Invalid quarter");

export interface MakerSetup {
  company: string;
  /** The business words on the period line (Company.subSector) */
  business: string | null;
  base: string;
  lines: StatementLine[];
  links: LinkItem[];
  issueKeys: string[];
  /** The company's basis per column (SPEC §15.20), so a change across two bases says it is not like for like */
  basis: BasisSetting | null;
  /** Built from the business map (SPEC §15.24 order: plan, P&L spec, recommended) */
  map: ResultFormatV2;
  mapSource: "plan" | "mis" | "recommended";
  /** Every split offered as a mix chip, drawn or not (SPEC §15.24: a chip that can't draw says why) */
  mixOptions: MixDef[];
  /** Versions, newest first (no format bodies except the live one's, in live) */
  versions: Omit<DefaultVersion, "format">[];
  live: DefaultVersion | null;
  /** This quarter's own saved format, if any */
  quarter: ResultFormatV2 | null;
  quarterAt: string | null;
  locked: boolean;
  /** Result-note files already saved, by quarter */
  notes: Record<string, string[]>;
  /** Fingerprint of the result last saved as this quarter's note (figures and format), so a download saves it once */
  noteSig: string | null;
  reads: { reading: number; toReview: number };
  /** The latest result for this quarter made from a WhatsApp MIS (SPEC §15.25), if any */
  review: {
    id: string;
    status: "WAITING" | "AUTO_PENDING" | "APPROVED" | "SENT" | "HELD";
    revised: boolean;
    sender: string;
    approvedBy: string | null;
    approvedAt: string | null;
    sendAt: string | null;
    sentAt: string | null;
  } | null;
}

/** Re-sends a waiting WhatsApp review after a desk change; never holds up the action, never throws into it. */
const redraw = (cid: string, period?: string) => void refreshReviews(cid, period).catch((e) => console.error("[wa-cloud] redraw failed", cid, (e as Error)?.name));

async function setupOf(cid: string, base: string): Promise<MakerSetup> {
  const c = await investedCompany(cid);
  const recent = new Date(Date.now() - 14 * 86_400_000);
  const [data, company, versions, q, locked, files, reading, toReview, review, sig] = await Promise.all([
    makerData(cid, c.name, base),
    db.company.findUnique({ where: { id: cid }, select: { subSector: true } }),
    defaultVersions(cid),
    db.resultQuarterFormat.findUnique({ where: { companyId_period: { companyId: cid, period: base } }, select: { format: true, updatedAt: true } }),
    isLocked(cid),
    db.file.findMany({ where: { companyId: cid, kind: "RESULT_NOTE", quarter: { not: null } }, select: { quarter: true, originalName: true } }),
    db.misReadJob.count({ where: { companyId: cid, status: { in: ["QUEUED", "RUNNING"] }, createdAt: { gt: recent } } }),
    db.misReadJob.count({ where: { companyId: cid, status: "DONE", createdAt: { gt: recent } } }),
    db.waReview.findFirst({
      where: { companyId: cid, period: base },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, revised: true, approvedAt: true, sendAt: true, sentAt: true, sender: { select: { name: true } }, approvedBy: { select: { name: true } } },
    }),
    db.appSetting.findUnique({ where: { key: noteSigKey(cid, base) }, select: { value: true } }),
  ]);
  const notes: Record<string, string[]> = {};
  for (const f of files) if (f.quarter) (notes[f.quarter] ??= []).push(f.originalName);
  return {
    company: c.name,
    business: company?.subSector ?? null,
    base,
    lines: data.lines,
    links: data.links,
    issueKeys: data.issueKeys,
    basis: data.basis,
    map: data.built.format,
    mapSource: data.built.source,
    mixOptions: data.built.mixOptions,
    versions: versions.map((v) => ({ id: v.id, version: v.version, summary: v.summary, setBy: v.setBy, setAt: v.setAt, isLive: v.isLive })),
    live: versions.find((v) => v.isLive) ?? null,
    quarter: q ? parseFormat(q.format) : null,
    quarterAt: q?.updatedAt.toISOString() ?? null,
    locked,
    notes,
    noteSig: sig?.value ?? null,
    reads: { reading, toReview },
    review: review
      ? {
          id: review.id,
          status: review.status as NonNullable<MakerSetup["review"]>["status"],
          revised: review.revised,
          sender: review.sender.name,
          approvedBy: review.approvedBy?.name ?? (review.approvedAt ? "auto-send" : null),
          approvedAt: review.approvedAt?.toISOString() ?? null,
          sendAt: review.sendAt?.toISOString() ?? null,
          sentAt: review.sentAt?.toISOString() ?? null,
        }
      : null,
  };
}

const noteSigKey = (cid: string, base: string) => `result.note:${cid}:${base}`;

/**
 * A result was made (downloaded) and saved as the quarter's note: keep its fingerprint so the same result is not
 * saved twice. The files themselves go through /api/files (audited there).
 */
export async function markNoteSaved(companyId: string, base: string, sig: string) {
  return run<null>(async () => {
    await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const s = z.string().regex(/^[0-9a-f]{64}$/).parse(sig);
    await requireCompany(cid);
    await db.appSetting.upsert({ where: { key: noteSigKey(cid, q) }, create: { key: noteSigKey(cid, q), value: s }, update: { value: s } });
    return null;
  });
}

/** The maker's data for a company and quarter. */
export async function getMaker(companyId: string, base: string) {
  return runRead<MakerSetup>(async () => {
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    await requireCompany(cid);
    return setupOf(cid, q);
  });
}

/** "Save for this quarter": the format stays with this quarter's result only. */
export async function saveForQuarter(companyId: string, base: string, format: ResultFormatV2Input) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const f = resultFormatV2Z.parse(format);
    await investedCompany(cid);
    await db.$transaction(async (tx) => {
      await refuseIfLocked(tx, cid);
      await tx.resultQuarterFormat.upsert({
        where: { companyId_period: { companyId: cid, period: q } },
        create: { companyId: cid, period: q, format: f, updatedById: me.id },
        update: { format: f, updatedById: me.id },
      });
      await audit(tx, cid, me.id, [{ note: `Saved the result format for ${q}` }]);
    });
    redraw(cid, q);
    return setupOf(cid, q);
  });
}

/**
 * "Set as default for <company>": a new live version, from the next result on and for this quarter. The quarter keeps
 * its own format only for what can't carry over (an edited headline, quarter-only words).
 */
export async function setDefault(companyId: string, base: string, format: ResultFormatV2Input) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const f = resultFormatV2Z.parse(format);
    const c = await investedCompany(cid);
    const map = (await makerData(cid, c.name, q)).built.format;
    await db.$transaction(async (tx) => {
      await refuseIfLocked(tx, cid);
      const live = (await defaultVersions(cid, tx)).find((v) => v.isLive);
      const next = carryForward(f);
      const words = defaultDiff(carryForward(live?.format ?? map), next);
      if (live && !words.length) throw new UserError("That is already the default.");
      const version = await addVersion(tx, cid, next, diffSummary(words, "Set from the business map"), me.id);
      const quarterOnly = !!f.headline || !!f.essence || Object.keys(f.labels).some(isQuarterOnlyLabel);
      if (quarterOnly)
        await tx.resultQuarterFormat.upsert({
          where: { companyId_period: { companyId: cid, period: q } },
          create: { companyId: cid, period: q, format: f, updatedById: me.id },
          update: { format: f, updatedById: me.id },
        });
      else await tx.resultQuarterFormat.deleteMany({ where: { companyId: cid, period: q } });
      await audit(tx, cid, me.id, [{ note: `Set the default result format (version ${version})` }]);
    });
    redraw(cid);
    return setupOf(cid, q);
  });
}

/** "Reset to default": drops this quarter's own format; the quarter starts from the live default again. */
export async function resetToDefault(companyId: string, base: string) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    await investedCompany(cid);
    await db.$transaction(async (tx) => {
      await refuseIfLocked(tx, cid);
      const n = await tx.resultQuarterFormat.deleteMany({ where: { companyId: cid, period: q } });
      if (n.count) await audit(tx, cid, me.id, [{ note: `Reset ${q}'s result format to the default` }]);
    });
    redraw(cid, q);
    return setupOf(cid, q);
  });
}

/** "Reset to business map": the built format becomes a new live version (so it can be undone by a restore). */
export async function resetToMap(companyId: string, base: string) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const c = await investedCompany(cid);
    const map = carryForward((await makerData(cid, c.name, q)).built.format);
    await db.$transaction(async (tx) => {
      await refuseIfLocked(tx, cid);
      const live = (await defaultVersions(cid, tx)).find((v) => v.isLive);
      if (!live) throw new UserError("This company already uses the format built from its business map.");
      const words = defaultDiff(carryForward(live.format), map);
      const version = await addVersion(tx, cid, map, `Reset to business map${words.length ? `: ${words.join("; ")}` : ""}`, me.id);
      await tx.resultQuarterFormat.deleteMany({ where: { companyId: cid, period: q } });
      await audit(tx, cid, me.id, [{ note: `Reset the default result format to the business map (version ${version})` }]);
    });
    redraw(cid);
    return setupOf(cid, q);
  });
}

/** "Earlier defaults": every version with its format, to preview. */
export async function listVersions(companyId: string) {
  return runRead<DefaultVersion[]>(async () => {
    const cid = id.parse(companyId);
    await requireCompany(cid);
    await investedCompany(cid);
    return defaultVersions(cid);
  });
}

/** "Restore": an earlier version becomes the live one again (no new version). */
export async function restoreVersion(companyId: string, base: string, versionId: string) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const vid = id.parse(versionId);
    await investedCompany(cid);
    await db.$transaction(async (tx) => {
      await refuseIfLocked(tx, cid);
      if (vid === "legacy") throw new UserError("That version is already the live one.");
      const v = await tx.resultFormatDefault.findFirst({ where: { id: vid, companyId: cid }, select: { id: true, version: true, isLive: true } });
      if (!v) throw new UserError("That version no longer exists. Reload the page.");
      if (v.isLive) throw new UserError("That version is already the live one.");
      await tx.resultFormatDefault.updateMany({ where: { companyId: cid, isLive: true }, data: { isLive: false } });
      await tx.resultFormatDefault.update({ where: { id: v.id }, data: { isLive: true } });
      await audit(tx, cid, me.id, [{ note: `Restored version ${v.version} of the default result format` }]);
    });
    redraw(cid);
    return setupOf(cid, q);
  });
}

/** Lock or unlock the company's result format (SPEC §15.12 Lock): while locked, nothing above can change it. */
export async function setMakerLock(companyId: string, base: string, locked: boolean) {
  return run<MakerSetup>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const q = quarter.parse(base);
    const lock = z.boolean().parse(locked);
    const c = await investedCompany(cid);
    const map = (await makerData(cid, c.name, q)).built.format;
    await db.$transaction(async (tx) => {
      const cur = await tx.resultFormat.findUnique({ where: { companyId: cid }, select: { locked: true } });
      if ((cur?.locked ?? false) === lock) return;
      if (cur) await tx.resultFormat.update({ where: { companyId: cid }, data: { locked: lock, updatedById: me.id } });
      else {
        // The lock lives on ResultFormat; a company with no saved format gets one holding its live default.
        const live = (await defaultVersions(cid, tx)).find((v) => v.isLive);
        await tx.resultFormat.create({ data: { companyId: cid, spec: live?.format ?? carryForward(map), locked: lock, updatedById: me.id } });
      }
      await audit(tx, cid, me.id, [{ note: lock ? "Locked the result format" : "Unlocked the result format" }]);
    });
    return setupOf(cid, q);
  });
}
