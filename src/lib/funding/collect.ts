import "server-only";
import { extractDeals } from "@/lib/ai/fundingDeals";
import { aiUsage } from "@/lib/ai/provider";
import { db } from "@/lib/db";
import { todayISO } from "@/lib/domain/dates";
import { formDMatch } from "@/lib/domain/formD";
import { FUNDING_SITES, FUNDING_TERMS, fundingNewsUrl, looksLikeRound, mergeDeal, rejectReason, sameRound, toDealRow, US_FUNDING_SITES, US_FUNDING_TERMS, type DealRowData } from "@/lib/domain/funding";
import type { Region, Taxonomy } from "@/lib/domain/fundingTaxonomy";
import { holdReason, snippetText } from "@/lib/domain/fundingChecks";
import { parseGoogleNewsRss } from "@/lib/domain/news";

// Reading headlines and storing rounds, for both regions (SPEC §15.16, §15.16.1). Logs counts, tokens and cost only:
// never headlines or AI output.

/** Headlines per model call: India 60; US 150 (fewer calls, so the sector list in the prompt is sent fewer times). */
const BATCH: Record<Region, number> = { IN: 60, US: 150 };
export const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40);
export const day = (iso: string) => new Date(iso + "T00:00:00Z");
export const addDaysISO = (iso: string, n: number) => new Date(day(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const istDate = (ts: string) => todayISO(new Date(ts));

/** A headline and its RSS description (stripped, at most 300 characters; SPEC §15.16.3). */
export type Headline = { key: string; title: string; url: string; outlet: string | null; date: string; snippet?: string };
type Window = { days: number } | { after: string; before: string };

const SOURCES: Record<Region, { sites: string[]; terms: string[] }> = {
  IN: { sites: FUNDING_SITES, terms: FUNDING_TERMS },
  US: { sites: US_FUNDING_SITES, terms: US_FUNDING_TERMS },
};

/** Headlines from Google News for the region's outlets and words, not read before. */
export async function headlines(windows: Window[], from: string, to: string, region: Region = "IN"): Promise<Headline[]> {
  const seenTitle = new Set<string>();
  const out: Omit<Headline, "key">[] = [];
  for (const site of SOURCES[region].sites)
    for (const term of SOURCES[region].terms)
      for (const w of windows) {
        try {
          const res = await fetch(fundingNewsUrl(site, term, w, region), {
            headers: { "User-Agent": "Mozilla/5.0 (compatible; NiveshaayPipeline/1.0)", Accept: "application/rss+xml, application/xml" },
            signal: AbortSignal.timeout(20_000),
          });
          if (!res.ok) throw Object.assign(new Error("news_http"), { status: res.status });
          for (const r of parseGoogleNewsRss(await res.text())) {
            if (!r.publishedAt || seenTitle.has(r.title)) continue;
            const date = istDate(r.publishedAt);
            if (date < from || date >= to) continue;
            seenTitle.add(r.title);
            const snippet = snippetText(r.text);
            out.push({ title: r.title, url: r.url, outlet: r.outlet, date, ...(snippet && snippet !== r.title ? { snippet } : {}) });
          }
        } catch (e) {
          console.error("[funding] news failed", region, errCode(e));
        }
        await new Promise((r) => setTimeout(r, 300)); // gentle on Google News
      }
  const seen = new Set((await db.fundingSeen.findMany({ where: { url: { in: out.map((h) => h.url) } }, select: { url: true } })).map((s) => s.url));
  return out.filter((h) => !seen.has(h.url)).map((h, i) => ({ ...h, key: `H${i + 1}` }));
}

type Known = { id: string; edited: boolean; origin: string; held: string | null; checked: boolean; data: DealRowData };

/** The hold a round should carry now (SPEC §15.16.3): none once edited or cleared by a person. */
const holdOf = (k: Pick<Known, "edited" | "checked">, d: DealRowData, region: Region) => (k.edited || k.checked ? null : holdReason({ ...d, region }));

/** Reads the headlines, keeps real rounds, and folds them into the region's deal list. */
export async function readAndStore(list: Headline[], region: Region, t: Taxonomy): Promise<{ read: number; filtered: number; added: number; merged: number; dropped: number; tokens: number; cost: number }> {
  const before = { tokens: aiUsage.tokensIn + aiUsage.tokensOut, cost: aiUsage.costUsd };
  let read = 0;
  let filtered = 0;
  let added = 0;
  let merged = 0;
  let dropped = 0;
  const done = () => ({ read, filtered, added, merged, dropped, tokens: aiUsage.tokensIn + aiUsage.tokensOut - before.tokens, cost: aiUsage.costUsd - before.cost });
  // US: headlines with no word of a round never reach the model (looksLikeRound); marked seen so they aren't read again.
  if (region === "US") {
    const skip = list.filter((h) => !looksLikeRound(h.title));
    if (skip.length) await db.fundingSeen.createMany({ data: skip.map((h) => ({ url: h.url })), skipDuplicates: true });
    filtered = skip.length;
    list = list.filter((h) => looksLikeRound(h.title));
  }
  if (!list.length) return done();
  const dates = list.map((h) => h.date).sort();
  // 180 days: a later story about a round matches it on the same amount up to 180 days on (sameRound).
  const near = await db.fundingDeal.findMany({ where: { region, date: { gte: day(addDaysISO(dates[0], -180)), lte: day(addDaysISO(dates[dates.length - 1], 180)) } } });
  const known: Known[] = near.map((r) => ({
    id: r.id,
    edited: r.edited,
    origin: r.origin,
    held: r.held,
    checked: !!r.checkedAt,
    data: {
      company: r.company,
      key: r.key,
      amountUsdM: r.amountUsdM,
      round: r.round,
      stage: r.stage,
      kind: r.kind,
      sector: r.sector,
      subSector: r.subSector,
      businessModel: r.businessModel,
      region,
      hq: r.hq,
      indiaPull: r.indiaPull,
      indiaNote: r.indiaNote,
      what: r.what,
      lead: r.lead,
      investors: r.investors,
      date: r.date.toISOString().slice(0, 10),
      sources: r.sources as unknown as DealRowData["sources"],
    } as DealRowData, // stage and kind were written from the same lists
  }));
  for (let i = 0; i < list.length; i += BATCH[region]) {
    const batch = list.slice(i, i + BATCH[region]);
    let found;
    try {
      found = await extractDeals(
        batch.map((h) => ({ key: h.key, title: h.title, snippet: h.snippet })),
        { region, taxonomy: t },
      );
    } catch (e) {
      console.error("[funding] extract failed", region, errCode(e)); // not marked seen, so the next read retries these
      continue;
    }
    read += batch.length;
    for (const x of found) {
      const h = batch.find((b) => b.key === x.key);
      if (!h) continue;
      if (rejectReason(x, h.title, region)) {
        dropped++;
        continue;
      }
      const row = toDealRow(x, h, region);
      const match = known.find((k) => k.origin !== "FORM_D" && sameRound(k.data, row));
      if (match) {
        const patch = mergeDeal({ ...match.data, edited: match.edited }, row);
        const held = holdOf(match, { ...match.data, ...patch }, region);
        await db.fundingDeal.update({ where: { id: match.id }, data: { ...patch, ...(patch.date ? { date: day(patch.date) } : {}), ...(patch.sources ? { sources: patch.sources as object[] } : {}), ...(held !== match.held ? { held } : {}) } });
        Object.assign(match.data, patch);
        match.held = held;
        merged++;
        continue;
      }
      // A US round first seen as a Form D filing: the news fills it in and it becomes BOTH (SPEC §15.16.1).
      const filed = region === "US" && row.kind === "EQUITY" ? known.find((k) => k.origin === "FORM_D" && formDMatch(k.data, row)) : undefined;
      if (filed) {
        const data = filed.edited
          ? { origin: "BOTH", sources: [...row.sources, ...filed.data.sources].slice(0, 6) as object[] }
          : { ...row, amountUsdM: row.amountUsdM ?? filed.data.amountUsdM, hq: row.hq ?? filed.data.hq, date: day(row.date < filed.data.date ? row.date : filed.data.date), origin: "BOTH", sources: [...row.sources, ...filed.data.sources].slice(0, 6) as object[] };
        await db.fundingDeal.update({ where: { id: filed.id }, data });
        filed.origin = "BOTH";
        Object.assign(filed.data, filed.edited ? {} : { ...row });
        merged++;
        continue;
      }
      const held = holdOf({ edited: false, checked: false }, row, region);
      const c = await db.fundingDeal.create({ data: { ...row, region, date: day(row.date), sources: row.sources as object[], held } });
      known.push({ id: c.id, edited: false, origin: "NEWS", held, checked: false, data: row });
      added++;
    }
    await db.fundingSeen.createMany({ data: batch.map((h) => ({ url: h.url })), skipDuplicates: true });
  }
  return done();
}
