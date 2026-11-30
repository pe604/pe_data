// SPEC §15.17: rebuilds a company's figures from every uploaded MIS, statement and result file, oldest first, through
// the same save the app uses (no review). Keeps figures typed or pasted by hand, and lines a saved result format uses.
//   npx tsx --conditions=react-server scripts/figures-rebuild.mts --company "Kimbal" [--cap 3] [--dry-run]
//   npx tsx --conditions=react-server scripts/figures-rebuild.mts --company "Mokobara|Navitas" --cap 4   (a batch)
//   npx tsx --conditions=react-server scripts/figures-rebuild.mts --all --cap 12 [--skip "Kimbal|Regain"]
// The cap is checked before each file and before each company: a company is never cleared once the cap is reached.
// Back up first: npx tsx scripts/db-data.mts export backup/before-figures.json
// Prints file names, counts and costs only: never figures or labels from a file.
import "dotenv/config";
import { readMisHistory } from "../src/lib/ai/misRead";
import { aiUsage } from "../src/lib/ai/provider";
import { currentUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { isReadableFigures } from "../src/lib/domain/misHistory";
import { resultFormatZ, usedLineIds } from "../src/lib/domain/resultFormat";
import { saveRead } from "../src/lib/mis/store";
import { storage } from "../src/lib/storage";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const all = process.argv.includes("--all");
const dry = process.argv.includes("--dry-run");
const only = arg("company");
const cap = Number(arg("cap") ?? "3");
// --skip "Kimbal|Regain": companies already rebuilt.
const skip = new Set((arg("skip") ?? "").split("|").map((s) => s.trim().toLowerCase()).filter(Boolean));
if (!all && !only) {
  console.error('Usage: --company "<name>" or --all [--cap <US$>] [--dry-run]');
  process.exit(1);
}

try {
  const me = await currentUser();
  if (!me) throw new Error("No Team user");
  // --company takes one name or several ("A|B|C"), so batches can run side by side.
  const names = only ? new Set(only.split("|").map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
  const companies = (
    await db.company.findMany({
      where: { status: "INVESTED" },
      select: { id: true, name: true, resultFormat: { select: { spec: true } } },
      orderBy: { name: "asc" },
    })
  ).filter((c) => !names || names.has(c.name.toLowerCase()));
  if (!companies.length) throw new Error("No such Invested company");
  for (const c of companies) {
    const files = (
      await db.file.findMany({ where: { companyId: c.id, kind: { in: ["MIS", "RESULT_NOTE"] } }, select: { id: true, originalName: true, quarter: true, uploadedAt: true } })
    )
      .filter((f) => isReadableFigures(f.originalName))
      // Oldest first, so a later file (and its fixes) is the latest of its kind.
      .sort((a, b) => (a.quarter ?? "").localeCompare(b.quarter ?? "") || a.uploadedAt.getTime() - b.uploadedAt.getTime());
    if (!files.length) continue;
    if (skip.has(c.name.toLowerCase())) continue;
    // Never clear a company the cap would stop part-way into.
    if (!dry && aiUsage.costUsd >= cap) {
      console.log(`\n== ${c.name}: not started (cap of US$${cap} reached)`);
      continue;
    }
    console.log(`\n== ${c.name}: ${files.length} files`);
    if (dry) {
      for (const f of files) console.log(`  ${f.quarter ?? "-"}  ${f.originalName}`);
      continue;
    }
    // Clear what came from files; keep what was typed or pasted, and lines a saved result format uses.
    const parsed = c.resultFormat ? resultFormatZ.safeParse(c.resultFormat.spec) : null;
    const keepLines = new Set(parsed?.success ? [...usedLineIds(parsed.data)] : []);
    await db.$transaction(async (tx) => {
      const lineIds = (await tx.misLine.findMany({ where: { companyId: c.id }, select: { id: true } })).map((l) => l.id);
      await tx.misReading.deleteMany({ where: { lineId: { in: lineIds } } });
      await tx.misIssue.deleteMany({ where: { companyId: c.id } });
      await tx.misValue.deleteMany({ where: { lineId: { in: lineIds }, source: { in: ["MIS", "RESULT", "STATEMENT"] }, pinned: false } });
      const hand = new Set((await tx.misValue.findMany({ where: { lineId: { in: lineIds } }, select: { lineId: true } })).map((v) => v.lineId));
      await tx.misLine.deleteMany({ where: { companyId: c.id, id: { notIn: [...hand, ...keepLines] } } });
      await tx.misReadJob.updateMany({ where: { companyId: c.id, status: { in: ["DONE", "FAILED"] } }, data: { status: "CLOSED" } });
    });
    let figures = 0;
    let issues = 0;
    for (const f of files) {
      if (aiUsage.costUsd >= cap) {
        console.log(`  cap of US$${cap} reached: stopping`);
        break;
      }
      const t0 = Date.now();
      const before = aiUsage.costUsd;
      try {
        const file = await db.file.findUniqueOrThrow({ where: { id: f.id }, select: { storageKey: true } });
        const draft = await readMisHistory(await storage().read(file.storageKey), f.originalName, c.name);
        const s = draft.rows.length ? await saveRead(c.id, f.id, draft, me.id) : { figures: 0, lines: 0, newLines: 0, issues: 0 };
        figures += s.figures;
        issues += s.issues;
        console.log(`  ok  ${f.originalName}: ${s.figures} figures, ${s.lines} lines (${s.newLines} new), ${s.issues} issues, US$${(aiUsage.costUsd - before).toFixed(3)}, ${Math.round((Date.now() - t0) / 1000)}s`);
      } catch (e) {
        console.log(`  --  ${f.originalName}: ${(e as { code?: string })?.code ?? (e as Error)?.name} ${(e as Error)?.message?.replace(/\s+/g, " ").slice(-400) ?? ""} ${JSON.stringify((e as { meta?: unknown })?.meta ?? null).slice(0, 300)}`);
      }
    }
    const [lines, values, open] = await Promise.all([
      db.misLine.count({ where: { companyId: c.id } }),
      db.misValue.count({ where: { line: { companyId: c.id } } }),
      db.misIssue.count({ where: { companyId: c.id, status: "OPEN" } }),
    ]);
    console.log(`  => ${lines} lines, ${values} figures shown, ${open} open issues (${figures} read, ${issues} flagged)`);
  }
  console.log(`\nTotal AI cost US$${aiUsage.costUsd.toFixed(2)}`);
} finally {
  await db.$disconnect();
}
