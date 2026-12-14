"use server";

// Company file → Analyse (2026-12-11): the company's story, from its stored data file (AppSetting "analyse:<id>")
// and its own money flow. Read only. Starts with requireRole() and a zod schema; never logs figures or words.
import { z } from "zod";
import { requireCompany } from "@/lib/server/access";
import { db } from "@/lib/db";
import { analyseCo, analyseFileZ, story, type AnalyseCo, type AnalyseFile } from "@/lib/domain/analyse";
import { todayISO } from "@/lib/domain/dates";
import { headlineLines } from "@/lib/domain/headline";
import { periodLabel } from "@/lib/domain/misHistory";
import { companyFlows } from "@/lib/domain/moneyFlow";
import { autoPnl, pnlSpecZ, type PnlSpec } from "@/lib/domain/pnlSpec";
import { workedEbitda, type StatementLine } from "@/lib/domain/statements";
import { loadMisLayout } from "@/lib/numbers/misLayout";
import { loadReadingProfile } from "@/lib/numbers/readingProfile";
import { runRead } from "@/lib/server/action";
import { loadFlowMap } from "@/lib/server/flowMap";
import { investedCompany } from "@/lib/server/results";

const id = z.string().min(1).max(40);

/** The setting key of a company's Analyse data file */
const fileKey = (cid: string) => `analyse:${cid}`;

export interface AnalyseData {
  /** Null when the company has no data file yet (or it doesn't read) */
  co: AnalyseCo | null;
  /** The stored file is there but doesn't match the expected shape */
  unreadable: boolean;
}

/**
 * `standard` (the full Numbers page's Analyse view, not the drawer's tab): a company without a data file gets the
 * standard charts its money flow supports (chapters by business model), or none when it has fewer than two quarters
 * that tie.
 */
export async function getAnalyse(companyId: string, standard = false) {
  return runRead<AnalyseData>(async () => {
    const cid = id.parse(companyId);
    await requireCompany(cid);
    const std = z.boolean().parse(standard);
    const c = await investedCompany(cid);
    const row = await db.appSetting.findUnique({ where: { key: fileKey(cid) } });
    if (!row && !std) return { co: null, unreadable: false };
    let file: AnalyseFile | null = null;
    if (row) {
      let parsed: ReturnType<typeof analyseFileZ.safeParse> | null = null;
      try {
        parsed = analyseFileZ.safeParse(JSON.parse(row.value));
      } catch {
        parsed = null;
      }
      if (!parsed?.success) return { co: null, unreadable: true };
      file = parsed.data;
    }

    // The money flow, as Numbers builds it: the main entity's lines, the team's P&L (else the layout's), worked EBITDA.
    const [lines, specRow, misLayout, flowMap] = await Promise.all([
      db.misLine.findMany({ where: { companyId: cid, entity: "" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { values: { select: { period: true, value: true, source: true } } } }),
      db.appSetting.findUnique({ where: { key: `numbers:pnl-spec:${cid}` } }),
      loadMisLayout(cid),
      loadFlowMap(cid),
    ]);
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
    }));
    const worked = workedEbitda(plain, "");
    const all = worked ? [...plain, worked] : plain;
    let spec: PnlSpec | null = null;
    try {
      const p = specRow ? pnlSpecZ.safeParse(JSON.parse(specRow.value)) : null;
      spec = p?.success ? p.data : null;
    } catch {
      spec = null;
    }
    if (!spec) spec = autoPnl(misLayout, all, await loadReadingProfile(cid)).spec;
    const { flows, map } = companyFlows(flowMap === "unreadable" ? null : flowMap, all, spec, headlineLines(all, spec, ""), "Q", todayISO().slice(0, 7));
    if (file) return { co: analyseCo(c.id, c.name, file, flows, periodLabel, map.ebitdaLabel), unreadable: false };
    const co = analyseCo(c.id, c.name, analyseFileZ.parse({ v: 1, model: map.model, quarters: [] }), flows, periodLabel, map.ebitdaLabel);
    return { co: co.quarters.length >= 2 && story(co).steps.length > 0 ? co : null, unreadable: false };
  });
}
