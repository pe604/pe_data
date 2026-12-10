// SPEC §15.18 "As in the MIS": rebuilds the layout from each company's latest Excel MIS and prints it (labels, depth,
// tied or not; never figures). Saves it (a layout is display only: no figure is changed).
//   npx tsx --conditions=react-server scripts/mis-layout.mts "<company>" [more…] [--quiet]
import "dotenv/config";

const args = process.argv.slice(2);
const quiet = args.includes("--quiet");
const names = args.filter((a) => !a.startsWith("--"));
const { db } = await import("../src/lib/db");
const { refreshMisLayout } = await import("../src/lib/numbers/misLayout");
for (const name of names) {
  const co = await db.company.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true } });
  if (!co) {
    console.log(`${name}: not found`);
    continue;
  }
  const l = await refreshMisLayout(co.id);
  if (!l) {
    console.log(`${co.name}: no Excel MIS`);
    continue;
  }
  const label = new Map((await db.misLine.findMany({ where: { companyId: co.id }, select: { id: true, label: true, section: true } })).map((x) => [x.id, `${x.section} | ${x.label}`]));
  console.log(`${co.name}: ${l.fileName}; ${l.sheets.length} sheets; rows tied ${l.matched}, not tied ${l.unmatched}`);
  if (quiet) continue;
  for (const s of l.sheets) {
    console.log(`  == ${s.name}`);
    for (const r of s.rows)
      console.log(`  ${r.kind === "head" ? "#" : " "} ${"  ".repeat(r.depth)}${r.label}${r.bold ? " (b)" : ""} [${r.unitText}] ${r.kind === "line" ? (r.lineId ? `→ ${label.get(r.lineId)}` : r.own ? "NOT TIED (file figures)" : "NOT TIED") : ""}`);
  }
}
await db.$disconnect();
