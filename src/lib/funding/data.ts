import "server-only";
import { db } from "@/lib/db";
import { fundingKey, sameCompany, type DealKind, type FundingDealItem, type FundingSource, type Stage } from "@/lib/domain/funding";
import { asBrief } from "@/lib/domain/fundingBrief";
import { resolveSector, resolveSub, type Region, type Taxonomy } from "@/lib/domain/fundingTaxonomy";
import { loadTaxonomy } from "./taxonomy";

// Loading deals for the Funding tab and the writer (SPEC §15.16, §15.16.1).

const STATUS_LABEL = { PIPELINE: "In our pipeline", REJECTED: "Rejected by us", INVESTED: "In our portfolio", LISTED: "Was in our pipeline, now listed" } as const;
const day = (iso: string) => new Date(iso + "T00:00:00Z");

/** Our own companies by name key, for the "deck seen" mark. */
async function ourCompanies(): Promise<{ key: string; name: string; label: string }[]> {
  const rows = await db.company.findMany({ select: { name: true, status: true } });
  return rows.map((r) => ({ key: fundingKey(r.name), name: r.name, label: STATUS_LABEL[r.status] }));
}

type Row = Awaited<ReturnType<typeof db.fundingDeal.findMany>>[number];

type Suggestion = FundingDealItem["suggestion"];
function asSuggestion(v: unknown, t: Taxonomy): Suggestion {
  if (!v || typeof v !== "object") return null;
  const s = v as { sector?: unknown; subSector?: unknown; businessModel?: unknown };
  if (typeof s.sector !== "string") return null;
  const sector = resolveSector(s.sector, t);
  return { sector, subSector: typeof s.subSector === "string" ? resolveSub(sector, s.subSector, t) : null, businessModel: typeof s.businessModel === "string" ? s.businessModel : null };
}

/** A stored row as the tab shows it: old, merged and retired sector and sub-sector names mapped to the current list. */
export function toItem(r: Row, ours: { key: string; name?: string; label: string }[], t: Taxonomy): FundingDealItem {
  const key = r.key;
  const sector = resolveSector(r.sector, t);
  return {
    id: r.id,
    company: r.company,
    amountUsdM: r.amountUsdM,
    round: r.round,
    stage: r.stage as Stage,
    kind: r.kind as DealKind,
    sector,
    subSector: resolveSub(sector, r.subSector, t),
    businessModel: r.businessModel,
    region: r.region === "US" ? "US" : "IN",
    indiaPull: r.indiaPull,
    indiaNote: r.indiaNote,
    hq: r.hq,
    origin: r.origin,
    edited: r.edited,
    suggestion: asSuggestion(r.suggestion, t),
    what: r.what,
    lead: r.lead,
    investors: r.investors,
    date: r.date.toISOString().slice(0, 10),
    sources: ((r.sources as unknown as FundingSource[]) ?? []).map((s) => ({ outlet: s.outlet, url: s.url })).filter((s) => /^https?:\/\//.test(s.url)),
    // A held round counts nowhere until a person clears it (SPEC §15.16.3): to every figure it is a left-out round.
    hidden: r.hidden || !!r.held,
    held: r.held,
    domain: r.domain,
    checked: r.checkedAt != null,
    brief: asBrief(r.brief),
    ours: key.length >= 3 ? (ours.find((o) => o.key === key || sameCompany(o.key, key, o.name, r.company))?.label ?? null) : null,
  };
}

/** Deals reported in [from, to), India unless `region` says otherwise (the letter, notes and WhatsApp stay India-only). */
export async function dealsBetween(from: string, to: string, opts: { withHidden?: boolean; region?: Region; taxonomy?: Taxonomy } = {}): Promise<FundingDealItem[]> {
  const [rows, ours, t] = await Promise.all([
    db.fundingDeal.findMany({
      where: { region: opts.region ?? "IN", date: { gte: day(from), lt: day(to) }, ...(opts.withHidden ? {} : { hidden: false, held: null }) },
      orderBy: [{ amountUsdM: { sort: "desc", nulls: "last" } }, { company: "asc" }],
    }),
    ourCompanies(),
    opts.taxonomy ? Promise.resolve(opts.taxonomy) : loadTaxonomy(),
  ]);
  return rows.map((r) => toItem(r, ours, t));
}

/** Counts only, by our own sector names: decks received in 90 days and the invested portfolio. */
export async function ourSectorCounts(): Promise<{ decks: { sector: string; count: number }[]; portfolio: { sector: string; count: number }[] }> {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const [decks, portfolio, sectors] = await Promise.all([
    db.company.groupBy({ by: ["sectorId"], where: { dateReceived: { gte: since }, sectorId: { not: null } }, _count: true }),
    db.company.groupBy({ by: ["sectorId"], where: { status: "INVESTED", sectorId: { not: null } }, _count: true }),
    db.sector.findMany({ select: { id: true, name: true } }),
  ]);
  const named = (rows: { sectorId: string | null; _count: number }[]) =>
    rows.map((r) => ({ sector: sectors.find((s) => s.id === r.sectorId)?.name ?? "Other", count: r._count })).sort((a, b) => b.count - a.count);
  return { decks: named(decks), portfolio: named(portfolio) };
}
