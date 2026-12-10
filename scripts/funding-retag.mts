// SPEC §15.16.1: tags India funding rounds from the last 6 months that have no sub-sector yet with the new sector,
// sub-sector and business model. One model call per 40 rounds.
//   npx tsx --conditions=react-server scripts/funding-retag.mts            (dry run: counts and cost estimate only)
//   npx tsx --conditions=react-server scripts/funding-retag.mts --write    (saves)
// Copies the old sector into legacySector before writing; never changes the amount. A round the team edited gets a
// suggestion to accept instead of a change. Stops before any call when the estimate is above US$2. Prints counts and
// costs only: never company names or AI output. Run `npx prisma migrate deploy` (and let the app seed the sectors)
// first, after a backup with scripts/db-data.mts.
import "dotenv/config";
import { tagRounds } from "../src/lib/ai/fundingTaxonomy";
import { subSectorList } from "../src/lib/ai/fundingDeals";
import { aiUsage } from "../src/lib/ai/provider";
import { db } from "../src/lib/db";
import { todayISO } from "../src/lib/domain/dates";
import { activeSectors, BUSINESS_MODELS, cleanTags } from "../src/lib/domain/fundingTaxonomy";
import { ensureFundingTaxonomy, loadTaxonomy } from "../src/lib/funding/taxonomy";

// --batch N: rounds per call (default 40). Smaller batches retry the few a long reply cut off (2026-12-04: 3 of 11
// batches of 40 came back as unfinished JSON).
const batchArg = Number(process.argv[process.argv.indexOf("--batch") + 1]);
const BATCH = process.argv.includes("--batch") && batchArg >= 1 && batchArg <= 40 ? Math.floor(batchArg) : 40;
const LIMIT_USD = 2;
// About 10,000 tokens in and 6,000 out for a batch of 40 (the first full run: 97k tokens and US$0.71 for 11 calls),
// at US$0.50 and US$3 per million tokens, scaled to the batch size.
const EST_PER_BATCH = ((10_000 * 0.5 + 6_000 * 3) / 1_000_000) * (BATCH / 40);

const write = process.argv.includes("--write");
const today = todayISO();
const since = new Date(Date.parse(today + "T00:00:00Z") - 183 * 86_400_000);

try {
  if (write) await ensureFundingTaxonomy();
  const t = await loadTaxonomy();
  const rows = await db.fundingDeal.findMany({
    where: { region: "IN", subSector: null, date: { gte: since } },
    select: { id: true, company: true, what: true, round: true, sector: true, legacySector: true, businessModel: true, edited: true },
    orderBy: { date: "desc" },
  });
  const batches = Math.ceil(rows.length / BATCH);
  const estimate = batches * EST_PER_BATCH;
  console.log(`${rows.length} rounds to tag (${rows.filter((r) => r.edited).length} edited, which get suggestions), ${batches} calls, estimated US$${estimate.toFixed(2)}.`);
  if (estimate > LIMIT_USD) {
    console.log(`Stopped: the estimate is above US$${LIMIT_USD}.`);
    process.exit(1);
  }
  if (!write) {
    console.log("Dry run: nothing called or saved. Add --write to tag and save.");
    process.exit(0);
  }
  const ctx = { sectors: activeSectors(t).map((s) => s.name), subList: subSectorList(t), businessModels: BUSINESS_MODELS };
  let changed = 0;
  let suggested = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    let tags;
    try {
      tags = await tagRounds(
        batch.map((r) => ({ id: r.id, company: r.company, what: r.what, round: r.round, oldSector: r.sector })),
        ctx,
      );
    } catch (e) {
      failed += batch.length;
      console.error("batch failed", (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
      continue;
    }
    for (const r of batch) {
      const a = tags.find((x) => x.id === r.id);
      if (!a) continue;
      const c = cleanTags(a, t, "IN");
      if (r.edited) {
        await db.fundingDeal.update({ where: { id: r.id }, data: { suggestion: { sector: c.sector, subSector: c.subSector, businessModel: c.businessModel, changeId: "RETAG" } } });
        suggested++;
      } else {
        await db.fundingDeal.update({
          where: { id: r.id },
          data: { legacySector: r.legacySector ?? r.sector, sector: c.sector, subSector: c.subSector, businessModel: c.businessModel ?? r.businessModel },
        });
        changed++;
      }
    }
    console.log(`${Math.min(i + BATCH, rows.length)} of ${rows.length} done`);
  }
  console.log(`Done: ${changed} re-tagged, ${suggested} suggestions, ${failed} failed. ${aiUsage.tokensIn + aiUsage.tokensOut} tokens, US$${aiUsage.costUsd.toFixed(3)}.`);
} finally {
  await db.$disconnect();
}
