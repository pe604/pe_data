import "server-only";
import { forCompany } from "@/lib/ai/costLog";
import { proposePlan } from "@/lib/ai/dashPlan";
import { checkPlan, linesKey, planZ, type DashPlan } from "@/lib/domain/dashPlan";
import type { StatementLine } from "@/lib/domain/statements";
import { db } from "@/lib/db";
import { systemUser } from "@/lib/auth/session";
import { aiConfigured, numbersModel } from "@/lib/env";
import { UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";

// The dashboard plan (SPEC §15.17 phase 3): made by a model from the consolidated line list, checked by code, stored
// per company. Used by the server action (Plan again), the background re-plan below and scripts/numbers-plan.mts.

/** A company's consolidated lines that have figures, as the tables and the plan need them. */
export async function mainLines(companyId: string): Promise<StatementLine[]> {
  const rows = await db.misLine.findMany({
    where: { companyId, entity: "" },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: { values: { select: { period: true, value: true } } },
  });
  return rows
    .filter((l) => l.values.length)
    .map((l) => ({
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
    }));
}

/** The stored plan, re-checked against today's lines (a line merged or removed since drops out of the plan). */
export async function storedPlan(companyId: string, lines: StatementLine[]) {
  const row = await db.dashPlan.findUnique({ where: { companyId } });
  if (!row) return null;
  const parsed = planZ.safeParse(row.plan);
  const checked = parsed.success ? checkPlan(parsed.data, lines) : null;
  if (!checked) return null;
  // A plan made before the P&L layout and segments existed (2026-12-02) is out of date: the page plans again.
  const old = !row.plan || typeof row.plan !== "object" || !("pnl" in row.plan) || !("segments" in row.plan) || !("ratios" in row.plan);
  return { plan: checked.plan, model: row.model, updatedAt: row.updatedAt.toISOString(), stale: old || row.linesKey !== linesKey(lines) };
}

/** Asks the model for a plan, checks it and saves it, with a History row. Returns how many items were dropped. */
export async function makePlan(companyId: string, userId: string): Promise<{ plan: DashPlan; dropped: number }> {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { name: true, subSector: true, sector: { select: { name: true } } } });
  if (!c) throw new UserError("That company no longer exists. Reload the page.");
  const lines = await mainLines(companyId);
  if (!lines.length) throw new UserError("There are no figures to plan a dashboard from yet.");
  const raw = await forCompany(companyId, () => proposePlan({ name: c.name, sector: c.sector?.name ?? null, subSector: c.subSector }, lines));
  const checked = checkPlan(raw, lines);
  if (!checked) throw new UserError("The plan named no lines this company has. Try again.");
  const key = linesKey(lines);
  await db.$transaction(async (tx) => {
    await tx.dashPlan.upsert({
      where: { companyId },
      create: { companyId, plan: checked.plan, linesKey: key, model: numbersModel, updatedById: userId },
      update: { plan: checked.plan, linesKey: key, model: numbersModel, updatedById: userId },
    });
    await audit(tx, companyId, userId, [{ note: `Numbers dashboard planned (${checked.plan.metrics.length} metrics, ${checked.plan.charts.length} charts)` }]);
  });
  return checked;
}

// ─── Background re-plan (performance audit, 2026-12-03) ─────────────────────
// The Numbers page used to ask the model for a plan on open when the stored one was out of date (5 to 20 s). Now the
// page shows the stored plan and never waits: a re-plan runs here, in the background, after the lines change and when
// a page finds the plan missing or out of date. One at a time per company; a change during a run plans once more.

const g = globalThis as unknown as { __replan?: Map<string, boolean> };

/** Fire-and-forget: re-plan a company's dashboard if its plan is missing or out of date. Never throws. */
export function replanIfStale(companyId: string): void {
  if (!aiConfigured) return;
  g.__replan ??= new Map();
  const running = g.__replan;
  if (running.has(companyId)) {
    running.set(companyId, true); // plan again when this run ends
    return;
  }
  running.set(companyId, false);
  void (async () => {
    try {
      do {
        running.set(companyId, false);
        const lines = await mainLines(companyId);
        if (!lines.length) break;
        const stored = await storedPlan(companyId, lines);
        // A plan the team changed by hand (model "team") is re-checked against the lines, never re-planned here: only
        // Plan again replaces it.
        if (stored && (!stored.stale || stored.model === "team")) continue;
        await makePlan(companyId, (await systemUser()).id);
      } while (running.get(companyId));
    } catch (e) {
      console.error("[numbers-plan] background plan failed", companyId, (e as { code?: string })?.code ?? (e as Error)?.name);
    } finally {
      running.delete(companyId);
    }
  })();
}

/** Saves a plan the team changed (an item removed), with a History row. */
export async function savePlan(companyId: string, plan: DashPlan, userId: string, note: string) {
  const lines = await mainLines(companyId);
  const checked = checkPlan(plan, lines);
  if (!checked) throw new UserError("A dashboard needs at least one metric. Plan again instead.");
  const existing = await db.dashPlan.findUnique({ where: { companyId }, select: { model: true, linesKey: true } });
  await db.$transaction(async (tx) => {
    await tx.dashPlan.upsert({
      where: { companyId },
      create: { companyId, plan: checked.plan, linesKey: linesKey(lines), model: "code", updatedById: userId },
      update: { plan: checked.plan, updatedById: userId, ...(existing ? {} : { linesKey: linesKey(lines) }) },
    });
    await audit(tx, companyId, userId, [{ note }]);
  });
  return checked.plan;
}
