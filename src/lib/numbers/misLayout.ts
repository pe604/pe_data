import "server-only";
import { db } from "@/lib/db";
import { latestMis } from "@/lib/domain/latestFormat";
import { buildMisLayout, cellPeriod, type LayoutCandidate, type MisLayout } from "@/lib/domain/misLayout";
import type { LineKind } from "@/lib/domain/misHistory";
import { figure } from "@/lib/domain/statements";
import { readWorkbook } from "@/lib/mis/excelGrid";
import { storage } from "@/lib/storage";
import { todayISO } from "@/lib/domain/dates";
import { loadReadingProfile } from "./readingProfile";

// "As in the MIS" (SPEC §15.18): the layout of a company's latest MIS workbook, tied to its lines by their figures, kept
// in AppSetting (one JSON per company; it holds labels and line ids, and figures only for rows no line ties to).
// Rebuilt after every Excel MIS read. Logs ids and counts only.

const EXCEL = /\.(xlsx|xlsm)$/i;
const key = (companyId: string) => `numbers:mis-layout:${companyId}`;

/** Rebuilds and saves the layout from the latest Excel MIS. Returns it, or null when the company has none. */
export async function refreshMisLayout(companyId: string): Promise<MisLayout | null> {
  const lines = await db.misLine.findMany({
    where: { companyId, entity: "" },
    select: { id: true, label: true, unit: true, kind: true, values: { select: { period: true, value: true } }, readings: { select: { fileId: true, period: true, value: true, source: true } } },
  });
  const spans = new Map<string, { source: string; periods: Set<string> }>();
  for (const l of lines)
    for (const r of l.readings) {
      const s = spans.get(r.fileId) ?? { source: r.source, periods: new Set<string>() };
      s.periods.add(r.period);
      spans.set(r.fileId, s);
    }
  const files = await db.file.findMany({ where: { id: { in: [...spans.keys()] } }, select: { id: true, originalName: true, storageKey: true, uploadedAt: true } });
  const excel = files.filter((f) => EXCEL.test(f.originalName));
  const latestId = latestMis(excel.map((f) => ({ fileId: f.id, source: spans.get(f.id)?.source ?? "", periods: [...(spans.get(f.id)?.periods ?? [])], uploadedAt: f.uploadedAt.toISOString() })));
  const file = excel.find((f) => f.id === latestId);
  if (!file) {
    await db.appSetting.deleteMany({ where: { key: key(companyId) } });
    return null;
  }
  const sheets = await readWorkbook(await storage().read(file.storageKey));
  // Every period the sheets name, so a line's quarters and years are compared as the page shows them (worked out from
  // months where no file gave the quarter).
  const periods = new Set<string>();
  for (const s of sheets) for (const cells of s.rows.values()) for (const g of cells.values()) if (g.num === null) {
    const p = cellPeriod(g.text);
    if (p) periods.add(p);
  }
  const candidates: LayoutCandidate[] = lines.map((l) => {
    const data = { kind: l.kind as LineKind, values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])) };
    const shown: Record<string, number> = { ...data.values };
    for (const p of periods) {
      const f = shown[p] === undefined ? figure(data as Parameters<typeof figure>[0], p) : null;
      if (f) shown[p] = f.value;
    }
    return { id: l.id, label: l.label, unit: l.unit, values: [shown,
      Object.fromEntries(l.readings.filter((r) => r.fileId === file.id).map((r) => [r.period, Number(r.value)])),
    ] };
  });
  const layout = buildMisLayout({ id: file.id, name: file.originalName }, sheets, candidates, { profile: await loadReadingProfile(companyId), asOf: todayISO().slice(0, 7) });
  const value = JSON.stringify(layout);
  await db.appSetting.upsert({ where: { key: key(companyId) }, create: { key: key(companyId), value }, update: { value } });
  return layout;
}

/** The saved layout, or null. */
export async function loadMisLayout(companyId: string): Promise<MisLayout | null> {
  const s = await db.appSetting.findUnique({ where: { key: key(companyId) } });
  if (!s) return null;
  try {
    return JSON.parse(s.value) as MisLayout;
  } catch {
    return null;
  }
}
