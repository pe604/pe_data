"use server";

// Data issues on a company's figures (SPEC §15.17): list them and fix them. Every action starts with requireRole()
// and a zod schema, and writes a History row in the same transaction. Never log figures or labels.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { lineKey, periodLabel } from "@/lib/domain/misHistory";
import { SOURCE_LABELS } from "@/lib/domain/figures";
import type { StatementLine } from "@/lib/domain/statements";
import { settle } from "@/lib/mis/store";
import { run, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { investedCompany } from "@/lib/server/results";

const id = z.string().min(1).max(40);

export interface IssueItem {
  id: string;
  kind: "CONFLICT" | "SUM" | "UNIT" | "MAYBE_SAME" | "UNPLACED";
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  lineId: string | null;
  line: string | null;
  section: string | null;
  period: string | null;
  /** One sentence on what was found */
  title: string;
  /** For conflicts: the figure shown and the others, each with its file */
  choices: { value: number; source: string; fileName: string | null; fileId: string | null; shown: boolean }[];
  /** For a possible duplicate: the line it may be */
  candidate: { id: string; label: string; section: string } | null;
  flags: string[];
  note: string | null;
  createdAt: string;
}

type Detail = {
  shown?: { value: number; source: string; fileName: string | null };
  others?: { value: number; source: string; fileName: string; fileId: string }[];
  fileName?: string;
  row?: string;
  section?: string;
  factor?: number;
  periods?: string[];
  flags?: string[];
  candidateId?: string;
  candidate?: string;
  candidateSection?: string;
  why?: string;
};

function titleOf(kind: string, d: Detail, line: string | null, period: string | null): string {
  const p = period ? periodLabel(period) : "";
  switch (kind) {
    case "CONFLICT":
      return `${line ?? "A line"}, ${p}: ${(d.others?.length ?? 0) + 1} files give different figures.`;
    case "UNIT":
      return `${d.row ?? line ?? "A row"} in ${d.fileName ?? "a file"} looks off by ${d.factor && d.factor >= 1 ? `${d.factor}x` : `1/${Math.round(1 / (d.factor ?? 1))}`} (a unit read wrongly?). Not saved.`;
    case "SUM":
      return `${d.row ?? line ?? "A row"} in ${d.fileName ?? "a file"}: the figures don't add up.`;
    case "MAYBE_SAME":
      return `"${d.row ?? line}" from ${d.fileName ?? "a file"} may be the same as "${d.candidate}" (${d.candidateSection}), but ${d.why ?? "they differ"}. Kept as its own line.`;
    default:
      return `${d.row ?? "A row"} in ${d.fileName ?? "a file"} could not be placed.`;
  }
}

export interface StatementsData {
  company: string;
  /** "" = consolidated, then other entities */
  entities: string[];
  lines: StatementLine[];
  /** "<lineId>|<period>" with an open data issue */
  issueKeys: string[];
  openIssues: number;
}

/** Everything the full-page numbers view needs (SPEC §15.17): every entity's lines with the figures shown. */
export async function getStatements(companyId: string) {
  return run<StatementsData>(async () => {
    await requireRole();
    const cid = id.parse(companyId);
    const c = await investedCompany(cid);
    const [lines, issues] = await Promise.all([
      db.misLine.findMany({ where: { companyId: cid }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { values: { select: { period: true, value: true } } } }),
      db.misIssue.findMany({ where: { companyId: cid, status: "OPEN" }, select: { lineId: true, period: true } }),
    ]);
    const entities = [...new Set(lines.map((l) => l.entity))].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
    return {
      company: c.name,
      entities: entities.length ? entities : [""],
      lines: lines.map((l) => ({
        id: l.id,
        section: l.section,
        label: l.label,
        unit: l.unit as StatementLine["unit"],
        unitLabel: l.unitLabel,
        kind: l.kind as StatementLine["kind"],
        std: l.std,
        entity: l.entity,
        sortOrder: l.sortOrder,
        values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])),
      })),
      issueKeys: issues.filter((i) => i.lineId && i.period).map((i) => `${i.lineId}|${i.period}`),
      openIssues: issues.length,
    };
  });
}

/** The company's data issues: open first, then the last 30 closed. */
export async function listIssues(companyId: string) {
  return run<IssueItem[]>(async () => {
    await requireRole();
    const cid = id.parse(companyId);
    await investedCompany(cid);
    const [open, closed] = await Promise.all([
      db.misIssue.findMany({ where: { companyId: cid, status: "OPEN" }, include: { line: { select: { label: true, section: true } } }, orderBy: [{ kind: "asc" }, { createdAt: "desc" }], take: 500 }),
      db.misIssue.findMany({ where: { companyId: cid, status: { not: "OPEN" } }, include: { line: { select: { label: true, section: true } } }, orderBy: { updatedAt: "desc" }, take: 30 }),
    ]);
    return [...open, ...closed].map((i) => {
      const d = (i.detail ?? {}) as Detail;
      return {
        id: i.id,
        kind: i.kind as IssueItem["kind"],
        status: i.status as IssueItem["status"],
        lineId: i.lineId,
        line: i.line?.label ?? null,
        section: i.line?.section ?? null,
        period: i.period,
        title: titleOf(i.kind, d, i.line?.label ?? null, i.period),
        choices:
          i.kind === "CONFLICT" && d.shown
            ? [
                { value: d.shown.value, source: SOURCE_LABELS[d.shown.source] ?? d.shown.source, fileName: d.shown.fileName, fileId: null, shown: true },
                ...(d.others ?? []).map((o) => ({ value: o.value, source: SOURCE_LABELS[o.source] ?? o.source, fileName: o.fileName, fileId: o.fileId, shown: false })),
              ]
            : [],
        candidate: i.kind === "MAYBE_SAME" && d.candidateId ? { id: d.candidateId, label: d.candidate ?? "", section: d.candidateSection ?? "" } : null,
        flags: d.flags ?? [],
        note: i.note,
        createdAt: i.createdAt.toISOString(),
      };
    });
  });
}

const fixZ = z.discriminatedUnion("action", [
  z.object({ action: z.literal("use"), fileId: id }),
  z.object({ action: z.literal("keep") }),
  z.object({ action: z.literal("merge") }),
  z.object({ action: z.literal("dismiss"), note: z.string().trim().min(3, "Say why, in a few words.").max(500) }),
]);

/**
 * Fixes a data issue (SPEC §15.17):
 * - use: show this file's figure for the line and period (pinned: later reads don't replace it);
 * - keep: keep the figure shown (pinned);
 * - merge: the new line was the same as the candidate: its readings and names move there, and it is removed;
 * - dismiss: close it with a note.
 */
export async function fixIssue(companyId: string, issueId: string, fix: z.input<typeof fixZ>) {
  return run<null>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const iid = id.parse(issueId);
    const f = fixZ.safeParse(fix);
    if (!f.success) throw new UserError(f.error.issues[0]?.message ?? "That fix is not valid.");
    await investedCompany(cid);
    await db.$transaction(
      async (tx) => {
        const issue = await tx.misIssue.findFirst({ where: { id: iid, companyId: cid }, include: { line: true } });
        if (!issue) throw new UserError("That issue no longer exists. Reload the page.");
        const d = (issue.detail ?? {}) as Detail;
        const where = `${issue.line?.label ?? "a line"}${issue.period ? `, ${periodLabel(issue.period)}` : ""}`;
        const close = (status: "RESOLVED" | "DISMISSED", note: string | null = null) =>
          tx.misIssue.update({ where: { id: iid }, data: { status, note, resolvedById: me.id, resolvedAt: new Date() } });

        if (f.data.action === "dismiss") {
          await close("DISMISSED", f.data.note);
          await audit(tx, cid, me.id, [{ note: `Data issue dismissed (${where}): ${f.data.note}` }]);
          return;
        }
        if (f.data.action === "use" || f.data.action === "keep") {
          if (issue.kind !== "CONFLICT" || !issue.lineId || !issue.period) throw new UserError("Only a disagreement between files can be fixed this way.");
          if (f.data.action === "use") {
            const r = await tx.misReading.findUnique({ where: { lineId_period_fileId: { lineId: issue.lineId, period: issue.period, fileId: f.data.fileId } }, include: { file: { select: { originalName: true } } } });
            if (!r) throw new UserError("That file's figure is no longer stored. Reload the page.");
            await tx.misValue.upsert({
              where: { lineId_period: { lineId: issue.lineId, period: issue.period } },
              create: { lineId: issue.lineId, period: issue.period, value: r.value, source: r.source, sourceFileId: r.fileId, pinned: true, updatedById: me.id },
              update: { value: r.value, source: r.source, sourceFileId: r.fileId, pinned: true, updatedById: me.id },
            });
            await audit(tx, cid, me.id, [{ note: `Data issue fixed (${where}): using the figure from ${r.file.originalName}` }]);
          } else {
            await tx.misValue.updateMany({ where: { lineId: issue.lineId, period: issue.period }, data: { pinned: true, updatedById: me.id } });
            await audit(tx, cid, me.id, [{ note: `Data issue fixed (${where}): kept the figure shown` }]);
          }
          await close("RESOLVED");
          return;
        }
        // merge
        if (issue.kind !== "MAYBE_SAME" || !issue.lineId || !d.candidateId) throw new UserError("Only a possible duplicate line can be merged.");
        const from = issue.line;
        const into = await tx.misLine.findFirst({ where: { id: d.candidateId, companyId: cid } });
        if (!from || !into) throw new UserError("One of the lines no longer exists. Reload the page.");
        const readings = await tx.misReading.findMany({ where: { lineId: from.id } });
        for (const r of readings) {
          await tx.misReading.upsert({
            where: { lineId_period_fileId: { lineId: into.id, period: r.period, fileId: r.fileId } },
            create: { lineId: into.id, period: r.period, value: r.value, source: r.source, fileId: r.fileId, rowLabel: r.rowLabel },
            update: {},
          });
        }
        // Figures typed or pasted into the new line move too, unless the old line has its own for that period.
        const own = await tx.misValue.findMany({ where: { lineId: from.id, source: { in: ["MANUAL", "IMPORT"] } } });
        for (const v of own) {
          const taken = await tx.misValue.findUnique({ where: { lineId_period: { lineId: into.id, period: v.period } } });
          if (!taken || (taken.source !== "MANUAL" && taken.source !== "IMPORT")) {
            await tx.misValue.upsert({
              where: { lineId_period: { lineId: into.id, period: v.period } },
              create: { lineId: into.id, period: v.period, value: v.value, source: v.source, updatedById: me.id },
              update: { value: v.value, source: v.source, sourceFileId: null, updatedById: me.id },
            });
          }
        }
        const aliases = [...new Set([...into.aliases, from.label, ...from.aliases])].filter((a) => lineKey(a) !== lineKey(into.label)).slice(-20);
        await tx.misLine.update({ where: { id: into.id }, data: { aliases } });
        // Kept as a record, pointing at the line it was merged into (the old line's other issues go with it).
        await tx.misIssue.update({ where: { id: iid }, data: { status: "RESOLVED", lineId: into.id, resolvedById: me.id, resolvedAt: new Date() } });
        await tx.misLine.delete({ where: { id: from.id } }); // its values and readings go with it
        for (const p of new Set(readings.map((r) => r.period))) await settle(tx, cid, into.id, p, me.id);
        await audit(tx, cid, me.id, [{ note: `Data issue fixed: "${from.label}" merged into "${into.label}"` }]);
      },
      { timeout: 60_000 },
    );
    return null;
  });
}
