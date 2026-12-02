// Targeted fill (2026-12-02): fills a company's empty quarters by reading again only the few files that cover them,
// instead of re-reading every file (scripts/figures-rebuild.mts). Nothing is cleared: each file picked replaces only its
// own earlier readings, through the same save the app uses; every other file's figures stay as they are.
// First, with no AI call, readings from statements filed under a short name (CFS, SFS, Consol FS, Audit Report) are
// re-tagged as statements and their periods re-settled.
//   npx tsx --conditions=react-server scripts/figures-fill.mts --company "Mokobara" --dry-run     (gaps and files only)
//   npx tsx --conditions=react-server scripts/figures-fill.mts --company "Mokobara|Theater" --cap 2
//   npx tsx --conditions=react-server scripts/figures-fill.mts --all --cap 8 --skip "Kimbal|Smallcase|SriChakra"
//   ... --all --shard 1/4 (and 2/4, 3/4, 4/4 in three more terminals): side by side, never two on one company
// Back up first: npx tsx scripts/db-data.mts export backup/before-fill.json
// Prints file names, quarters, counts and costs only: never figures or labels from a file.
import "dotenv/config";
import { readMisHistory } from "../src/lib/ai/misRead";
import { aiUsage } from "../src/lib/ai/provider";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { todayISO } from "../src/lib/domain/dates";
import { sourceOfFile } from "../src/lib/domain/figures";
import { findGaps, pickFillFiles, type FillFile } from "../src/lib/domain/fill";
import { isReadableFigures } from "../src/lib/domain/misHistory";
import { saveRead, settleMany } from "../src/lib/mis/store";
import { mainLines } from "../src/lib/numbers/plan";
import { storage } from "../src/lib/storage";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const all = process.argv.includes("--all");
const dry = process.argv.includes("--dry-run");
const only = arg("company");
const cap = Number(arg("cap") ?? "2");
// --shard 2/4: the second of four slices of the companies, so four terminals can run side by side, never two on one company.
const shard = /^(\d+)\/(\d+)$/.exec(arg("shard") ?? "");
const skip = new Set((arg("skip") ?? "").split("|").map((s) => s.trim().toLowerCase()).filter(Boolean));
if (!all && !only) {
  console.error('Usage: --company "<name>[|<name>]" or --all [--skip "<a>|<b>"] [--cap <US$>] [--dry-run]');
  process.exit(1);
}
const upTo = todayISO().slice(0, 7);
const list = (gs: { quarter: string }[]) => (gs.length ? gs.map((g) => g.quarter).join(", ") : "none");

try {
  const me = await systemUser();
  if (!me) throw new Error("No Team user");
  const names = only ? new Set(only.split("|").map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  const companies = (await db.company.findMany({ where: { status: "INVESTED" }, select: { id: true, name: true }, orderBy: { name: "asc" } })).filter(
    (c) => (!names || names.has(c.name.toLowerCase())) && !skip.has(c.name.toLowerCase()),
  ).filter((_, i) => !shard || i % Number(shard[2]) === Number(shard[1]) - 1);
  if (!companies.length) throw new Error("No such Invested company");
  for (const c of companies) {
    const files: FillFile[] = (
      await db.file.findMany({ where: { companyId: c.id, kind: { in: ["MIS", "RESULT_NOTE"] } }, select: { id: true, originalName: true, kind: true, quarter: true, uploadedAt: true } })
    )
      .filter((f) => isReadableFigures(f.originalName))
      .map((f) => ({ id: f.id, name: f.originalName, kind: f.kind, quarter: f.quarter, uploadedAt: f.uploadedAt }));
    if (!files.length) continue;

    // 1. No AI: statements read as MIS are statements.
    const lineIds = (await db.misLine.findMany({ where: { companyId: c.id }, select: { id: true } })).map((l) => l.id);
    const readings = await db.misReading.findMany({ where: { lineId: { in: lineIds } }, select: { id: true, lineId: true, period: true, source: true, file: { select: { originalName: true, kind: true } } } });
    const retag = readings.filter((r) => sourceOfFile(r.file.originalName, r.file.kind) !== r.source);
    if (retag.length && !dry) {
      for (const src of ["STATEMENT", "RESULT", "MIS"] as const) {
        const ids = retag.filter((r) => sourceOfFile(r.file.originalName, r.file.kind) === src).map((r) => r.id);
        if (ids.length) await db.misReading.updateMany({ where: { id: { in: ids } }, data: { source: src } });
      }
      const pairs = [...new Map(retag.map((r) => [`${r.lineId}|${r.period}`, { lineId: r.lineId, period: r.period }])).values()];
      await db.$transaction((tx) => settleMany(tx, c.id, pairs, me.id), { timeout: 600_000 });
    }

    // 2. The gaps, and the few files that cover them.
    const gaps = findGaps(await mainLines(c.id), upTo);
    const flaggedIssues = await db.misIssue.findMany({ where: { companyId: c.id, kind: "SUM", status: "OPEN" }, select: { detail: true } });
    const flagged = new Set(
      flaggedIssues
        .map((i) => i.detail as { fileName?: string; flags?: string[] } | null)
        .filter((d) => d?.fileName && (d.flags ?? []).some((f) => /both look like this line/i.test(f)))
        .map((d) => d?.fileName as string),
    );
    const picks = pickFillFiles(files, gaps.map((g) => g.quarter), flagged);
    console.log(`\n== ${c.name}: ${retag.length} readings re-tagged; gaps ${list(gaps)}; ${picks.length} of ${files.length} files to read`);
    for (const p of picks) console.log(`   ${p.file.quarter ?? "-"}  ${p.file.name}  (${p.why})`);
    if (dry || !picks.length) continue;
    if (aiUsage.costUsd >= cap) {
      console.log(`  not started (cap of US$${cap} reached)`);
      continue;
    }

    // 3. Read them again: each replaces only its own earlier readings.
    for (const { file: f } of picks) {
      if (aiUsage.costUsd >= cap) {
        console.log(`  cap of US$${cap} reached: stopping`);
        break;
      }
      const t0 = Date.now();
      const before = aiUsage.costUsd;
      try {
        const row = await db.file.findUniqueOrThrow({ where: { id: f.id }, select: { storageKey: true } });
        const draft = await readMisHistory(await storage().read(row.storageKey), f.name, c.name);
        const s = draft.rows.length ? await saveRead(c.id, f.id, draft, me.id) : { figures: 0, lines: 0, newLines: 0, issues: 0 };
        console.log(`  ok  ${f.name}: ${s.figures} figures, ${s.lines} lines (${s.newLines} new), ${s.issues} issues, US$${(aiUsage.costUsd - before).toFixed(3)}, ${Math.round((Date.now() - t0) / 1000)}s`);
      } catch (e) {
        console.log(`  --  ${f.name}: ${(e as { code?: string })?.code ?? (e as Error)?.name}`);
      }
    }
    const after = findGaps(await mainLines(c.id), upTo);
    console.log(`  => gaps before: ${list(gaps)}`);
    console.log(`  => gaps after:  ${list(after)}`);
  }
  console.log(`\nTotal AI cost US$${aiUsage.costUsd.toFixed(2)}`);
} finally {
  await db.$disconnect();
}
