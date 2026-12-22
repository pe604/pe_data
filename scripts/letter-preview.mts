// SPEC §15.16.3, part D: the v3 note for a period, written from the data and saved as a preview only. Never writes a
// note to the database and never sends anything.
//   npx tsx --conditions=react-server scripts/letter-preview.mts --week 2026-W51 [--shared] [--pdf-only <json>]
//   npx tsx --conditions=react-server scripts/letter-preview.mts --month 2026-11
// Writes thesis/letter-preview-<period>[-shared].html, .pdf and .json (git-ignored: team-only content). Prints tokens
// and cost only: never the note's words. One weekly note costs about US$0.10 to 0.20 (Sonnet, one retry at most).
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LetterV3View } from "../src/components/funding/LetterV3View";
import { aiUsage } from "../src/lib/ai/provider";
import type { LetterV3 } from "../src/lib/domain/fundingV3View";
import { renderLetterV3 } from "../src/lib/funding/letterV3Pdf";
import { writeV3 } from "../src/lib/funding/letterV3";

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
if (reuse) view = JSON.parse(readFileSync(reuse, "utf8")) as LetterV3;
else {
  const t0 = Date.now();
  const r = await writeV3(period, shared);
  if (!r) {
    console.log("Too few rounds in that period to write a note.");
    process.exit(0);
  }
  view = r.view;
  writeFileSync(`${name}.json`, JSON.stringify(view, null, 1));
  console.log(`Written by ${r.model} in ${Math.round((Date.now() - t0) / 1000)}s: ${aiUsage.calls} calls, ${aiUsage.tokensIn} tokens in, ${aiUsage.tokensOut} out, US$${aiUsage.costUsd.toFixed(3)}. ${r.unchecked.length} sentences dropped by the figure check.`);
}

// The page with the app's stylesheet; logos that fail to load are removed so the monogram shows.
const css = readFileSync("src/app/globals.css", "utf8");
const body = renderToStaticMarkup(createElement(LetterV3View, { d: view }));
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${view.kind === "WEEK" ? "Weekly funding note" : "Monthly funding letter"}, ${view.label}</title>
<style>${css}
:root{--sans:Inter,"Hanken Grotesk",system-ui,-apple-system,"Segoe UI",sans-serif}
body{background:var(--paper);padding:24px 12px}
.lv{background:var(--surface);border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
</style></head><body>${body}
<script>document.querySelectorAll("img.lv-logo").forEach(function(i){function gone(){i.remove()}if(i.complete&&!i.naturalWidth)gone();else i.addEventListener("error",gone)})</script>
</body></html>`;
writeFileSync(`${name}.html`, html);
const pdf = await renderLetterV3(view);
writeFileSync(`${name}.pdf`, pdf);
console.log(`Preview: ${name}.html, ${name}.pdf`);
process.exit(0);
