import "server-only";
import { db } from "@/lib/db";
import { duplicateRounds, type DealRowData, type StoredRound } from "@/lib/domain/funding";
import type { Region } from "@/lib/domain/fundingTaxonomy";

// One round stored twice (SPEC §15.16): folds the second row into the first and removes it. Run after each read and
// gap fill, over the last 240 days, so a round reported again weeks later, under another kind or another name, never
// counts twice. Logs counts only.

const DAYS = 240;
const day = (iso: string) => new Date(iso + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function storedRounds(region: Region, from: string): Promise<StoredRound[]> {
  const rows = await db.fundingDeal.findMany({ where: { region, date: { gte: day(from) } } });
  return rows.map((r) => ({
    id: r.id,
    edited: r.edited,
    hidden: r.hidden,
    origin: r.origin,
    createdAt: r.createdAt.toISOString(),
    company: r.company,
    key: r.key,
    amountUsdM: r.amountUsdM,
    round: r.round,
    stage: r.stage as DealRowData["stage"], // written from STAGES
    kind: r.kind as DealRowData["kind"], // written from DEAL_KINDS
    sector: r.sector,
    subSector: r.subSector,
    businessModel: r.businessModel,
    region: r.region as Region,
    hq: r.hq,
    indiaPull: r.indiaPull,
    indiaNote: r.indiaNote,
    what: r.what,
    lead: r.lead,
    investors: r.investors,
    date: iso(r.date),
    sources: r.sources as unknown as DealRowData["sources"],
  }));
}

/** Writes the folds duplicateRounds found: each kept row gains the other's sources and blanks; the other row goes. */
export async function applyDuplicates(found: ReturnType<typeof duplicateRounds>): Promise<number> {
  for (const { keep, drop, patch } of found) {
    const { date, sources, ...rest } = patch;
    // A brief the dropped row had travels to the kept one when it has none (a secondary sale stays left out).
    const [k, d] = await Promise.all([keep.id, drop.id].map((id) => db.fundingDeal.findUnique({ where: { id }, select: { brief: true, briefAt: true, edited: true } })));
    const moveBrief = !k?.brief && d?.brief ? { brief: d.brief as object, briefAt: d.briefAt, ...((d.brief as { money?: string }).money === "secondary" && !k?.edited ? { hidden: true } : {}) } : {};
    await db.$transaction([
      db.fundingDeal.update({
        where: { id: keep.id },
        data: { ...rest, ...moveBrief, ...(date ? { date: day(date) } : {}), ...(sources ? { sources: sources as object[] } : {}) },
      }),
      db.fundingDeal.delete({ where: { id: drop.id } }),
    ]);
  }
  return found.length;
}

export async function dedupeRounds(region: Region, today: string): Promise<number> {
  const from = iso(new Date(day(today).getTime() - DAYS * 86_400_000));
  const n = await applyDuplicates(duplicateRounds(await storedRounds(region, from)));
  if (n) console.log(`[funding] ${region}: ${n} duplicate rounds folded`);
  return n;
}
