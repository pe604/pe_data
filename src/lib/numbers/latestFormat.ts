import "server-only";
import { forCompany } from "@/lib/ai/costLog";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { proposeFormatMap, type FormatLine } from "@/lib/ai/formatMap";
import { fills, latestMis, proves, renameFits, type Values } from "@/lib/domain/latestFormat";
import { figure } from "@/lib/domain/statements";
import { settleMany } from "@/lib/mis/store";
import { audit } from "@/lib/server/company";

// The latest MIS's format, carried back (SPEC §15.18, the team, 2026-12-04). The newest MIS's rows are the company's
// format. Rows only older files gave are matched onto them (one model call, names only), each match is proved on the
// figures (every shared period adds up, at least two), and a proven match fills only the periods the format row has no
// figure for, as readings of the files those figures came from. Standard lines (revenue, EBITDA, PAT, …) and margins
// are left alone: they already come first from statements and results. Logs ids and counts only.

const READ_SOURCES = new Set(["MIS", "RESULT", "STATEMENT"]);

export interface FormatReport {
  latestFile: string | null;
  format: number;
  older: number;
  proposed: number;
  proven: number;
  /** Of the proven: renames kept on size (no shared period) */
  renames: number;
  filled: number;
  /** Per proven match, for the person running the script: labels and counts, no figures */
  detail: string[];
  cached: boolean;
}

/** Carries the latest MIS's format back for one company. Dry run unless write; the model is called at most once. */
export async function applyLatestFormat(companyId: string, userId: string, opts: { write: boolean }): Promise<FormatReport> {
  const report: FormatReport = { latestFile: null, format: 0, older: 0, proposed: 0, proven: 0, renames: 0, filled: 0, detail: [], cached: false };
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, sector: { select: { name: true } } } });
  const lines = await db.misLine.findMany({
    where: { companyId, entity: "" },
    select: {
      id: true, section: true, label: true, unit: true, unitLabel: true, kind: true, std: true,
      values: { select: { period: true, value: true, source: true, sourceFileId: true } },
      readings: { select: { fileId: true, period: true, source: true } },
    },
  });
  // The latest MIS: the MIS file whose figures reach furthest.
  const byFile = new Map<string, { source: string; periods: Set<string> }>();
  for (const l of lines)
    for (const r of l.readings) {
      const f = byFile.get(r.fileId) ?? { source: r.source, periods: new Set<string>() };
      f.periods.add(r.period);
      byFile.set(r.fileId, f);
    }
  const uploaded = new Map((await db.file.findMany({ where: { id: { in: [...byFile.keys()] } }, select: { id: true, uploadedAt: true } })).map((f) => [f.id, f.uploadedAt.toISOString()]));
  const latest = latestMis([...byFile].map(([fileId, f]) => ({ fileId, source: f.source, periods: [...f.periods], uploadedAt: uploaded.get(fileId) ?? "" })));
  report.latestFile = latest;
  if (!latest) return report;

  // Splits and KPIs only: standard lines and margins keep their own rules.
  const eligible = lines.filter((l) => !l.std && l.kind !== "RATIO");
  const format = eligible.filter((l) => l.readings.some((r) => r.fileId === latest));
  const formatIds = new Set(format.map((l) => l.id));
  const older = eligible.filter((l) => !formatIds.has(l.id) && l.values.length);
  report.format = format.length;
  report.older = older.length;
  if (!format.length || !older.length) return report;

  const asFormat = (l: (typeof lines)[number]): FormatLine => ({ id: l.id, section: l.section, label: l.label, unit: l.unit, unitLabel: l.unitLabel, kind: l.kind });
  // The model's answer is kept for the same latest file and the same rows, so a re-run costs nothing.
  const cacheKey = `numbers:format-map:${companyId}`;
  const sig = createHash("sha256").update([latest, ...format.map((l) => l.id).sort(), "|", ...older.map((l) => l.id).sort()].join(",")).digest("hex");
  const cached = await db.appSetting.findUnique({ where: { key: cacheKey } });
  let matches: { target: string; parts: string[] }[];
  const hit = cached ? (JSON.parse(cached.value) as { sig: string; matches: { target: string; parts: string[] }[] }) : null;
  if (hit?.sig === sig) {
    matches = hit.matches;
    report.cached = true;
  } else {
    matches = await forCompany(companyId, () => proposeFormatMap({ name: company.name, sector: company.sector?.name ?? null }, format.map(asFormat), older.map(asFormat)));
    await db.appSetting.upsert({ where: { key: cacheKey }, create: { key: cacheKey, value: JSON.stringify({ sig, matches }) }, update: { value: JSON.stringify({ sig, matches }) } });
  }
  report.proposed = matches.length;

  const byId = new Map(lines.map((l) => [l.id, l]));
  const valuesOf = (l: (typeof lines)[number]): Values => Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)]));
  const adds: { lineId: string; period: string; value: number; fileId: string; source: string; rowLabel: string }[] = [];
  for (const m of matches) {
    const target = byId.get(m.target);
    const parts = m.parts.map((id) => byId.get(id)).filter((p): p is (typeof lines)[number] => !!p);
    if (!target || !parts.length || !formatIds.has(target.id)) continue;
    // Same kind of figure only: money with money in the same unit, counts in the same unit label.
    if (parts.some((p) => p.unit !== target.unit || p.kind !== target.kind || (p.unit === "NUM" && p.unitLabel !== target.unitLabel))) continue;
    const tv = valuesOf(target);
    const pv = parts.map(valuesOf);
    const proof = proves(tv, pv);
    const rename = proof.shared === 0 ? renameFits(tv, pv) : { ok: false, periods: 0 };
    const name = `${target.label} ← ${parts.map((p) => p.label).join(" + ")}`;
    if (!proof.ok && !rename.ok) {
      report.detail.push(proof.shared ? `not proven: ${name} (${proof.tied} of ${proof.shared} shared periods add up)` : `not placed: ${name} (no shared period, and the old figures are not the same size)`);
      continue;
    }
    report.proven++;
    if (rename.ok) report.renames++;
    const data = { kind: target.kind as "FLOW" | "STOCK", values: tv } as Parameters<typeof figure>[0];
    const got = fills(tv, pv, (p) => figure(data, p) !== null);
    let n = 0;
    for (const g of got) {
      // The reading belongs to the file the parts' figure came from (each part's shown figure, the first one's file).
      const src = parts.map((p) => p.values.find((v) => v.period === g.period)).find((v) => v?.sourceFileId && READ_SOURCES.has(v.source));
      if (!src?.sourceFileId) continue;
      adds.push({ lineId: target.id, period: g.period, value: g.value, fileId: src.sourceFileId, source: src.source, rowLabel: `Carried back: ${parts.map((p) => p.label).join(" + ")}`.slice(0, 190) });
      n++;
    }
    report.detail.push(`${rename.ok ? "renamed" : "proven"}: ${name} (${rename.ok ? "no shared period, same size" : `${proof.shared} periods add up`}); fills ${n} period${n === 1 ? "" : "s"}`);
  }
  report.filled = adds.length;
  if (!opts.write || !adds.length) return report;

  await db.$transaction(
    async (tx) => {
      const pairs: { lineId: string; period: string }[] = [];
      for (const a of adds) {
        const ex = await tx.misReading.findUnique({ where: { lineId_period_fileId: { lineId: a.lineId, period: a.period, fileId: a.fileId } } });
        if (ex) continue;
        await tx.misReading.create({ data: { lineId: a.lineId, period: a.period, value: a.value, source: a.source, fileId: a.fileId, rowLabel: a.rowLabel } });
        pairs.push({ lineId: a.lineId, period: a.period });
      }
      if (!pairs.length) return;
      await settleMany(tx, companyId, pairs, userId);
      await audit(tx, companyId, userId, [{ note: `Older quarters filled into the latest MIS's rows (${pairs.length} figures, ${report.proven} proven matches)` }]);
    },
    { timeout: 600_000, maxWait: 30_000 },
  );
  return report;
}
