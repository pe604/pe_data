import "server-only";
import { z } from "zod";
import { letterModel } from "@/lib/env";
import { fillOrDrop, mapStrings, textProblems, type Figures } from "@/lib/domain/fundingV3";
import { AiError, aiProvider } from "./provider";

// The weekly note and the monthly letter, v3 (SPEC §15.16.3, part B). The writer never types a money figure, count or
// percentage: it writes placeholders that code fills from FIGURES. A placeholder that does not resolve, or a figure
// typed in the prose, triggers one retry; a sentence that still fails is dropped and listed. Never log the prompt or
// the answer.

const str = z.string();
const ids = z.array(z.string());
export const letterAnswer = z.object({
  headline: str,
  standfirst: str,
  picks: z.array(z.object({ id: str, why: str })),
  argument: z.array(str),
  pattern: z.object({ label: str, ids, note: str }),
  sectors: z.array(z.object({ name: str, headline: str, text: str, earlier: ids, earlierNote: str, tagNote: str })),
  usPicks: z.array(z.object({ id: str, why: str })),
  usLessons: z.array(z.object({ name: str, relevance: z.enum(["HIGH", "MEDIUM", "GAP"]), forIndia: str, text: str, companies: ids, indiaEcho: ids, echoNote: str })),
  forUs: z.array(z.object({ label: z.enum(["Pipeline", "Portfolio marks", "Calls"]), text: str })),
  signals: z.array(z.object({ key: str, text: str })),
  watch: z.array(str),
  themes: z.array(z.object({ name: str, text: str, companies: ids })),
  mirror: z.object({ gap: str, builds: str }),
});
export type LetterAnswer = z.infer<typeof letterAnswer>;

const S = { type: "string" };
const A = (items: unknown) => ({ type: "array", items });
const O = (props: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(props), properties: props });
const schema = O({
  headline: S,
  standfirst: S,
  picks: A(O({ id: S, why: S })),
  argument: A(S),
  pattern: O({ label: S, ids: A(S), note: S }),
  sectors: A(O({ name: S, headline: S, text: S, earlier: A(S), earlierNote: S, tagNote: S })),
  usPicks: A(O({ id: S, why: S })),
  usLessons: A(O({ name: S, relevance: { type: "string", enum: ["HIGH", "MEDIUM", "GAP"] }, forIndia: S, text: S, companies: A(S), indiaEcho: A(S), echoNote: S })),
  forUs: A(O({ label: { type: "string", enum: ["Pipeline", "Portfolio marks", "Calls"] }, text: S })),
  signals: A(O({ key: S, text: S })),
  watch: A(S),
  themes: A(O({ name: S, text: S, companies: A(S) })),
  mirror: O({ gap: S, builds: S }),
});

const teamReader = "You are the senior editor of a respected Indian financial newspaper's private markets desk, writing for the partners of Niveshaay, a SEBI Category II AIF that writes growth-stage cheques.";
const sharedReader =
  "You are the senior editor of a respected Indian financial newspaper's private markets desk, writing for growth-stage investors in India. Write about the market only: never mention any particular fund, its portfolio, its pipeline or the decks it receives.";

const VOICE = [
  "Make one argument for the period and build every section to it. Never list deals sector by sector without saying what they mean.",
  "Short, plain, confident sentences. British spelling. No hype, no cliches, no em dashes, no exclamation marks.",
  "Use only the facts given. Never invent a number, investor, valuation or reason. If you infer, say so.",
  "NUMBERS: never type a money figure, a count or a percentage. Write a placeholder from the FIGURES list instead, in braces, exactly as listed, e.g. {in.total}, {sector:Consumer brands.share}, {deal:D12.amount}, {card:D12.valuation}. Code fills them. Writing $66.7M, 32% or Rs 600 crore yourself is an error; so is a placeholder not in the list. Small counts of things you can see (two rounds, three brands) may be written as words. Years, round names (Series E2) and FY26 are fine.",
  "When a row says too little to read anything into (e.g. 'SaaS company'), say so in one clause and move on.",
  "Say what the money means for a growth-stage investor in India.",
  "State the size of the evidence behind every pattern (\"three food brands in three months, deals of {in.big.threshold}+\" style). With fewer than 4 data points call it an early sign, not a trend.",
  "Never say prices rose or fell unless valuations in the data show it. If none was disclosed, say so.",
  "Judge the period's total against the average of the 4 periods before ({in.avg4}; call it the 4-week average in a weekly note and the 4-month average in a monthly letter) and the range ({in.lo12} to {in.hi12}), not only against the period before. Call it a shift only when it falls outside that range. {in.vsAvg4} and {in.change} are words (\"30% above\", \"up 12%\"): write \"{in.vsAvg4} the 4-week average\", never a + or − sign.",
  "Wrap each company name in [[ ]] exactly as in the data, e.g. [[Brightloop]]. Every company you name must be in the data.",
  "Rows marked HELD are not confirmed: never use them.",
];

export interface LetterPrompt {
  shared: boolean;
  month: boolean;
  /** The period's label, e.g. "Week 51, 14 to 20 December 2026" */
  label: string;
  nextPeriod: string;
  figures: Figures;
  /** Lines already built by code: rows, candidates, signals, our counts */
  blocks: { title: string; lines: string[] }[];
  sectors: string[];
}

function ask(p: LetterPrompt): string {
  const n = p.month ? { picks: 5, arg: "3 to 4 paragraphs, 80 to 120 words each", lessons: "3 or 4", sec: "2 to 4 sentences" } : { picks: 5, arg: "exactly 2 paragraphs, 60 to 90 words each", lessons: "3 or 4", sec: "2 to 4 sentences" };
  return [
    `Return JSON for the ${p.month ? "monthly letter" : "weekly note"}.`,
    "headline: under 14 words, an argument, not a label.",
    `standfirst: one sentence under 35 words: whether the ${p.month ? "month" : "week"}'s total was ordinary or a shift, judged against the ${p.month ? "4-month" : "4-week"} average and the range.`,
    `picks: ${n.picks} India rounds to know (ids from INDIA ROUNDS), picked for what they say, not size. why: one sentence under 15 words.`,
    `argument: ${n.arg}, making one case for the period with the one hard fact behind it and the size of the evidence.`,
    "pattern: the week's pattern as a count of rounds: label (under 5 words, e.g. 'Food brands to FMCG'), ids (the rounds it counts, this period's or from the LINK CANDIDATES), note (under 10 words, e.g. 'since September, deals of $10M+' written with placeholders if it has a figure). Code counts the ids.",
    `sectors: one entry for each of: ${p.sectors.join("; ") || "none"}. name exactly as given; headline under 9 words, an argument; text ${n.sec} naming the rounds that matter; earlier: ids from that sector's LINK CANDIDATES only when they change how the period reads (a pattern, a sequel); most sections need none, [] is the default, never link only because the sub-sector matches; earlierNote: one sentence when earlier is not empty, else ""; tagNote: one sentence when a round looks filed under the wrong sector or sub-sector, else "".`,
    "usPicks: 3 US rounds to know (ids from US ROUNDS). why under 20 words.",
    `usLessons: ${n.lessons} lessons for India from the US rounds, ranked by how much they matter for India, not by size. name: the lesson as a sentence under 16 words; relevance HIGH, MEDIUM, or GAP (proven in the US with no comparable India round in the INDIA ECHO list); forIndia: one line on what it means for an Indian founder or investor; text 2 to 3 sentences; companies: US round ids; indiaEcho: ids from the INDIA ECHO list for that sub-sector, [] if none; echoNote: one sentence when indiaEcho is not empty, else "".`,
    p.shared ? "forUs: []." : "forUs: exactly 3, in this order: label Pipeline (which of our decks the period makes more or less attractive, and why), label Portfolio marks (which holdings gain or lose comparable evidence, for the next valuation), label Calls (2 or 3 co-investors to call, from WHO WROTE CHEQUES). Each a sentence starting with what to do. No verdicts on past calls.",
    "signals: one sentence for each SIGNAL listed (key as given), saying what to ask. You may drop a signal that is noise; never add one.",
    `watch: 2 sentences on what to watch${p.month ? ` in ${p.nextPeriod}` : ""}.`,
    p.month ? "themes: 3 or 4 bets across sectors: name under 6 words, text one sentence with the evidence, companies (ids)." : "themes: [].",
    p.month ? "mirror: gap (2 to 3 sentences: proven in the US, gap in India), builds (2 to 3 sentences: India already builds this). Only from the US rounds and the INDIA ECHO list." : 'mirror: { "gap": "", "builds": "" }.',
  ].join("\n");
}

function prompt(p: LetterPrompt): string {
  return [
    `Period: ${p.label}.`,
    "",
    "FIGURES (placeholder = value; write the placeholder, never the value):",
    ...Object.entries(p.figures)
      .filter(([k]) => !k.startsWith("card:"))
      .map(([k, v]) => `{${k}} = ${v}`),
    "Card fields from the articles may be quoted with {card:<id>.<field>} (listed with each round).",
    "",
    ...p.blocks.flatMap((b) => [b.title, ...(b.lines.length ? b.lines : ["none"]), ""]),
    ask(p),
  ].join("\n");
}

export interface Written {
  data: LetterAnswer;
  filled: LetterAnswer;
  unchecked: string[];
  model: string;
}

/** The system prompt, the user prompt and the schema for a letter (exported for the preview and its checks). */
export function letterRequest(p: LetterPrompt): { system: string; prompt: string; schema: unknown } {
  return { system: [p.shared ? sharedReader : teamReader, ...VOICE, p.month ? "This is the monthly funding letter: the long read." : "This is the weekly funding note, read as a one-page PDF on WhatsApp: tight."].join("\n"), prompt: prompt(p), schema };
}

/** Writes, checks every placeholder, retries once with the problems, then fills (dropping sentences that still fail). */
export async function writeLetterV3(p: LetterPrompt): Promise<Written> {
  const { system } = letterRequest(p);
  let model = letterModel;
  // One more try when a request stalls (a timed-out or empty answer): seen twice on the November trial, then fine in 37s.
  const call = async (text: string) => {
    try {
      return await once(text);
    } catch (e) {
      if (!(e instanceof AiError) || (e.code !== "cancelled" && e.code !== "empty")) throw e;
      return once(text);
    }
  };
  const once = async (text: string) => {
    const raw = await aiProvider().generateJson({
      purpose: "funding_column",
      system,
      prompt: text,
      jsonSchema: schema,
      model: letterModel,
      // Thinking is kept low (models.ts: funding_column): OpenRouter ignored a 2,000-token budget for this model in the
      // W51 trial (17,900 tokens out, the answer cut off), while low effort used 3,200 in all.
      maxTokens: p.month ? 16000 : 8000,
      // The monthly letter runs in the background job: give a slow route time rather than fail (4 of 5 November trials stalled past 5 minutes).
      signal: AbortSignal.timeout(p.month ? 900_000 : 300_000),
      onModel: (m) => (model = m),
    });
    return letterAnswer.parse(JSON.parse(raw));
  };
  const base = prompt(p);
  let data = await call(base);
  const problems: string[] = [];
  mapStrings(data, (s) => (problems.push(...textProblems(s, p.figures)), s));
  if (problems.length) data = await call(`${base}\n\nYour last draft had these problems: ${problems.slice(0, 40).join("; ")}. Write it again: every figure as a placeholder from the FIGURES list, exactly as listed.`);
  const unchecked: string[] = [];
  const filled = mapStrings(data, (s) => {
    const r = fillOrDrop(s, p.figures);
    unchecked.push(...r.dropped);
    return r.text;
  });
  return { data, filled, unchecked, model };
}
