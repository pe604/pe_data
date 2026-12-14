import "server-only";
import type { Tx } from "@/lib/db";
import { db } from "@/lib/db";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import { todayISO } from "@/lib/domain/dates";
import { headlineLines } from "@/lib/domain/headline";
import { fillFromStandard } from "@/lib/domain/resultFills";
import { buildScreenerPnl } from "@/lib/domain/screenerPnl";
import { periodsFor } from "@/lib/domain/statements";
import { recipeFor } from "@/lib/domain/plRecipes";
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
/**
 * The consolidated lines, with quarters a standard line has no figure for taken from the Numbers page's standard P&L
 * (the same build the page and the connector use: recipe, basis, layout), where that row is the line's own figure in
 * every quarter both have (resultFills.ts, 2026-12-14).
 */
function withStandardFills(cid: string, d: Awaited<ReturnType<typeof loadStatements>>) {
  const main = d.lines.filter((l) => l.entity === "");
  const periods = periodsFor("Q", main, todayISO().slice(0, 7)).slice(-12);
  if (!periods.length) return main;
  const t = buildScreenerPnl({
    lines: main,
    spec: d.pnlSpec,
    headline: headlineLines(main, d.pnlSpec, ""),
    periods,
    issues: new Set(d.issueKeys),
    recipe: recipeFor(cid),
    derivedTips: d.derived,
    segments: d.plan ? d.plan.plan.segments : [],
    layout: d.plan ? (d.plan.plan.pnl ?? []) : [],
    links: d.links,
    allLines: d.lines,
    basis: d.basis,
    oneSource: d.oneSource,
  });
  return fillFromStandard(main, periods, t.rows);
}

export async function makerData(cid: string, name: string, base: string) {
  const d = await loadStatements(cid, name);
  const lines = withStandardFills(cid, d);
  const h = headlineLines(d.lines, d.pnlSpec, "");
  // The group's recipe part (plRecipes.ts), as the Numbers page reads it: months and quarters before the second
  // entity's files are the first entity's.
  const part = recipeFor(cid)?.part;
  const built = defaultFormat({
    part: part ? { until: part.until, suffix: part.suffix } : null,
    company: name,
    lines,
    links: d.links,
    plan: d.plan?.plan ?? null,
    pnlSpec: d.pnlSpec,
    base,
    revenueId: h.revenue?.id,
    ebitdaId: h.ebitda?.id,
  });
  return { lines, links: d.links, issueKeys: d.issueKeys, basis: d.basis, built };
}
