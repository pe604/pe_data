// SPEC §17.14: writes the automatic read for Pipeline deals that have a deck summary but no read yet (or one company).
//   npx tsx --conditions=react-server scripts/read-auto.mts                 # every Pipeline deal with a deck and no read
//   npx tsx --conditions=react-server scripts/read-auto.mts --company "Gridbots"
//   add --dry-run to list the deals without writing anything (no AI cost)
// Prints one line per company: name, ok with the AI view and source count, or the reason, and the cost. Never prints a
// read: they carry deck figures (confidential). Uses the same writeAutoRead as the upload path.
import "dotenv/config";
import { writeAutoRead } from "../src/lib/ai/autoRead";
import { db } from "../src/lib/db";
import { VIEW_STAGE_LABELS, isViewStage } from "../src/lib/domain/read";
import { readModelFor } from "../src/lib/domain/autoRead";
import { readModelOverride } from "../src/lib/env";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const only = arg("--company");
const dry = process.argv.includes("--dry-run");

try {
  const companies = await db.company.findMany({
    where: {
      status: "PIPELINE",
      files: { some: { kind: "DECK" } },
      ...(only ? { name: { equals: only.trim(), mode: "insensitive" } } : { activeReadId: null }),
    },
    select: { id: true, name: true, activeSummary: { select: { json: true } } },
    orderBy: { createdAt: "asc" },
  });
  console.log(`Read model: ${readModelFor(readModelOverride)} (no fallback)`);
  if (!companies.length) console.log(only ? `No Pipeline deal with a deck is called "${only}".` : "No Pipeline deal with a deck is waiting for a read.");
  let total = 0;
  for (const c of companies) {
    if (dry) {
      console.log(`${c.name}\t${c.activeSummary?.json ? "would write" : "no AI summary: skipped"}`);
      continue;
    }
    const r = await writeAutoRead(c.id);
    total += r.costUsd;
    if (r.ok) {
      const read = await db.analystRead.findUnique({ where: { id: r.readId }, select: { stage: true } });
      const stage = read?.stage && isViewStage(read.stage) ? VIEW_STAGE_LABELS[read.stage] : "?";
      console.log(`${c.name}\tok, AI view ${stage}, ${r.sources} sources\t$${r.costUsd.toFixed(3)}`);
    } else console.log(`${c.name}\t${r.reason}\t$${r.costUsd.toFixed(3)}`);
  }
  if (!dry && companies.length) console.log(`Total cost $${total.toFixed(3)}`);
} finally {
  await db.$disconnect();
}
