// Ask eval (SPEC §18.5 / B1-F): runs Ask's loop with the real model and the real read tools over questions about the live data,
// and prints pass/fail, tools used, rounds and cost per question to the terminal only. Nothing is written to the database:
// the session is read-only (default_transaction_read_only) and the AskLog writer is an in-memory stand-in.
//
//   npx tsx --conditions=react-server scripts/ask-eval.mts [questions.json] [--budget=3]
//
// The questions file (default thesis/ask-eval.json, git-ignored: it names real companies) is a list of
//   { "id": "q1", "q": "...", "expect": [["any of", "these"], ["and one of", "these"]], "followUpOf": "q0"?, "unanswerable": true? }
// A question passes when every group in expect has one match in the answer (case ignored), or, for an unanswerable one,
// when the answer says the dashboard doesn't hold it. Questions and answers are never printed.
import "dotenv/config";
import { readFileSync } from "node:fs";

process.env.PGOPTIONS = "-c default_transaction_read_only=on";

const { askQuestion, ASK_FALLBACKS } = await import("../src/lib/ask/answer");
const { aiProvider } = await import("../src/lib/ai/provider");
const { aiConfigured, askModel } = await import("../src/lib/env");
type ChatRequest = import("../src/lib/ai/provider").ChatRequest;
type Turn = import("../src/lib/ask/answer").Turn;

interface EvalQuestion {
  id: string;
  q: string;
  expect?: string[][];
  followUpOf?: string;
  unanswerable?: boolean;
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--")) ?? "thesis/ask-eval.json";
const budget = Number(args.find((a) => a.startsWith("--budget="))?.split("=")[1] ?? 3);
// The most one question is allowed to cost before the run stops short of the budget.
const PER_QUESTION_RESERVE = 0.35;

if (!aiConfigured) {
  console.log("AI is not set up (OPENROUTER_API_KEY), nothing run.");
  process.exit(1);
}
const questions = JSON.parse(readFileSync(file, "utf8")) as EvalQuestion[];

const NOT_HELD = /(not (in|on|held|kept|recorded|available|something)|doesn't (hold|have|track|cover|record)|does not (hold|have|track|cover|record)|don't (hold|have|track|see)|no (record|data|information)|isn't (in|on|held|tracked|recorded)|outside (the|what)|can't (find|answer|see)|cannot (find|answer|see))/i;

function passes(q: EvalQuestion, answer: string): boolean {
  if (q.unanswerable) return NOT_HELD.test(answer);
  const a = answer.toLowerCase();
  return (q.expect ?? []).every((group) => group.some((s) => a.includes(s.toLowerCase())));
}

// Usage per question, gathered by wrapping chat.
let usage = { calls: 0, cost: 0, tokensIn: 0, cached: 0 };
const provider = aiProvider();
const chat = async (req: ChatRequest) => {
  const r = await provider.chat(req);
  usage.calls++;
  usage.cost += r.costUsd;
  usage.tokensIn += r.tokensIn;
  usage.cached += r.cachedTokens;
  return r;
};

const threads = new Map<string, Turn[]>();
const threadOf = new Map<string, string>();
let nextThread = 0;

let spent = 0;
let passed = 0;
let run = 0;
let seconds = 0;
let allIn = 0;
let allCached = 0;
console.log(`model ${askModel} (fallback ${ASK_FALLBACKS.join(", ")}), ${questions.length} questions, budget US$${budget}`);

for (const q of questions) {
  if (spent + PER_QUESTION_RESERVE > budget) {
    console.log(`stopped before ${q.id}: US$${spent.toFixed(3)} spent, the next could pass the budget`);
    break;
  }
  usage = { calls: 0, cost: 0, tokensIn: 0, cached: 0 };
  const threadId = q.followUpOf ? (threadOf.get(q.followUpOf) ?? null) : null;
  const tools: string[] = [];
  const started = Date.now();
  const end = await askQuestion(
    { question: q.q, threadId, userId: "eval" },
    {
      aiOn: true,
      model: askModel,
      chat,
      capReached: async () => false,
      recentCount: async () => 0,
      history: async (_u, t) => (threads.get(t) ?? []).slice(-10),
      log: async (e) => {
        const t = e.threadId ?? `eval-${++nextThread}`;
        if (e.ok) threads.set(t, [...(threads.get(t) ?? []), { question: e.question, answer: e.answer }]);
        return t;
      },
    },
    (e) => {
      if (e.type === "tool") tools.push(e.tool);
    },
  );
  const secs = (Date.now() - started) / 1000;
  run++;
  seconds += secs;
  spent += usage.cost;
  allIn += usage.tokensIn;
  allCached += usage.cached;
  if (end.type === "done" && end.threadId) threadOf.set(q.id, end.threadId);
  const answer = end.type === "done" ? end.answer : end.type === "error" ? end.message : "";
  const ok = end.type === "done" && passes(q, answer);
  if (ok) passed++;
  const cacheShare = usage.tokensIn ? Math.round((usage.cached / usage.tokensIn) * 100) : 0;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${q.id.padEnd(5)} rounds ${String(usage.calls).padStart(2)}  US$${usage.cost.toFixed(4)}  ${secs.toFixed(1)}s  cached ${cacheShare}%  tools: ${tools.join(", ") || "none"}${end.type === "error" ? "  (error)" : ""}`,
  );
}

// Caching test: one short question after the run, so the system prompt and the tools are already in the cache; its first
// call's cached share shows whether caching holds.
let cacheTest = "skipped (budget)";
if (spent + PER_QUESTION_RESERVE <= budget) {
  let first: { tokensIn: number; cached: number } | null = null;
  usage = { calls: 0, cost: 0, tokensIn: 0, cached: 0 };
  await askQuestion(
    { question: "How many companies are on each tab?", threadId: null, userId: "eval" },
    {
      aiOn: true,
      model: askModel,
      chat: async (req) => {
        const r = await chat(req);
        first ??= { tokensIn: r.tokensIn, cached: r.cachedTokens };
        return r;
      },
      capReached: async () => false,
      recentCount: async () => 0,
      history: async () => [],
      log: async () => null,
    },
    () => {},
  );
  spent += usage.cost;
  const f = first as { tokensIn: number; cached: number } | null;
  cacheTest = f ? `first call ${f.cached}/${f.tokensIn} input tokens cached (${f.tokensIn ? Math.round((f.cached / f.tokensIn) * 100) : 0}%), US$${usage.cost.toFixed(4)}` : "no call made";
}
console.log(`\ncaching test: ${cacheTest}`);

console.log(
  `${passed}/${run} passed; total US$${spent.toFixed(3)}; average US$${run ? (spent / run).toFixed(4) : "0"} and ${run ? (seconds / run).toFixed(1) : "0"}s a question; cached tokens ${allIn ? Math.round((allCached / allIn) * 100) : 0}% of input`,
);
process.exit(0);
