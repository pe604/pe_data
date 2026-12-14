// G7 of scripts/pl-gates.mjs: renders each table the gate script built (P&L monthly, quarterly and annual, balance
// sheet, cash flow) with the page's StatementTable, closed and with every row open, and prints the errors as JSON.
//   npx tsx scripts/pl-render.mjs <jobs.json>
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { StatementTable } from "../src/components/numbers/StatementTable";

const jobs = JSON.parse(readFileSync(process.argv[2], "utf8"));
const errors = [];
const noop = () => {};
for (const j of jobs) {
  // Every row at the top, so each one's cells render too (the table opens rows on click).
  const flat = j.rows.map((r) => ({ ...r, depth: 0, parent: null, children: [] }));
  for (const rows of [j.rows, flat]) {
    try {
      const html = renderToString(createElement(StatementTable, { id: j.table, title: j.table, rows, periods: j.periods, grain: j.grain, ttm: j.ttm ?? j.grain === "Q", grouped: false, onIssue: noop, toast: noop, ...(j.sources ? { sources: j.sources } : {}), ...(j.segments ? { segments: j.segments } : {}) }));
      if (!html.includes("<table")) errors.push({ company: j.company, table: j.table, error: "no table in the output" });
      if (/NaN|undefined|\[object Object\]/.test(html.replace(/<[^>]*>/g, " "))) errors.push({ company: j.company, table: j.table, error: "NaN, undefined or an object printed in a cell" });
    } catch (e) {
      errors.push({ company: j.company, table: j.table, error: String(e?.message ?? e).slice(0, 200) });
    }
  }
}
console.log(JSON.stringify(errors));
