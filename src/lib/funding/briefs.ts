import "server-only";
import { readCard } from "@/lib/ai/fundingCard";
import { aiUsage } from "@/lib/ai/provider";
import { systemUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { fundingKey, stageFor, weekOf, type FundingSource } from "@/lib/domain/funding";
import { checkCard } from "@/lib/domain/fundingBrief";
import { cardCorrection, subsidiaryOf, textAmounts, titleNames } from "@/lib/domain/fundingChecks";
import { audit } from "@/lib/server/company";
import { getPage, readArticles } from "./articles";

// Deal cards from the news articles behind new rounds (SPEC §15.16.3, letters v3; replaces the brief of §15.16).
// India: every new equity round. US: the 25 largest new equity rounds of each week plus every round with India pull
// HIGH. Up to 2 articles of 8,000 characters each, the cheap model. A failed read is tried again the next day, up to 3
// times; briefAt is set only after a success or the third failure. The card corrects the row when a second source or
// a snippet agrees, else holds it. A round that was only a secondary sale is left out of the figures, as before.
// Logs counts, ids and cost only: never article text or the card.

const PER_RUN = 40;
const US_PER_WEEK = 25;
const TRIES = 3;
const FROM_KEY: Record<"IN" | "US", string> = { IN: "funding:briefs-from", US: "funding:us-cards-from" };
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40);

/** When cards began for a region: set on its first run, so the job reads only rounds stored from then on. */
async function cardsFrom(region: "IN" | "US"): Promise<Date> {
  await db.appSetting.createMany({ data: [{ key: FROM_KEY[region], value: new Date().toISOString() }], skipDuplicates: true });
  const row = await db.appSetting.findUnique({ where: { key: FROM_KEY[region] } });
  return new Date(row?.value ?? Date.now());
}

type Row = Awaited<ReturnType<typeof db.fundingDeal.findMany>>[number];

/** The rounds due a card: not done, under 3 tries, not tried in the last 20 hours. US: the week's 25 largest and HIGH. */
export async function roundsDue(region: "IN" | "US", opts: { sinceCreated?: Date; sinceDate?: Date; limit?: number } = {}): Promise<Row[]> {
  const retryBefore = new Date(Date.now() - 20 * 3_600_000);
  const rows = await db.fundingDeal.findMany({
    where: {
      region,
      kind: "EQUITY",
      hidden: false,
      briefAt: null,
      ...(opts.sinceCreated ? { createdAt: { gte: opts.sinceCreated } } : {}),
      ...(opts.sinceDate ? { date: { gte: opts.sinceDate } } : {}),
      OR: [{ briefTriedAt: null }, { briefTriedAt: { lt: retryBefore } }],
    },
    orderBy: { createdAt: "asc" },
  });
  let due = rows.filter((r) => (r.briefTries ?? 0) < TRIES);
  if (region === "US") {
    // The week's 25 largest are ranked among all that week's US equity rounds, read or not.
    const weeks = [...new Set(due.map((r) => weekOf(r.date.toISOString().slice(0, 10))))];
    const top = new Set<string>();
    for (const w of weeks) {
      const all = await db.fundingDeal.findMany({
        where: { region: "US", kind: "EQUITY", hidden: false, amountUsdM: { not: null }, date: { gte: new Date(`${weekStart(w)}T00:00:00Z`), lt: new Date(new Date(`${weekStart(w)}T00:00:00Z`).getTime() + 7 * 86_400_000) } },
        orderBy: { amountUsdM: "desc" },
        take: US_PER_WEEK,
        select: { id: true },
      });
      for (const a of all) top.add(a.id);
    }
    due = due.filter((r) => top.has(r.id) || r.indiaPull === "HIGH");
  }
  return due.slice(0, opts.limit ?? PER_RUN);
}
const weekStart = (w: string) => {
  // Monday of an ISO week, without importing weekRange's tuple type into the query above.
  const year = Number(w.slice(0, 4));
  const n = Number(w.slice(6));
  const jan4 = new Date(Date.UTC(year, 0, 4));
  return new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000 + (n - 1) * 7 * 86_400_000).toISOString().slice(0, 10);
};

/** The company's domain for its logo: the card's website, kept only when that page's title names the company. Cached per company key. */
async function checkedDomain(row: Row, sites: (string | undefined)[]): Promise<string | null> {
  const cached = await db.fundingDeal.findFirst({ where: { key: row.key, domain: { not: null } }, select: { domain: true } });
  if (cached?.domain) return cached.domain;
  for (const site of [...new Set(sites.filter((x): x is string => !!x))].slice(0, 3)) {
    try {
      const html = await getPage(`https://${site}`);
      const title = html?.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
      const og = html?.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1] ?? "";
      if (titleNames(`${title} ${og}`, row.company)) return site;
    } catch {
      // try the next one
    }
  }
  return null;
}

/** Cards for due rounds. `dryRun` reads nothing and returns the count due. */
export async function briefNewRounds(opts: { limit?: number; sinceDate?: Date; dryRun?: boolean; regions?: ("IN" | "US")[] } = {}): Promise<{ due: number; tried: number; written: number; corrected: number; held: number; secondary: number; cost: number }> {
  const out = { due: 0, tried: 0, written: 0, corrected: 0, held: 0, secondary: 0, cost: 0 };
  const costBefore = aiUsage.costUsd;
  const me = await systemUser();
  for (const region of opts.regions ?? (["IN", "US"] as const)) {
    const due = await roundsDue(region, opts.sinceDate ? { sinceDate: opts.sinceDate, limit: opts.limit } : { sinceCreated: await cardsFrom(region), limit: opts.limit });
    out.due += due.length;
    if (opts.dryRun) continue;
    for (const r of due) {
      const tries = (r.briefTries ?? 0) + 1;
      // Claim this try: one process per round per day.
      const claimed = await db.fundingDeal.updateMany({ where: { id: r.id, briefAt: null, briefTries: r.briefTries }, data: { briefTries: tries, briefTriedAt: new Date() } });
      if (!claimed.count) continue;
      out.tried++;
      const final = () => (tries >= TRIES ? db.fundingDeal.update({ where: { id: r.id }, data: { briefAt: new Date() } }) : null);
      try {
        const r1 = await cardOne(r, me);
        if (r1 === "no-articles") {
          await final();
          continue;
        }
        out.written++;
        if (r1.corrected) out.corrected++;
        if (r1.held) out.held++;
        out.secondary += r1.secondary;
      } catch (e) {
        console.error("[funding] card failed", r.id, errCode(e));
        await final();
        if ((e as { code?: string }).code === "no_credits") break;
      }
    }
  }
  out.cost = aiUsage.costUsd - costBefore;
  if (out.tried) console.log(`[funding] cards: ${out.tried} tried, ${out.written} written, ${out.corrected} corrected, ${out.held} held, ${out.secondary} secondary left out, US$${out.cost.toFixed(4)}`);
  return out;
}

type CardRow = Row;
/**
 * Reads one round's articles, saves its card, and applies the card's rules to the row (correct, hold, subsidiary,
 * secondary). Shared by the daily run and scripts/funding-recard.mts (Prompt 19.1). Never logs text.
 */
export async function cardOne(r: CardRow, me: { id: string }): Promise<"no-articles" | { corrected: boolean; held: boolean; secondary: number }> {
const articles = await readArticles((r.sources as unknown as FundingSource[]) ?? [], 2, r.date, r.company);
if (!articles.length) return "no-articles";
const answer = await readCard(r.company, articles);
const { brief } = checkCard(answer, articles.map((a) => a.text).join("\n"), articles.map((a) => ({ outlet: a.outlet, url: a.url })));
const domain = await checkedDomain(r, [brief.card.website ?? undefined, ...articles.flatMap((a) => a.links ?? [])]);
const fix = r.edited ? { notes: [] as string[] } : cardCorrection({ amountUsdM: r.amountUsdM, round: r.round, kind: r.kind, date: r.date, sources: (r.sources as unknown as FundingSource[]) ?? [] }, { amountUsdM: brief.card.amount ? (textAmounts(brief.card.amount)[0] ?? null) : null, round: brief.card.round ?? null });
// Money that went to a subsidiary or unit is stored against it and held until a person confirms (Prompt 19.1).
const sub = r.edited || r.checkedAt ? null : subsidiaryOf(r.company, brief.card.recipient);
const held = sub?.hold ?? ("hold" in fix && fix.hold && !r.checkedAt ? fix.hold : undefined);
await db.$transaction(async (tx) => {
  await tx.fundingDeal.update({
    where: { id: r.id },
    data: {
      brief: brief as object,
      briefAt: new Date(),
      ...(domain && !r.domain ? { domain } : {}),
      ...("amountUsdM" in fix && fix.amountUsdM != null ? { amountUsdM: fix.amountUsdM } : {}),
      ...("round" in fix && fix.round ? { round: fix.round, stage: stageFor(fix.round) } : {}),
      ...(held ? { held } : {}),
      ...(sub ? { company: sub.company, key: fundingKey(sub.company) } : {}),
    },
  });
  if (sub) await audit(tx, null, me.id, [{ note: `Funding round ${r.id} moved to its subsidiary from the articles` }]);
  if (fix.notes.length) await audit(tx, null, me.id, [{ note: `Funding round ${r.id} corrected from its articles: ${fix.notes.join("; ")}` }]);
  if (held) await audit(tx, null, me.id, [{ note: `Funding round ${r.id} held: ${held}` }]);
});
let secondary = 0;
if (brief.money === "secondary") {
  const n = await db.fundingDeal.updateMany({ where: { id: r.id, edited: false }, data: { hidden: true } });
  secondary = n.count;
}
return { corrected: fix.notes.length > 0, held: !!held, secondary };
}
