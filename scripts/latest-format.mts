// SPEC §15.18: fills older quarters into the rows of a company's latest MIS (matches proved on the figures; only empty
// periods filled; standard lines and margins untouched). Dry run by default; --write keeps it. One model call per
// company at most (cached for the same latest file and rows). Prints labels and counts, never figures.
//
//   npx tsx --conditions=react-server scripts/latest-format.mts "<company>" [more…] [--write]
import "dotenv/config";

const args = process.argv.slice(2);
const write = args.includes("--write");
const names = args.filter((a) => !a.startsWith("--"));
if (!names.length) {
  console.log('Usage: scripts/latest-format.mts "<company>" [...] [--write]');
  process.exit(1);
}
const { db } = await import("../src/lib/db");
const { applyLatestFormat } = await import("../src/lib/numbers/latestFormat");
const { systemUser } = await import("../src/lib/auth/session");
const { aiUsage } = await import("../src/lib/ai/provider");
const me = await systemUser();
for (const name of names) {
  const co = await db.company.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true } });
  if (!co) {
    console.log(`${name}: not found`);
    continue;
  }
  const r = await applyLatestFormat(co.id, me.id, { write });
  const file = r.latestFile ? (await db.file.findUnique({ where: { id: r.latestFile }, select: { originalName: true } }))?.originalName : null;
  console.log(`${write ? "WROTE" : "DRY RUN"} ${co.name}: latest MIS ${file ?? "none"}; ${r.format} format rows, ${r.older} older rows; ${r.proposed} matches proposed${r.cached ? " (cached)" : ""}, ${r.proven} kept (${r.renames} renames); ${r.filled} figures ${write ? "filled" : "to fill"}`);
  for (const d of r.detail) console.log(`    ${d}`);
}
console.log(`AI: US$${aiUsage.costUsd.toFixed(3)}`);
await db.$disconnect();
