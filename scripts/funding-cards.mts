// SPEC §15.16.3, A5: deal cards for the last 8 weeks (India equity rounds without one; the US rounds that qualify:
// the 25 largest a week plus every HIGH India pull). Needs the letters-v3 migration (`npx prisma migrate deploy`, after
// a backup with scripts/db-data.mts).
//   npx tsx --conditions=react-server scripts/funding-cards.mts            (dry run: counts and the cost estimate)
//   npx tsx --conditions=react-server scripts/funding-cards.mts --write    (reads the articles and saves the cards)
// Stops before any call when the estimate is above US$3. Prints counts and cost only: never company names, article
// text or AI output. A card may correct a row (a second source agrees) or hold it (none does); each is audit-logged.
import "dotenv/config";
import { aiUsage } from "../src/lib/ai/provider";
import { todayISO } from "../src/lib/domain/dates";
import { briefNewRounds } from "../src/lib/funding/briefs";

const LIMIT_USD = 3;
// About 4,500 tokens in and 700 out a card on the basic model (US$0.045 / US$0.25 per million): about US$0.0004.
const EST = 0.0005;
const weeks = Number(process.argv[process.argv.indexOf("--weeks") + 1]) || 8;
const write = process.argv.includes("--write");
const sinceDate = new Date(Date.parse(todayISO() + "T00:00:00Z") - weeks * 7 * 86_400_000);

const dry = await briefNewRounds({ sinceDate, dryRun: true, limit: 10_000 });
const est = dry.due * EST;
console.log(`Cards due over ${weeks} weeks: ${dry.due}. Estimated cost: US$${est.toFixed(2)}.`);
if (!write) {
  console.log("Dry run: nothing read or saved. Add --write to read the articles and save the cards.");
  process.exit(0);
}
if (est > LIMIT_USD) {
  console.log(`Above the US$${LIMIT_USD} limit: stopping. Ask first.`);
  process.exit(1);
}
let total = { tried: 0, written: 0, corrected: 0, held: 0, secondary: 0 };
// 40 a pass, until nothing is due today (failed reads wait a day for their next try).
for (;;) {
  const r = await briefNewRounds({ sinceDate, limit: 40 });
  total = { tried: total.tried + r.tried, written: total.written + r.written, corrected: total.corrected + r.corrected, held: total.held + r.held, secondary: total.secondary + r.secondary };
  if (!r.tried || aiUsage.costUsd > LIMIT_USD) break;
}
console.log(`Cards: ${total.tried} tried, ${total.written} written, ${total.corrected} rows corrected, ${total.held} held, ${total.secondary} secondary sales left out. Cost US$${aiUsage.costUsd.toFixed(3)}.`);
process.exit(0);
