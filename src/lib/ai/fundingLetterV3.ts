import "server-only";
import { z } from "zod";
import { letterModel } from "@/lib/env";
import { fillOrDrop, mapStrings, textProblems, type Figures } from "@/lib/domain/fundingV3";
import { BANNED_PHRASES, writingProblems, type WritingRules } from "@/lib/domain/fundingWriting";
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
  "When a row gives only a vague description (e.g. 'SaaS company'), pass over it in a clause that names what is missing.",
  "Say what the money means for a growth-stage investor in India.",
  "State the size of the evidence behind every pattern (\"three food brands in three months, deals of {in.big.threshold}+\" style). With fewer than 4 data points, write it as an early sign.",
  "Never say prices rose or fell unless valuations in the data show it. If none was disclosed, say so.",
  "ONE BASELINE: judge the period on rounds of $10M or more, the trend chart's basis, and name that basis every time: {in.big.total} against the average of the 4 periods before ({in.big.avg4}; the 4-week average in a weekly note, the 4-month average in a monthly letter) and the range ({in.big.lo12} to {in.big.hi12}), not only against the period before. Call it a shift only when it falls outside that range. {in.big.vsAvg4} is words (\"30% above\"): write \"rounds of $10M or more were {in.big.vsAvg4} the 4-week average\", never a + or − sign. Never use {in.avg4}, {in.vsAvg4}, {in.lo12} or {in.hi12} (the full tape) in the headline, standfirst, argument or For us.",
  "Wrap each company name in [[ ]] exactly as in the data, e.g. [[Brightloop]]. Every company you name must be in the data.",
  "Rows marked HELD are not confirmed: never use them.",
  `Never write these phrases or anything like them; show the idea through the content instead: ${BANNED_PHRASES.map((x) => `"${x}"`).join(", ")}.`,
  "Say what the businesses are, not only what they raised: name the kind of business (haircare, ice cream, cookware) and why the mix matters for a growth investor (category, margin profile, exit route). Read across sectors where it fits.",
  "A round with no disclosed valuation is never a comparable: say what to ask for instead.",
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
  /** The writing checks (Prompt 19.1) */
  rules: WritingRules;
  /** For the log line only */
  period: string;
}

function ask(p: LetterPrompt): string {
  const n = p.month ? { picks: 5, arg: "3 to 4 paragraphs, 80 to 120 words each", lessons: "3 or 4", sec: "2 to 4 sentences" } : { picks: 5, arg: "exactly 2 paragraphs, 60 to 90 words each", lessons: "3 or 4", sec: "2 to 4 sentences" };
  return [
    `Return JSON for the ${p.month ? "monthly letter" : "weekly note"}.`,
    "headline: under 14 words, an argument, not a label.",
    `standfirst: one sentence under 35 words: whether the ${p.month ? "month" : "week"} was ordinary or a shift, judged on rounds of $10M or more against the ${p.month ? "4-month" : "4-week"} average and the range, naming that basis.`,
    `picks: ${n.picks} India rounds to know (ids from INDIA ROUNDS), picked for what they say, not size. why: one sentence under 15 words.`,
    `argument: ${n.arg}, making one case for the period, showing the size of the evidence through the content.${p.rules.hasLast ? " Its first sentence says whether this period confirms, extends or breaks LAST PERIOD'S NOTE." : ""}${p.rules.largest ? ` It must address the largest India round, [[${p.rules.largest}]].` : ""} It names at least three companies and says what kind of business each is.`,
    "pattern: the week's pattern as a count of rounds: label (under 5 words, e.g. 'Food brands to FMCG'), ids (the rounds it counts, this period's or from the LINK CANDIDATES), note: empty (code writes the tile's note from the ids).",
    `sectors: one entry for each of: ${p.sectors.join("; ") || "none"}. name exactly as given; headline under 9 words, a claim or a change with a verb (never a description like "Healthcare was thin"); text ${n.sec} naming the rounds that matter; earlier: ids from that sector's LINK CANDIDATES only when they change how the period reads (a pattern, a sequel); most sections need none, [] is the default, never link only because the sub-sector matches; earlierNote: one sentence when earlier is not empty, else ""; tagNote: one sentence when a round looks filed under the wrong sector or sub-sector, else "".`,
    "usPicks: 3 US rounds to know (ids from US ROUNDS). why under 20 words.",
    `usLessons: ${n.lessons} lessons for India from the US rounds, ranked by how much they matter for India, not by size. name: the lesson as a sentence under 16 words; relevance HIGH, MEDIUM, or GAP (proven in the US with no comparable India round in the INDIA ECHO list); forIndia: one line saying what to look for in an Indian deal or deck because of it (never a line that could fit any week, such as "Indian founders can point to US pricing"); text 2 to 3 sentences; companies: US round ids; indiaEcho: ids from the INDIA ECHO list for that sub-sector, [] if none; echoNote: one sentence when indiaEcho is not empty, else "".`,
    p.shared ? "forUs: []." : "forUs: exactly 3, in this order: label Pipeline (which of OUR DECKS, by name, the period makes more or less attractive, and why), label Portfolio marks (which of OUR HOLDINGS, by name, gain or lose comparable evidence for the next valuation; only rounds with a disclosed valuation are comparables, otherwise say what to ask for), label Calls (2 or 3 co-investors to call, by name, from WHO WROTE CHEQUES). Each a sentence starting with what to do, naming a specific deck, holding or investor. No verdicts on past calls.",
    "signals: one sentence for each SIGNAL listed (key as given), saying what to ask. You may drop a signal that is noise; never add one.",
    `watch: 2 sentences on what to watch${p.month ? ` in ${p.nextPeriod}` : ""}${p.rules.hasLast ? "; say which of last period's watch items came true, and carry forward any still open" : ""}.`,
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
  const problemsOf = (d: LetterAnswer) => {
    const out: string[] = [];
    mapStrings(d, (s) => (out.push(...textProblems(s, p.figures)), s));
    return [...out, ...writingProblems(d, p.rules)];
  };
  let data = await call(base);
  const problems = problemsOf(data);
  if (problems.length) data = await call(`${base}\n\nYour last draft had these problems: ${problems.slice(0, 40).join("; ")}. Write it again, fixing every one: every figure as a placeholder from the FIGURES list, exactly as listed.`);
  // The editor pass (Prompt 19.1): one more call reads the draft against a short checklist; the writer gets one
  // rewrite with its fixes, kept only when it has no more problems than the draft. Logs the result, never the text.
  const review = await editorPass(p, data).catch((e) => (console.error("[funding] editor failed", p.period, e instanceof AiError ? e.code : "error"), null));
  console.log(`[funding] editor ${p.period}: ${review ? (review.pass ? "pass" : `${review.fixes.length} fixes`) : "skipped"}; code checks ${problemsOf(data).length} left`);
  if (review && !review.pass && review.fixes.length) {
    const again = await call(`${base}\n\nYour draft:\n${JSON.stringify(data)}\n\nThe editor asks for these fixes: ${review.fixes.slice(0, 10).join("; ")}. Write it again with them, keeping everything else that was right.`).catch(() => null);
    if (again && problemsOf(again).length <= problemsOf(data).length) data = again;
  }
  const unchecked: string[] = [];
  const filled = mapStrings(data, (s) => {
    const r = fillOrDrop(s, p.figures);
    unchecked.push(...r.dropped);
    return r.text;
  });
  return { data, filled, unchecked, model };
}

const editorAnswer = z.object({ pass: z.boolean(), fixes: z.array(z.string()) });
const editorSchema = O({ pass: { type: "boolean" }, fixes: A(S) });
/** The editor: the checklist only, answered as pass or a list of fixes (at most 10, each one instruction). */
async function editorPass(p: LetterPrompt, draft: LetterAnswer): Promise<z.infer<typeof editorAnswer>> {
  const checklist = [
    "1. One argument runs through the note, and every section serves it.",
    p.rules.hasLast ? "2. The argument opens by saying whether this period confirms, extends or breaks last period's story." : "2. (No last note: skip.)",
    p.rules.largest ? `3. The largest India round, [[${p.rules.largest}]], is addressed in the argument.` : "3. (No disclosed largest round: skip.)",
    `4. None of these phrases, or anything that announces an idea instead of showing it: ${BANNED_PHRASES.join("; ")}.`,
    p.shared ? "5. (Shareable version: no For us.)" : "5. Every For us action names a specific deck, holding or investor, and no round without a disclosed valuation is called a comparable.",
    "6. No US lesson is generic: each For India line says what to look for in an Indian deal or deck.",
  ].join("\n");
  const raw = await aiProvider().generateJson({
    purpose: "funding_column",
    system: "You are the desk's editor. Check a draft funding note against the checklist only. Return pass true when it meets every item; otherwise pass false and one short instruction per failed item, quoting the words to change. British spelling.",
    prompt: `CHECKLIST:\n${checklist}\n\n${p.rules.hasLast ? `${p.blocks.find((b) => b.title.startsWith("LAST PERIOD'S NOTE"))?.lines.join("\n") ?? ""}\n\n` : ""}DRAFT:\n${JSON.stringify({ headline: draft.headline, standfirst: draft.standfirst, argument: draft.argument, sectors: draft.sectors.map((s) => ({ name: s.name, headline: s.headline })), usLessons: draft.usLessons.map((l) => ({ name: l.name, forIndia: l.forIndia })), forUs: draft.forUs, watch: draft.watch })}`,
    jsonSchema: editorSchema,
    model: letterModel,
    maxTokens: 2000,
    signal: AbortSignal.timeout(180_000),
  });
  return editorAnswer.parse(JSON.parse(raw));
}
