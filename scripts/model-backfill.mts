// Rewrites the summaries of Pipeline companies that already have an Excel model with it (SPEC §9.7). Run once, after
// the model-aware summary is deployed, and only after a go:
//   npx tsx --conditions=react-server scripts/model-backfill.mts            (dry run: lists them)
//   npx tsx --conditions=react-server scripts/model-backfill.mts --write    (queues their summaries)
// It only queues jobs (as the shared Team user); the running app's summary worker writes them, about US$0.10–0.20 each.
// Prints company names and file names only, never deck or model contents.
import "dotenv/config";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { isDeckFile } from "../src/lib/ai/deck";
import { isModelFile } from "../src/lib/domain/modelText";

const write = process.argv.includes("--write");
try {
  const companies = await db.company.findMany({
    where: { status: "PIPELINE", files: { some: { kind: "MODEL" } } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      files: { where: { kind: { in: ["DECK", "MODEL"] } }, orderBy: { uploadedAt: "desc" }, select: { id: true, kind: true, originalName: true } },
    },
  });
  const plan = companies.flatMap((c) => {
    const deck = c.files.find((f) => f.kind === "DECK" && isDeckFile(f.originalName));
    const model = c.files.find((f) => f.kind === "MODEL" && isModelFile(f.originalName));
    return deck && model ? [{ id: c.id, name: c.name, deck, model }] : [];
  });
  const skipped = companies.filter((c) => !plan.some((p) => p.id === c.id)).map((c) => c.name);
  for (const p of plan) console.log(`${write ? "queue" : "would queue"}\t${p.name}\t${p.deck.originalName} + ${p.model.originalName}`);
  if (skipped.length) console.log(`skipped (no deck, or the model isn't an Excel workbook): ${skipped.join(", ")}`);
  if (write && plan.length) {
    const team = await systemUser();
    const busy = new Set(
      (await db.summaryJob.findMany({ where: { companyId: { in: plan.map((p) => p.id) }, status: "QUEUED" }, select: { companyId: true } })).map((j) => j.companyId),
    );
    const todo = plan.filter((p) => !busy.has(p.id));
    // Rows only: the app's worker claims queued jobs within seconds and reads each company's newest model.
    await db.summaryJob.createMany({ data: todo.map((p) => ({ sourceFileId: p.deck.id, companyId: p.id, createdById: team.id })) });
    console.log(`\n${todo.length} summaries queued (${plan.length - todo.length} already queued)`);
  } else {
    console.log(`\n${plan.length} summaries would be queued, about US$${(plan.length * 0.1).toFixed(2)}–${(plan.length * 0.2).toFixed(2)}. Run again with --write.`);
  }
} finally {
  await db.$disconnect();
}
