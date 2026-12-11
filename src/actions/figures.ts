"use server";

// Data issues on a company's figures (SPEC §15.17): list them and fix them. Every action starts with requireRole()
// and a zod schema, and writes a History row in the same transaction. Never log figures or labels.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { comparePeriods, periodLabel } from "@/lib/domain/misHistory";
import { SOURCE_LABELS } from "@/lib/domain/figures";
import { derivationZ, derivedTip } from "@/lib/domain/numbersRules";
import { AiError } from "@/lib/ai/provider";
import { defaultPlan, type DashPlan } from "@/lib/domain/dashPlan";
import { workedEbitda, type StatementLine } from "@/lib/domain/statements";
import type { LinkItem, UnitItem } from "@/lib/domain/lineLinks";
import { aiConfigured } from "@/lib/env";
import { mergeLineInto } from "@/lib/mis/store";
import type { MisLayout } from "@/lib/domain/misLayout";
import { autoPnl, pnlSpecZ, type PnlSpec } from "@/lib/domain/pnlSpec";
import { loadReadingProfile } from "@/lib/numbers/readingProfile";
import { loadMisLayout } from "@/lib/numbers/misLayout";
import { loadBsSetting } from "@/lib/numbers/bsMap";
import { proposeBsSetting, withReadings, type BsSetting } from "@/lib/domain/balanceSheet";
import { parseBasis, type BasisSetting } from "@/lib/domain/basis";
import { mainLines, makePlan, replanIfStale, savePlan, storedPlan } from "@/lib/numbers/plan";
import { loadFlowMap } from "@/lib/server/flowMap";
import type { FlowMap } from "@/lib/domain/moneyFlowMaps";
import { run, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { investedCompany } from "@/lib/server/results";

const id = z.string().min(1).max(40);

export interface IssueItem {
  /** The first issue of the group */
  id: string;
  /** Every issue it stands for (a disagreement over several periods is one item) */
  ids: string[];
  kind: "CONFLICT" | "SUM" | "UNIT" | "MAYBE_SAME" | "UNPLACED" | "MAP";
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  lineId: string | null;
  line: string | null;
  section: string | null;
  periods: string[];
  /** One sentence on what was found */
  title: string;
  /** For disagreements: each file, whether it is shown now, and how far it is from the figure shown */
  choices: { value: number | null; source: string; fileName: string | null; fileId: string | null; shown: boolean; detail: string }[];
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
  /** MAP: one sentence for the whole issue (a person's wording), and a note per period */
  text?: string;
  notes?: string[];
};

function titleOf(kind: string, d: Detail, line: string | null, period: string | null): string {
  const p = period ? periodLabel(period) : "";
  // An issue worded for the company (2026-12-03: a power of ten no sum decides; a sheet that repeats a quarter).
  if (d.text && kind !== "MAP") return d.text;
  switch (kind) {
    case "CONFLICT":
      return `${line ?? "A line"}, ${p}: ${(d.others?.length ?? 0) + 1} files give different figures.`;
    case "UNIT":
      return `${d.row ?? line ?? "A row"} in ${d.fileName ?? "a file"} looks off by ${d.factor && d.factor >= 1 ? `${d.factor}x` : `1/${Math.round(1 / (d.factor ?? 1))}`} (a unit read wrongly?). Not saved.`;
    case "SUM":
      return `${d.row ?? line ?? "A row"} in ${d.fileName ?? "a file"}: the figures don't add up.`;
    case "MAYBE_SAME":
      return `"${d.row ?? line}" from ${d.fileName ?? "a file"} may be the same as "${d.candidate}" (${d.candidateSection}), but ${d.why ?? "they differ"}. Kept as its own line.`;
    case "MAP":
      return d.text ?? `${line ?? "A line"}: its business map links don't tie in ${d.notes?.length ?? 0} ${d.notes?.length === 1 ? "period" : "periods"}.`;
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
  /** The dashboard plan (phase 3), re-checked against today's consolidated lines; null until one is made */
  plan: { plan: DashPlan; model: string; updatedAt: string; stale: boolean } | null;
  /** Whether Plan again can run (an AI key is set) */
  canPlan: boolean;
  /** The business map (SPEC §15.18): links between lines, and the business units */
  links: LinkItem[];
  units: UnitItem[];
  /** "As in the MIS" (SPEC §15.18): the latest Excel MIS's layout, tied to the lines; null when there is none */
  misLayout: MisLayout | null;
  /** The P&L as the team set it from the latest MIS (SPEC §15.18); null for the standard P&L */
  pnlSpec: PnlSpec | null;
  /** "<lineId>|<period>" of a derived figure → its tooltip ("Derived: …, from these files"), SPEC §15.20 */
  derived: Record<string, string>;
  /**
   * The balance sheet setting (SPEC §15.17): the stored one, else the one proposed from the lines (2026-12-11, every
   * company in Screener's layout), whose tiles keep their own lines; null only when there are no lines at all.
   */
  bsSetting: BsSetting | null;
  /** Whether bsSetting is proposed (not stored): it maps the lines only and never switches a tile */
  bsProposed: boolean;
  /** The accounting basis of the columns (SPEC §15.20, 2026-12-11), shown under the headings; null when not set */
  basis: BasisSetting | null;
  /** The company's own money flow map (AppSetting "moneyflow:<id>"); null for none, "unreadable" when it doesn't read */
  flowMap: FlowMap | "unreadable" | null;
}

const unitsZ = z.array(z.object({ name: z.string(), revenue: z.array(z.string()), netOf: z.string().max(60).optional() }).passthrough());

/** Everything the full-page numbers view needs (SPEC §15.17): every entity's lines with the figures shown. */
export async function getStatements(companyId: string) {
  return run<StatementsData>(async () => {
    await requireRole();
    const cid = id.parse(companyId);
    const c = await investedCompany(cid);
    const [lines, issues, links, unitMap, misLayout, specRow, bsSetting, basisRow, flowMap] = await Promise.all([
      db.misLine.findMany({ where: { companyId: cid }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { values: { select: { period: true, value: true, source: true, derivation: true, sourceFileId: true } } } }),
      loadIssues(cid, true),
      db.lineLink.findMany({ where: { companyId: cid }, select: { groupId: true, parentId: true, childId: true, op: true, sign: true, source: true, driverKind: true, verifiedPeriods: true } }),
      db.businessUnitMap.findUnique({ where: { companyId: cid }, select: { units: true } }),
      loadMisLayout(cid),
      db.appSetting.findUnique({ where: { key: `numbers:pnl-spec:${cid}` } }),
      loadBsSetting(cid),
      db.appSetting.findUnique({ where: { key: `numbers:basis:${cid}` } }),
      loadFlowMap(cid),
    ]);
    let pnlSpec: PnlSpec | null = null;
    try {
      const p = specRow ? pnlSpecZ.safeParse(JSON.parse(specRow.value)) : null;
      pnlSpec = p?.success ? p.data : null;
    } catch {
      pnlSpec = null;
    }
    const units = unitsZ.safeParse(unitMap?.units ?? []);
    const entities = [...new Set(lines.map((l) => l.entity))].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
    const plain: StatementLine[] = lines.map((l) => ({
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
        sources: Object.fromEntries(l.values.map((v) => [v.period, v.source])),
        files: Object.fromEntries(l.values.flatMap((v) => (v.sourceFileId ? [[v.period, v.sourceFileId] as const] : []))),
      }));
    // Screener's balance sheet for every company (2026-12-11): the stored setting, else the one proposed from the lines,
    // with no tile switched (settings only pick the tiles' source; without one, tiles keep today's figures).
    const setting = bsSetting ?? (lines.length ? proposeBsSetting(plain).setting : null);
    // Every file's figure on the balance lines the setting maps: a balance sheet column is read from one file only.
    const bsIds = setting ? Object.entries(setting.map).filter(([, v]) => v !== "skip").map(([k]) => k) : [];
    const readingRows = bsIds.length ? await db.misReading.findMany({ where: { lineId: { in: bsIds }, line: { companyId: cid } }, select: { lineId: true, period: true, fileId: true, value: true, source: true } }) : [];
    const read = withReadings(plain, readingRows.map((r) => ({ ...r, value: Number(r.value) })));
    // Derived figures (SPEC §15.20): the tooltip names the files the inputs came from; a null derivation still says "Derived".
    const derivedRows = lines.flatMap((l) => l.values.filter((v) => v.source === "DERIVED").map((v) => ({ key: `${l.id}|${v.period}`, d: v.derivation })));
    const derivedIds = [...new Set(derivedRows.flatMap((r) => { const p = derivationZ.safeParse(r.d); return p.success ? p.data.inputFiles : []; }))];
    const fileRows = derivedIds.length ? await db.file.findMany({ where: { id: { in: derivedIds }, companyId: cid }, select: { id: true, originalName: true } }) : [];
    const fileNames = new Map(fileRows.map((f) => [f.id, f.originalName]));
    const derived = Object.fromEntries(derivedRows.map((r) => [r.key, derivedTip(r.d, fileNames)]));
    // EBITDA worked out where the files give none (audited statements only); not a stored line, so not in the plan's lines.
    const all = [...read, ...entities.map((e) => workedEbitda(read, e)).filter((l): l is StatementLine => l !== null)];
    const main = read.filter((l) => l.entity === "" && Object.keys(l.values).length);
    // The P&L as the latest MIS sets it out (SPEC §15.18, 2026-12-04): the team's where set, else read from the layout.
    if (!pnlSpec) pnlSpec = autoPnl(misLayout, all, await loadReadingProfile(cid)).spec;
    const plan = await storedPlan(cid, main);
    // Missing or out of date: re-planned in the background; the page shows the stored plan and never waits on the AI.
    if (main.length && (!plan || plan.stale)) replanIfStale(cid);
    return {
      company: c.name,
      entities: entities.length ? entities : [""],
      lines: all,
      plan,
      canPlan: aiConfigured,
      links: links.map((l) => ({
        groupId: l.groupId,
        parentId: l.parentId,
        childId: l.childId,
        op: l.op as LinkItem["op"],
        sign: l.sign,
        source: l.source as LinkItem["source"],
        driverKind: l.driverKind,
        verified: l.verifiedPeriods,
      })),
      units: units.success ? units.data.map((u) => ({ name: u.name, revenue: u.revenue, ...(u.netOf ? { netOf: u.netOf } : {}) })) : [],
      issueKeys: issues.filter((i) => i.lineId && i.period).map((i) => `${i.lineId}|${i.period}`),
      openIssues: toItems(issues).length,
      misLayout,
      pnlSpec,
      derived,
      bsSetting: setting,
      bsProposed: !bsSetting && !!setting,
      basis: parseBasis(basisRow?.value),
      flowMap,
    };
  });
}

type IssueRow = Awaited<ReturnType<typeof loadIssues>>[number];
const loadIssues = (cid: string, open: boolean) =>
  db.misIssue.findMany({
    where: { companyId: cid, status: open ? "OPEN" : { not: "OPEN" } },
    include: { line: { select: { label: true, section: true } } },
    orderBy: open ? [{ kind: "asc" }, { createdAt: "desc" }] : { updatedAt: "desc" },
    take: open ? 3000 : 60,
  });

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] ?? 0) : 0;
};
/** "12% higher", "8% lower", "the same" for a figure against the one shown. */
const gapText = (ratio: number) => (Math.abs(ratio - 1) < 0.005 ? "the same" : `${Math.round(Math.abs(ratio - 1) * 100)}% ${ratio > 1 ? "higher" : "lower"}`);

/**
 * One item per issue, except disagreements between files: those are grouped by line and by the files involved, so a
 * file that counts a line differently for 8 months is one item, fixed in one go (SPEC §15.17).
 */
function toItems(rows: IssueRow[]): IssueItem[] {
  const items: IssueItem[] = [];
  const groups = new Map<string, IssueRow[]>();
  for (const i of rows) {
    const d = (i.detail ?? {}) as Detail;
    if (i.kind === "CONFLICT" && i.status === "OPEN" && d.shown) {
      // One item per set of files that disagree (SPEC §15.17, 2026-12-01): two result notes that differ on nine lines
      // are one decision ("use this file for all"), not nine.
      const k = [d.shown.fileName ?? "hand", ...(d.others ?? []).map((o) => o.fileName)].sort().join("|");
      groups.set(k, [...(groups.get(k) ?? []), i]);
      continue;
    }
    items.push({
      id: i.id,
      ids: [i.id],
      kind: i.kind as IssueItem["kind"],
      status: i.status as IssueItem["status"],
      lineId: i.lineId,
      line: i.line?.label ?? null,
      section: i.line?.section ?? null,
      periods: i.period ? [i.period] : [],
      title: titleOf(i.kind, d, i.line?.label ?? null, i.period),
      choices: [],
      candidate: i.kind === "MAYBE_SAME" && d.candidateId ? { id: d.candidateId, label: d.candidate ?? "", section: d.candidateSection ?? "" } : null,
      flags: i.kind === "MAP" ? (d.notes ?? []).slice(-8) : (d.flags ?? []),
      note: i.note,
      createdAt: i.createdAt.toISOString(),
    });
  }
  for (const g of groups.values()) {
    const first = g[0];
    if (!first) continue;
    const periods = g.map((i) => i.period ?? "").filter(Boolean).sort(comparePeriods);
    // Each file: in how many of these periods it is the figure shown, and how far it is from the figure shown.
    const files = new Map<string, { source: string; fileName: string | null; fileId: string | null; shown: number; ratios: number[]; value: number | null }>();
    for (const i of g) {
      const d = (i.detail ?? {}) as Detail;
      if (!d.shown) continue;
      const sk = d.shown.fileName ?? "hand";
      const s = files.get(sk) ?? { source: d.shown.source, fileName: d.shown.fileName, fileId: null, shown: 0, ratios: [], value: d.shown.value };
      s.shown++;
      files.set(sk, s);
      for (const o of d.others ?? []) {
        const f = files.get(o.fileName) ?? { source: o.source, fileName: o.fileName, fileId: o.fileId, shown: 0, ratios: [], value: o.value };
        f.fileId = o.fileId;
        if (d.shown.value) f.ratios.push(o.value / d.shown.value);
        files.set(o.fileName, f);
      }
    }
    const one = g.length === 1;
    const names = [...new Set(g.map((i) => i.line?.label ?? "a line"))];
    const line = names.length === 1 ? (names[0] ?? "A line") : `${names.length} lines (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""})`;
    const uniq = [...new Set(periods)];
    const span = uniq.length > 1 ? `${periodLabel(uniq[0] ?? "")} to ${periodLabel(uniq[uniq.length - 1] ?? "")}` : periodLabel(uniq[0] ?? "");
    items.push({
      id: first.id,
      ids: g.map((i) => i.id),
      kind: "CONFLICT",
      status: "OPEN",
      lineId: first.lineId,
      line: first.line?.label ?? null,
      section: first.line?.section ?? null,
      periods,
      title:
        names.length > 1
          ? `${files.size} files give different figures for ${line}, ${span}.`
          : `${line}: ${files.size} files give different figures for ${one ? span : `${uniq.length} periods (${span})`}.`,
      choices: [...files.values()].map((f) => ({
        value: one ? f.value : null,
        source: SOURCE_LABELS[f.source] ?? f.source,
        fileName: f.fileName,
        fileId: f.fileId,
        shown: f.shown > 0,
        detail: f.shown > 0 ? (one ? "shown now" : `shown now for ${f.shown} of ${g.length}`) : `${gapText(median(f.ratios))} than shown${one ? "" : " (typical)"}`,
      })),
      candidate: null,
      flags: [],
      note: null,
      createdAt: first.createdAt.toISOString(),
    });
  }
  return items;
}

/** The company's data issues: open first (disagreements grouped), then the last closed ones. */
export async function listIssues(companyId: string) {
  return run<IssueItem[]>(async () => {
    await requireRole();
    const cid = id.parse(companyId);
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
