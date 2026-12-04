import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { SEED_SECTORS } from "../src/lib/domain/constants";
import { dbConfig, pgSsl } from "../src/lib/db-config";
import { isOtherSub, otherSub, SEED_TAXONOMY } from "../src/lib/domain/fundingTaxonomy";

// Seeds only the sector master list (SPEC §8). No sample companies or people: this runs against real data.
// Safe to re-run. The app also does this on startup (src/lib/server/bootstrap.ts), so production needs no seed step.

const cfg = dbConfig(process.env);
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: cfg.url, ssl: pgSsl(cfg) }, cfg.schema ? { schema: cfg.schema } : undefined),
});

async function main() {
  for (const name of SEED_SECTORS) {
    await db.sector.upsert({
      where: { name },
      create: { name, sortOrder: name === "Other" ? 1000 : 0 },
      update: {},
    });
  }
  console.log(`Sectors ready (${SEED_SECTORS.length}).`);
  // Funding sectors and sub-sectors (SPEC §15.16.1): only into an empty table, so the monthly review's changes stay.
  if (!(await db.fundingSector.count())) {
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    for (const [i, s] of SEED_TAXONOMY.entries()) {
      const sec = await db.fundingSector.create({ data: { name: s.name, slug: s.slug, icon: s.icon, order: s.name === "Other" ? 1000 : i, locked: s.name === "Other" } });
      await db.fundingSubSector.createMany({
        data: [...s.subs, otherSub(s.name)].map((name) => ({ name, sectorId: sec.id, locked: isOtherSub(name), firstSeen: today, createdBy: "SEED" })),
        skipDuplicates: true,
      });
    }
    console.log(`Funding sectors ready (${SEED_TAXONOMY.length}).`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
