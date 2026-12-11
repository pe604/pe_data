import "server-only";
import { forCompany } from "@/lib/ai/costLog";
import { todayISO } from "@/lib/domain/dates";
import { endMonth, isActualPeriod } from "@/lib/domain/statements";
import { db, type Tx } from "@/lib/db";
import type { MisReadDraft } from "@/lib/ai/misRead";
import { proposeTargets } from "@/lib/ai/misMap";
import {
  cleanEntity,
  entityFromFileName,
  joinProblem,
  isRename,
  isYearToDate,
  mostlyAgree,
  needsPerson,
  oddFiles,
  pickReading,
  sameDetail,
  SOURCE_RANK,
  quietFlag,
  sameFigure,
  sameName,
  sameNameTwin,
  apartBy,
  SPLIT_AT,
  HELD_SOURCES,
  placeRow,
  sourceOfFile,
  stdByCode,
  STD_LINES,
  unconfirmedAudits,
  unitFactor,
  type LineRef,
  type ReadSource,
  type RowRef,
} from "@/lib/domain/figures";
import { blockFile, blockOf, columnSlip, cumulativeColumn, cumulativeRead, cumulativeWindows, earlierInYear, fromBlock, isProfitLine, misdatedFiles, notTaxAudit, shiftedColumns, tenSteps, tieChoice } from "@/lib/domain/figureChecks";
import { comparePeriods, lineKey, periodLabel, periodMonths, type LineKind } from "@/lib/domain/misHistory";
import { periodValue, quarterKey } from "@/lib/domain/resultCalc";
import { audit } from "@/lib/server/company";
import { blockLabel, blockLine, offTheirLine } from "@/lib/domain/excelBlocks";
import type { Prisma } from "@/generated/prisma/client";

// Saving a read file into a company's figures (SPEC §15.17): no review. Every reading is kept; the figure shown for a
// line and period is picked by rule; anything doubtful becomes a data issue for an analyst. Never log figures or labels.

export interface SaveSummary {
  figures: number;
  lines: number;
  newLines: number;
  issues: number;
}

type LineRow = Awaited<ReturnType<typeof loadLines>>[number];

async function loadLines(tx: Tx | typeof db, companyId: string) {
  return tx.misLine.findMany({ where: { companyId }, include: { values: { select: { period: true, value: true } } } });
}

const toRef = (l: LineRow): LineRef => ({
  id: l.id,
  entity: l.entity,
  section: l.section,
  label: l.label,
  aliases: l.aliases,
  std: l.std,
  unit: l.unit as LineRef["unit"],
  kind: l.kind as LineRef["kind"],
  values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])),
});

/**
 * Issues a person opened or reopened by hand (SPEC §15.17, 2026-12-11) have keys starting with this. No automatic rule
 * resolves them: every resolver below skips them (`notManual`), so only a person's fix or dismissal closes one.
 */
export const MANUAL_ISSUE_PREFIX = "MANUAL:";
/** Prisma filter for the resolvers: leave manually set issues alone */
export const notManual = { NOT: { key: { startsWith: MANUAL_ISSUE_PREFIX } } } as const;

export async function upsertIssue(tx: Tx, companyId: string, key: string, data: { kind: string; lineId?: string | null; period?: string | null; detail: object }) {
  const existing = await tx.misIssue.findUnique({ where: { companyId_key: { companyId, key } }, select: { status: true, detail: true } });
  // A dismissed issue stays dismissed unless what it is about changed; an open or resolved one is refreshed.
  if (existing?.status === "DISMISSED" && sameDetail(existing.detail, data.detail)) return;
  await tx.misIssue.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, kind: data.kind, lineId: data.lineId ?? null, period: data.period ?? null, detail: data.detail as Prisma.InputJsonValue },
    update: { detail: data.detail as Prisma.InputJsonValue, status: "OPEN", note: null, resolvedAt: null, resolvedById: null },
  });
}

/** Over this (₹1 lakh Cr) a figure is no portfolio company's: a stated unit that gives it is wrong. */
const MAX_PLAUSIBLE_CR = 100_000;

/** How many other files gave the figures a line shows, in these periods (the same figure, within rounding). */
async function agreeingFiles(tx: Tx, lineId: string, shown: Record<string, number>, periods: string[], exceptFileId: string): Promise<number> {
  if (!periods.length) return 0;
  const rs = await tx.misReading.findMany({ where: { lineId, period: { in: periods }, fileId: { not: exceptFileId } }, select: { fileId: true, period: true, value: true } });
  return new Set(rs.filter((r) => shown[r.period] !== undefined && sameFigure(Number(r.value), shown[r.period] ?? 0, "INR_CR")).map((r) => r.fileId)).size;
}

/**
 * Recomputes the figure shown for one line and period from its readings (SPEC §15.17): a figure typed or pasted by
 * hand, or one an analyst picked, stays; otherwise statements, then result notes, then the latest MIS. Raises or
 * clears the conflict issue. Returns whether an issue is open.
 */
export async function settle(tx: Tx, companyId: string, lineId: string, period: string, userId: string): Promise<boolean> {
  return (await settleMany(tx, companyId, [{ lineId, period }], userId)) > 0;
}

/**
 * Merges a line into another (a possible duplicate, by a person or by the rules): its readings and names move there,
 * figures typed or pasted move unless the line kept has its own, and it is removed. The issue is kept as a record.
 */
export async function mergeLineInto(
  tx: Tx,
  companyId: string,
  from: { id: string; label: string; aliases: string[] },
  into: { id: string; label: string; aliases: string[] },
  issueId: string | null,
  userId: string,
) {
  const readings = await tx.misReading.findMany({ where: { lineId: from.id } });
  const there = new Set((await tx.misReading.findMany({ where: { lineId: into.id }, select: { period: true, fileId: true } })).map((r) => `${r.period}|${r.fileId}`));
  const moved = readings.filter((r) => !there.has(`${r.period}|${r.fileId}`));
  if (moved.length)
    await tx.misReading.createMany({ data: moved.map((r) => ({ lineId: into.id, period: r.period, value: r.value, source: r.source, fileId: r.fileId, rowLabel: r.rowLabel })) });
  // Figures typed or pasted into the old line move too, unless the line kept has its own for that period.
  const own = await tx.misValue.findMany({ where: { lineId: from.id, source: { in: ["MANUAL", "IMPORT"] } } });
  for (const v of own) {
    const taken = await tx.misValue.findUnique({ where: { lineId_period: { lineId: into.id, period: v.period } } });
    if (!taken || (taken.source !== "MANUAL" && taken.source !== "IMPORT")) {
      await tx.misValue.upsert({
        where: { lineId_period: { lineId: into.id, period: v.period } },
        create: { lineId: into.id, period: v.period, value: v.value, source: v.source, updatedById: userId },
        update: { value: v.value, source: v.source, sourceFileId: null, updatedById: userId },
      });
    }
  }
  const aliases = [...new Set([...into.aliases, from.label, ...from.aliases])].filter((a) => lineKey(a) !== lineKey(into.label)).slice(-20);
  await tx.misLine.update({ where: { id: into.id }, data: { aliases } });
  if (issueId) await tx.misIssue.update({ where: { id: issueId }, data: { status: "RESOLVED", lineId: into.id, resolvedById: userId, resolvedAt: new Date() } });
  // Business map links move to the line kept (SPEC §15.18); one that would link the line to itself, or that its
  // equation already has, is dropped.
  const links = await tx.lineLink.findMany({ where: { OR: [{ parentId: from.id }, { childId: from.id }] } });
  for (const l of links) {
    const parentId = l.parentId === from.id ? into.id : l.parentId;
    const childId = l.childId === from.id ? into.id : l.childId;
    const taken = childId !== l.childId && (await tx.lineLink.findUnique({ where: { groupId_childId: { groupId: l.groupId, childId } }, select: { id: true } }));
    if (parentId === childId || taken) await tx.lineLink.delete({ where: { id: l.id } });
    else await tx.lineLink.update({ where: { id: l.id }, data: { parentId, childId } });
  }
  await tx.misLine.delete({ where: { id: from.id } }); // its values, readings, issues and remaining links go with it
  await settleMany(tx, companyId, [...new Set(readings.map((r) => r.period))].map((period) => ({ lineId: into.id, period })), userId);
}

/**
 * Joins what is clearly one line kept as two (SPEC §15.17, issue rules 2026-12-01), so a figure doesn't stop in one
 * line and start again in another: a possible duplicate the model proposed whose shared figures mostly agree (or has
 * the same name once a money tag is set aside), and a line renamed between files (isRename). The line kept is the one
 * with a standard line, else the newer name. Returns how many lines were merged. No AI.
 */
export async function tidyLines(companyId: string, userId: string): Promise<number> {
  let merged = 0;
  const load = () => db.misLine.findMany({ where: { companyId }, include: { values: { select: { period: true, value: true } } } });
  type L = Awaited<ReturnType<typeof load>>[number];
  const vals = (l: L) => Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)]));
  // 1. The model's possible duplicates.
  const maybes = await db.misIssue.findMany({ where: { companyId, kind: "MAYBE_SAME", status: "OPEN" }, select: { id: true, lineId: true, detail: true } });
  for (const m of maybes) {
    const d = (m.detail ?? {}) as { candidateId?: string };
    const lines = await db.misLine.findMany({ where: { companyId, id: { in: [m.lineId ?? "", d.candidateId ?? ""] } }, include: { values: { select: { period: true, value: true } } } });
    const from = lines.find((l) => l.id === m.lineId);
    const into = lines.find((l) => l.id === d.candidateId);
    if (!from || !into || from.entity !== into.entity || from.unit !== into.unit || from.kind !== into.kind) continue;
    if (from.std && into.std && from.std !== into.std) continue;
    if (!sameName(from.label, into.label) && !mostlyAgree(vals(from), vals(into), from.unit)) continue;
    const [keep, drop] = from.std && !into.std ? [from, into] : [into, from];
    await db.$transaction((tx) => mergeLineInto(tx, companyId, drop, keep, m.id, userId), { timeout: 120_000 });
    merged++;
  }
  // Lines one file gives other figures for the same period are two measures, never one kept twice or renamed.
  const measuresApart = async () => {
    const at = new Map<string, { lineId: string; value: number }[]>();
    for (const r of await db.misReading.findMany({ where: { line: { companyId } }, select: { lineId: true, period: true, value: true, fileId: true } })) {
      const k = `${r.fileId}|${r.period}`;
      at.set(k, [...(at.get(k) ?? []), { lineId: r.lineId, value: Number(r.value) }]);
    }
    const apart = new Set<string>();
    for (const xs of at.values())
      for (let i = 0; i < xs.length; i++)
        for (let j = i + 1; j < xs.length; j++) {
          const a = xs[i];
          const b = xs[j];
          if (a && b && a.lineId !== b.lineId && !sameFigure(a.value, b.value, "NUM")) apart.add(`${a.lineId}|${b.lineId}`).add(`${b.lineId}|${a.lineId}`);
        }
    return (a: { id: string }, b: { id: string }) => !apart.has(`${a.id}|${b.id}`);
  };
  // 2. Lines renamed between files.
  let may = await measuresApart();
  for (let round = 0; round < 60; round++) {
    const lines = (await load()).filter((l) => l.values.length);
    let pair: [L, L] | null = null;
    outer: for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i] as L;
        const b = lines[j] as L;
        if (may(a, b) && isRename({ ...a, values: vals(a) }, { ...b, values: vals(b) })) {
          pair = [a, b];
          break outer;
        }
      }
    }
    if (!pair) break;
    const [a, b] = pair;
    const latest = (l: L) => l.values.reduce((m, v) => (v.period > m ? v.period : m), "");
    const keepA = a.std && !b.std ? true : b.std && !a.std ? false : latest(a) >= latest(b);
    const [keep, drop] = keepA ? [a, b] : [b, a];
    await db.$transaction((tx) => mergeLineInto(tx, companyId, drop, keep, null, userId), { timeout: 120_000 });
    await audit(db, companyId, userId, [{ note: `Lines joined by the rules: "${drop.label}" is "${keep.label}" renamed` }]);
    merged++;
  }
  // 3. The same name kept twice (2026-12-02): same entity, unit and kind, and figures that agree wherever both have
  // one (or never overlap). smallcase's People, Technology & Infra and Rent & Admin had been split by a restatement.
  // Lines whose figures are far apart (CASE People ≈26 vs AMC People ≈4) are different measures and stay apart.
  may = await measuresApart();
  for (let round = 0; round < 60; round++) {
    const lines = (await load()).filter((l) => l.values.length);
    const pair = sameNameTwin(
      lines.map((l) => ({ ...l, values: vals(l) })),
      may,
    );
    if (!pair) break;
    const [a, b] = pair.map((x) => lines.find((l) => l.id === x.id) as L);
    const latest = (l: L) => l.values.reduce((m, v) => (v.period > m ? v.period : m), "");
    const keepA = a.std && !b.std ? true : b.std && !a.std ? false : latest(a) >= latest(b);
    const [keep, drop] = keepA ? [a, b] : [b, a];
    await db.$transaction((tx) => mergeLineInto(tx, companyId, drop, keep, null, userId), { timeout: 120_000 });
    await audit(db, companyId, userId, [{ note: `Lines joined by the rules: "${drop.label}" kept twice` }]);
    merged++;
  }
  return merged;
}

/**
 * settle() for many line-periods at once, with a few bulk queries instead of several per figure (a 300-figure MIS
 * made thousands of round trips to the database). Same rule. Returns how many conflicts are open.
 */
export async function settleMany(tx: Tx, companyId: string, pairs: { lineId: string; period: string }[], userId: string): Promise<number> {
  const want = new Map(pairs.map((p) => [`${p.lineId}|${p.period}`, p]));
  if (!want.size) return 0;
  // A statement block is settled as a whole for a period (review of 2026-12-04, B1): its other lines join the pairs.
  const blockCodes = STD_LINES.filter((s) => blockOf(s.code)).map((s) => s.code);
  const blockLines = await tx.misLine.findMany({ where: { companyId, std: { in: blockCodes } }, select: { id: true, std: true, entity: true, label: true } });
  const blockLineOf = new Map(blockLines.map((l) => [l.id, l]));
  const blockPeriods = [...new Set([...want.values()].filter((p) => blockLineOf.has(p.lineId)).map((p) => p.period))];
  if (blockPeriods.length)
    for (const r of await tx.misReading.findMany({ where: { lineId: { in: [...blockLineOf.keys()] }, period: { in: blockPeriods } }, select: { lineId: true, period: true }, distinct: ["lineId", "period"] }))
      if (!want.has(`${r.lineId}|${r.period}`)) want.set(`${r.lineId}|${r.period}`, { lineId: r.lineId, period: r.period });
  // The figures written. The checks that leave a file out of a period (year to date, odd one out, half year read as a
  // quarter, misdated column) judge the file on every line it gives for that period, so settling two figures gives
  // what settling the whole period gives (2026-12-09: Kimbal's Sep 2025 v2 MIS, a half year read as Q2 FY26, was
  // caught on 6 lines when the period was settled and missed on 2 when only Total income and expenses were).
  const settle = new Set(want.keys());
  const settlePeriods = [...new Set([...want.values()].map((p) => p.period))];
  for (const r of await tx.misReading.findMany({ where: { line: { companyId }, period: { in: settlePeriods } }, select: { lineId: true, period: true }, distinct: ["lineId", "period"] }))
    if (!want.has(`${r.lineId}|${r.period}`)) want.set(`${r.lineId}|${r.period}`, { lineId: r.lineId, period: r.period });
  const lineIds = [...new Set([...want.values()].map((p) => p.lineId))];
  const periods = [...new Set([...want.values()].map((p) => p.period))];
  const readings = await tx.misReading.findMany({
    where: { lineId: { in: lineIds }, period: { in: periods } },
    include: { file: { select: { originalName: true, uploadedAt: true } } },
  });
  const values = await tx.misValue.findMany({ where: { lineId: { in: lineIds }, period: { in: periods } } });
  const unitOf = new Map((await tx.misLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, unit: true } })).map((l) => [l.id, l.unit]));
  const keyOf = (k: string) => `CONFLICT:${k.replace("|", ":")}`;
  const issues = await tx.misIssue.findMany({ where: { companyId, key: { in: [...want.keys()].map(keyOf) } }, select: { key: true, status: true, detail: true } });
  const readingsAt = new Map<string, typeof readings>();
  for (const r of readings) {
    const k = `${r.lineId}|${r.period}`;
    if (want.has(k)) readingsAt.set(k, [...(readingsAt.get(k) ?? []), r]);
  }
  const valueAt = new Map(values.map((v) => [`${v.lineId}|${v.period}`, v]));
  const issueAt = new Map(issues.map((i) => [i.key, i]));

  // Each file's last month with figures: among files of one kind, the one that runs latest wins (pickReading).
  const fileIds = [...new Set(readings.map((r) => r.fileId))];
  const asOf = new Map<string, string>();
  if (fileIds.length)
    for (const r of await tx.misReading.findMany({ where: { fileId: { in: fileIds } }, select: { fileId: true, period: true }, distinct: ["fileId", "period"] })) {
      const m = endMonth(r.period);
      if (m && m > (asOf.get(r.fileId) ?? "")) asOf.set(r.fileId, m);
    }
  // Year-to-date figures read as a quarter (Q2–Q4 only): for the few suspects, the line's other figures decide.
  const kindOf = new Map((await tx.misLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, kind: true } })).map((l) => [l.id, l.kind]));
  // A file's quarter (half, year) column read at a power of ten off its own months (2026-12-04): the months of the same
  // file prove the factor, and the column's money readings are taken at it.
  const slipOf = new Map<string, number>(); // file|period → factor
  const multi = periods.filter((p) => periodMonths(p).length > 1);
  const flowIds = lineIds.filter((id) => unitOf.get(id) === "INR_CR" && kindOf.get(id) === "FLOW");
  if (multi.length && fileIds.length && flowIds.length) {
    const byFile = new Map<string, Map<string, Record<string, number>>>(); // file → line → period → value
    for (const r of await tx.misReading.findMany({
      where: { fileId: { in: fileIds }, lineId: { in: flowIds }, period: { in: [...new Set(multi.flatMap((p) => [p, ...periodMonths(p)]))] } },
      select: { fileId: true, lineId: true, period: true, value: true },
    })) {
      const lines = byFile.get(r.fileId) ?? new Map<string, Record<string, number>>();
      lines.set(r.lineId, { ...(lines.get(r.lineId) ?? {}), [r.period]: Number(r.value) });
      byFile.set(r.fileId, lines);
    }
    for (const [f, lines] of byFile)
      for (const p of multi) {
        const fac = columnSlip([...lines.values()], p);
        if (fac) slipOf.set(`${f}|${p}`, fac);
      }
  }
  // A statement audited by its name alone counts as audited only if its revenue, PAT and total assets match a file that
  // says it is audited (unconfirmedAudits, the team 2026-12-09).
  const unconfirmed = unconfirmedAudits(
    (await tx.misReading.findMany({
      where: { source: "STATEMENT", line: { companyId, std: { in: ["REV_OPS", "PAT", "TOTAL_ASSETS"] } } },
      select: { fileId: true, period: true, value: true, source: true, file: { select: { originalName: true } }, line: { select: { std: true, entity: true } } },
    })).map((r) => ({ fileId: r.fileId, fileName: r.file.originalName, source: r.source, key: `${r.line.entity}|${r.line.std}`, period: r.period, value: Number(r.value) })),
  );
  // A tax audit report (Form 3CD) is never a source (notTaxAudit).
  const toRs = (k: string) =>
    notTaxAudit((readingsAt.get(k) ?? []).map((r) => ({
      value: Number(r.value) * (unitOf.get(r.lineId) === "INR_CR" ? (slipOf.get(`${r.fileId}|${r.period}`) ?? 1) : 1),
      source: r.source as ReadSource,
      fileId: r.fileId,
      fileName: r.file.originalName,
      uploadedAt: r.file.uploadedAt.toISOString(),
      asOf: asOf.get(r.fileId),
      period: r.period,
      ...(unconfirmed.has(r.fileId) ? { unconfirmed: true } : {}),
    })));
  const suspect =(k: string, period: string) => {
    const q = /^FY(\d{2})-Q([2-4])$/.exec(period);
    if (!q) return null;
    const rs = toRs(k);
    const best = pickReading(rs);
    if (!best || best.source === "MIS") return null;
    const low = pickReading(rs.filter((r) => SOURCE_RANK[r.source] < SOURCE_RANK[best.source]));
    return low && low.value && Math.abs(best.value) >= Math.abs(low.value) * 1.5 ? { fy: Number(q[1]), n: Number(q[2]), low } : null;
  };
  const suspects = [...want].map(([k, p]) => ({ k, p, s: suspect(k, p.period) })).filter((x) => x.s);
  const ytdOut = new Map<string, Set<string>>(); // line|period → file ids left out
  if (suspects.length) {
    const sLines = [...new Set(suspects.map((x) => x.p.lineId))];
    const all = await tx.misValue.findMany({ where: { lineId: { in: sLines } }, select: { lineId: true, period: true, value: true } });
    const byLine = new Map<string, Map<string, number>>();
    for (const v of all) byLine.set(v.lineId, (byLine.get(v.lineId) ?? new Map()).set(v.period, Number(v.value)));
    for (const { k, p, s } of suspects) {
      if (!s) continue;
      const vals = byLine.get(p.lineId) ?? new Map<string, number>();
      const kind = (kindOf.get(p.lineId) ?? "FLOW") as LineKind;
      const earlier = Array.from({ length: s.n - 1 }, (_, j) => periodValue(kind, vals, quarterKey(s.fy, j + 1))?.value ?? null);
      const unit = unitOf.get(p.lineId) ?? "INR_CR";
      const out = toRs(k).filter((r) => SOURCE_RANK[r.source] > SOURCE_RANK[s.low.source] && isYearToDate(r.value, s.low.value, earlier, unit));
      if (out.length) ytdOut.set(k, new Set(out.map((r) => r.fileId)));
    }
    // A file that gave the year to date for one line did so for every line of that period (the same table).
    const ytdFiles = new Map<string, Set<string>>(); // period → file ids
    for (const [k, files] of ytdOut) {
      const period = k.split("|")[1] ?? "";
      ytdFiles.set(period, new Set([...(ytdFiles.get(period) ?? []), ...files]));
    }
    for (const [k, p] of want) {
      const files = ytdFiles.get(p.period);
      if (!files) continue;
      const hit = toRs(k).filter((r) => files.has(r.fileId));
      if (hit.length) ytdOut.set(k, new Set([...(ytdOut.get(k) ?? []), ...hit.map((r) => r.fileId)]));
    }
  }

  // A file that is the odd one out for a period (wrong period or column read) is left out of that period.
  const byPeriod = new Map<string, string[]>();
  for (const [k, p] of want) byPeriod.set(p.period, [...(byPeriod.get(p.period) ?? []), k]);
  for (const [, ks] of byPeriod) {
    if (ks.length < 3) continue;
    const lists = ks.map((k) => toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId)));
    // Only a result note can be the odd one out: an MIS restating earlier ones is the company's own correction and wins
    // by the rule (the older MISes agreeing with each other doesn't make it wrong), and a financial statement comes
    // first (2026-12-09: Kimbal's Q3 FY26 Ind AS statement was outvoted for Q2 FY26 by five monthly MISes repeating one
    // management figure). A statement column read for the wrong period is caught by the misdated checks below.
    const notMis = new Set(lists.flat().filter((r) => r.source === "RESULT").map((r) => r.fileId));
    const odd = new Set([...oddFiles(lists, (i) => unitOf.get(want.get(ks[i] ?? "")?.lineId ?? "") ?? "INR_CR")].filter((f) => notMis.has(f)));
    if (!odd.size) continue;
    ks.forEach((k, i) => {
      const list = lists[i] ?? [];
      const hit = list.filter((r) => odd.has(r.fileId)).map((r) => r.fileId);
      // Never leave a period with nothing to show.
      if (hit.length && hit.length < list.length) ytdOut.set(k, new Set([...(ytdOut.get(k) ?? []), ...hit]));
    });
  }
  // A half year or year to date read as a quarter or month, from any file (2026-12-04, the team: never shown as one):
  // the reading is another file's figure plus the year's earlier periods. That file did so for the whole period.
  const flowKeys = [...want].filter(([, p]) => kindOf.get(p.lineId) === "FLOW" && unitOf.get(p.lineId) === "INR_CR" && earlierInYear(p.period).length);
  const cumFiles = new Map<string, Set<string>>(); // period → file ids
  const twoFigures = flowKeys.filter(([k]) => new Set(toRs(k).map((r) => r.value)).size > 1);
  if (twoFigures.length) {
    const byLine = new Map<string, Map<string, number>>();
    for (const v of await tx.misValue.findMany({ where: { lineId: { in: [...new Set(twoFigures.map(([, p]) => p.lineId))] } }, select: { lineId: true, period: true, value: true } }))
      byLine.set(v.lineId, (byLine.get(v.lineId) ?? new Map<string, number>()).set(v.period, Number(v.value)));
    const count = new Map<string, { cum: number; agree: number }>(); // file|period
    for (const [k, p] of twoFigures) {
      const rs = toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId));
      const vals = byLine.get(p.lineId) ?? new Map<string, number>();
      const earlier = earlierInYear(p.period).map((q) => vals.get(q));
      for (const r of rs) {
        const others = rs.filter((o) => o.fileId !== r.fileId).map((o) => o.value);
        const c = count.get(`${r.fileId}|${p.period}`) ?? { cum: 0, agree: 0 };
        if (cumulativeRead(r.value, others, earlier, "INR_CR", cumulativeWindows(p.period))) c.cum++;
        else if (others.some((o) => sameFigure(o, r.value, "INR_CR"))) c.agree++;
        count.set(`${r.fileId}|${p.period}`, c);
      }
    }
    for (const [fp, c] of count) {
      if (!cumulativeColumn(c.cum, c.agree)) continue;
      const [f = "", period = ""] = fp.split("|");
      cumFiles.set(period, new Set([...(cumFiles.get(period) ?? []), f]));
    }
    for (const [k, p] of want) {
      const files = cumFiles.get(p.period);
      if (!files) continue;
      const list = toRs(k);
      const hit = list.filter((r) => files.has(r.fileId)).map((r) => r.fileId);
      // Never leave a figure with nothing to show.
      if (hit.length && hit.length < list.length) ytdOut.set(k, new Set([...(ytdOut.get(k) ?? []), ...hit]));
    }
  }

  // A file's column dated to the wrong period (any kind of file, MIS included): left out of that period, with an issue.
  const misdated: { fileId: string; period: string; lineId: string }[] = [];
  const moneyByPeriod = new Map<string, Map<string, { fileId: string; value: number }[]>>();
  for (const [k, p] of want)
    if (unitOf.get(p.lineId) === "INR_CR")
      moneyByPeriod.set(p.period, (moneyByPeriod.get(p.period) ?? new Map()).set(p.lineId, toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId))));
  for (const fp of shiftedColumns(moneyByPeriod)) {
    const [f = "", period = ""] = fp.split("|");
    const hit = (byPeriod.get(period) ?? []).filter((k) => toRs(k).some((r) => r.fileId === f) && toRs(k).some((r) => r.fileId !== f));
    for (const k of hit) ytdOut.set(k, new Set([...(ytdOut.get(k) ?? []), f]));
    if (hit.length) misdated.push({ fileId: f, period, lineId: want.get(hit[0] ?? "")?.lineId ?? "" });
  }
  for (const [period, ks] of byPeriod) {
    const money = ks.filter((k) => unitOf.get(want.get(k)?.lineId ?? "") === "INR_CR");
    const bad = misdatedFiles(money.map((k) => toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId))));
    for (const f of bad) {
      const hit = money.filter((k) => toRs(k).some((r) => r.fileId === f));
      for (const k of hit) ytdOut.set(k, new Set([...(ytdOut.get(k) ?? []), f]));
      misdated.push({ fileId: f, period, lineId: want.get(hit[0] ?? "")?.lineId ?? "" });
    }
  }

  // B1: one file per statement block and period (entity, block, period → the block's file).
  const groupOf = (k: string): string | null => {
    const p = want.get(k);
    const l = p ? blockLineOf.get(p.lineId) : undefined;
    const b = l ? blockOf(l.std) : null;
    return p && l && b ? `${l.entity}|${b}|${p.period}` : null;
  };
  const groups = new Map<string, string[]>();
  for (const k of want.keys()) {
    const g = groupOf(k);
    if (g) groups.set(g, [...(groups.get(g) ?? []), k]);
  }
  const blockFileOf = new Map<string, string | null>();
  const profitKey = (k: string) => {
    const l = blockLineOf.get(want.get(k)?.lineId ?? "");
    return !!l && isProfitLine(l.std, l.label);
  };
  for (const [g, ks] of groups) blockFileOf.set(g, blockFile(new Map(ks.map((k) => [k, toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId))])), profitKey).fileId);
  // B5: readings a power of ten apart are settled by the quarter's own P&L equations (the block's other figures), never
  // by other quarters (2026-12-04).
  const othersOf = new Map<string, Map<string, number>>(); // group → std code → the block's figure
  for (const [g, ks] of groups) {
    const m = new Map<string, number>();
    for (const k of ks) {
      const code = blockLineOf.get(want.get(k)?.lineId ?? "")?.std;
      const best = pickReading(fromBlock(toRs(k).filter((r) => !ytdOut.get(k)?.has(r.fileId)), blockFileOf.get(g) ?? null));
      if (code && best) m.set(code, best.value);
    }
    othersOf.set(g, m);
  }
  const pickedFile = new Map<string, string | null>(); // key → the file shown (null when held)

  const createValues: Prisma.MisValueCreateManyInput[] = [];
  const deleteValues: string[] = [];
  const createIssues: Prisma.MisIssueCreateManyInput[] = [];
  const resolve: string[] = [];
  let open = 0;
  for (const [k, { lineId, period }] of want) {
    if (!settle.has(k)) continue;
    const left = ytdOut.get(k);
    const rs = toRs(k).filter((r) => !left?.has(r.fileId));
    const current = valueAt.get(k);
    const held = current && (current.pinned || HELD_SOURCES.includes(current.source));
    const g = groupOf(k);
    const code = blockLineOf.get(lineId)?.std;
    const fit = g ? tieChoice(rs, code, new Map([...(othersOf.get(g) ?? [])].filter(([c]) => c !== code))) : null;
    const pool = fromBlock(fit ?? rs, g ? (blockFileOf.get(g) ?? null) : null);
    const best = pickReading(pool, { exact: unitOf.get(lineId) === "NUM" });    pickedFile.set(k, held ? null : (best?.fileId ?? null));
    if (!held) {
      if (best && !current) {
        createValues.push({ lineId, period, value: best.value, source: best.source, sourceFileId: best.fileId, updatedById: userId });
      } else if (best && current) {
        if (Number(current.value) !== best.value || current.source !== best.source || current.sourceFileId !== best.fileId) {
          await tx.misValue.update({ where: { id: current.id }, data: { value: best.value, source: best.source, sourceFileId: best.fileId, updatedById: userId } });
        }
      } else if (current) deleteValues.push(current.id);
    }
    const shown = held && current ? { value: Number(current.value), source: current.source, fileName: null as string | null } : best ? { value: best.value, source: best.source, fileName: best.fileName } : null;
    // Only disagreements a person must look at (SPEC §15.17 issue rules); restatements and rounding settle quietly.
    const unit = unitOf.get(lineId) ?? "INR_CR";
    const shownFile = held ? null : (best?.fileId ?? null);
    // A figure held by the business map's unit rule (SPEC §15.18) settled a power-of-ten disagreement: the other
    // reading stays in the history, not as a conflict.
    const scaled = (r: { value: number }) => !!(held && current?.pinned && shown && unitFactor(shown.value, r.value));
    const others = shown ? rs.filter((r) => r.fileId !== shownFile && !scaled(r) && needsPerson(shown, r, unit)) : [];
    const key = keyOf(k);
    const existing = issueAt.get(key);
    if (shown && others.length) {
      open++;
      const detail = { shown, others: others.map((o) => ({ value: o.value, source: o.source, fileName: o.fileName, fileId: o.fileId })) };
      const same = existing && sameDetail(existing.detail, detail);
      // As upsertIssue: a dismissed issue stays dismissed unless what it is about changed; an open one is refreshed.
      if (!existing) createIssues.push({ companyId, key, kind: "CONFLICT", lineId, period, detail: detail as Prisma.InputJsonValue });
      else if (!(existing.status === "DISMISSED" && same) && !(existing.status === "OPEN" && same)) {
        await tx.misIssue.update({
          where: { companyId_key: { companyId, key } },
          data: { detail: detail as Prisma.InputJsonValue, status: "OPEN", note: null, resolvedAt: null, resolvedById: null },
        });
      }
    } else if (existing?.status === "OPEN") resolve.push(key);
  }
  if (createValues.length) await tx.misValue.createMany({ data: createValues });
  if (deleteValues.length) await tx.misValue.deleteMany({ where: { id: { in: deleteValues } } });
  if (createIssues.length) await tx.misIssue.createMany({ data: createIssues });
  if (resolve.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: resolve }, status: "OPEN", ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  open += await blockIssues(tx, companyId, groups);
  open += await misdatedIssues(tx, companyId, periods, misdated, readings);
  open += await stepIssues(tx, companyId, [...new Set([...settle].map((k) => want.get(k)?.lineId ?? ""))].filter(Boolean));
  return open;
}

/**
 * B1: a statement column whose lines come from more than one file. Never an issue since 2026-12-06 (the team: only our
 * own reading errors are flagged; the latest MIS winning on its lines mixes files on purpose): open ones are resolved.
 */
async function blockIssues(tx: Tx, companyId: string, groups: Map<string, string[]>): Promise<number> {
  // Manually reopened issues (keys starting MANUAL:) are left alone here and in every resolver (notManual).
  const keyOf = (g: string) => `MIXED:${g.replace(/\|/g, ":")}`;
  const keys = [...groups.keys()].map(keyOf);
  if (keys.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: keys }, status: "OPEN", ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  return 0;
}

/** A file's column dated to the wrong period (left out of it): an issue until the file no longer gives such figures. */
async function misdatedIssues(
  tx: Tx,
  companyId: string,
  periods: string[],
  found: { fileId: string; period: string; lineId: string }[],
  readings: { fileId: string; file: { originalName: string } }[],
): Promise<number> {
  const nameOf = new Map(readings.map((r) => [r.fileId, r.file.originalName]));
  const keyOf = (f: string, p: string) => `PERIOD:${f}:${p}`;
  found = [...new Map(found.map((x) => [keyOf(x.fileId, x.period), x])).values()];
  const now = new Set(found.map((x) => keyOf(x.fileId, x.period)));
  for (const x of found)
    await upsertIssue(tx, companyId, keyOf(x.fileId, x.period), {
      kind: "SUM",
      lineId: x.lineId || null,
      period: x.period,
      detail: {
        periods: [x.period],
        text: `${nameOf.get(x.fileId) ?? "A file"} gives figures for ${periodLabel(x.period)} that differ from the other files on every line: likely another period's, read under the wrong date. They are left out of ${periodLabel(x.period)}.`,
      },
    });
  const stale = (await tx.misIssue.findMany({ where: { companyId, status: "OPEN", period: { in: periods }, key: { startsWith: "PERIOD:" } }, select: { key: true } }))
    .map((i) => i.key)
    .filter((k) => !now.has(k));
  if (stale.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: stale }, status: "OPEN", ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  return found.length;
}

/**
 * B3–B4: a line whose figures step 10×, 100× or 1,000× between periods carries a UNIT issue until they don't. Not profit
 * lines: they swing and cross breakeven (2026-12-04, the team); their quarters are checked by their own equations.
 */
async function stepIssues(tx: Tx, companyId: string, lineIds: string[]): Promise<number> {
  if (!lineIds.length) return 0;
  const all = await tx.misLine.findMany({
    where: { id: { in: lineIds }, unit: { not: "PCT" }, kind: { not: "RATIO" } },
    select: { id: true, label: true, std: true, unit: true, values: { select: { period: true, value: true } } },
  });
  const lines = all.filter((l) => !isProfitLine(l.std, l.label));
  // A profit line flagged before this rule: its step issue is cleared.
  const drop = all.filter((l) => isProfitLine(l.std, l.label)).map((l) => `UNIT:STEP:${l.id}`);
  if (drop.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: drop }, status: "OPEN", ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  const keyOf = (id: string) => `UNIT:STEP:${id}`;
  const existing = new Set((await tx.misIssue.findMany({ where: { companyId, key: { in: lines.map((l) => keyOf(l.id)) }, status: "OPEN" }, select: { key: true } })).map((i) => i.key));
  let open = 0;
  const clear: string[] = [];
  for (const l of lines) {
    const steps = tenSteps(Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])), l.unit);
    const key = keyOf(l.id);
    if (steps.length) {
      open++;
      const words = steps.map((s) => `${s.factor >= 1 ? `${s.factor}×` : `1/${Math.round(1 / s.factor)}`} from ${periodLabel(s.from)} to ${periodLabel(s.to)}`);
      await upsertIssue(tx, companyId, key, {
        kind: "UNIT",
        lineId: l.id,
        period: steps[steps.length - 1]?.to ?? null,
        detail: {
          row: l.label,
          periods: steps.map((s) => s.to),
          text: `${l.label}: the figures step ${words.slice(0, 4).join("; ")}${words.length > 4 ? `; and ${words.length - 4} more` : ""}. Likely a unit read wrongly: check which periods are right.`,
        },
      });
    } else if (existing.has(key)) clear.push(key);
  }
  if (clear.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: clear }, status: "OPEN", ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  return open;
}

/**
 * Saves one read file (SPEC §15.17). Rows are placed on lines by name or standard line; the rest are proposed by a model
 * and accepted only when unit, kind and overlapping figures agree. A re-read of the same file replaces its readings.
 */
export async function saveRead(companyId: string, fileId: string, draft: MisReadDraft, userId: string): Promise<SaveSummary> {
  const [company, file] = await Promise.all([
    db.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true } }),
    db.file.findUniqueOrThrow({ where: { id: fileId }, select: { originalName: true, kind: true, uploadedAt: true } }),
  ]);
  // A figure for a period that ended after the file was uploaded is a projection (FY28E, a capacity roadmap,
  // guidance), never an actual: it is not saved (2026-12-02).
  const asOf = todayISO(file.uploadedAt).slice(0, 7);
  const source = sourceOfFile(file.originalName, file.kind);
  // The file's name decides when the reader left the entity blank, so a subsidiary's statements never land in (and,
  // ranking above the MIS, override) the consolidated figures.
  const fileEntity = entityFromFileName(file.originalName);
  const rows = draft.rows
    .map((r) => ({ ...r, values: r.values.filter((v) => isActualPeriod(v.period, asOf)) }))
    .filter((r) => r.values.length)
    .map((r) => ({ ...r, entity: cleanEntity(r.entity || fileEntity, company.name), section: r.section.trim(), label: r.label.trim() }));

  // Ask the model only about rows that don't place by name, before the transaction (it takes seconds).
  const before = (await loadLines(db, companyId)).map(toRef);
  // A later block's row (keyed by block + name) is placed by its block, never by name alone, and never asked about.
  const unplaced = rows.filter((r) => !r.block && !placeRow(r, before));
  let proposals = new Map<string, string>();
  // One retry: an empty or failed answer is usually a passing provider hiccup, and without the mapping a row named
  // differently becomes a second line for a figure the company already has.
  for (let attempt = 1; attempt <= 2 && unplaced.length; attempt++) {
    try {
      proposals = await forCompany(companyId, () => proposeTargets(company.name, unplaced, before));
      break;
    } catch (e) {
      console.error("[mis-store] mapping failed", attempt, (e as { code?: string })?.code ?? (e as Error)?.name); // rows become new lines
    }
  }

  const sum: SaveSummary = { figures: 0, lines: 0, newLines: 0, issues: 0 };
  await db.$transaction(
    async (tx) => {
      const lines = (await loadLines(tx, companyId)).map(toRef);
      let order = (await tx.misLine.aggregate({ where: { companyId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1;
      // This file's earlier readings are replaced by this read.
      const old = await tx.misReading.findMany({ where: { fileId }, select: { lineId: true, period: true } });
      await tx.misReading.deleteMany({ where: { fileId } });
      const touched = new Map(old.map((o) => [`${o.lineId}|${o.period}`, o]));

      const newLine = async (r: RowRef & { unitLabel?: string | null }, std?: { code: string; label: string; section: string }) => {
        const section = std?.section ?? r.section;
        const label = std?.label ?? r.label;
        const exists = lines.find((l) => l.entity === r.entity && lineKey(l.section) === lineKey(section) && lineKey(l.label) === lineKey(label));
        if (exists) return exists;
        const l = await tx.misLine.create({
          data: { companyId, entity: r.entity, section, label, key: lineKey(label), std: std?.code ?? null, unit: r.unit, unitLabel: !std && r.unit === "NUM" ? (r.unitLabel ?? null) : null, kind: r.kind, sortOrder: ++order, aliases: std && lineKey(r.label) !== lineKey(label) ? [r.label] : [] },
        });
        const ref: LineRef = { id: l.id, entity: l.entity, section, label, aliases: l.aliases, std: l.std, unit: r.unit, kind: r.kind, values: {} };
        lines.push(ref);
        sum.newLines++;
        return ref;
      };

      // The unit of the whole file (SPEC §15.17 issue rules): when most money rows that place by name are off from their
      // line by the same power of ten (a sheet in lakh read as crore), the file's money rows are converted.
      const rowFactor = (r: (typeof rows)[number], line: LineRef | undefined): { f: number | null; same: boolean } => {
        if (!line || r.unit !== "INR_CR") return { f: null, same: false };
        const known = r.values.filter((v) => line.values[v.period] !== undefined && line.values[v.period] !== 0 && v.value !== 0);
        if (!known.length) return { f: null, same: false };
        const fs = known.map((v) => unitFactor(v.value, line.values[v.period] ?? 0));
        const top = [...new Set(fs.filter((x): x is number => !!x))].map((f) => ({ f, n: fs.filter((x) => x === f).length })).sort((a, b) => b.n - a.n)[0];
        const same = known.filter((v) => sameFigure(v.value, line.values[v.period] ?? 0, "INR_CR")).length;
        return top && top.n >= 0.6 * known.length ? { f: top.f, same: false } : { f: null, same: same >= 0.6 * known.length };
      };
      const evidence = rows.map((r) => {
        const placed = placeRow(r, lines);
        return rowFactor(r, placed && "lineId" in placed ? lines.find((l) => l.id === placed.lineId) : undefined);
      });
      const votes = evidence.filter((e) => e.f || e.same);
      const fileVote = [...new Set(votes.map((e) => e.f).filter((x): x is number => !!x))].map((f) => ({ f, n: votes.filter((e) => e.f === f).length })).sort((a, b) => b.n - a.n)[0];
      const fileFactor = fileVote && fileVote.n >= 3 && fileVote.n >= 0.6 * votes.length ? fileVote.f : null;
      if (fileFactor) {
        rows.forEach((r, i) => {
          // A unit the company's reading profile gives is final (SPEC §15.19).
          if (r.unit !== "INR_CR" || evidence[i]?.same || r.scaleBy === "profile") return;
          r.values = r.values.map((v) => ({ ...v, value: v.value / fileFactor }));
          r.flags = [...r.flags, `Converted: the file's money figures were ${fileFactor >= 1 ? `${fileFactor}x` : `1/${Math.round(1 / fileFactor)}`} the other files', in another unit.`];
        });
      }

      // What the other files gave each line (the latest file per period; this file's readings were deleted above): what
      // a row is checked against, never the figures shown, which this file's last read may have set.
      const history = new Map<string, Record<string, number>>();
      for (const x of await tx.misReading.findMany({ where: { line: { companyId } }, select: { lineId: true, period: true, value: true, file: { select: { uploadedAt: true } } }, orderBy: { file: { uploadedAt: "asc" } } })) {
        const h = history.get(x.lineId) ?? {};
        h[x.period] = Number(x.value);
        history.set(x.lineId, h);
      }
      const existing = new Set(lines.map((l) => l.id));
      const asHistory = () => lines.map((l) => (existing.has(l.id) ? { ...l, values: history.get(l.id) ?? {} } : l));
      // Two rows of this file reaching one line by name with other figures: the one the other files agree with keeps it,
      // whatever order the model listed them in; the other is keyed by its own section (SPEC §15.17, 2026-12-04).
      const off = offTheirLine(
        rows.map((r) => {
          const p = r.block ? null : placeRow(r, lines);
          // Placed by name, else where the model's mapping sends it (an existing line).
          const proposed = proposals.get(r.ref);
          const target = p && "lineId" in p ? p.lineId : !p && !r.block && proposed?.startsWith("line:") ? proposed.slice(5) : null;
          return { ref: r.ref, section: r.section, target, unit: r.unit, values: r.values };
        }),
        (id) => history.get(id) ?? {},
      );
      for (const r of rows) {
        const b = off.get(r.ref);
        if (b) r.block = b;
      }

      // The line each row of this file went to, and what this file wrote where (two rows, one line).
      const rowLine = new Map<string, LineRef>();
      const written = new Map<string, { value: number; row: string }>();
      const newReadings: Prisma.MisReadingCreateManyInput[] = [];
      for (const r of rows) {
        let line: LineRef | undefined;
        // A later block's row (SPEC §15.17, 2026-12-04: smallcase's AMC under CASE): the block's line by name, or the line
        // its figures agree with, else a new line in the block's section; never the first block's line by name.
        const block = r.block;
        const placed = block ? null : placeRow(r, lines);
        if (block) {
          const found = blockLine({ ...r, block }, asHistory(), (id, period, value) => {
            const w = written.get(`${id}|${period}`);
            return !!w && !sameFigure(w.value, value, r.unit);
          });
          line = (found && lines.find((l) => l.id === found.id)) || (await newLine({ ...r, label: blockLabel({ ...r, block }, lines) }));
        }
        else if (placed && "lineId" in placed) line = lines.find((l) => l.id === placed.lineId);
        else if (placed && placed.adopt) {
          line = lines.find((l) => l.id === placed.adopt);
          if (line) {
            await tx.misLine.update({ where: { id: line.id }, data: { std: placed.std.code } });
            line.std = placed.std.code;
          }
        } else if (placed) line = await newLine(r, placed.std);
        else {
          const target = proposals.get(r.ref) ?? "new";
          const std = target.startsWith("std:") ? stdByCode(target.slice(4)) : undefined;
          const proposed = target.startsWith("line:")
            ? lines.find((l) => l.id === target.slice(5))
            : target.startsWith("row:")
              ? rowLine.get(target.slice(4))
              : std
                ? lines.find((l) => l.entity === r.entity && l.std === std.code)
                : undefined;
          const why = proposed ? joinProblem(r, proposed) : null;
          if (proposed && !why) line = proposed;
          // A part's row (SPEC §15.19: "UAE …") never becomes a standard line of the company.
          else if (std && !proposed && !r.own && std.unit === r.unit && (std.kind === r.kind || r.unit === "PCT")) line = await newLine(r, std);
          else {
            line = await newLine(r);
            // Another entity's line is kept apart by design (consolidated main, the rest separate): not a question.
            // Not a question either: another unit or kind of figure ("Men socks" in units, "Men socks" in ₹) is a
            // different measure that happens to share a name.
            if (proposed && why && !["a different entity", "a different unit", "a different kind of figure"].includes(why)) {
              await upsertIssue(tx, companyId, `MAYBE_SAME:${line.id}:${proposed.id}`, {
                kind: "MAYBE_SAME",
                lineId: line.id,
                detail: { row: r.label, section: r.section, fileName: file.originalName, candidateId: proposed.id, candidate: proposed.label, candidateSection: proposed.section, why },
              });
              sum.issues++;
            }
          }
        }
        if (!line) continue;
        // Remember the name this file used.
        if (!line.aliases.some((a) => lineKey(a) === lineKey(r.label)) && lineKey(line.label) !== lineKey(r.label)) {
          line.aliases = [...line.aliases, r.label].slice(-20);
          await tx.misLine.update({ where: { id: line.id }, data: { aliases: line.aliases } });
        }
        // A money figure off by 10x, 100x, 1000x from what the line shows: a unit read wrongly. Flagged, not saved.
        // Profit lines swing and cross breakeven (a month near zero restated tenfold): never judged a unit slip
        // row by row (SPEC §15.19); a whole file in another unit is still caught above.
        if (r.unit === "INR_CR" && !isProfitLine(line.std, line.label)) {
          const known = r.values.filter((v) => line?.values[v.period] !== undefined);
          const off = r.values.map((v) => ({ v, f: line?.values[v.period] !== undefined ? unitFactor(v.value, line.values[v.period] ?? 0) : null })).filter((x) => x.f);
          // Clear-cut (SPEC §15.17 issue rules): every figure the line already has is off by the same power of ten
          // (lakh read as crore): the row is converted and saved, no question asked.
          // Most of the row (60%) off by one power of ten: the rest are zeros or restated figures that happen to match.
          const counts = [...new Set(off.map((x) => x.f))].map((f) => ({ f, n: off.filter((x) => x.f === f).length })).sort((a, b) => b.n - a.n);
          const f = counts[0] && counts[0].n >= 0.6 * known.length ? counts[0].f : null;
          // Only the model's guess is converted to match (2026-12-02). A unit code read from the file's own words or
          // figures is kept as read and the disagreement goes to a person: a correct file is never bent to match an
          // earlier wrong one (Theater: one misread statement made every MIS cash figure 1,000x too big).
          const guessed = !r.scaleBy || r.scaleBy === "model";
          // A stated unit 1,000x or more off (2026-12-03, the reader no longer second-guesses a stated unit): a
          // heading that names the wrong unit ("Lakhs" over rupees at Theater and Cimcon, "Mn" at Kimbal). Converted
          // when two or more other files agree on the line's figures (never bent to one file's misread); else nothing
          // saved, and the issue goes to a person. 10x or 100x apart: saved as stated, the issue raised, and the
          // business map's equations decide (smallcase's ₹ Cr assets).
          const big = !!f && Math.abs(Math.log10(f)) >= 3;
          const backed = big ? await agreeingFiles(tx, line.id, line.values, known.map((v) => v.period), fileId) : 0;
          const median = [...r.values.map((v) => Math.abs(v.value))].sort((a, b) => a - b)[Math.floor(r.values.length / 2)] ?? 0;
          if (!guessed && !known.length && median > MAX_PLAUSIBLE_CR) {
            await upsertIssue(tx, companyId, `UNIT:${line.id}:${fileId}`, {
              kind: "UNIT",
              lineId: line.id,
              detail: { fileName: file.originalName, row: r.label, periods: r.values.map((v) => v.period), text: `${r.label} in ${file.originalName}: the unit the file states makes these figures over ₹1 lakh Cr. Not saved: check the file's unit.` },
            });
            sum.issues++;
            continue;
          }
          // A unit the company's reading profile gives (SPEC §15.19) is final: never bent to other files.
          if (f && !guessed && big && backed >= 2 && r.scaleBy !== "profile") {
            r.values = r.values.map((v) => ({ ...v, value: v.value / f }));
            r.flags = [...r.flags, `Converted: the file states a unit its figures don't fit; they were ${f >= 1 ? `${f}x` : `1/${Math.round(1 / f)}`} what ${backed} other files give.`];
          } else if (f && !guessed) {
            await upsertIssue(tx, companyId, `UNIT:${line.id}:${fileId}`, {
              kind: "UNIT",
              lineId: line.id,
              detail: { fileName: file.originalName, row: r.label, factor: f, periods: off.map((x) => x.v.period) },
            });
            sum.issues++;
            if (big && r.scaleBy !== "profile") continue;
          } else if (f) {
            r.values = r.values.map((v) => ({ ...v, value: v.value / f }));
            r.flags = [...r.flags, `Converted: the file's figures were ${f >= 1 ? `${f}x` : `1/${Math.round(1 / f)}`} the other files', in another unit.`];
          } else if (off.length) {
            await upsertIssue(tx, companyId, `UNIT:${line.id}:${fileId}`, {
              kind: "UNIT",
              lineId: line.id,
              detail: { fileName: file.originalName, row: r.label, factor: off[0]?.f, periods: off.map((x) => x.v.period) },
            });
            sum.issues++;
            continue;
          }
        }
        // The same name in two tables of one file ("1 Phase meters (RF)" under Production and under Sales): when this
        // row reached a line of another section by name and an earlier row of this file already wrote other figures
        // there, it is a different measure, not the same line twice: it gets its own line in its own section
        // (2026-12-02; it used to be dropped as "the first is kept", which left Sales by meter type empty).
        // Only a clear difference (over 25%) makes it another measure; a restatement (People 21.33 → 21.26) stays on
        // the line and is settled by the source rules (2026-12-02: splitting on any difference cut smallcase's People,
        // Technology and Rent lines in two).
        const clashesWith = (l: LineRef) =>
          r.values.some((v) => {
            const w = written.get(`${l.id}|${v.period}`);
            if (!w || sameFigure(w.value, v.value, r.unit)) return false;
            return apartBy({ p: w.value }, { p: v.value }) > SPLIT_AT;
          });
        if (lineKey(line.section) !== lineKey(r.section) && !line.std && clashesWith(line)) line = await newLine(r);
        sum.lines++;
        rowLine.set(r.ref, line);
        const clash = r.values.filter((v) => {
          const w = written.get(`${line?.id}|${v.period}`);
          return w && !sameFigure(w.value, v.value, r.unit);
        });
        if (clash.length) {
          // Two rows of this file landed on one line with different figures: the first stays, the analyst decides.
          const first = written.get(`${line.id}|${clash[0]?.period}`);
          await upsertIssue(tx, companyId, `SUM:${line.id}:${fileId}:twice`, {
            kind: "SUM",
            lineId: line.id,
            detail: { fileName: file.originalName, row: r.label, flags: [`"${first?.row}" and "${r.label}" in this file both look like this line but give different figures (${clash.map((c) => c.period).join(", ")}); the first is kept.`] },
          });
          sum.issues++;
        }
        for (const v of r.values) {
          const k = `${line.id}|${v.period}`;
          if (written.has(k)) continue;
          written.set(k, { value: v.value, row: r.label });
          if (line.values[v.period] === undefined) line.values[v.period] = v.value; // for later rows' checks in this file
          // This file's old readings were deleted above and `written` keeps one per line and period: all new.
          newReadings.push({ lineId: line.id, period: v.period, value: v.value, source, fileId, rowLabel: r.label.slice(0, 200) });
          touched.set(`${line.id}|${v.period}`, { lineId: line.id, period: v.period });
          sum.figures++;
        }
        // Checks the reader raised (months not adding up to a quarter, a balance unlike its last month, …). Notes that
        // only say how sure the reading was, or sums off by rounding, are not issues (SPEC §15.17 issue rules).
        const loud = r.flags.filter((x) => !quietFlag(x));
        if (loud.length) {
          await upsertIssue(tx, companyId, `SUM:${line.id}:${fileId}`, { kind: "SUM", lineId: line.id, detail: { fileName: file.originalName, row: r.label, flags: loud.slice(0, 5) } });
          sum.issues++;
        }
      }
      if (newReadings.length) await tx.misReading.createMany({ data: newReadings });
      sum.issues += await settleMany(tx, companyId, [...touched.values()], userId);

      const periods = [...new Set(rows.flatMap((r) => r.values.map((v) => v.period)))].sort(comparePeriods);
      const span = periods.length ? (periods.length === 1 ? periodLabel(periods[0] ?? "") : `${periodLabel(periods[0] ?? "")} to ${periodLabel(periods[periods.length - 1] ?? "")}`) : "";
      await audit(tx, companyId, userId, [
        { note: `Read ${sum.figures.toLocaleString("en-IN")} figures (${sum.lines} lines${span ? `, ${span}` : ""}) from ${file.originalName}${sum.issues ? `; ${sum.issues} to check` : ""}` },
      ]);
    },
    { timeout: 180_000, maxWait: 20_000 },
  );
  return sum;
}
