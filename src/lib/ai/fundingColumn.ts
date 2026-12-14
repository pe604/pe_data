import "server-only";
import { z } from "zod";
import { briefFigures, briefLine } from "@/lib/domain/fundingBrief";
import { checkPicks, checkThemes, pickAnswer, pickCandidates, pickSchema, themeAnswer, themeSchema } from "@/lib/domain/fundingLetter";
import {
  allowedFigures,
  columnTexts,
  money,
  uncheckedFigures,
  weekTexts,
  type Benchmark,
  type FundingColumn,
  type FundingDealItem,
  type FundingWeekNote,
  type PeriodStats,
} from "@/lib/domain/funding";
import { fundingModel } from "@/lib/env";
import { aiProvider } from "./provider";

// The monthly column and the weekly note (SPEC §15.16), written by the strongest model from the deal list. Every
// dollar figure and percentage is checked against the deals; one corrective retry, as for deck summaries. Never log
// the prompt or the output.

export interface ColumnContext {
  label: string;
  nextMonth: string;
  deals: FundingDealItem[];
  stats: PeriodStats;
  prevTotal: number | null;
  prevCount: number | null;
  bench: Benchmark | null;
  /** Counts only: decks received in 90 days and the invested portfolio, by our own sector names */
  decks: { sector: string; count: number }[];
  portfolio: { sector: string; count: number }[];
  /**
   * The shareable version (the funding-only deployment): written with none of our own data, so it can be read
   * outside the PE team. No portfolio, no deck counts, no companies from our deal list.
   */
  shared?: boolean;
}

const str = { type: "string" };
const strs = { type: "array", items: str };
const columnSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "standfirst", "body", "takeaways", "watch", "sectors", "picks", "themes"],
  properties: {
    picks: { type: "array", items: pickSchema },
    themes: { type: "array", items: themeSchema },
    headline: str,
    standfirst: str,
    body: strs,
    takeaways: strs,
    watch: strs,
    sectors: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "headline", "text"], properties: { name: str, headline: str, text: str } } },
  },
};
const columnAnswer = z.object({
  headline: z.string(),
  standfirst: z.string(),
  body: z.array(z.string()),
  takeaways: z.array(z.string()),
  watch: z.array(z.string()),
  sectors: z.array(z.object({ name: z.string(), headline: z.string(), text: z.string() })),
  picks: z.array(pickAnswer),
  themes: z.array(themeAnswer),
});
const weekSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "body", "highlights", "picks"],
  properties: { headline: str, body: strs, highlights: strs, picks: { type: "array", items: pickSchema } },
};
const weekAnswer = z.object({ headline: z.string(), body: z.array(z.string()), highlights: z.array(z.string()), picks: z.array(pickAnswer) });

/** Rounds to know: 3 in the monthly column, 2 in the weekly note. Themes: the monthly column only. */
export const MONTH_PICKS = 3;
export const WEEK_PICKS = 2;
const MAX_THEMES = 4;

const teamReader = "You are the senior editor of a respected Indian financial newspaper's private markets desk, writing for the partners of Niveshaay, a SEBI Category II AIF that writes growth-stage cheques.";
const sharedReader =
  "You are the senior editor of a respected Indian financial newspaper's private markets desk, writing for growth-stage investors in India. Write about the market only: never mention any particular fund, its portfolio, its pipeline or the decks it receives.";
const voiceRules = [
  "Write like a seasoned editor, not a data feed: lead with the one idea that explains the period, make an argument, connect deals into trends, say what is surprising, compare with what came before, and say what to watch. Never just list deals sector by sector. Short, plain, confident sentences. British spelling. No hype, no cliches, no em dashes, no exclamation marks.",
  "Use only the facts given. Never invent a number, investor, valuation or reason. If you infer, say so. Only state dollar figures and percentages that appear in the data or the FIGURES list; do not add up deals yourself except two deals in the same sector. Write money as $66M or $1.16bn.",
  "Some rounds carry facts from their news articles (after 'from the articles'): traction, use of funds, valuation, earlier funding, what investors said, the market. Use them to say what the money means, not just where it went: what investors are betting on and why now, what traction backs the money, how round sizes and valuations compare with the business behind them, and what that says about the market. A figure from the articles may be quoted as written there. Rounds without them: say only what the row gives.",
  "When a sector's rounds carry facts from the articles, end that sector's text with the one hard fact that best backs its headline.",
  "Every company you name must appear in the data; wrap each company name in [[ ]] exactly as it appears in the data, e.g. [[Blacksmith]]. Acquisitions and debt are context only: the totals are equity.",
].join("\n");
const voice = (shared?: boolean) => `${shared ? sharedReader : teamReader}\n${voiceRules}`;
/** Who the takeaways are for. */
const forWhom = (shared?: boolean) => (shared ? "a growth-stage investor in India" : "Niveshaay");

/** One round. Only the team version is told which companies are in our own deal list. */
const row = (d: FundingDealItem, shared?: boolean) =>
  `${d.date} | ${d.company} | ${d.sector} | ${d.kind === "EQUITY" ? d.round : d.kind.toLowerCase()} | ${d.amountUsdM == null ? "undisclosed" : `$${d.amountUsdM}M`} | lead: ${d.lead ?? "-"} | ${d.what ?? ""}${!shared && d.ours ? ` | in our deal list (${d.ours})` : ""}${d.brief && briefLine(d.brief) ? ` | from the articles: ${briefLine(d.brief)}` : ""}`;

function figures(c: Omit<ColumnContext, "label" | "nextMonth">): string[] {
  const s = c.stats;
  const out = [
    `Equity total ${money(s.total)} across ${s.count} rounds (${s.disclosed} with a disclosed amount). Median round ${money(s.median)}. ${s.under5} rounds under $5M.`,
    `Growth and late stage: ${money(s.growth.amount)} across ${s.growth.count} rounds, ${s.growth.share}% of the money.`,
    `By sector: ${s.sectors.map((x) => `${x.name} ${money(x.amount)}, ${x.count} rounds, ${x.share}%`).join("; ")}.`,
  ];
  if (c.prevTotal != null) out.push(`Previous period: ${money(c.prevTotal)} across ${c.prevCount ?? "?"} rounds.`);
  if (c.bench) out.push(`Benchmark: ${c.bench.outlet} reports ${money(c.bench.totalUsdM)} for the month${c.bench.changePct == null ? "" : `, ${c.bench.changePct > 0 ? "up" : "down"} ${Math.abs(c.bench.changePct)}% month on month`}. Our tape is wider: it also counts pre-IPO rounds and traditional businesses. Name the outlet as [[${c.bench.outlet}]].`);
  return out;
}

function context(c: ColumnContext): string[] {
  const eq = c.deals.filter((d) => d.kind === "EQUITY" && !d.hidden);
  const other = c.deals.filter((d) => d.kind !== "EQUITY" && !d.hidden);
  return [
    ...(c.shared
      ? []
      : [
          `Niveshaay's invested portfolio by sector (company counts): ${c.portfolio.map((p) => `${p.sector} ${p.count}`).join(", ") || "not given"}.`,
          `Decks Niveshaay received in the last 90 days by sector: ${c.decks.map((p) => `${p.sector} ${p.count}`).join(", ") || "not given"}.`,
          "",
        ]),
    "FIGURES:",
    ...figures(c),
    "",
    "EQUITY ROUNDS (date | company | sector | round | US$ | lead | what it does | from the articles, when read):",
    ...eq.map((d) => row(d, c.shared)),
    "",
    "NOT EQUITY (acquisitions and debt, for contrast only):",
    ...(other.length ? other.map((d) => row(d, c.shared)) : ["none"]),
    "",
    `CANDIDATES for the rounds to know, ranked by code on size, facts from the articles and stage${c.shared ? "" : " and our deal list"} (pick from these unless another round clearly matters more): ${pickCandidates(c.deals, 10, c.shared).map((d) => d.company).join("; ") || "none"}.`,
  ];
}

/** How to write the rounds to know. */
const picksAsk = (n: number) =>
  `picks: the ${n} rounds that matter most (fewer only if there are fewer rounds). For each: company (exactly as in the data, without [[ ]]); why (one sentence under 30 words on why it matters, not what the company does); facts (up to 3 key facts copied from that round's articles or row, each a label of 1 to 3 words and a value under 7 words with any figure exactly as written there, e.g. label "Valuation", value "$2.3bn"; never a figure you worked out; [] when there are none).`;

/** Figures the articles stated may be quoted too (visible rounds only); rupee figures come only from them. */
function withBriefs(a: { dollars: number[]; percents: number[] }, deals: FundingDealItem[]): { dollars: number[]; percents: number[]; rupees: number[] } {
  const b = briefFigures(deals.filter((d) => !d.hidden).map((d) => d.brief ?? null));
  return { dollars: [...a.dollars, ...b.dollars], percents: [...a.percents, ...b.percents], rupees: b.rupees };
}

async function write<T>(system: string, prompt: string, schema: unknown, parse: (raw: string) => T, texts: (t: T) => string[], allowed: { dollars: number[]; percents: number[]; rupees: number[] }, maxTokens: number): Promise<{ data: T; unchecked: string[] }> {
  const ask = (p: string) => aiProvider().generateJson({ purpose: "funding_column", system, prompt: p, jsonSchema: schema, model: fundingModel, maxTokens, signal: AbortSignal.timeout(300_000) });
  const first = parse(await ask(prompt));
  const bad = uncheckedFigures(texts(first), allowed);
  if (!bad.length) return { data: first, unchecked: [] };
  const second = parse(await ask(`${prompt}\n\nYour last draft stated figures that are not in the data: ${bad.join(", ")}. Write it again using only figures from the data and the FIGURES list.`));
  const still = uncheckedFigures(texts(second), allowed);
  return still.length <= bad.length ? { data: second, unchecked: still } : { data: first, unchecked: bad };
}

/**
 * A short take on the US rounds of the same period (SPEC §15.16, "The letter"): what US money backed and what it
 * says for India. Written once per note and shared by both versions (it carries none of our own data). Figures are
 * checked against the US rounds and the India total, with one corrective retry.
 */
export async function writeUsTake(c: { label: string; deals: FundingDealItem[]; stats: PeriodStats; prevTotal: number | null; india: PeriodStats }): Promise<{ text: string; unchecked: string[] }> {
  const eq = c.deals.filter((d) => d.kind === "EQUITY" && !d.hidden).slice(0, 60);
  const prompt = [
    `Period: ${c.label}.`,
    "US FIGURES:",
    `Equity total ${money(c.stats.total)} across ${c.stats.count} rounds. Median round ${money(c.stats.median)}.`,
    `By sector: ${c.stats.sectors.slice(0, 8).map((x) => `${x.name} ${money(x.amount)}, ${x.count} rounds`).join("; ")}.`,
    ...(c.prevTotal != null ? [`Previous period: ${money(c.prevTotal)}.`] : []),
    `India for comparison: ${money(c.india.total)} across ${c.india.count} rounds; top sectors ${c.india.sectors.slice(0, 4).map((x) => `${x.name} ${money(x.amount)}`).join("; ")}.`,
    "",
    "US EQUITY ROUNDS, largest first (date | company | sector | sub-sector | round | US$ | lead):",
    ...eq.map((d) => `${d.date} | ${d.company} | ${d.sector} | ${d.subSector ?? "-"} | ${d.round} | ${d.amountUsdM == null ? "undisclosed" : `$${d.amountUsdM}M`} | ${d.lead ?? "-"}`),
    "",
    "Return JSON. text: 3 to 4 sentences, under 90 words: the one idea that explains US money this period, the rounds that show it, and what it signals for Indian founders or investors (a theme likely to reach India, or one India already leads). Wrap each company name in [[ ]] exactly as in the data.",
  ].join("\n");
  const system = `You are the senior editor of a respected Indian financial newspaper's private markets desk, writing a short note on US startup funding for growth-stage investors in India. Never mention any particular fund, its portfolio or its pipeline.\n${voiceRules}`;
  const allowed = allowedFigures(c.deals, c.stats, c.prevTotal, null);
  allowed.dollars.push(c.india.total);
  const r = await write(system, prompt, usSchema, (raw) => usAnswer.parse(JSON.parse(raw)), (t) => [t.text], { ...allowed, rupees: [] }, 1500);
  return { text: r.data.text, unchecked: r.unchecked };
}
const usSchema = { type: "object", additionalProperties: false, required: ["text"], properties: { text: str } };
const usAnswer = z.object({ text: z.string() });

/** The monthly column with a take on every sector that had equity rounds. */
export async function writeColumn(c: ColumnContext): Promise<{ data: FundingColumn; unchecked: string[] }> {
  const sectors = c.stats.sectors.map((s) => s.name);
  const prompt = [
    `Month: ${c.label}.`,
    ...context(c),
    "",
    `Return JSON. headline: under 12 words. standfirst: one sentence, under 30 words. body: 4 to 5 paragraphs, each 60 to 110 words. takeaways: exactly 3 short sentences on what this means for ${forWhom(c.shared)}. watch: 2 short sentences on what to watch in ${c.nextMonth}. sectors: one entry for each of these sectors: ${sectors.join("; ")}. For each: name (exactly as given), headline (under 9 words, an argument not a label), text (2 to 3 sentences, under 75 words, naming the deals that matter). ${picksAsk(MONTH_PICKS)} themes: the 3 or 4 bets the month's money makes, across sectors where it fits (e.g. a technology, a customer, a policy push), not the sector list again. For each: name (under 6 words), text (one sentence under 35 words with the evidence, a fact from the articles where there is one), companies (the rounds in it, exactly as in the data, without [[ ]]).`,
  ].join("\n");
  const allowed = withBriefs(allowedFigures(c.deals, c.stats, c.prevTotal, c.bench), c.deals);
  const r = await write(`${voice(c.shared)}\nThis is the monthly funding column.`, prompt, columnSchema, (raw) => columnAnswer.parse(JSON.parse(raw)), columnTexts, allowed, 10000);
  return { data: { ...r.data, picks: checkPicks(r.data.picks, c.deals, MONTH_PICKS).picks, themes: checkThemes(r.data.themes, c.deals, MAX_THEMES) }, unchecked: r.unchecked };
}

/** The weekly note: shorter, what moved this week. */
export async function writeWeekNote(c: Omit<ColumnContext, "nextMonth" | "bench">): Promise<{ data: FundingWeekNote; unchecked: string[] }> {
  const prompt = [
    `Week: ${c.label}.`,
    ...context({ ...c, bench: null, nextMonth: "" }),
    "",
    `Return JSON. headline: under 12 words. body: 2 paragraphs, each 50 to 90 words: the week's story first, then what else stood out. highlights: 2 or 3 short sentences, each one thing ${c.shared ? "a growth-stage investor" : "Niveshaay"} should note. ${picksAsk(WEEK_PICKS)}`,
  ].join("\n");
  const allowed = withBriefs(allowedFigures(c.deals, c.stats, c.prevTotal, null), c.deals);
  const r = await write(`${voice(c.shared)}\nThis is the weekly funding note, read on WhatsApp: keep it tight.`, prompt, weekSchema, (raw) => weekAnswer.parse(JSON.parse(raw)), weekTexts, allowed, 4000);
  return { data: { ...r.data, picks: checkPicks(r.data.picks, c.deals, WEEK_PICKS).picks }, unchecked: r.unchecked };
}
