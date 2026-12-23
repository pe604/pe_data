// The v3 page as a standalone HTML file (SPEC §15.16.3, part D), from a stored page's JSON. Called by
// letter-preview.mts; runs without the react-server condition, which React's DOM renderer needs.
//   npx tsx scripts/letter-html.mts <page.json> <out.html> [<out.pdf>]
import { readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LetterV3View } from "../src/components/funding/LetterV3View";
import type { LetterV3 } from "../src/lib/domain/fundingV3View";
import { renderLetterV3 } from "../src/lib/funding/letterV3PdfDoc";

const [src, out, pdfOut] = process.argv.slice(2);
if (!src || !out) throw new Error("Give the page JSON and the output file.");
const view = JSON.parse(readFileSync(src, "utf8")) as LetterV3;
const css = readFileSync("src/app/globals.css", "utf8");
const body = renderToStaticMarkup(createElement(LetterV3View, { d: view }));
// Logos that fail to load are removed so the monogram under them shows.
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${view.kind === "WEEK" ? "Weekly funding note" : "Monthly funding letter"}, ${view.label}</title>
<style>${css}
:root{--sans:Inter,"Hanken Grotesk",system-ui,-apple-system,"Segoe UI",sans-serif}
body{background:var(--paper);padding:24px 12px}
.lv{background:var(--surface);border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
</style></head><body>${body}
<script>document.querySelectorAll("img.lv-logo").forEach(function(i){function gone(){i.remove()}if(i.complete&&!i.naturalWidth)gone();else i.addEventListener("error",gone)})</script>
</body></html>`;
writeFileSync(out, html);
if (pdfOut) writeFileSync(pdfOut, await renderLetterV3(view));
