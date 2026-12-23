// Where the dashboard's time goes (SPEC §15.27). Read only: sums the timing rows kept while PERF_LOG is on.
//   npx tsx --conditions=react-server scripts/perf-report.mts [--days 7]
// Prints one line per page or action, heaviest first (count × median). No company data is stored in these rows.
import "dotenv/config";
import { db } from "../src/lib/db";
import { summarise } from "../src/lib/domain/perfSummary";

const i = process.argv.indexOf("--days");
const days = i > 0 ? Number(process.argv[i + 1]) : 7;
if (!Number.isFinite(days) || days <= 0 || days > 14) throw new Error("--days must be 1 to 14");

const since = new Date(Date.now() - days * 86_400_000);
const rows = await db.perfLog.findMany({
  where: { at: { gte: since } },
  select: { name: true, totalMs: true, dbMs: true, queries: true, chain: true, slowest: true, failed: true, at: true },
  orderBy: { at: "asc" },
});
if (!rows.length) {
  console.log(`No timing rows in the last ${days} days. Is PERF_LOG=1 set on the live service?`);
} else {
  const first = rows[0]?.at.toISOString().slice(0, 16);
  const last = rows[rows.length - 1]?.at.toISOString().slice(0, 16);
  console.log(`${rows.length} rows, ${first} to ${last} UTC\n`);
  console.log(["name", "n", "fail", "p50", "p90", "max", "db50", "q50", "chain50", "usual slowest"].join("\t"));
  for (const g of summarise(rows).slice(0, 40)) {
    console.log([g.name, g.count, g.failed, g.p50, g.p90, g.max, g.dbP50, g.queriesP50, g.chainP50, g.topSlowest ?? "–"].join("\t"));
  }
}
await db.$disconnect();
