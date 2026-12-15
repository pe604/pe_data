// SPEC §15.14.1: loads the team's fund watchlist CSV (name, aliases, group, tier, size, size_date, source, stage,
// sectors, why_good, flag) into WatchFund. Keep the CSV out of git (thesis/ is ignored).
//   npx tsx --conditions=react-server scripts/watchlist-import.mts <watchlist.csv> [--write]
// Without --write it changes nothing and prints what it would do (counts only). With --write, in one transaction: new
// funds are added, funds already there (same name, ignoring case) are updated from the CSV, none is removed. Safe to
// run twice. Back up first (scripts/db-data.mts).
import "dotenv/config";
import { readFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { parseWatchlistCsv } from "../src/lib/domain/eventRadar";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("Usage: scripts/watchlist-import.mts <watchlist.csv> [--write]");
  process.exit(1);
}
const write = args.includes("--write");

try {
  const rows = parseWatchlistCsv(readFileSync(file, "utf8"));
  const have = await db.watchFund.findMany();
  const byName = new Map(have.map((h) => [h.name.toLowerCase(), h]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const plan = rows.map((r) => {
    const h = byName.get(r.name.toLowerCase());
    if (!h) return { r, action: "add" as const };
    const changed = (Object.keys(r) as (keyof typeof r)[]).some((k) => k !== "name" && !same(r[k], h[k]));
    return { r, id: h.id, action: changed ? ("update" as const) : ("same" as const) };
  });
  const n = (a: string) => plan.filter((p) => p.action === a).length;
  console.log(JSON.stringify({ rows: rows.length, starred: rows.filter((r) => r.star).length, add: n("add"), update: n("update"), unchanged: n("same"), alreadyThere: have.length, write }));
  if (write) {
    await db.$transaction(async (tx) => {
      for (const p of plan) {
        if (p.action === "add") await tx.watchFund.create({ data: p.r });
        else if (p.action === "update" && p.id) await tx.watchFund.update({ where: { id: p.id }, data: p.r });
      }
    });
    console.log(`Written: ${n("add")} added, ${n("update")} updated.`);
  } else console.log("Dry run: nothing written. Add --write to apply.");
} finally {
  await db.$disconnect();
}
