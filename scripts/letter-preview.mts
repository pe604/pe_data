// SPEC §15.16.3, part D: the v3 note for a period, written from the data and saved as a preview only. Never writes a
// note to the database and never sends anything.
//   npx tsx --conditions=react-server scripts/letter-preview.mts --week 2026-W51 [--shared] [--pdf-only <json>]
//   npx tsx --conditions=react-server scripts/letter-preview.mts --month 2026-11
// Writes thesis/letter-preview-<period>[-shared].html, .pdf and .json (git-ignored: team-only content). Prints tokens
// and cost only: never the note's words. One weekly note costs about US$0.10 to 0.20 (Sonnet, one retry at most).
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import type { LetterV3 } from "../src/lib/domain/fundingV3View";
import { writeV3 } from "../src/lib/funding/letterV3";
import { db } from "../src/lib/db";
const runStart = new Date();
/** What this run has spent, from the AiCall log (the in-memory counter can sit in another module copy under tsx). */
async function spentSince(t: Date): Promise<{ calls: number; tokensIn: number; tokensOut: number; costUsd: number }> {
  const s = await db.aiCall.aggregate({ where: { createdAt: { gte: t } }, _count: true, _sum: { costUsd: true, tokensIn: true, tokensOut: true } });
  return { calls: s._count, tokensIn: s._sum.tokensIn ?? 0, tokensOut: s._sum.tokensOut ?? 0, costUsd: Number(s._sum.costUsd ?? 0) };
}

const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const period = arg("--week") ?? arg("--month");
if (!period || !/^\d{4}-(W\d{2}|\d{2})$/.test(period)) {
  console.log("Give --week 2026-W51 or --month 2026-11.");
  process.exit(1);
}
const shared = process.argv.includes("--shared");
const name = `thesis/letter-preview-${period}${shared ? "-shared" : ""}`;

let view: LetterV3;
const reuse = arg("--pdf-only");
if (reuse) {
  view = JSON.parse(readFileSync(reuse, "utf8")) as LetterV3;
  if (reuse !== `${name}.json`) writeFileSync(`${name}.json`, JSON.stringify(view, null, 1));
}
else {
  const t0 = Date.now();
  const r = await writeV3(period, shared);
  if (!r) {
    console.log("Too few rounds in that period to write a note.");
    process.exit(0);
  }
  view = r.view;
  writeFileSync(`${name}.json`, JSON.stringify(view, null, 1));
  const aiUsage = await spentSince(runStart);
  console.log(`Written by ${r.model} in ${Math.round((Date.now() - t0) / 1000)}s: ${aiUsage.calls} calls, ${aiUsage.tokensIn} tokens in, ${aiUsage.tokensOut} out, US$${aiUsage.costUsd.toFixed(3)}. ${r.unchecked.length} sentences dropped by the figure check.`);
}

// The page as HTML, rendered in a second process without the react-server condition (React's DOM renderer needs it).
execFileSync("npx", ["tsx", "scripts/letter-html.mts", `${name}.json`, `${name}.html`, `${name}.pdf`], { stdio: "inherit" });
console.log(`Preview: ${name}.html, ${name}.pdf`);
process.exit(0);
