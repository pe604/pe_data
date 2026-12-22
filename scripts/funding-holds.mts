// SPEC §15.16.3, part D: which stored rounds the new checks would hold, over the last 8 weeks. Read only: changes
// nothing, makes no AI call. Prints counts by reason; the rows themselves go to thesis/funding-holds-<date>.md
// (git-ignored: it names companies). Works before the v3 migration (selects only columns that already exist).
//   npx tsx --conditions=react-server scripts/funding-holds.mts [--weeks 8]            (dry run)
//   npx tsx --conditions=react-server scripts/funding-holds.mts --apply                 (writes the holds: after the
//     letters-v3 migration, a backup and the owner's go; each hold is audit-logged; rows a person has edited or
//     cleared are never held)
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { audit } from "../src/lib/server/company";
import { todayISO } from "../src/lib/domain/dates";
import { money, weekOf, type FundingSource } from "../src/lib/domain/funding";
import { holdReason, identicalAmounts } from "../src/lib/domain/fundingChecks";

const weeks = Number(process.argv[process.argv.indexOf("--weeks") + 1]) || 8;
const today = todayISO();
const since = new Date(Date.parse(today + "T00:00:00Z") - weeks * 7 * 86_400_000);

const rows = await db.fundingDeal.findMany({
  where: { date: { gte: since }, hidden: false },
  select: { id: true, company: true, amountUsdM: true, round: true, kind: true, lead: true, region: true, sources: true, edited: true, date: true, brief: true },
  orderBy: { date: "asc" },
});
const held: { id: string; region: string; week: string; company: string; amount: string; reason: string }[] = [];
for (const r of rows) {
  if (r.edited) continue; // a person has already looked at it
  const reason = holdReason({ company: r.company, amountUsdM: r.amountUsdM, round: r.round, kind: r.kind, lead: r.lead, region: r.region === "US" ? "US" : "IN", sources: (r.sources as unknown as FundingSource[]) ?? [] });
  if (reason) held.push({ id: r.id, region: r.region, week: weekOf(r.date.toISOString().slice(0, 10)), company: r.company, amount: money(r.amountUsdM), reason });
}
const checks: { region: string; week: string; amount: string; companies: string }[] = [];
for (const region of ["IN", "US"]) {
  const byWeek = new Map<string, typeof rows>();
  for (const r of rows.filter((x) => x.region === region && x.kind === "EQUITY")) {
    const w = weekOf(r.date.toISOString().slice(0, 10));
    byWeek.set(w, [...(byWeek.get(w) ?? []), r]);
  }
  for (const [w, list] of byWeek) for (const c of identicalAmounts(list)) checks.push({ region, week: w, amount: money(c.amount), companies: c.companies.join(", ") });
}
// Cards the backfill would read: India equity rounds with no card, and up to the 25 largest US equity rounds a week.
const eq = rows.filter((r) => r.kind === "EQUITY");
const noCardIn = eq.filter((r) => r.region !== "US" && !(r.brief as { card?: unknown } | null)?.card).length;
const usByWeek = new Map<string, number>();
for (const r of eq.filter((x) => x.region === "US" && x.amountUsdM != null)) {
  const w = weekOf(r.date.toISOString().slice(0, 10));
  usByWeek.set(w, (usByWeek.get(w) ?? 0) + 1);
}
const usDue = [...usByWeek.values()].reduce((t, n) => t + Math.min(25, n), 0);

const kind = (s: string) => s.split(":")[0] ?? s;
const count = (region: string) => {
  const m = new Map<string, number>();
  for (const h of held.filter((x) => (x.region === "US") === (region === "US"))) m.set(kind(h.reason), (m.get(kind(h.reason)) ?? 0) + 1);
  return [...m.entries()].map(([k, n]) => `${k} ${n}`).join("; ") || "none";
};
console.log(`Rounds read: ${rows.length} visible over ${weeks} weeks (India ${rows.filter((r) => r.region !== "US").length}, US ${rows.filter((r) => r.region === "US").length}); edited rows skipped.`);
console.log(`Would hold, India: ${held.filter((h) => h.region !== "US").length} (${count("IN")})`);
console.log(`Would hold, US: ${held.filter((h) => h.region === "US").length} (${count("US")})`);
console.log(`Identical amounts flagged "check": ${checks.length}`);
console.log(`Cards the backfill would read: India ${noCardIn}, US up to ${usDue} (25 largest a week, plus HIGH India pull). Estimated cost at about US$0.0005 a card: US$${((noCardIn + usDue) * 0.0005).toFixed(2)}`);
const file = `thesis/funding-holds-${today}.md`;
writeFileSync(
  file,
  [
    `# Rounds the v3 checks would hold, ${weeks} weeks to ${today}`,
    "",
    'Read only: nothing was changed. Rows read before v3 have no snippet, so "Amount not found" cannot fire on them; the card backfill will correct or hold those.',
    "",
    "| Region | Week | Company | Amount | Reason |",
    "|---|---|---|---|---|",
    ...held.map((h) => `| ${h.region} | ${h.week} | ${h.company} | ${h.amount} | ${h.reason} |`),
    "",
    "## Identical amounts (flagged check, not held)",
    "",
    "| Region | Week | Amount | Companies |",
    "|---|---|---|---|",
    ...checks.map((c) => `| ${c.region} | ${c.week} | ${c.amount} | ${c.companies} |`),
  ].join("\n"),
);
console.log(`Rows listed in ${file}`);
if (process.argv.includes("--apply")) {
  const me = await systemUser();
  let n = 0;
  for (const h of held) {
    const done = await db.$transaction(async (tx) => {
      const r = await tx.fundingDeal.updateMany({ where: { id: h.id, edited: false, held: null, checkedAt: null }, data: { held: h.reason } });
      if (r.count) await audit(tx, null, me.id, [{ note: `Funding round ${h.id} held: ${h.reason}` }]);
      return r.count;
    });
    n += done;
  }
  console.log(`Applied: ${n} rounds held.`);
} else console.log("Dry run: nothing changed. --apply writes the holds.");
await db.$disconnect();
