// SPEC §15.23: reads stored decks for bankers with the same reader an upload uses (no AI, no cost).
//   npx tsx --conditions=react-server scripts/banker-read.mts [--since YYYY-MM-DD] [--out plan.json] [--write]
// Without --write it changes nothing: it prints counts, and --out gets what was read per deck (real names: keep it out
// of git). With --write each deck goes through readDeckBankers, as if just uploaded. Safe to run twice. Back up first.
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { readDeck, readDeckBankers } from "../src/lib/server/bankerIntake";

const ADVISER_LINE = /\b(investment bank(er|ing)?s?|merchant bank|lead manager|brlm|prepared by|(financial|transaction|exclusive|sole|deal|fund ?raise) advis[oe]rs?|advis(ors|ers|ory) (pvt|private|llp|services)|capital advis[oe]rs|securities (pvt|private|ltd|limited)|advised by)\b/i;

const args = process.argv.slice(2);
const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const since = valueOf("--since");
const out = valueOf("--out");
const write = args.includes("--write");
if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("--since takes a date, like 2026-12-14");

try {
  const files = await db.file.findMany({
    where: { kind: "DECK", companyId: { not: null }, ...(since ? { uploadedAt: { gte: new Date(`${since}T00:00:00+05:30`) } } : {}) },
    select: { id: true },
    orderBy: { uploadedAt: "asc" },
  });
  const found: unknown[] = [];
  let failed = 0;
  let linked = 0;
  let toConfirm = 0;
  for (const f of files) {
    try {
      if (write) {
        const r = await readDeckBankers(f.id);
        linked += r.linked;
        toConfirm += r.toConfirm;
      } else {
        const deck = await readDeck(f.id);
        if (!deck) continue;
        // The pages that name an adviser, for a person to check the read against; a page near 0 characters is an image.
        const { pages, ...rest } = deck;
        // Lines anywhere in the deck that may name an adviser the reader can't tie to an email.
        const hits = pages.flatMap((p, i) => p.split("\n").filter((l) => ADVISER_LINE.test(l)).map((l) => `${i + 1}: ${l.trim().slice(0, 300)}`));
        const keep = (i: number) => i < 2 || i >= pages.length - 4;
        found.push({ ...rest, hits, pageText: pages.map((p) => p.trim().length), ends: pages.map((p, i) => (keep(i) ? p : null)) });
      }
    } catch (e) {
      failed++;
      console.error("failed", f.id, (e as { code?: string })?.code ?? (e as Error)?.name);
    }
  }
  if (!write && out) writeFileSync(out, JSON.stringify(found, null, 1));
  console.log(JSON.stringify({ decks: files.length, failed, ...(write ? { linked, toConfirm } : {}) }));
  console.log(write ? "written" : "dry run: nothing written");
} finally {
  await db.$disconnect();
}
