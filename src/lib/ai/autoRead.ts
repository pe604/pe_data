import "server-only";
import { systemUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { AUTO_READ_AUTHOR, numberSources, readJsonSchema, readModelFor, reusableSearch, type SavedSearch, searchQueries, settleAutoRead, type FoundSource, type PublicFacts } from "@/lib/domain/autoRead";
import { todayISO } from "@/lib/domain/dates";
import { BUSINESS_TYPES, FACTOR_KEYS, FACTOR_QUESTIONS, parseRead, type Reason } from "@/lib/domain/read";
import { companyThemes, themeOptions } from "@/lib/domain/thesis";
import { aiConfigured, readModelOverride } from "@/lib/env";
import { audit } from "@/lib/server/company";
import { loadRead, readContext } from "@/lib/server/read";
import { currentThesis } from "@/lib/server/thesis";
import { AiError, aiProvider, aiUsage, webSearchJson } from "./provider";

// The automatic read (SPEC §17.14): when a Pipeline deal's deck summary is written, the dashboard writes its read.
// 1. Web searches built only from public facts (name, sector, sub-sector): deck content never goes into a search.
// 2. One call writes the read from the deck summary, the search results and the current thesis (no web access).
// 3. Code settles what needs no judgement (settleAutoRead), checks the read (parseRead) and sends what fails back once.
// 4. Loaded through loadRead like any read, as the Team user, never setting a priority.
// Never log the summary, the results or the read: ids, counts, codes and cost only.

// The read is written by Claude Sonnet only (the team, 2026-12-04); the searches stay on the cheap model.
const READ_MODEL = readModelFor(readModelOverride);
const SEARCH_MODEL = "google/gemini-3.5-flash";
const RESULTS_PER_SEARCH = 6;

const searchSchema = {
  type: "object",
  additionalProperties: false,
  required: ["notes"],
  properties: { notes: { type: "array", items: { type: "string" } } },
};

/** The public-only searches, run one after another. A failed search is skipped (the read says what was not checked). */
async function research(f: PublicFacts): Promise<{ sources: FoundSource[]; failed: string[] }> {
  const results: { url: string; title: string; content: string }[] = [];
  const failed: string[] = [];
  for (const q of searchQueries(f)) {
    try {
      const r = await webSearchJson({
        system: "List the facts the search results state, each as a short note with its year. Use only the results; never guess.",
        prompt: q.query,
        jsonSchema: searchSchema,
        model: SEARCH_MODEL,
        maxResults: RESULTS_PER_SEARCH,
      });
      results.push(...r.results);
    } catch (e) {
      failed.push(q.key);
      console.warn("[auto-read] search failed", q.key, (e as { code?: string })?.code ?? (e as { status?: number })?.status);
    }
  }
  return { sources: numberSources(results), failed };
}

function systemPrompt(thesis: { principles: { code: string; text: string }[]; themes: { code: string; name: string; priority: boolean }[] }): string {
  return [
    "You write an analyst read for Niveshaay's private equity team (a SEBI Cat II AIF): outside research on one deal and an AI view, a suggestion in words of how soon a person should look at it. It never decides on the deal, it is never a number, and it never changes the team's priority.",
    "",
    "You are given the dashboard's summary of the company's deck (confidential) and numbered web search results. Use only these. Never invent a fact, a figure, a company or a source.",
    "",
    "Research rules:",
    "- Answer five questions: who else does this (research.whoElse); how hard it is to do (howHard); where the company ranks (rank); what the market is doing (market); what the public record shows: filings, ratings, funding, ownership (record). whoElse, howHard, rank and market need at least one item; record may be empty only if notChecked says why. Where the results allow, give two to five points in each list and every rival the results name.",
    `- Set type (${BUSINESS_TYPES.join(", ")}) to the kind of business.`,
    "- Figures the company reports about itself are taken as given: mark points resting on the deck with deck: true and no sources. Where a search result disagrees, use the public figure and add the gap as a flag.",
    "- Test the deck's main claims about position, moat, customers and market in deckVsPublic: CONFIRMED, PARTLY, CONTRADICTED or NOT_FOUND, citing the results.",
    "- A measure the deck does not give goes into openQuestions. It is never a reason for a lower stage.",
    "- Paraphrase sources; no quotation over 15 words. Give figures as the source states them, with the year.",
    "- notChecked is never empty: say what you could not check (the searches are few, so say so where it matters).",
    "",
    "Sources: cite results only by their ids (s1, s2, ...). In sources, list each result you cite once: its id, kind (SUBJECT the company's own site or release; RIVAL another company's; GOVT a government body, PSU or tender; RATING a rating agency; REGISTRY a company database or exchange page; RESEARCH a research house; NEWS a news outlet; TRADE trade press or an industry blog), publisher, title, url as given, date (2026, 2026-03 or 2026-03-14, or null).",
    "",
    "The AI view, one stage, how soon a person should look (not how good the deal is):",
    "- VERY_HIGH: a strong match with the thesis or a spike, and something makes it timely. Needs a THESIS or SPIKE reason and a CLOCK or TRIGGER reason.",
    "- HIGH: a strong match, a spike or a clear clock. Needs a CLOCK, THESIS, SPIKE or TRIGGER reason.",
    "- MEDIUM: some match and nothing urgent; also where a deal sits when nothing raises it.",
    "- LOW: little was found to raise it. Never because you did not understand the business or a measure was missing.",
    "- ON_HOLD: a fact blocks it until someone checks. Needs a BLOCKER reason that cites a source or has deck: true. A BLOCKER is allowed only with ON_HOLD.",
    "- UNSURE: you could not judge the business. Use it rather than guessing low.",
    "Reason kinds: CLOCK a date that makes it timely (a round closing, a listing, a tender); THESIS a match with a principle, a priority theme, or a small company already a qualified vendor (H01); SPIKE one exceptional fact found outside the deck, citing at least one source that is not SUBJECT; TRIGGER something that changed outside the company; BLOCKER a fact that stops work until checked. At most 5 reasons. view.reason is the one line shown beside the stage (140 characters); view.why says what drives the stage and what holds it back.",
    "confidence: how much of the read rests on sources outside the company, HIGH, MEDIUM or LOW, with why.",
    "",
    `factors: exactly five, in this order: ${FACTOR_KEYS.map((k) => `${k} (${FACTOR_QUESTIONS[k]})`).join("; ")}. Write what was found; there is no score.`,
    "",
    "The thesis. thesis[].code must be one of these principles; side FOR, AGAINST or OPEN. Be even-handed: include principles the deal works against or leaves open, not only those it matches.",
    ...thesis.principles.map((p) => `- ${p.code}: ${p.text}`),
    "theme.code must be one of these company themes, or null:",
    ...thesis.themes.map((t) => `- ${t.code}: ${t.name}${t.priority ? " (priority theme)" : ""}`),
    "highlights may only use H01 (small qualified vendor): a company with last actual revenue under ₹100 Cr that is already a qualified vendor in an industry with a long qualification timeline. State CLAIMED when it rests on the deck, SUPPORTED when results back it. Otherwise leave highlights empty.",
    "No past-deal matching: a holding or past deal may be named only as a fact, never as the reason for a stage.",
    "",
    "Writing rules (the read is refused otherwise):",
    "- Never use the words invest, pass, reject, recommend, buy or avoid, in any form, in oneLine, view.reason, view.why, any factor's finding or any thesis note. 'Investor' and 'buyer' are fine.",
    "- No em dashes anywhere; use a comma, a colon or an en dash. Never write 'sweet spot'.",
    "- Sentence case. Limits: oneLine 240 characters; view.reason 140; view.why, confidence.why and each finding 600; a reason's or point's text 400; at most 12 rivals, 8 points a list, 8 deck checks, 8 thesis lines, 8 flags, 8 questions, 30 sources.",
    "- Fill schema, company, readAt, thesisLabel, author and deckFile with anything; the dashboard sets them.",
    "",
    // Plain JSON mode (Sonnet refuses the schema as a grammar): the shape is given here and checked in code afterwards.
    "Answer with one JSON object in exactly this shape (JSON schema; every property is required, null where allowed):",
    JSON.stringify(readJsonSchema()),
    "Return only the JSON object, with no code fence and no text before or after it.",
  ].join("\n");
}

function userPrompt(company: string, summary: string, sources: FoundSource[], failed: string[]): string {
  return [
    `Company: ${company}`,
    "",
    "The dashboard's summary of the deck (confidential):",
    summary,
    "",
    sources.length ? "Web search results:" : "No web search results were found.",
    ...sources.map((s) => `[${s.id}] ${s.title}\n${s.url}\n${s.content}`),
    ...(failed.length ? ["", `These searches failed and were not run: ${failed.join(", ")}. Say so in notChecked.`] : []),
  ].join("\n");
}

/** The read model's call failed (not served, refused, out of credit, timed out or empty): the read fails with this. */
class ReadModelError extends Error {
  code: string;
  constructor(cause: unknown) {
    super("read model failed");
    const status = cause instanceof AiError ? cause.status : undefined;
    this.code = cause instanceof AiError ? `${cause.code}${status ? ` ${status}` : ""}` : cause instanceof Error && cause.name === "TimeoutError" ? "timed out" : "error";
  }
}

/** The model's JSON. Without a schema a model may still wrap it in a code fence; anything unreadable is null, which
 * the checks refuse (and the read is sent back once). */
function parseAnswer(raw: string): unknown {
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  try {
    return JSON.parse(a >= 0 && b > a ? raw.slice(a, b + 1) : raw);
  } catch {
    return null;
  }
}

/** The outcome, for the History row and the script: ids, stage, counts and cost, never the read's text. */
export type AutoReadResult = { ok: true; readId: string; sources: number; costUsd: number } | { ok: false; reason: string; costUsd: number };

/**
 * Writes and loads the automatic read for one company (SPEC §17.14). Pipeline only, and only with an AI-written
 * summary of the deck. Never throws: a failure is returned and written to the company's History.
 */
export async function writeAutoRead(companyId: string): Promise<AutoReadResult> {
  const costBefore = aiUsage.costUsd;
  const cost = () => Math.round((aiUsage.costUsd - costBefore) * 10000) / 10000;
  const actor = await systemUser();
  const fail = async (reason: string, note: string): Promise<AutoReadResult> => {
    await audit(db, companyId, actor.id, [{ note }]).catch(() => undefined);
    return { ok: false, reason, costUsd: cost() };
  };
  try {
    if (!aiConfigured) return { ok: false, reason: "not_configured", costUsd: 0 };
    const c = await db.company.findUnique({
      where: { id: companyId },
      select: { name: true, status: true, subSector: true, sector: { select: { name: true } }, activeSummary: { select: { json: true, markdown: true, sourceFileName: true } } },
    });
    if (!c || c.status !== "PIPELINE") return { ok: false, reason: "not_pipeline", costUsd: 0 };
    if (!c.activeSummary?.json || !c.activeSummary.markdown.trim()) return { ok: false, reason: "no_summary", costUsd: 0 };

    const ctx = await readContext();
    if (ctx.version === null) return { ok: false, reason: "no_thesis", costUsd: 0 };
    const rows = await currentThesis();
    const version = await db.thesisVersion.findFirst({ orderBy: { version: "desc" }, select: { label: true } });
    const thesis = {
      principles: rows.flatMap((r) => (r.kind === "PRINCIPLE" ? [{ code: r.code, text: r.data.text }] : [])),
      themes: companyThemes(themeOptions(rows)).map((t) => ({ code: t.code, name: t.name, priority: t.priority })),
    };

    // Searches saved under 7 days ago for the same public facts are reused; new ones are saved before the writing step,
    // so a writing failure never buys them again.
    const facts = { name: c.name, sector: c.sector?.name ?? null, subSector: c.subSector };
    const key = `auto-read:search:${companyId}`;
    const stored = await db.appSetting.findUnique({ where: { key } });
    let saved: SavedSearch | null = null;
    try {
      saved = stored ? reusableSearch(JSON.parse(stored.value), facts, new Date()) : null;
    } catch {
      saved = null;
    }
    if (!saved) {
      const fresh = await research(facts);
      saved = { at: new Date().toISOString(), facts, ...fresh };
      const value = JSON.stringify(saved);
      await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    } else console.log("[auto-read] searches reused", companyId, saved.sources.length);
    const { sources, failed } = saved;
    const given = { company: c.name, readAt: todayISO(), thesisLabel: version?.label ?? "", deckFile: c.activeSummary.sourceFileName, sources };
    const system = systemPrompt(thesis);
    const prompt = userPrompt(c.name, c.activeSummary.markdown, sources, failed);
    const write = async (extra: string) => {
      const raw = await aiProvider()
        .generateJson({
        system,
        prompt: prompt + extra,
        jsonSchema: readJsonSchema(),
        jsonMode: "object",
        model: READ_MODEL,
        // Only this model: if it fails, the read fails (no other model writes a read).
        fallback: false,
        // Room for the model's thinking as well as the read (about 5,000 tokens); at 16,000 a long deck ran out.
        maxTokens: 40000,
        signal: AbortSignal.timeout(300_000),
      })
        .catch((e: unknown) => {
          throw new ReadModelError(e);
        });
      return settleAutoRead(parseAnswer(raw), given);
    };

    let read = await write("");
    let checked = parseRead(read, ctx);
    if (!checked.ok) {
      // One corrective retry with the reasons (paths and messages, never the read's text).
      const reasons = checked.reasons.map((r: Reason) => `- ${r.message}`).join("\n");
      read = await write(`\n\nYour previous answer was refused for these reasons. Fix only these and return the whole read again:\n${reasons}`);
      checked = parseRead(read, ctx);
    }
    if (!checked.ok) {
      console.warn("[auto-read] refused", companyId, checked.reasons.map((r) => r.code).join(","));
      return fail("refused", `${AUTO_READ_AUTHOR}, ${READ_MODEL}: not loaded, it failed the checks (${[...new Set(checked.reasons.map((r) => r.code))].join(", ")})`);
    }
    const loaded = await loadRead(read, actor.id, ctx, { companyId, setPriority: false, autoModel: READ_MODEL });
    console.log("[auto-read] loaded", companyId, loaded.id, "sources", sources.length, "cost", cost());
    return { ok: true, readId: loaded.id, sources: sources.length, costUsd: cost() };
  } catch (e) {
    if (e instanceof ReadModelError) {
      console.error("[auto-read] read model failed", companyId, READ_MODEL, e.code);
      return fail("model_failed", `${AUTO_READ_AUTHOR}, ${READ_MODEL}: failed, the model did not write it (${e.code}). No other model was tried; the deal stays on the waiting list for a read`);
    }
    const code = (e as { code?: string })?.code ?? (e as { status?: number })?.status ?? (e as Error)?.name;
    console.error("[auto-read] failed", companyId, code);
    return fail("failed", `${AUTO_READ_AUTHOR}, ${READ_MODEL}: failed, the deal stays on the waiting list for a read`);
  }
}

// ─── Queue ──────────────────────────────────────────────────────────────────
// One read at a time in this process. A restart loses what is queued; the deal then shows on the waiting list.

const g = globalThis as unknown as { __autoRead?: { queue: string[]; running: boolean } };

/** Fire-and-forget: queue an automatic read for a company (deduplicated). */
export function queueAutoRead(companyId: string): void {
  if (!aiConfigured) return;
  g.__autoRead ??= { queue: [], running: false };
  const q = g.__autoRead;
  if (!q.queue.includes(companyId)) q.queue.push(companyId);
  if (!q.running) void drain();
}

async function drain() {
  const q = g.__autoRead;
  if (!q || q.running) return;
  q.running = true;
  try {
    for (let id = q.queue.shift(); id; id = q.queue.shift()) await writeAutoRead(id);
  } finally {
    q.running = false;
  }
}
