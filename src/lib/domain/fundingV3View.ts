// Letters v3 (SPEC §15.16.3): what the page shows, built once by code when the note is written and stored with it,
// so the tab, the HTML preview and the PDF show the same words and numbers. Pure: no React, no Prisma.
import { money, periodStats, sectorInfo, weekOf, type FundingDealItem, type PeriodStats, type SectorLook } from "./funding";
import { nearDuplicates } from "./fundingChecks";
import { asCard, factKey, fmtFact, monYear } from "./fundingBrief";
import { FILED_ROUND } from "./formD";
import { largestRound, type WritingRules } from "./fundingWriting";
import {
  big,
  buildFigures,
  chequeWriters,
  dayMonthYear,
  findSignals,
  foldedSectors,
  idMap,
  linkCandidates,
  ourHistory,
  previousRound,
  priceLine,
  type Candidate,
  type Figures,
  type OurCompany,
  type PreviousRound,
  type TrendPoint,
} from "./fundingV3";

/** Lucide icon names (SPEC §15.16.3, C1): sector icons by name; anything else, including a sector the review adds, "shapes". */
export const SECTOR_ICONS: Record<string, string> = {
  "Consumer brands": "shopping-bag",
  "Consumer tech and commerce": "smartphone",
  Fintech: "landmark",
  "AI and enterprise software": "cpu",
  "Healthcare and life sciences": "heart-pulse",
  "Manufacturing and industrials": "factory",
  "Energy and power": "zap",
  "Defence and aerospace": "shield",
  "Mobility and EV": "car-front",
  "Deep tech and semiconductors": "microchip",
  "Logistics and B2B commerce": "truck",
  "Agri and food systems": "sprout",
  "Education and skilling": "graduation-cap",
  "Real estate and construction": "building-2",
  Other: "shapes",
};
/** The icon for a sector: a stored Lucide name when an Admin picked one, else the name's own, else shapes. */
export const sectorIcon = (name: string, stored?: string | null) => (stored && /^[a-z0-9-]+$/.test(stored) ? stored : (SECTOR_ICONS[name] ?? "shapes"));

export interface RoundRow {
  id: string;
  company: string;
  what: string;
  round: string;
  amount: string;
  lead: string;
  sector: string;
  slug: string;
  icon: string;
  domain: string | null;
  kind: "EQUITY" | "DEBT" | "ACQUISITION";
  url: string | null;
  date: string;
  /** Team version only: "rejected by us" and the like */
  flag: string | null;
}
export interface Tile {
  icon: string;
  label: string;
  value: string;
  note: string;
}
export interface EarlierBox {
  cards: (RoundRow & { when: string; whatHappened: string })[];
  note: string;
}
export interface LetterV3 {
  v: 3;
  kind: "WEEK" | "MONTH";
  period: string;
  /** "Week 51, 14 to 20 December 2026" or "November 2026" */
  label: string;
  /** "weekly funding note, week 51" for the footer */
  footer: string;
  shared: boolean;
  headline: string;
  standfirst: string;
  tiles: Tile[];
  argument: string[];
  forUs: { label: string; text: string }[];
  picks: { row: RoundRow; price: string; previous: PreviousRound; why: string }[];
  passed: { row: RoundRow; line: string }[];
  pipeline: { row: RoundRow; line: string }[];
  signals: { tag: string; text: string }[];
  cheques: { name: string; detail: string; companies: { name: string; url: string | null }[] }[];
  trend: { label: string; total: number; count: number; current: boolean }[];
  avg4: number | null;
  trendLabel: string;
  dots: { company: string; amount: number }[];
  median: number | null;
  dotsTitle: string;
  bars: { name: string; slug: string; icon: string; count: number; amount: number; share: number }[];
  sectors: { name: string; slug: string; icon: string; headline: string; pills: string[]; text: string; earlier: EarlierBox | null; tagNote: string; rounds: RoundRow[]; tableLabel: string; spark: number[] | null }[];
  everythingElse: { names: string[]; amount: string; count: number; rounds: RoundRow[] } | null;
  themes: { name: string; text: string; rounds: RoundRow[] }[];
  us: {
    tiles: Tile[];
    lessons: { name: string; relevance: "HIGH" | "MEDIUM" | "GAP"; forIndia: string; text: string; companies: RoundRow[]; echo: EarlierBox | null }[];
    picks: { row: RoundRow; why: string; sub: string }[];
    bars: LetterV3["bars"];
    trend: { label: string; total: number }[] | null;
    mirror: { gap: string; builds: string } | null;
  } | null;
  indiaTrend6: { label: string; total: number }[] | null;
  held: { company: string; amount: string; region: string; reason: string }[];
  checks: string[];
  watch: string[];
  appendix: string;
  unchecked: string[];
  writer: string;
  writtenAt: string;
  /** [[Company]] markers link to the company's first source */
  links: Record<string, string>;
}

const rowOf = (d: FundingDealItem, looks: SectorLook[], flag: string | null = null): RoundRow => {
  const look = sectorInfo(d.sector, looks);
  return {
    id: d.id,
    company: d.company,
    what: asCard(d.brief)?.what ?? d.what ?? "",
    round: d.kind === "EQUITY" ? d.round : d.kind === "DEBT" ? "Debt" : "Acquisition",
    amount: d.amountUsdM == null ? "undisclosed" : money(d.amountUsdM),
    lead: d.lead ?? "",
    sector: d.sector,
    slug: look.slug,
    icon: sectorIcon(d.sector, look.icon),
    domain: d.domain ?? null,
    kind: d.kind,
    url: d.sources[0]?.url ?? null,
    date: d.date,
    flag,
  };
};

export interface LetterContext {
  kind: "WEEK" | "MONTH";
  period: string;
  label: string;
  footer: string;
  nextPeriod: string;
  start: string;
  shared: boolean;
  /** India, the period, visible rows of every kind */
  india: FundingDealItem[];
  prev: FundingDealItem[] | null;
  trend: TrendPoint[];
  /** India, every kind, 6 months or more before the period (candidates and the previous-round tape) */
  pool: FundingDealItem[];
  /** US, the period, visible rows */
  us: FundingDealItem[];
  usTrend: { label: string; total: number }[] | null;
  indiaTrend6: { label: string; total: number }[] | null;
  /** Per sector, totals for the last 3 periods (monthly only) */
  sectorSpark: Record<string, number[]> | null;
  held: { company: string; amountUsdM: number | null; region: string; held: string }[];
  ours: OurCompany[];
  people: string[];
  counts: { decks: { sector: string; count: number }[]; portfolio: { sector: string; count: number }[] };
  looks: SectorLook[];
  /** Last period's note, for continuity (Prompt 19.1); null when there is none in v3 */
  last?: { headline: string; argument: string[]; watch: string[] } | null;
  /** Team version: pipeline decks and recent rejections, and our holdings, by name with our sector */
  decks?: { name: string; sector: string; status: "PIPELINE" | "REJECTED"; date: string | null }[];
  holdings?: { name: string; sector: string }[];
}

export interface Prepared {
  ctx: LetterContext;
  stats: PeriodStats;
  usStats: PeriodStats | null;
  usEq: FundingDealItem[];
  formD: FundingDealItem[];
  figures: Figures;
  ids: ReturnType<typeof idMap>;
  candidates: Record<string, Candidate[]>;
  echo: Record<string, Candidate[]>;
  signals: ReturnType<typeof findSignals>;
  cheques: ReturnType<typeof chequeWriters>;
  folded: string[];
  sectors: string[];
  /** What the writing checks need (Prompt 19.1) */
  rules: WritingRules;
}

/** Everything code works out before the writer is called (FIGURES, ids, candidates, signals). */
export function prepare(ctx: LetterContext): Prepared {
  const stats = periodStats(ctx.india, ctx.looks);
  const formD = ctx.us.filter((d) => d.origin === "FORM_D" || d.round === FILED_ROUND);
  const usAnnounced = ctx.us.filter((d) => !formD.includes(d));
  const usStats = usAnnounced.filter((d) => d.kind === "EQUITY").length >= 3 ? periodStats(usAnnounced, ctx.looks) : null;
  const usEq = usAnnounced.filter((d) => d.kind === "EQUITY" && !d.hidden).sort((a, b) => (b.amountUsdM ?? -1) - (a.amountUsdM ?? -1));
  const usShown = [...usEq.slice(0, 60), ...usEq.slice(60).filter((d) => d.indiaPull === "HIGH")];
  const folded = foldedSectors(stats, ctx.india);
  const sectors = stats.sectors.map((s) => s.name).filter((n) => !folded.includes(n));
  // Ids: this period's India rows, US rows shown, then candidates as they are listed.
  const order = [...ctx.india, ...usShown];
  const candidates: Record<string, Candidate[]> = {};
  const echo: Record<string, Candidate[]> = {};
  const extra: FundingDealItem[] = [];
  const tmpIds = idMap([...order, ...ctx.pool]);
  for (const s of stats.sectors) {
    const c = linkCandidates(s.deals, ctx.pool, ctx.start, tmpIds.idOf);
    candidates[s.name] = c;
    for (const x of c) extra.push(tmpIds.byId.get(x.id) as FundingDealItem); // from the same map
  }
  // The India version of each US sub-sector: India rounds in the same sub-sector over 6 months (this period included).
  const subs = [...new Set(usShown.flatMap((d) => (d.subSector && !/^Other in /.test(d.subSector) ? [d.subSector] : [])))];
  const indiaAll = [...ctx.pool, ...ctx.india].filter((d) => !d.hidden);
  for (const sub of subs) {
    const list = indiaAll.filter((d) => d.subSector === sub).sort((a, b) => (b.amountUsdM ?? 0) - (a.amountUsdM ?? 0)).slice(0, 8);
    echo[sub] = list.map((d) => ({ id: tmpIds.idOf(d), date: d.date, company: d.company, amount: money(d.amountUsdM), round: d.round, what: d.what ?? "", why: `India, ${sub}` }));
    extra.push(...list);
  }
  const ids = tmpIds;
  const figures = buildFigures({
    india: stats,
    indiaDeals: ctx.india,
    prev: ctx.prev ? periodStats(ctx.prev, ctx.looks) : null,
    trend: ctx.trend,
    us: usStats,
    usDeals: usShown,
    formD: { count: formD.length, total: Math.round(formD.reduce((t, d) => t + (d.amountUsdM ?? 0), 0) * 10) / 10 },
    ids: new Map([...order, ...extra].map((d) => [ids.idOf(d), d])),
  });
  figures["in.big.threshold"] = "$10M";
  const visible = ctx.india.filter((d) => !d.hidden);
  const cheques = chequeWriters(visible);
  const eqNow = visible.filter((d) => d.kind === "EQUITY");
  const rules: WritingRules = {
    shared: ctx.shared,
    largest: largestRound(eqNow),
    hasLast: !!ctx.last,
    names: ctx.shared ? [] : [...(ctx.decks ?? []).map((x) => x.name), ...(ctx.holdings ?? []).map((x) => x.name), ...cheques.map((c) => c.name)],
    noValuation: eqNow.filter((d) => !asCard(d.brief)?.facts?.valuation).map((d) => d.company),
  };
  return { ctx, stats, usStats, usEq: usShown, formD, figures, ids, candidates, echo, signals: findSignals(visible), cheques, folded, sectors, rules };
}

/** The rows and lists the writer is given (ids, never database ids). */
export function promptBlocks(p: Prepared): { title: string; lines: string[] }[] {
  const { ctx } = p;
  const id = p.ids.idOf;
  const card = (d: FundingDealItem) => {
    const c = asCard(d.brief);
    if (!c) return "";
    // Figures as placeholders only (Prompt 19.1): the writer sees the formatted value, code inserts it.
    const f = (["valuation", "revenue", "profit", "secondary"] as const).flatMap((k) => {
      const x = c.facts?.[k];
      return x ? [`${factKey(k, x)} {card:${id(d)}.${factKey(k, x)}} = ${fmtFact(x)}${x.basis ? ` (${x.basis})` : ""}${k === "revenue" && x.growthPct != null ? `; growth {card:${id(d)}.growth} = ${x.growthPct}%` : ""}`] : [];
    });
    return [f.join("; "), c.leadIsNew === false ? "lead is an existing investor" : c.leadIsNew ? "lead is new to the company" : "", c.instrument !== "equity" && c.instrument !== "not stated" ? `instrument: ${c.instrument}` : ""].filter(Boolean).join("; ");
  };
  const row = (d: FundingDealItem) =>
    [
      id(d),
      d.date,
      d.company,
      `${d.sector}${d.subSector ? ` / ${d.subSector}` : ""}`,
      d.kind === "EQUITY" ? d.round : d.kind.toLowerCase(),
      d.amountUsdM == null ? "undisclosed" : `{deal:${id(d)}.amount} (${money(d.amountUsdM)})`,
      `lead: ${d.lead ?? "-"}`,
      d.what ?? "",
      !ctx.shared && d.ours ? `in our deal list (${d.ours})` : "",
      card(d) ? `articles: ${card(d)}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
  const visible = ctx.india.filter((d) => !d.hidden);
  const blocks = [
    ...(ctx.shared
      ? []
      : [
          { title: "OUR DATA (counts only):", lines: [`Invested portfolio by sector: ${ctx.counts.portfolio.map((x) => `${x.sector} ${x.count}`).join(", ") || "not given"}.`, `Decks received in the last 90 days by sector: ${ctx.counts.decks.map((x) => `${x.sector} ${x.count}`).join(", ") || "not given"}.`] },
        ]),
    ...(ctx.last
      ? [{ title: "LAST PERIOD'S NOTE (open the argument by saying whether this period confirms, extends or breaks it; check off or carry forward its watch items):", lines: [`Headline: ${ctx.last.headline}`, ...ctx.last.argument.map((x) => `Argument: ${x}`), ...ctx.last.watch.map((x) => `Watch: ${x}`)] }]
      : []),
    ...(p.rules.largest ? [{ title: `LARGEST INDIA EQUITY ROUND (the argument must address it): [[${p.rules.largest}]]`, lines: [] }] : []),
    ...(ctx.shared
      ? []
      : [
          { title: "OUR DECKS (pipeline, and rejected in the last 60 days; name | our sector | status | date): name them in For us: Pipeline", lines: (ctx.decks ?? []).map((x) => `${x.name} | ${x.sector} | ${x.status === "PIPELINE" ? "pipeline" : "rejected"} | ${x.date ?? "-"}`) },
          { title: "OUR HOLDINGS (name | our sector): name them in For us: Portfolio marks", lines: (ctx.holdings ?? []).map((x) => `${x.name} | ${x.sector}`) },
        ]),
    { title: "INDIA ROUNDS (id | date | company | sector / sub-sector | round | amount | lead | what | articles):", lines: visible.filter((d) => d.kind === "EQUITY").map(row) },
    { title: "INDIA, NOT EQUITY (acquisitions and debt: for contrast, never in a total):", lines: visible.filter((d) => d.kind !== "EQUITY").map(row) },
    ...p.sectors.map((s) => ({ title: `LINK CANDIDATES for ${s} (id | date | company | amount | round | what | why listed):`, lines: (p.candidates[s] ?? []).map((c) => `${c.id} | ${c.date} | ${c.company} | ${c.amount} | ${c.round} | ${c.what} | ${c.why}`) })),
    { title: `FOLDED into "Everything else" by code (write nothing for these, unless you pick one of their rounds for picks: then write that sector's entry too): ${p.folded.join("; ") || "none"}`, lines: [] },
    { title: "WHO WROTE CHEQUES (built by code):", lines: p.cheques.map((c) => `${c.name}: ${c.role === "led" ? "led" : `${c.rounds.length} rounds`} (${c.rounds.map((r) => ctx.india.find((d) => d.id === r)?.company ?? "").join(", ")})`) },
    { title: "SIGNALS (key | what code found):", lines: p.signals.map((s) => `${s.key} | ${s.label} | ${s.fact}`) },
    { title: "US ROUNDS, largest first (id | date | company | sector / sub-sector | round | amount | lead | what | India pull | note | articles):", lines: p.usEq.map((d) => `${row(d)} | India pull: ${d.indiaPull ?? "-"} | ${d.indiaNote ?? ""}`) },
    ...Object.entries(p.echo).map(([sub, c]) => ({ title: `INDIA ECHO for ${sub} (India rounds, 6 months):`, lines: c.map((x) => `${x.id} | ${x.date} | ${x.company} | ${x.amount} | ${x.round} | ${x.what}`) })),
    { title: "HELD (not confirmed: do not use):", lines: ctx.held.map((h) => `${h.company} (${h.region}): ${h.held}`) },
  ];
  return blocks;
}

const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

interface Answer {
  headline: string;
  standfirst: string;
  picks: { id: string; why: string }[];
  argument: string[];
  pattern: { label: string; ids: string[]; note: string };
  sectors: { name: string; headline: string; text: string; earlier: string[]; earlierNote: string; tagNote: string }[];
  usPicks: { id: string; why: string }[];
  usLessons: { name: string; relevance: "HIGH" | "MEDIUM" | "GAP"; forIndia: string; text: string; companies: string[]; indiaEcho: string[]; echoNote: string }[];
  forUs: { label: string; text: string }[];
  signals: { key: string; text: string }[];
  watch: string[];
  themes: { name: string; text: string; companies: string[] }[];
  mirror: { gap: string; builds: string };
}

/** The page, from what code prepared and the filled answer. Drops anything that names an id it doesn't know. */
export function assemble(p: Prepared, a: Answer, meta: { unchecked: string[]; writer: string; writtenAt: string }): LetterV3 {
  const { ctx, stats } = p;
  const looks = ctx.looks;
  const dealOf = (id: string) => p.ids.byId.get(id);
  const isIndiaEq = (d: FundingDealItem | undefined): d is FundingDealItem => !!d && d.region !== "US" && d.kind === "EQUITY" && !d.hidden && ctx.india.some((x) => x.id === d.id);
  const isUsEq = (d: FundingDealItem | undefined): d is FundingDealItem => !!d && p.usEq.some((x) => x.id === d.id);
  const history = ctx.shared ? [] : ourHistory(ctx.india.filter((d) => !d.hidden && d.kind === "EQUITY"), ctx.ours, ctx.people);
  const flagOf = (d: FundingDealItem) => (ctx.shared ? null : history.find((h) => h.dealId === d.id)?.status === "REJECTED" ? "rejected by us" : null);
  const R = (d: FundingDealItem) => rowOf(d, looks, flagOf(d));
  const tape = [...ctx.pool, ...ctx.india];
  const links: Record<string, string> = {};
  for (const d of [...ctx.india, ...ctx.pool, ...ctx.us]) if (d.sources[0]?.url && !links[d.company]) links[d.company] = d.sources[0].url;

  const picks = a.picks
    .map((x) => ({ d: dealOf(x.id), why: x.why }))
    .filter((x): x is { d: FundingDealItem; why: string } => isIndiaEq(x.d))
    .slice(0, 5)
    .map(({ d, why }) => ({ row: R(d), price: priceLine(d), previous: previousRound(d, tape), why }));

  const top = stats.sectors[0];
  const bigDeals = ctx.india.filter(big);
  const f = p.figures;
  // A pattern named after a signal code found counts only the rounds that carry it (Prompt 19.1: a "with secondaries"
  // tile once counted a whole sector).
  const SIGNAL_WORDS: [RegExp, string][] = [[/secondar/i, "secondary"], [/extension|extended/i, "extension"], [/convertible|no price/i, "convertible"], [/insider|existing investor/i, "insider"]];
  const sigKind = SIGNAL_WORDS.find(([re]) => re.test(a.pattern.label))?.[1];
  const sigDeals = sigKind ? new Set(p.signals.filter((s) => s.kind === sigKind).flatMap((s) => s.deals)) : null;
  const patternIds = [...new Set(a.pattern.ids)].filter((i) => dealOf(i) && (!sigDeals || sigDeals.has((dealOf(i) as FundingDealItem).id)));
  const tiles: Tile[] = [
    { icon: "flag", label: "India equity", value: f["in.total"] ?? "", note: `${f["in.count"]} rounds; median ${f["in.median"]}` },
    { icon: "trending-up", label: "Rounds of $10M+", value: f["in.big.total"] ?? "", note: [f["in.big.vsAvg4"] ? `${f["in.big.vsAvg4"]} the ${ctx.kind === "WEEK" ? "4-week" : "4-month"} avg` : null, f["in.big.lo12"] ? `${f["in.big.weeks"]}-${ctx.kind === "WEEK" ? "week" : "month"} range ${f["in.big.lo12"]} to ${f["in.big.hi12"]}` : null].filter(Boolean).join("; ") || `${bigDeals.length} rounds` },
    ...(top ? [{ icon: sectorIcon(top.name, sectorInfo(top.name, looks).icon), label: top.name, value: money(top.amount), note: `${Math.round(top.share)}% of the ${ctx.kind === "WEEK" ? "week" : "month"}, ${top.count} rounds` }] : []),
    ...(patternIds.length && a.pattern.label ? [{ icon: "handshake", label: a.pattern.label, value: String(patternIds.length), note: patternNote(patternIds.map((i) => dealOf(i)).filter((x): x is FundingDealItem => !!x)) }] : []),
  ];

  /** The pattern tile's note, built by code: the rounds' span and disclosed money (Prompt 19.1). */
  function patternNote(ds: FundingDealItem[]): string {
    const sum = ds.reduce((t, x) => t + (x.amountUsdM ?? 0), 0);
    const undisclosed = ds.filter((x) => !x.amountUsdM).length;
    const dates = ds.map((x) => x.date).filter(Boolean).sort();
    const since = dates.length && dates[0] < ctx.start ? `since ${monYear(dates[0]) ?? dates[0]}` : `this ${ctx.kind === "WEEK" ? "week" : "month"}`;
    const amt = sum > 0 ? `${money(sum)} disclosed` : "amounts undisclosed";
    return `${ds.length} rounds ${since}; ${amt}${sum > 0 && undisclosed ? `, ${undisclosed} undisclosed` : ""}`;
  }

  const earlierBox = (ids: string[], note: string, allowed: Candidate[]): EarlierBox | null => {
    const ok = ids.filter((i) => allowed.some((c) => c.id === i)).map((i) => dealOf(i)).filter((d): d is FundingDealItem => !!d);
    if (!ok.length) return null;
    return {
      cards: ok.map((d) => ({ ...R(d), when: dayMonthYear(d.date).replace(/ \d{4}$/, ""), whatHappened: d.kind === "ACQUISITION" ? `bought by ${d.lead ?? "a buyer"}, ${d.amountUsdM == null ? "undisclosed" : money(d.amountUsdM)}` : `${d.what ? `${d.what}, ` : ""}${d.amountUsdM == null ? "undisclosed" : money(d.amountUsdM)}${d.lead ? `, ${d.lead}` : ""}` })),
      note,
    };
  };

  // A folded sector comes back when one of its rounds is a round to know and the writer wrote its entry.
  const pickedSectors = new Set(a.picks.flatMap((x) => (p.ids.byId.get(x.id) ? [(p.ids.byId.get(x.id) as FundingDealItem).sector] : [])));
  const unfolded = p.folded.filter((n) => pickedSectors.has(n) && a.sectors.some((x) => x.name === n && x.text));
  const folded = p.folded.filter((n) => !unfolded.includes(n));
  const sectors = [...p.sectors, ...unfolded].map((name) => {
    const s = stats.sectors.find((x) => x.name === name);
    const w = a.sectors.find((x) => x.name === name);
    const look = sectorInfo(name, looks);
    const all = ctx.india.filter((d) => d.sector === name && !d.hidden).sort((x, y) => Number(x.kind !== "EQUITY") - Number(y.kind !== "EQUITY") || (y.amountUsdM ?? -1) - (x.amountUsdM ?? -1));
    const other = all.filter((d) => d.kind !== "EQUITY");
    const n = s?.count ?? 0;
    const tableLabel = `${n === 1 ? "The round" : n === 2 ? "Both rounds" : `All ${n} rounds`}${other.length ? `, plus ${other.filter((d) => d.kind === "ACQUISITION").length ? `${other.filter((d) => d.kind === "ACQUISITION").length} acquisition${other.filter((d) => d.kind === "ACQUISITION").length > 1 ? "s" : ""}` : ""}${other.some((d) => d.kind === "DEBT") ? `${other.some((d) => d.kind === "ACQUISITION") ? " and " : ""}debt` : ""}` : ""}`;
    return {
      name,
      slug: look.slug,
      icon: sectorIcon(name, look.icon),
      headline: w?.headline ?? name,
      // An undisclosed amount is never "$0": no amount pill and no share then (Prompt 19.1).
      pills: s ? [s.amount > 0 ? `${money(s.amount)} raised` : "Amounts undisclosed", `${s.count} round${s.count === 1 ? "" : "s"}`, ...(s.amount > 0 ? [`${Math.round(s.share)}% of the ${ctx.kind === "WEEK" ? "week" : "month"}`] : [])] : [],
      text: w?.text ?? "",
      earlier: w ? earlierBox(w.earlier, w.earlierNote, p.candidates[name] ?? []) : null,
      tagNote: w?.tagNote ?? "",
      rounds: all.map(R),
      tableLabel,
      spark: ctx.sectorSpark?.[name] ?? null,
    };
  });
  const foldedRows = ctx.india.filter((d) => folded.includes(d.sector) && !d.hidden);
  const foldedEq = foldedRows.filter((d) => d.kind === "EQUITY");
  const foldedKnown = foldedEq.filter((d) => d.amountUsdM != null);
  // The pill as written: "$12M raised", "$12M raised, plus 2 undisclosed", or "Amounts undisclosed".
  const foldedAmount = foldedKnown.length ? `${money(Math.round(foldedKnown.reduce((t, d) => t + (d.amountUsdM as number), 0) * 10) / 10)} raised${foldedKnown.length < foldedEq.length ? `, plus ${foldedEq.length - foldedKnown.length} undisclosed` : ""}` : "Amounts undisclosed";
  const everythingElse = folded.length ? { names: folded, amount: foldedAmount, count: foldedEq.length, rounds: foldedRows.map(R) } : null;

  const signals = a.signals.flatMap((s) => {
    const sig = p.signals.find((x) => x.key === s.key);
    return sig && s.text ? [{ tag: sig.label, text: s.text }] : [];
  });

  const eqDots = ctx.india.filter((d) => d.kind === "EQUITY" && !d.hidden && d.amountUsdM != null).map((d) => ({ company: d.company, amount: d.amountUsdM as number }));
  const top3 = [...eqDots].sort((x, y) => y.amount - x.amount).slice(0, 3);
  const top3Share = stats.total ? Math.round((top3.reduce((t, d) => t + d.amount, 0) / stats.total) * 100) : 0;
  const words = ["No", "One", "Two", "Three"];

  const usStats = p.usStats;
  const us = usStats
    ? {
        tiles: [
          { icon: "globe", label: "US equity", value: f["us.total"] ?? "", note: `${f["us.count"]} announced rounds; median ${f["us.median"]}` },
          ...(f["us.exTop"] ? [{ icon: "trending-up", label: `Without ${usStats.largest?.company ?? "the largest"}`, value: f["us.exTop"], note: `${usStats.largest?.company}'s ${f["us.top"]} was ${f["us.topShare"]} of the ${ctx.kind === "WEEK" ? "week" : "month"}` }] : []),
          { icon: "file-text", label: "Filed, not announced", value: f["formd.count"] ?? "0", note: `companies filed ${f["formd.total"]} with the SEC` },
        ],
        lessons: a.usLessons
          .map((l) => ({
            name: l.name,
            relevance: l.relevance,
            forIndia: l.forIndia,
            text: l.text,
            companies: l.companies.map((i) => dealOf(i)).filter(isUsEq).map(R),
            echo: earlierBox(l.indiaEcho, l.echoNote, Object.values(p.echo).flat()),
          }))
          .filter((l) => l.companies.length),
        picks: a.usPicks.map((x) => ({ d: dealOf(x.id), why: x.why })).filter((x): x is { d: FundingDealItem; why: string } => isUsEq(x.d)).slice(0, 3).map(({ d, why }) => ({ row: R(d), why, sub: d.subSector ?? d.sector })),
        bars: usStats.sectors.filter((s) => s.amount > 0).slice(0, 8).map((s) => ({ name: s.name, slug: s.slug, icon: sectorIcon(s.name, sectorInfo(s.name, looks).icon), count: s.count, amount: s.amount, share: s.share })),
        trend: ctx.usTrend,
        mirror: ctx.kind === "MONTH" && (a.mirror.gap || a.mirror.builds) ? a.mirror : null,
      }
    : null;

  const week = ctx.kind === "WEEK";
  return {
    v: 3,
    kind: ctx.kind,
    period: ctx.period,
    label: ctx.label,
    footer: ctx.footer,
    shared: ctx.shared,
    headline: a.headline,
    standfirst: a.standfirst,
    tiles,
    argument: a.argument.filter(Boolean),
    forUs: ctx.shared ? [] : a.forUs.filter((x) => x.text),
    picks,
    passed: ctx.shared ? [] : history.filter((h) => h.status === "REJECTED").flatMap((h) => {
      const d = ctx.india.find((x) => x.id === h.dealId);
      return d ? [{ row: R(d), line: h.line }] : [];
    }),
    pipeline: ctx.shared ? [] : history.filter((h) => h.status === "PIPELINE").flatMap((h) => {
      const d = ctx.india.find((x) => x.id === h.dealId);
      return d ? [{ row: R(d), line: h.line }] : [];
    }),
    signals,
    // Kept short (Prompt 19.1): at most 8 investors. We hold no investor logos, so it is a plain list.
    cheques: p.cheques.slice(0, 8).map((c) => ({
      name: c.name,
      detail: c.role === "led" ? "led" : `${c.rounds.length} rounds:`,
      companies: c.rounds.map((r) => ctx.india.find((d) => d.id === r)).filter((d): d is FundingDealItem => !!d).map((d) => ({ name: d.company, url: d.sources[0]?.url ?? null })),
    })),
    trend: ctx.trend.map((t, i) => ({ label: t.label, total: t.bigTotal, count: t.bigCount, current: i === ctx.trend.length - 1 })),
    avg4: (() => {
      const b = ctx.trend.slice(0, -1).slice(-4);
      return b.length ? Math.round((b.reduce((t, x) => t + x.bigTotal, 0) / b.length) * 10) / 10 : null;
    })(),
    trendLabel: `Equity in rounds of $10M or more, by ${week ? "week" : "month"}, US$ million`,
    dots: eqDots,
    median: stats.median,
    dotsTitle: top3.length === 3 && top3Share >= 25 ? `${words[3]} rounds took ${top3Share}% of the ${week ? "week" : "month"}'s money` : `Round sizes: median ${money(stats.median)}`,
    bars: stats.sectors.filter((s) => s.amount > 0).map((s) => ({ name: s.name, slug: s.slug, icon: sectorIcon(s.name, sectorInfo(s.name, looks).icon), count: s.count, amount: s.amount, share: s.share })),
    sectors,
    everythingElse,
    themes: a.themes.map((t) => ({ name: t.name, text: t.text, rounds: t.companies.map((i) => dealOf(i)).filter(isIndiaEq).map(R) })).filter((t) => t.rounds.length),
    us,
    indiaTrend6: ctx.indiaTrend6,
    held: ctx.held.map((h) => ({ company: h.company, amount: money(h.amountUsdM), region: h.region === "US" ? "US" : "India", reason: h.held })),
    checks: [
      ...p.signals.filter((s) => s.kind === "identical").map((s) => s.fact),
      // The same company spelt two ways in one week (Prompt 19.1): a person confirms before they are merged.
      ...nearDuplicates(ctx.india.filter((d) => !d.hidden), weekOf).map(({ a, b }) => `${a.company} and ${b.company} may be one company (${a.sector}; ${b.sector}): confirm`),
    ],
    watch: a.watch.filter(Boolean),
    appendix: week ? "Appendix: A. The week in numbers. B. Sector by sector. C. The US: lessons for India. D. Held back and checks." : "Appendix: A. The month in numbers. B. Sector by sector. C. The US: lessons for India. D. Held back and checks.",
    unchecked: meta.unchecked,
    writer: meta.writer,
    writtenAt: meta.writtenAt,
    links,
  };
}

export const monthLong = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
