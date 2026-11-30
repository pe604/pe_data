import "server-only";
import { db, type Tx } from "@/lib/db";
import type { MisReadDraft } from "@/lib/ai/misRead";
import { proposeTargets } from "@/lib/ai/misMap";
import {
  cleanEntity,
  differs,
  entityFromFileName,
  joinProblem,
  pickReading,
  placeRow,
  sourceOfFile,
  stdByCode,
  unitFactor,
  type LineRef,
  type ReadSource,
  type RowRef,
} from "@/lib/domain/figures";
import { comparePeriods, lineKey, periodLabel } from "@/lib/domain/misHistory";
import { audit } from "@/lib/server/company";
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

async function upsertIssue(tx: Tx, companyId: string, key: string, data: { kind: string; lineId?: string | null; period?: string | null; detail: object }) {
  const existing = await tx.misIssue.findUnique({ where: { companyId_key: { companyId, key } }, select: { status: true, detail: true } });
  // A dismissed issue stays dismissed unless what it is about changed; an open or resolved one is refreshed.
  if (existing?.status === "DISMISSED" && JSON.stringify(existing.detail) === JSON.stringify(data.detail)) return;
  await tx.misIssue.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, kind: data.kind, lineId: data.lineId ?? null, period: data.period ?? null, detail: data.detail as Prisma.InputJsonValue },
    update: { detail: data.detail as Prisma.InputJsonValue, status: "OPEN", note: null, resolvedAt: null, resolvedById: null },
  });
}

/**
 * Recomputes the figure shown for one line and period from its readings (SPEC §15.17): a figure typed or pasted by
 * hand, or one an analyst picked, stays; otherwise statements, then result notes, then the latest MIS. Raises or
 * clears the conflict issue. Returns whether an issue is open.
 */
export async function settle(tx: Tx, companyId: string, lineId: string, period: string, userId: string): Promise<boolean> {
  const readings = await tx.misReading.findMany({ where: { lineId, period }, include: { file: { select: { originalName: true, uploadedAt: true } } } });
  const current = await tx.misValue.findUnique({ where: { lineId_period: { lineId, period } } });
  const key = `CONFLICT:${lineId}:${period}`;
  const rs = readings.map((r) => ({ value: Number(r.value), source: r.source as ReadSource, fileId: r.fileId, fileName: r.file.originalName, uploadedAt: r.file.uploadedAt.toISOString() }));
  const held = current && (current.pinned || current.source === "MANUAL" || current.source === "IMPORT");
  const best = pickReading(rs);
  if (!held) {
    if (best) {
      await tx.misValue.upsert({
        where: { lineId_period: { lineId, period } },
        create: { lineId, period, value: best.value, source: best.source, sourceFileId: best.fileId, updatedById: userId },
        update: { value: best.value, source: best.source, sourceFileId: best.fileId, updatedById: userId },
      });
    } else if (current) {
      await tx.misValue.delete({ where: { id: current.id } });
    }
  }
  const shown = held && current ? { value: Number(current.value), source: current.source, fileName: null as string | null } : best ? { value: best.value, source: best.source, fileName: best.fileName } : null;
  const others = shown ? rs.filter((r) => differs(r.value, shown.value)) : [];
  if (shown && others.length) {
    await upsertIssue(tx, companyId, key, {
      kind: "CONFLICT",
      lineId,
      period,
      detail: { shown, others: others.map((o) => ({ value: o.value, source: o.source, fileName: o.fileName, fileId: o.fileId })) },
    });
    return true;
  }
  await tx.misIssue.updateMany({ where: { companyId, key, status: "OPEN" }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  return false;
}

/**
 * Saves one read file (SPEC §15.17). Rows are placed on lines by name or standard line; the rest are proposed by a model
 * and accepted only when unit, kind and overlapping figures agree. A re-read of the same file replaces its readings.
 */
export async function saveRead(companyId: string, fileId: string, draft: MisReadDraft, userId: string): Promise<SaveSummary> {
  const [company, file] = await Promise.all([
    db.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true } }),
    db.file.findUniqueOrThrow({ where: { id: fileId }, select: { originalName: true, kind: true } }),
  ]);
  const source = sourceOfFile(file.originalName, file.kind);
  // The file's name decides when the reader left the entity blank, so a subsidiary's statements never land in (and,
  // ranking above the MIS, override) the consolidated figures.
  const fileEntity = entityFromFileName(file.originalName);
  const rows = draft.rows
    .filter((r) => r.values.length)
    .map((r) => ({ ...r, entity: cleanEntity(r.entity || fileEntity, company.name), section: r.section.trim(), label: r.label.trim() }));

  // Ask the model only about rows that don't place by name, before the transaction (it takes seconds).
  const before = (await loadLines(db, companyId)).map(toRef);
  const unplaced = rows.filter((r) => !placeRow(r, before));
  let proposals = new Map<string, string>();
  // One retry: an empty or failed answer is usually a passing provider hiccup, and without the mapping a row named
  // differently becomes a second line for a figure the company already has.
  for (let attempt = 1; attempt <= 2 && unplaced.length; attempt++) {
    try {
      proposals = await proposeTargets(company.name, unplaced, before);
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

      // The line each row of this file went to, and what this file wrote where (two rows, one line).
      const rowLine = new Map<string, LineRef>();
      const written = new Map<string, { value: number; row: string }>();
      for (const r of rows) {
        let line: LineRef | undefined;
        const placed = placeRow(r, lines);
        if (placed && "lineId" in placed) line = lines.find((l) => l.id === placed.lineId);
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
          else if (std && !proposed && std.unit === r.unit && (std.kind === r.kind || r.unit === "PCT")) line = await newLine(r, std);
          else {
            line = await newLine(r);
            if (proposed && why) {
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
        if (r.unit === "INR_CR") {
          const off = r.values.map((v) => ({ v, f: line?.values[v.period] !== undefined ? unitFactor(v.value, line.values[v.period] ?? 0) : null })).filter((x) => x.f);
          if (off.length) {
            await upsertIssue(tx, companyId, `UNIT:${line.id}:${fileId}`, {
              kind: "UNIT",
              lineId: line.id,
              detail: { fileName: file.originalName, row: r.label, factor: off[0]?.f, periods: off.map((x) => x.v.period) },
            });
            sum.issues++;
            continue;
          }
        }
        sum.lines++;
        rowLine.set(r.ref, line);
        const clash = r.values.filter((v) => {
          const w = written.get(`${line?.id}|${v.period}`);
          return w && differs(w.value, v.value);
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
          await tx.misReading.upsert({
            where: { lineId_period_fileId: { lineId: line.id, period: v.period, fileId } },
            create: { lineId: line.id, period: v.period, value: v.value, source, fileId, rowLabel: r.label.slice(0, 200) },
            update: { value: v.value, source, rowLabel: r.label.slice(0, 200) },
          });
          touched.set(`${line.id}|${v.period}`, { lineId: line.id, period: v.period });
          sum.figures++;
        }
        // Checks the reader raised (months not adding up to a quarter, a balance unlike its last month, …).
        if (r.flags.length) {
          await upsertIssue(tx, companyId, `SUM:${line.id}:${fileId}`, { kind: "SUM", lineId: line.id, detail: { fileName: file.originalName, row: r.label, flags: r.flags.slice(0, 5) } });
          sum.issues++;
        }
      }
      for (const t of touched.values()) if (await settle(tx, companyId, t.lineId, t.period, userId)) sum.issues++;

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
