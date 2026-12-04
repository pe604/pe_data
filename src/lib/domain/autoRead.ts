// The automatic read (SPEC §17.14), pure parts: the public-only search queries, the JSON schema the model answers in,
// and the mechanical fixes applied before the read is checked. No React or Prisma. Unit-tested in
// tests/unit/autoRead.test.ts. A read carries deck figures: never log one.
import { z } from "zod";
import { EM_DASH, readZ, safeUrl, type Read } from "./read";

/**
 * The model that writes the read: Claude Sonnet (the team, 2026-12-04), the current id on OpenRouter's model list.
 * OPENROUTER_READ_MODEL overrides it. There is no fallback: if this model fails, the read fails (no other model is tried).
 */
export const DEFAULT_READ_MODEL = "anthropic/claude-sonnet-5.5";
/** The read's model: OPENROUTER_READ_MODEL when set, else Sonnet. */
export const readModelFor = (override: string | undefined | null) => override?.trim() || DEFAULT_READ_MODEL;

/** An automatic read's author, shown on its author line, the Read tab and History (the team, 2026-12-04). */
export const AUTO_READ_AUTHOR = "Auto read (unreviewed)";
/** The author the first four automatic reads (2026-12-03) were stored with, before the label above. */
export const LEGACY_AUTO_READ_AUTHOR = "the dashboard's AI";
/** The History note when an automatic read loads: the label, the model that wrote it and the AI view. */
export const autoReadNote = (model: string, stageLabel: string) => `${AUTO_READ_AUTHOR}, ${model}: AI view ${stageLabel}`;

/**
 * What the web searches may use (SPEC §17.6, "nothing confidential leaves"): the company's name and the sector and
 * sub-sector the dashboard shows. Never deck text, deck figures or a file name.
 */
export interface PublicFacts {
  name: string;
  sector: string | null;
  subSector: string | null;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The searches for one read, each a short query built only from public facts. Duplicates dropped. */
export function searchQueries(f: PublicFacts): { key: "subject" | "record" | "rivals" | "market"; query: string }[] {
  const name = clean(f.name);
  const what = clean(f.subSector) || clean(f.sector);
  const q = [
    { key: "subject" as const, query: `${name} ${what} company India` },
    { key: "record" as const, query: `${name} funding investors founders news` },
    ...(what
      ? [
          { key: "rivals" as const, query: `${what} companies in India: leading players and competitors` },
          { key: "market" as const, query: `${what} market in India: size and growth` },
        ]
      : []),
  ];
  const seen = new Set<string>();
  return q.map((x) => ({ ...x, query: clean(x.query) })).filter((x) => !seen.has(x.query) && seen.add(x.query));
}

/** One search result as the writer sees it, under a fixed id (s1, s2, ...). */
export interface FoundSource {
  id: string;
  url: string;
  title: string;
  content: string;
}

/** Search results, de-duplicated by URL, unsafe links dropped, numbered s1..sN, at most 30 (a read's source limit). */
export function numberSources(results: { url: string; title: string; content: string }[]): FoundSource[] {
  const seen = new Set<string>();
  const out: FoundSource[] = [];
  for (const r of results) {
    const url = safeUrl(r.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ id: `s${out.length + 1}`, url, title: clean(r.title).slice(0, 400) || url, content: clean(r.content).slice(0, 1500) });
    if (out.length === 30) break;
  }
  return out;
}

// ─── Saved searches ─────────────────────────────────────────────────────────

/** A company's searches, saved before the writing step so a writing failure never buys them again (the team, 2026-12-04). */
export interface SavedSearch {
  /** ISO time the searches ran */
  at: string;
  facts: PublicFacts;
  sources: FoundSource[];
  failed: string[];
}
export const SEARCH_KEEP_DAYS = 7;

/** The saved searches, if they are under 7 days old and were run for the same public facts; else null. */
export function reusableSearch(saved: unknown, facts: PublicFacts, now: Date): SavedSearch | null {
  if (!saved || typeof saved !== "object") return null;
  const s = saved as Partial<SavedSearch>;
  if (typeof s.at !== "string" || !Array.isArray(s.sources) || !Array.isArray(s.failed) || !s.facts) return null;
  const age = now.getTime() - new Date(s.at).getTime();
  if (!(age >= 0 && age < SEARCH_KEEP_DAYS * 86_400_000)) return null;
  const same = clean(s.facts.name) === clean(facts.name) && clean(s.facts.sector) === clean(facts.sector) && clean(s.facts.subSector) === clean(facts.subSector);
  return same ? (s as SavedSearch) : null;
}

// ─── The schema the model answers in ────────────────────────────────────────

/** Keywords structured output reliably accepts; length and count limits are checked in code afterwards. */
const KEEP = new Set(["type", "properties", "required", "items", "enum", "additionalProperties", "anyOf", "description"]);

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "const") out.enum = [v];
    else if (k === "properties") out.properties = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([p, s]) => [p, strip(s)]));
    else if (KEEP.has(k)) out[k] = strip(v);
  }
  // Strict output wants every property listed as required.
  if (out.properties && typeof out.properties === "object") out.required = Object.keys(out.properties);
  return out;
}

/** The read's JSON schema (from readZ) with only the keywords structured output accepts. */
export const readJsonSchema = (): unknown => strip(z.toJSONSchema(readZ, { target: "draft-7", io: "input" }));

// ─── Mechanical fixes ───────────────────────────────────────────────────────

/** Every string in a value, em dashes replaced by en dashes (SPEC §17.6: a comma, colon or en dash). */
function noEmDash<T>(v: T): T {
  if (typeof v === "string") return v.split(EM_DASH).join("–") as T;
  if (Array.isArray(v)) return v.map(noEmDash) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noEmDash(x)])) as T;
  return v;
}

/**
 * Fixes that need no judgement, applied to the model's answer before the checks of §17.6 and §17.7:
 * - the fields code owns (schema, company, readAt, thesisLabel, author, deckFile) are set from the dashboard;
 * - sources are only the search results the writer was given, with their real URLs (a made-up link cannot appear);
 *   a citation of anything else is dropped;
 * - em dashes become en dashes.
 * Anything else that fails (a verdict word, a stage without its reason) is sent back to the model once.
 */
export function settleAutoRead(
  raw: unknown,
  given: { company: string; readAt: string; thesisLabel: string; deckFile: string | null; sources: FoundSource[] },
): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const r = { ...(raw as Record<string, unknown>) };
  r.schema = 2;
  r.company = given.company;
  r.readAt = given.readAt;
  r.thesisLabel = given.thesisLabel;
  r.author = AUTO_READ_AUTHOR;
  r.deckFile = given.deckFile;

  const byId = new Map(given.sources.map((s) => [s.id, s]));
  const answered = Array.isArray(r.sources) ? (r.sources as Record<string, unknown>[]) : [];
  const kept = new Map<string, Record<string, unknown>>();
  for (const s of answered) {
    const found = typeof s?.id === "string" ? byId.get(s.id) : undefined;
    if (!found || kept.has(found.id)) continue;
    kept.set(found.id, { ...s, id: found.id, url: found.url, title: typeof s.title === "string" && s.title.trim() ? s.title : found.title });
  }
  r.sources = [...kept.values()];
  const ok = (ids: unknown) => (Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && kept.has(id)) : ids);
  const fixList = (list: unknown) => (Array.isArray(list) ? list.map((x) => (x && typeof x === "object" ? { ...x, sources: ok((x as { sources?: unknown }).sources) } : x)) : list);

  if (r.view && typeof r.view === "object") r.view = { ...(r.view as object), reasons: fixList((r.view as { reasons?: unknown }).reasons) };
  r.factors = fixList(r.factors);
  r.deckVsPublic = fixList(r.deckVsPublic);
  r.flags = fixList(r.flags);
  if (r.research && typeof r.research === "object") {
    const res = { ...(r.research as Record<string, unknown>) };
    for (const k of ["whoElse", "howHard", "rank", "market", "record"]) res[k] = fixList(res[k]);
    r.research = res;
  }
  return noEmDash(r);
}

/** The read is the dashboard's own (an automatic read), by its author. */
export const isAutoRead = (read: Pick<Read, "author">) => read.author === AUTO_READ_AUTHOR || read.author === LEGACY_AUTO_READ_AUTHOR;
