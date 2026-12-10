// Ask (SPEC §18.5): the rules that need no database or model. Pure and client-safe, unit-tested in tests/unit/ask.test.ts.
import { todayISO } from "./dates";

/** A question is at most this long. */
export const ASK_MAX_CHARS = 2000;
/** Rounds of tool calls per question; a sixth round that still asks for tools gets one closing call without tools. */
export const ASK_MAX_ROUNDS = 6;
/** One tool result sent to the model is at most this many bytes of JSON (the query layer's own cap). */
export const ASK_RESULT_BYTES = 40 * 1024;
/** Time allowed per question. */
export const ASK_TIMEOUT_MS = 90_000;
/** A follow-up carries the thread's last 10 turns (questions and answers, not tool results). */
export const ASK_HISTORY_TURNS = 10;
/** Questions per person per minute. */
export const ASK_PER_MINUTE = 6;
/** A thread's title: the first question, cut to 80 characters. */
export const THREAD_TITLE_MAX = 80;
/** The panel lists the person's last 20 threads. */
export const THREADS_SHOWN = 20;

/** The messages Ask shows (SPEC §18.5). Copy is fixed: tests and the panel use these. */
export const ASK_MESSAGES = {
  notSetUp: "Ask is not set up yet. Add an OPENROUTER_API_KEY to enable it.",
  tooLong: "Keep the question under 2,000 characters.",
  timeout: "Ask took too long. Try a narrower question.",
  failed: "Ask could not answer. Try again.",
  advice: "Ask could not answer that without giving advice. Ask what the dashboard holds.",
  cap: "Ask has reached this month's limit.",
  rate: "Wait a minute before asking again.",
} as const;
export type AskMessage = keyof typeof ASK_MESSAGES;

/** The starter questions shown as chips while the panel is empty (SPEC §18.5). */
export const STARTER_QUESTIONS = [
  "Which pipeline deals have waited longest without a call?",
  "What have we turned down in battery materials, and why?",
  "Which holdings are in defence, and how much is in each?",
  "Which deals got P1 from the AI view, and has the team looked at them?",
] as const;

// An answer that tells the reader what to do with a deal. The words alone are facts ("invested ₹10 Cr in 2024",
// "rejected in March", "passed to Research"); advice is a person or "should" pointing at an action, a recommendation,
// or a call on the deal ("worth backing", "a buy").
const ACTIONS = "invest(?:ing)?|pass(?:ing)?(?: on)?|reject(?:ing)?|back(?:ing)?|avoid(?:ing)?|buy(?:ing)?|exit(?:ing)?|walk away|pursue|go ahead|double down|prioriti[sz]e";
const ADVICE: RegExp[] = [
  new RegExp(`\\bshould(?:n['’]t| not)?\\s+(?:(?:probably|seriously|definitely|consider)\\s+)*(?:${ACTIONS})\\b`, "i"),
  new RegExp(`\\b(?:ought to|had better|must)\\s+(?:not\\s+)?(?:${ACTIONS})\\b`, "i"),
  new RegExp(`\\b(?:i|we)(?:['’]d| would)\\s+(?:not\\s+|probably\\s+|definitely\\s+)?(?:${ACTIONS}|recommend|suggest|advise)\\b`, "i"),
  /\b(?:i|we)\s+(?:strongly\s+|would\s+)?(?:recommend|suggest|advise|urge)\b/i,
  /\brecommend(?:s|ed)?\s+(?:investing|passing|rejecting|backing|buying|avoiding|exiting|that you|that the team)\b/i,
  /\bworth\s+(?:backing|investing|a bet|a punt|pursuing|buying|a look for an investment)\b/i,
  /\b(?:an?\s+)?(?:strong|clear|easy)\s+(?:buy|pass|invest)\b(?!-)/i,
  /\ba buy\b(?![-\s]?(?:side|back|out|er))/i,
  /\bmy (?:advice|recommendation|suggestion|verdict)\b/i,
  /\b(?:good|great|bad|poor) (?:investment|bet) for (?:us|niveshaay|the fund|the team)\b/i,
];

/** True when the text tells the reader what to do with a deal (SPEC §18.5). `hasBannedWord` of §17 is not used here. */
export const hasAdvice = (text: string): boolean => ADVICE.some((re) => re.test(text));

/** The month the cap counts, "YYYY-MM", in the Asia/Kolkata calendar. */
export const capMonth = (now: Date = new Date()): string => todayISO(now).slice(0, 7);

/** The instant an Asia/Kolkata month starts (midnight IST on the 1st), for counting AskLog costs. */
export const monthStart = (month: string): Date => new Date(`${month}-01T00:00:00+05:30`);

/** A thread's title from its first question: one line, at most 80 characters. */
export function threadTitle(question: string): string {
  const one = question.replace(/\s+/g, " ").trim();
  return one.length <= THREAD_TITLE_MAX ? one : `${one.slice(0, THREAD_TITLE_MAX - 1).trimEnd()}…`;
}

/** What the answer rested on: the tools used and the companies its text names (chips that open the company file). */
export interface LookedAtItem {
  tools: string[];
  companies: { id: string; name: string }[];
}

/** One of the person's threads in the panel's list. */
export interface AskThreadItem {
  id: string;
  title: string;
  updatedAt: string;
}

/** One answered question in a thread. Refused or failed questions are not shown. */
export interface AskTurnItem {
  id: string;
  question: string;
  answer: string;
  lookedAt: LookedAtItem;
  createdAt: string;
}

/** A stored lookedAt value, read defensively (the column is JSON). */
export function asLookedAt(v: unknown): LookedAtItem {
  const o = (v && typeof v === "object" ? v : {}) as { tools?: unknown; companies?: unknown };
  const tools = Array.isArray(o.tools) ? o.tools.filter((t): t is string => typeof t === "string") : [];
  const companies = Array.isArray(o.companies)
    ? o.companies.flatMap((c) => {
        const x = (c && typeof c === "object" ? c : {}) as { id?: unknown; name?: unknown };
        return typeof x.id === "string" && typeof x.name === "string" ? [{ id: x.id, name: x.name }] : [];
      })
    : [];
  return { tools, companies };
}
