// SPEC §15.17 issue rules (2026-12-01): applies the rules to figures already read, with no AI call. Re-settles every
// line and period that has readings (the figure shown, and whether a disagreement needs a person), and closes the
// reader's notes that only say how sure a reading was (or sums off by rounding). Prints counts only.
//   npx tsx --conditions=react-server scripts/figures-resettle.mts [--company "Kimbal"]
import "dotenv/config";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { quietFlag, sameName, sameNameApart, stdFor } from "../src/lib/domain/figures";
import type { LineKind, LineUnit } from "../src/lib/domain/misHistory";
import { mergeLineInto, settleMany, tidyLines } from "../src/lib/mis/store";

const i = process.argv.indexOf("--company");
const only = i > 0 ? process.argv[i + 1]?.toLowerCase() : undefined;

try {
  const me = await systemUser();
  if (!me) throw new Error("No Team user");
  const companies = (await db.company.findMany({ where: { status: "INVESTED" }, select: { id: true, name: true }, orderBy: { name: "asc" } })).filter(
    (c) => !only || c.name.toLowerCase() === only,
  );
  for (const c of companies) {
    const before = await db.misIssue.count({ where: { companyId: c.id, status: "OPEN" } });
    if (!before && !(await db.misLine.count({ where: { companyId: c.id } }))) continue;
    // Lines typed or pasted before standard lines existed get theirs (unless the company already has it).
    const all = await db.misLine.findMany({ where: { companyId: c.id }, select: { id: true, std: true, entity: true, label: true, unit: true, kind: true, section: true } });
    for (const l of all.filter((x) => !x.std)) {
      const s = stdFor(l.label, l.unit as LineUnit, l.kind as LineKind, l.section);
      if (s && !all.some((x) => x.entity === l.entity && x.std === s.code)) {
        await db.misLine.update({ where: { id: l.id }, data: { std: s.code } });
        l.std = s.code;
      }
    }
    const lineIds = all.map((l) => l.id);
    const pairs = (await db.misReading.findMany({ where: { lineId: { in: lineIds } }, select: { lineId: true, period: true }, distinct: ["lineId", "period"] })).map((r) => ({
      lineId: r.lineId,
      period: r.period,
    }));
    // In one go per company: a year-to-date figure found on one line clears that file's figures for the period on
    // every line, so the lines must be settled together.
    await db.$transaction((tx) => settleMany(tx, c.id, pairs, me.id), { timeout: 600_000 });
    // Reader notes: keep only the ones a person should see.
    const sums = await db.misIssue.findMany({ where: { companyId: c.id, kind: "SUM", status: "OPEN" }, select: { id: true, detail: true } });
    let quiet = 0;
    for (const s of sums) {
      const d = (s.detail ?? {}) as { flags?: string[] };
      const loud = (d.flags ?? []).filter((f) => !quietFlag(f));
      if (!loud.length) {
        await db.misIssue.update({ where: { id: s.id }, data: { status: "RESOLVED", note: "Settled by the rules: only a note on how sure the reading was", resolvedAt: new Date() } });
        quiet++;
      } else if (loud.length < (d.flags ?? []).length) {
        await db.misIssue.update({ where: { id: s.id }, data: { detail: { ...d, flags: loud } } });
      }
    }
    // Possible duplicates: another entity's line is kept apart by design; the same name (a money tag aside) merges.
    const maybes = await db.misIssue.findMany({ where: { companyId: c.id, kind: "MAYBE_SAME", status: "OPEN" }, include: { line: true } });
    let merged = 0;
    for (const m of maybes) {
      const d = (m.detail ?? {}) as { why?: string; candidateId?: string };
      if (d.why === "a different entity" || d.why === "a different unit" || d.why === "a different kind of figure") {
        await db.misIssue.update({ where: { id: m.id }, data: { status: "RESOLVED", note: `Settled by the rules: ${d.why}, kept apart`, resolvedAt: new Date() } });
        continue;
      }
      const into = d.candidateId ? await db.misLine.findFirst({ where: { id: d.candidateId, companyId: c.id } }) : null;
      const from = m.line;
      if (from && into && from.entity === into.entity && from.unit === into.unit && from.kind === into.kind && sameName(from.label, into.label)) {
        await db.$transaction((tx) => mergeLineInto(tx, c.id, from, into, m.id, me.id), { timeout: 120_000 });
        merged++;
      }
    }
    merged += await tidyLines(c.id, me.id);
    const after = await db.misIssue.count({ where: { companyId: c.id, status: "OPEN" } });
    if (merged) console.log(`  ${merged} lines merged (same name)`);
    console.log(`${c.name}: ${pairs.length} line-periods re-settled; open issues ${before} -> ${after} (${quiet} reader notes closed)`);
    // The check (2026-12-02): every same-named pair still kept apart, and why. Over 25% apart is a different measure
    // (CASE vs AMC, production vs sales); anything else listed here is a split that should not be.
    const left = await db.misLine.findMany({ where: { companyId: c.id }, include: { values: { select: { period: true, value: true } } } });
    const apart = sameNameApart(left.map((l) => ({ ...l, values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])) })));
    for (const p of apart) {
      const verdict = p.apart > 0.25 ? "different measures, kept apart" : "SHOULD HAVE JOINED";
      console.log(`  same name kept apart: "${p.a.label}" (${p.a.section || "-"} / ${p.b.section || "-"}, ${p.a.unit}/${p.b.unit}, ${p.a.kind}/${p.b.kind}), ${Math.round(p.apart * 100)}% apart: ${verdict}`);
    }
  }
} finally {
  await db.$disconnect();
}
