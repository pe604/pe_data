import "server-only";
import { readBrief } from "@/lib/ai/fundingBrief";
import { aiUsage } from "@/lib/ai/provider";
import { db } from "@/lib/db";
import type { FundingSource } from "@/lib/domain/funding";
import { checkBrief } from "@/lib/domain/fundingBrief";
import { readArticles } from "./articles";

// Briefs from the news articles behind new India rounds (SPEC §15.16, 2026-12-13). Rounds stored before the first run
// are never read (no backfill). One try a round. A round that was only a secondary sale is left out of the figures,
// as the team's own "Leave out" does. Logs counts, ids and cost only: never article text or the brief.

const PER_RUN = 40;
const FROM_KEY = "funding:briefs-from";
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40);

/** When briefs began: set on the first run, so only rounds stored from then on are read. */
async function briefsFrom(): Promise<Date> {
  await db.appSetting.createMany({ data: [{ key: FROM_KEY, value: new Date().toISOString() }], skipDuplicates: true });
  const row = await db.appSetting.findUnique({ where: { key: FROM_KEY } });
  return new Date(row?.value ?? Date.now());
}

export async function briefNewRounds(limit = PER_RUN): Promise<{ tried: number; written: number; secondary: number; cost: number }> {
  const from = await briefsFrom();
  const rows = await db.fundingDeal.findMany({
    where: { region: "IN", kind: "EQUITY", hidden: false, briefAt: null, createdAt: { gte: from } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  const costBefore = aiUsage.costUsd;
  let tried = 0;
  let written = 0;
  let secondary = 0;
  for (const r of rows) {
    // Claim the round first: one try only, even if this run stops half way.
    const claimed = await db.fundingDeal.updateMany({ where: { id: r.id, briefAt: null }, data: { briefAt: new Date() } });
    if (!claimed.count) continue;
    tried++;
    try {
      const articles = await readArticles((r.sources as unknown as FundingSource[]) ?? []);
      if (!articles.length) continue;
      const answer = await readBrief(r.company, articles);
      const { brief } = checkBrief(answer, articles.map((a) => a.text).join("\n"), articles.map((a) => ({ outlet: a.outlet, url: a.url })));
      await db.fundingDeal.update({ where: { id: r.id }, data: { brief: brief as object } });
      written++;
      // Only shares changing hands: not money raised. Left out unless the team has edited the round.
      if (brief.money === "secondary") {
        const n = await db.fundingDeal.updateMany({ where: { id: r.id, edited: false }, data: { hidden: true } });
        secondary += n.count;
      }
    } catch (e) {
      console.error("[funding] brief failed", r.id, errCode(e));
      if ((e as { code?: string }).code === "no_credits") break;
    }
  }
  const cost = aiUsage.costUsd - costBefore;
  if (tried) console.log(`[funding] briefs: ${tried} tried, ${written} written, ${secondary} secondary left out, US$${cost.toFixed(4)}`);
  return { tried, written, secondary, cost };
}
