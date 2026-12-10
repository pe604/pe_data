// SPEC §15.16.1: reads the whole US window now (13 weeks of news, and Form D for every business day in it) instead of
// one week or day per tick. Uses the collector's own functions, which mark each week and day done, so the app never
// reads them again. Form D needs SEC_USER_AGENT and makes no AI call; news is one model call per batch of headlines.
//   npx tsx --conditions=react-server scripts/funding-us-backfill.mts            (dry run: what is left to read)
//   npx tsx --conditions=react-server scripts/funding-us-backfill.mts --write    (reads and saves)
//   ... --write --formd-only                                                      (Form D only: no AI cost)
// Stops news reading once it has spent US$3. Prints counts and costs only: never headlines, filings or names.
import "dotenv/config";
import { aiUsage } from "../src/lib/ai/provider";
import { db } from "../src/lib/db";
import { todayISO } from "../src/lib/domain/dates";
import { lastFullWeek, weekOf, weekRange } from "../src/lib/domain/funding";
import { secUserAgent } from "../src/lib/env";
import { addDaysISO, day } from "../src/lib/funding/collect";
import { ensureFundingTaxonomy, loadTaxonomy } from "../src/lib/funding/taxonomy";
import { BACKFILL_WEEKS, backfillUsWeek, readFormD } from "../src/lib/funding/us";

const LIMIT_USD = 3;
const write = process.argv.includes("--write");
const formDOnly = process.argv.includes("--formd-only"); // skip news (the only part that costs money)
const today = todayISO();
const has = async (key: string) => !!(await db.appSetting.findUnique({ where: { key } }));

try {
  const weeks: string[] = [];
  for (let i = 0, w = lastFullWeek(today); i < BACKFILL_WEEKS; i++, w = weekOf(addDaysISO(weekRange(w)[0], -1))) if (!(await has(`funding:us-backfill:${w}`))) weeks.push(w);
  const days: string[] = [];
  for (let d = addDaysISO(today, -1); d >= addDaysISO(today, -BACKFILL_WEEKS * 7); d = addDaysISO(d, -1)) {
    const wd = day(d).getUTCDay();
    if (wd !== 0 && wd !== 6 && !(await has(`funding:formd:${d}`))) days.push(d);
  }
  console.log(`Left to read: ${weeks.length} of ${BACKFILL_WEEKS} weeks of US news, ${days.length} business days of Form D${secUserAgent ? "" : " (SEC_USER_AGENT not set here: Form D skipped)"}.`);
  if (!write) {
    console.log("Dry run: nothing read or saved. Add --write to read.");
  } else {
    await ensureFundingTaxonomy();
    const t = await loadTaxonomy();
    let n = 0;
    while (!formDOnly && aiUsage.costUsd < LIMIT_USD && (await backfillUsWeek(today, t))) n++;
    console.log(`News: ${n} weeks read, ${aiUsage.tokensIn + aiUsage.tokensOut} tokens, US$${aiUsage.costUsd.toFixed(3)}${aiUsage.costUsd >= LIMIT_USD ? " (stopped at the US$3 limit)" : ""}.`);
    let calls = 0;
    // Each call works on one day (up to 400 filings); a long day takes a few calls. Capped so a failing day can't loop.
    while (secUserAgent && calls < days.length * 4 + 10 && (await readFormD(today, 12, t))) {
      calls++;
      if (calls % 5 === 0) console.log(`Form D: ${calls} day reads so far`);
    }
    let left = 0;
    for (const d of days) if (!(await has(`funding:formd:${d}`))) left++;
    console.log(`Form D: ${calls} day reads; ${left} business days still unread (a day not yet published, or one that failed, is tried again by the app).`);
    const byOrigin = await db.fundingDeal.groupBy({ by: ["origin"], where: { region: "US" }, _count: true });
    console.log(`US rounds now: ${byOrigin.map((o) => `${o.origin} ${o._count}`).join(", ")}.`);
  }
} finally {
  await db.$disconnect();
}
