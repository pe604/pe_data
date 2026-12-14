"use server";

// Data issues on a company's figures (SPEC §15.17): list them and fix them. Every action starts with requireRole()
// and a zod schema, and writes a History row in the same transaction. Never log figures or labels.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { requireCompany } from "@/lib/server/access";
import { db } from "@/lib/db";
import { comparePeriods, periodLabel } from "@/lib/domain/misHistory";
import { AiError } from "@/lib/ai/provider";
import { defaultPlan, type DashPlan } from "@/lib/domain/dashPlan";
import { aiConfigured } from "@/lib/env";
import { mergeLineInto } from "@/lib/mis/store";
import { mainLines, makePlan, replanIfStale, savePlan, storedPlan } from "@/lib/numbers/plan";
import { run, runRead, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { investedCompany } from "@/lib/server/results";
import { loadIssues, loadStatements, toItems, type Detail, type IssueItem, type StatementsData } from "@/lib/numbers/statementsData";

const id = z.string().min(1).max(40);

export type { IssueItem, StatementsData } from "@/lib/numbers/statementsData";

/** Everything the full-page numbers view needs (SPEC §15.17): every entity's lines with the figures shown. */
export async function getStatements(companyId: string) {
  return runRead<StatementsData>(async () => {
    const cid = id.parse(companyId);
    await requireCompany(cid);
    const c = await investedCompany(cid);
    const { replan, ...data } = await loadStatements(cid, c.name);
    // Missing or out of date: re-planned in the background; the page shows the stored plan and never waits on the AI.
    if (replan) replanIfStale(cid);
    return data;
  });
}


/** The company's data issues: open first (disagreements grouped), then the last closed ones. */
export async function listIssues(companyId: string) {
  return runRead<IssueItem[]>(async () => {
    const cid = id.parse(companyId);
    await requireCompany(cid);
    await investedCompany(cid);
    const [open, closed] = await Promise.all([loadIssues(cid, true), loadIssues(cid, false)]);
    return [...toItems(open), ...toItems(closed)];
  });
}

const fixZ = z.discriminatedUnion("action", [
  z.object({ action: z.literal("use"), fileId: id }),
  z.object({ action: z.literal("keep") }),
  z.object({ action: z.literal("merge") }),
  z.object({ action: z.literal("dismiss"), note: z.string().trim().min(3, "Say why, in a few words.").max(500) }),
]);

/**
 * Fixes a data issue, or a group of them (SPEC §15.17), with one History row:
 * - use: show this file's figure for the line in every period of the group where it has one (pinned: later reads
 *   don't replace it);
 * - keep: keep the figures shown (pinned);
 * - merge: the new line was the same as the candidate: its readings and names move there, and it is removed;
 * - dismiss: close them with a note.
 */
export async function fixIssue(companyId: string, issueIds: string[], fix: z.input<typeof fixZ>) {
  return run<null>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const ids = z.array(id).min(1).max(3000).parse(issueIds);
    const f = fixZ.safeParse(fix);
    if (!f.success) throw new UserError(f.error.issues[0]?.message ?? "That fix is not valid.");
    await investedCompany(cid);
    await db.$transaction(
      async (tx) => {
        const issues = await tx.misIssue.findMany({ where: { id: { in: ids }, companyId: cid, status: "OPEN" }, include: { line: true } });
        if (!issues.length) throw new UserError("Those issues are already closed. Reload the page.");
        const first = issues[0];
        const periods = issues.map((i) => i.period).filter((p): p is string => !!p).sort(comparePeriods);
        const where = `${first?.line?.label ?? "a line"}${periods.length ? `, ${periods.length === 1 ? periodLabel(periods[0] ?? "") : `${periods.length} periods`}` : ""}`;
        const closeAll = (status: "RESOLVED" | "DISMISSED", note: string | null = null) =>
          tx.misIssue.updateMany({ where: { id: { in: issues.map((i) => i.id) } }, data: { status, note, resolvedById: me.id, resolvedAt: new Date() } });

        if (f.data.action === "dismiss") {
          await closeAll("DISMISSED", f.data.note);
          await audit(tx, cid, me.id, [{ note: `Data issue dismissed (${where}): ${f.data.note}` }]);
          return;
        }
        if (f.data.action === "use" || f.data.action === "keep") {
          if (issues.some((i) => i.kind !== "CONFLICT" || !i.lineId || !i.period)) throw new UserError("Only a disagreement between files can be fixed this way.");
          let fileName = "";
          for (const i of issues) {
            const lineId = i.lineId ?? "";
            const period = i.period ?? "";
            if (f.data.action === "use") {
              const r = await tx.misReading.findUnique({ where: { lineId_period_fileId: { lineId, period, fileId: f.data.fileId } }, include: { file: { select: { originalName: true } } } });
              if (!r) continue; // that file has no figure for this period: the figure shown stays
              fileName = r.file.originalName;
              await tx.misValue.upsert({
                where: { lineId_period: { lineId, period } },
                create: { lineId, period, value: r.value, source: r.source, sourceFileId: r.fileId, pinned: true, updatedById: me.id },
                update: { value: r.value, source: r.source, sourceFileId: r.fileId, pinned: true, updatedById: me.id },
              });
            } else {
              await tx.misValue.updateMany({ where: { lineId, period }, data: { pinned: true, updatedById: me.id } });
            }
          }
          await closeAll("RESOLVED");
          await audit(tx, cid, me.id, [{ note: f.data.action === "use" ? `Data issue fixed (${where}): using the figures from ${fileName || "the file picked"}` : `Data issue fixed (${where}): kept the figures shown` }]);
          return;
        }
        // merge (one issue)
        const issue = first;
        const d = (issue?.detail ?? {}) as Detail;
        if (!issue || issue.kind !== "MAYBE_SAME" || !issue.lineId || !d.candidateId) throw new UserError("Only a possible duplicate line can be merged.");
        const from = issue.line;
        const into = await tx.misLine.findFirst({ where: { id: d.candidateId, companyId: cid } });
        if (!from || !into) throw new UserError("One of the lines no longer exists. Reload the page.");
        await mergeLineInto(tx, cid, from, into, issue.id, me.id);
        await audit(tx, cid, me.id, [{ note: `Data issue fixed: "${from.label}" merged into "${into.label}"` }]);
      },
      { timeout: 120_000 },
    );
    if (f.data.action === "merge") replanIfStale(cid); // a line merged away: the dashboard plan is redone in the background
    return null;
  });
}

/** Plan again (SPEC §15.17 phase 3): the model reads the consolidated line list and proposes the dashboard; code checks it. */
export async function planDashboard(companyId: string) {
  return run<{ dropped: number }>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    await investedCompany(cid);
    if (!aiConfigured) throw new UserError("AI is not set up. Add an OPENROUTER_API_KEY to plan dashboards.");
    try {
      const r = await makePlan(cid, me.id);
      return { dropped: r.dropped };
    } catch (e) {
      if (e instanceof AiError) throw new UserError(e.code === "no_credits" ? e.message : "The plan could not be made. Try again in a minute.");
      throw e;
    }
  });
}

const removeZ = z.discriminatedUnion("what", [
  z.object({ what: z.literal("metric"), id: z.string().min(1).max(60) }),
  z.object({ what: z.literal("chart"), index: z.number().int().min(0).max(20) }),
]);

/** Removes a metric (and its trend) or a chart from the company's dashboard, with a History row. */
export async function removeFromDashboard(companyId: string, item: z.input<typeof removeZ>) {
  return run<DashPlan>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const it = removeZ.parse(item);
    await investedCompany(cid);
    const lines = await mainLines(cid);
    const current = (await storedPlan(cid, lines))?.plan ?? defaultPlan(lines);
    let note: string;
    let next: DashPlan;
    if (it.what === "metric") {
      const m = current.metrics.find((x) => x.id === it.id);
      if (!m) throw new UserError("That metric is no longer on the dashboard. Reload the page.");
      next = { ...current, metrics: current.metrics.filter((x) => x.id !== it.id), charts: current.charts.filter((c) => c.metric !== it.id) };
      note = `Numbers dashboard: removed the metric "${m.label}"`;
    } else {
      const c = current.charts[it.index];
      if (!c) throw new UserError("That chart is no longer on the dashboard. Reload the page.");
      next = { ...current, charts: current.charts.filter((_, i) => i !== it.index) };
      note = `Numbers dashboard: removed the chart "${c.title}"`;
    }
    return savePlan(cid, next, me.id, note);
  });
}
