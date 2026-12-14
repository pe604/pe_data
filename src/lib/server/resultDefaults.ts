import "server-only";
import type { Tx } from "@/lib/db";
import { db } from "@/lib/db";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import { addsOntoConsolidated, withEntityTotals } from "@/lib/domain/entityTotals";
import { headlineLines } from "@/lib/domain/headline";
import { parseFormat, type ResultFormatV2 } from "@/lib/domain/resultFormat";
import { loadStatements } from "@/lib/numbers/statementsData";
import { UserError } from "@/lib/server/action";

// Company default result formats (SPEC §15.24): versions in ResultFormatDefault, the lock on ResultFormat.locked.
// A saved v1 ResultFormat with no versions yet is shown as version 1 (read in code, never rewritten); it is written as
// version 1 only when the first new version is set, so the numbering carries on from it. Never logs figures or formats.

export interface DefaultVersion {
  /** The row id; "legacy" for a saved v1 format shown as version 1 */
  id: string;
  version: number;
  summary: string;
  setBy: string;
  setAt: string;
  isLive: boolean;
  format: ResultFormatV2;
}

type Reader = Pick<Tx, "resultFormatDefault" | "resultFormat">;

/** Every version, newest first; a saved v1 format as version 1 when there are none yet. */
export async function defaultVersions(cid: string, r: Reader = db): Promise<DefaultVersion[]> {
  const rows = await r.resultFormatDefault.findMany({
    where: { companyId: cid },
    orderBy: { version: "desc" },
    select: { id: true, version: true, summary: true, setAt: true, isLive: true, format: true, setBy: { select: { name: true } } },
  });
  const out: DefaultVersion[] = [];
  for (const v of rows) {
    const f = parseFormat(v.format);
    if (f) out.push({ id: v.id, version: v.version, summary: v.summary, setBy: v.setBy.name, setAt: v.setAt.toISOString(), isLive: v.isLive, format: f });
  }
  if (rows.length) return out;
  const legacy = await legacyFormat(cid, r);
  return legacy ? [legacy] : [];
}

async function legacyFormat(cid: string, r: Reader): Promise<DefaultVersion | null> {
  const saved = await r.resultFormat.findUnique({ where: { companyId: cid }, select: { spec: true, updatedAt: true, updatedBy: { select: { name: true } } } });
  const f = saved ? parseFormat(saved.spec) : null;
  if (!saved || !f) return null;
  const v2 = (saved.spec as { version?: unknown } | null)?.version === 2;
  return { id: "legacy", version: 1, summary: v2 ? "Built from the business map" : "Saved format from before results v2", setBy: saved.updatedBy.name, setAt: saved.updatedAt.toISOString(), isLive: true, format: f };
}

export async function isLocked(cid: string, r: Reader = db): Promise<boolean> {
  return (await r.resultFormat.findUnique({ where: { companyId: cid }, select: { locked: true } }))?.locked ?? false;
}

export async function refuseIfLocked(tx: Tx, cid: string) {
  if (await isLocked(cid, tx)) throw new UserError("The format is locked. Unlock it to make changes.");
}

/**
 * Writes a new live version (and, the first time, the saved v1 format as version 1 so it can still be restored).
 * Returns the new version number.
 */
export async function addVersion(tx: Tx, cid: string, format: ResultFormatV2, summary: string, setById: string): Promise<number> {
  const count = await tx.resultFormatDefault.count({ where: { companyId: cid } });
  if (count === 0) {
    const legacy = await legacyFormat(cid, tx);
    const saved = legacy ? await tx.resultFormat.findUnique({ where: { companyId: cid }, select: { updatedById: true, updatedAt: true } }) : null;
    if (legacy && saved)
      await tx.resultFormatDefault.create({
        data: { companyId: cid, version: 1, format: legacy.format, summary: legacy.summary, setById: saved.updatedById, setAt: saved.updatedAt, isLive: false },
      });
  }
  const last = await tx.resultFormatDefault.findFirst({ where: { companyId: cid }, orderBy: { version: "desc" }, select: { version: true } });
  const version = (last?.version ?? 0) + 1;
  await tx.resultFormatDefault.updateMany({ where: { companyId: cid, isLive: true }, data: { isLive: false } });
  await tx.resultFormatDefault.create({ data: { companyId: cid, version, format, summary: summary.slice(0, 500), setById, isLive: true } });
  return version;
}

/** The maker's figures, and the format built from the business map (no AI call). */
export async function makerData(cid: string, name: string, base: string) {
  const d = await loadStatements(cid, name);
  // The consolidated lines; a standard row they lack is made from the entities (entityTotals.ts). The P&L rows: the
  // team's layout, unless it adds parts onto a consolidated line (a sum of entities), then the MIS's own (autoPnl), so
  // a group's result never counts an entity twice (SPEC §15.24, 2026-12-14).
  const lines = withEntityTotals(d.lines);
  const spec = d.pnlSpec && !addsOntoConsolidated(d.pnlSpec, lines) ? d.pnlSpec : d.autoSpec;
  const h = headlineLines(lines, spec, "");
  const built = defaultFormat({
    company: name,
    lines,
    links: d.links,
    plan: d.plan?.plan ?? null,
    pnlSpec: spec,
    base,
    revenueId: h.revenue?.id,
    ebitdaId: h.ebitda?.id,
  });
  return { lines, links: d.links, issueKeys: d.issueKeys, basis: d.basis, built };
}
