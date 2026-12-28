// Prompt 19.1: re-reads the deal cards of a date range into the new shape (figures as parts, the subsidiary rule),
// with the same rules as the daily run (correct, hold, secondary). Rounds whose card already has the new shape are
// skipped. Dry run first: counts and the cost estimate; --write reads and saves. Stops above US$3.
//   npx tsx --conditions=react-server scripts/funding-recard.mts --from 2026-12-14 --to 2026-12-28 [--again] [--write]
// Prints counts and cost only: never company names, article text or AI output.
import "dotenv/config";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { asCard } from "../src/lib/domain/fundingBrief";
import { cardOne } from "../src/lib/funding/briefs";
const runStart = new Date();
/** What this run has spent, from the AiCall log (the in-memory counter can sit in another module copy under tsx). */
async function spentSince(t: Date): Promise<{ calls: number; tokensIn: number; tokensOut: number; costUsd: number }> {
  const s = await db.aiCall.aggregate({ where: { createdAt: { gte: t } }, _count: true, _sum: { costUsd: true, tokensIn: true, tokensOut: true } });
  return { calls: s._count, tokensIn: s._sum.tokensIn ?? 0, tokensOut: s._sum.tokensOut ?? 0, costUsd: Number(s._sum.costUsd ?? 0) };
}

const LIMIT_USD = 3;
const EST = 0.0005;
const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const from = arg("--from");
const to = arg("--to");
if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
  console.log("Give --from YYYY-MM-DD --to YYYY-MM-DD (to is exclusive).");
  process.exit(1);
}
const rows = await db.fundingDeal.findMany({ where: { kind: "EQUITY", hidden: false, held: null, date: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${to}T00:00:00Z`) } } });
// Due: every India equity round without a card in the new shape, and US rounds that already had a card (the US reads
// only its largest rounds). A card in the new shape has a recipient field (null or set) from the new prompt.
const newShape = (brief: unknown) => {
  const c = (brief as { card?: Record<string, unknown> } | null)?.card;
  return !!c && "recipient" in c;
};
const withCard = rows.filter((r) => r.region === "IN" || !!asCard(r.brief));
// --again re-reads cards already in the new shape too (for example after a change to how logo sites are found).
const due = process.argv.includes("--again") ? withCard : withCard.filter((r) => !newShape(r.brief));
console.log(`Cards to re-read: ${due.length} of ${withCard.length} rounds in range. Estimated cost: US$${(due.length * EST).toFixed(2)}.`);
if (!process.argv.includes("--write")) {
  console.log("Dry run: nothing read or saved. Add --write to re-read and save.");
  process.exit(0);
}
if (due.length * EST > LIMIT_USD) {
  console.log(`Above the US$${LIMIT_USD} limit: stopping. Ask first.`);
  process.exit(1);
}
const me = await systemUser();
const out = { read: 0, noArticles: 0, corrected: 0, held: 0, failed: 0 };
for (const r of due) {
  if ((await spentSince(runStart)).costUsd > LIMIT_USD) break;
  try {
    const x = await cardOne(r, me);
    if (x === "no-articles") out.noArticles++;
    else {
      out.read++;
      if (x.corrected) out.corrected++;
      if (x.held) out.held++;
    }
  } catch {
    out.failed++;
  }
}
console.log(`Re-read ${out.read}, no article ${out.noArticles}, corrected ${out.corrected}, held ${out.held}, failed ${out.failed}. Cost US$${(await spentSince(runStart)).costUsd.toFixed(3)}.`);
process.exit(0);
