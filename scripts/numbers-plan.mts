// SPEC §15.17 phase 3: plans the numbers dashboard of Invested companies that have figures (the model reads line
// names only, never figures; code checks every item).
//   npx tsx --conditions=react-server scripts/numbers-plan.mts --company "Smallcase"
//   npx tsx --conditions=react-server scripts/numbers-plan.mts --all [--cap 6] [--missing]
// --missing: only companies without a plan, or whose lines changed since. Prints names, counts and costs only.
import "dotenv/config";
import { aiUsage } from "../src/lib/ai/provider";
import { currentUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { linesKey } from "../src/lib/domain/dashPlan";
import { mainLines, makePlan } from "../src/lib/numbers/plan";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = arg("company");
const all = process.argv.includes("--all");
const missing = process.argv.includes("--missing");
const cap = Number(arg("cap") ?? "6");
if (!all && !only) {
  console.error('Usage: --company "<name>" or --all [--cap <US$>] [--missing]');
  process.exit(1);
}

try {
  const me = await currentUser();
  if (!me) throw new Error("No Team user");
  const companies = await db.company.findMany({
    where: { status: "INVESTED", ...(only ? { name: { equals: only, mode: "insensitive" } } : {}) },
    select: { id: true, name: true, dashPlan: { select: { linesKey: true } } },
    orderBy: { name: "asc" },
  });
  for (const c of companies) {
    const lines = await mainLines(c.id);
    if (!lines.length) continue;
    if (missing && c.dashPlan && c.dashPlan.linesKey === linesKey(lines)) continue;
    if (aiUsage.costUsd >= cap) {
      console.log(`${c.name}: not planned (cap of US$${cap} reached)`);
      continue;
    }
    const before = aiUsage.costUsd;
    const t0 = Date.now();
    try {
      const r = await makePlan(c.id, me.id);
      console.log(`ok  ${c.name}: ${lines.length} lines, ${r.plan.metrics.length} metrics, ${r.plan.charts.length} charts, ${r.dropped} dropped, US$${(aiUsage.costUsd - before).toFixed(3)}, ${Math.round((Date.now() - t0) / 1000)}s`);
    } catch (e) {
      console.log(`--  ${c.name}: ${(e as { code?: string })?.code ?? (e as Error)?.name} ${(e as Error)?.message?.slice(0, 200) ?? ""}`);
    }
  }
  console.log(`\nTotal AI cost US$${aiUsage.costUsd.toFixed(2)}`);
} finally {
  await db.$disconnect();
}
