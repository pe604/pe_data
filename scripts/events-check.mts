// SPEC §15.14.2: the organiser check over the events list, by hand.
//   npx tsx --conditions=react-server scripts/events-check.mts [--all] [--write]
// Without --write it reads the organiser sites (cheap AI, about US$0.001 a page) and prints what it would change, one
// line per event: dates, link site, note. Nothing is written. --all checks every event not over (default: those due).
// With --write it saves the same changes, quietly (no WhatsApp messages). Back up first (scripts/db-data.mts).
import "dotenv/config";
import { db } from "../src/lib/db";
import { checkEvents } from "../src/lib/events/check";

const args = process.argv.slice(2);
const write = args.includes("--write");
const all = args.includes("--all");

const host = (u: string | null) => (u ? new URL(u).hostname.replace(/^www\./, "") : "no link");
const dates = (s: string | null, e: string | null) => (s ? (e ? `${s} to ${e}` : s) : "no date");

const out = await checkEvents({ dryRun: !write, quiet: true, limit: all ? 500 : undefined, ...(all ? { now: new Date() } : {}) });
let changed = 0;
for (const o of out) {
  const b = o.before;
  const p = o.patch;
  const bits = [
    dates(b.startDate, b.endDate) !== dates(p.startDate, p.endDate) ? `dates ${dates(b.startDate, b.endDate)} → ${dates(p.startDate, p.endDate)}` : "",
    b.datesConfirmed !== p.datesConfirmed ? (p.datesConfirmed ? "now confirmed" : "no longer confirmed") : "",
    b.url !== p.url ? `link ${host(b.url)} → ${host(p.url)}` : "",
    p.checkNote ? `note: ${p.checkNote}` : "",
  ].filter(Boolean);
  if (bits.length) changed++;
  console.log(`${o.result.padEnd(10)} ${o.name.slice(0, 60).padEnd(60)} ${bits.join("; ") || "no change"}`);
}
console.log(`\n${out.length} checked, ${changed} would change${write ? " (written)" : " (dry run: nothing written)"}`);
await db.$disconnect();
