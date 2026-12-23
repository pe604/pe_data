// The analyst read (SPEC §17.5–17.9), pure and client-safe: the read's shape (readZ, schema 2), the code checks of
// §17.6 and §17.7 (checkRead), the AI view helpers (viewStep, viewHidden, secondLook), staleness (readStale), the
// canonical JSON the hash is taken over, and the labels the UI uses. No React or Prisma. Unit-tested in
// tests/unit/read.test.ts. A read carries deck figures: never log one. No number from a read is ever shown (§17.10).
import { z } from "zod";
import { canonicalJson } from "./thesis";

/** Revenue under which a qualified vendor is a "sweet spot" (SPEC §17.8, H01). An assumption to confirm with the IC. */
export const SMALL_REVENUE_CR = 100;
/** A read is at most 96 KB (SPEC §17.5; raised from 64 KB on 2026-12-21 for sub-headed business parts and more visuals). */
export const MAX_READ_BYTES = 96 * 1024;
/** A read is out of date after this many days (SPEC §17.7). */
export const READ_MAX_AGE_DAYS = 90;
/** The sweet spot check needs a note this long (SPEC §17.8). */
export const MIN_REASON = 10;
/**
 * Hide the AI view until the team sets a priority (SPEC §17.9). Off since 2026-12-02: the team wants the view on every
 * deal, priority or not. Kept as a switch in case the team changes its mind.
 */
export const HIDE_VIEW_UNTIL_PRIORITY = false;

// ─── Words ──────────────────────────────────────────────────────────────────

/**
 * Words a read's judgement text may never use (§17 rule): invest, pass, reject, recommend, buy, avoid, in any form
 * ("investment", "rejected", "buying"). "Investor" and "buyer" are allowed: they name people (a backer, a customer).
 */
const BANNED = /\b(invest(?!ors?\b)\w*|pass(?:es|ed|ing)?|reject\w*|recommend\w*|buy(?:s|ing)?|bought|avoid\w*)\b/i;
export const hasBannedWord = (text: string) => BANNED.test(text);
export const EM_DASH = "—";
/** The team's shorthand for H01, never written in a read or shown in the app. */
const SHORTHAND = /sweet[\s-]*spots?/i;

// ─── The AI view (§17.7) ────────────────────────────────────────────────────

/** Medium is split by the way it leans (2026-12-22). Plain MEDIUM stays for reads that never said which way. */
export const VIEW_STAGES = ["VERY_HIGH", "HIGH", "MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW", "LOW", "ON_HOLD", "UNSURE"] as const;
export type ViewStage = (typeof VIEW_STAGES)[number];
export const VIEW_STAGE_LABELS: Record<ViewStage, string> = {
  VERY_HIGH: "Very high",
  HIGH: "High",
  MEDIUM_HIGH: "Medium high",
  MEDIUM: "Medium",
  MEDIUM_LOW: "Medium low",
  LOW: "Low",
  ON_HOLD: "On hold",
  UNSURE: "Unsure",
};
/** What each stage means, as SPEC §17.7 writes it (the Thesis tab and the reader's brief). */
export const VIEW_STAGE_MEANINGS: Record<ViewStage, string> = {
  VERY_HIGH: "An exceptional business: a strong thesis match or a spike. It need not be timely.",
  HIGH: "A strong match, a spike or a clear clock.",
  MEDIUM_HIGH: "A real strength and a real weakness, both on record, and the strength weighs more.",
  MEDIUM: "An earlier read that did not say which way it leans.",
  MEDIUM_LOW: "A real strength and a real weakness, both on record, and the weakness weighs more.",
  LOW: "Little was found to raise it. Never used because the reader did not understand the business, and never because a measure was missing.",
  ON_HOLD: "A fact blocks it until someone checks.",
  UNSURE: "The reader could not judge the business. A person should look.",
};
export const isMedium = (s: ViewStage) => s === "MEDIUM_HIGH" || s === "MEDIUM" || s === "MEDIUM_LOW";
export const isViewStage = (s: string | null | undefined): s is ViewStage => !!s && (VIEW_STAGES as readonly string[]).includes(s);

export const REASON_KINDS = ["CLOCK", "THESIS", "SPIKE", "TRIGGER", "BLOCKER"] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];
export const REASON_KIND_LABELS: Record<ReasonKind, string> = {
  CLOCK: "Clock",
  THESIS: "Thesis match",
  SPIKE: "Spike",
  TRIGGER: "Outside trigger",
  BLOCKER: "Blocker",
};
export const REASON_KIND_MEANINGS: Record<ReasonKind, string> = {
  CLOCK: "A date that makes the deal timely: a round closing, a listing, a tender.",
  THESIS: "A match with a principle, a priority theme, or a small company that is already a qualified vendor.",
  SPIKE: "One exceptional fact about the company, found outside the deck.",
  TRIGGER: "Something that changed outside the company: a rival raised money, a policy, a buyer looking for vendors.",
  BLOCKER: "A fact that stops work until it is checked: sold, round closed, deck out of date, outside the mandate.",
};

export const BUSINESS_TYPES = ["CONSUMER", "INDUSTRIAL", "DEEPTECH", "PLATFORM", "SERVICES", "OTHER"] as const;
/** Schema 3 (2026-12-15): OTHER gone, PRE_IPO added. */
export const BUSINESS_TYPES_V3 = ["DEEPTECH", "INDUSTRIAL", "CONSUMER", "PLATFORM", "SERVICES", "PRE_IPO"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number] | (typeof BUSINESS_TYPES_V3)[number];
export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  CONSUMER: "Consumer brand",
  INDUSTRIAL: "Industrial maker",
  DEEPTECH: "Deep tech, before revenue",
  PLATFORM: "Platform or internet",
  SERVICES: "Services and projects",
  PRE_IPO: "Pre-IPO",
  OTHER: "Other",
};

/**
 * Steps for comparing the AI view with the team's priority (SPEC §17.7): Very high 1, High 2, any Medium 3, Low 4.
 * On hold and Unsure have no step.
 */
export function viewStep(stage: ViewStage): number | null {
  return stage === "VERY_HIGH" ? 1 : stage === "HIGH" ? 2 : isMedium(stage) ? 3 : stage === "LOW" ? 4 : null;
}

/** Whether the AI view is hidden because the team has not set a priority yet (SPEC §17.9). */
export const viewHidden = (priority: number | null | undefined) => HIDE_VIEW_UNTIL_PRIORITY && (priority === null || priority === undefined);

export const SECOND_LOOK = ["HIGHER", "UNSURE", "ON_HOLD", "NO_PRIORITY"] as const;
export type SecondLook = (typeof SECOND_LOOK)[number];
export const SECOND_LOOK_LABELS: Record<SecondLook, string> = {
  HIGHER: "AI view is higher than the team's priority",
  UNSURE: "The AI could not judge this",
  ON_HOLD: "A fact may block this deal",
  NO_PRIORITY: "AI view is high, team priority not set",
};

/**
 * Why a deal is on the Second look list, or null (SPEC §17.9). A Pipeline company with a read, whose AI view is
 * shown: the view two or more steps above the team's priority, an Unsure view, On hold at priority 1 or 2, or High or
 * Very high with no priority set (2026-12-03), so a person sets one. Nothing is listed when the AI view is below the
 * team's priority, and the list never changes a priority. While `HIDE_VIEW_UNTIL_PRIORITY` hides the view of a deal
 * with no priority, that deal is not listed either. No rule counts how many deals hold a stage.
 */
export function secondLook(row: { status: string; priority: number | null; stage: ViewStage | null }): SecondLook | null {
  if (row.status !== "PIPELINE" || !row.stage || viewHidden(row.priority)) return null;
  const step = viewStep(row.stage);
  if (step !== null && row.priority !== null && row.priority - step >= 2) return "HIGHER";
  if (row.stage === "UNSURE") return "UNSURE";
  if (row.stage === "ON_HOLD" && row.priority !== null && row.priority <= 2) return "ON_HOLD";
  if ((row.stage === "HIGH" || row.stage === "VERY_HIGH") && row.priority === null) return "NO_PRIORITY";
  return null;
}

/** Added to the "Read loaded" audit note when the read sets the priority (§17.9). */
export const AUTO_PRIORITY_NOTE = "Priority set to P1 by the AI view (Very high)";

/**
 * The priority a read sets when it is loaded (SPEC §17.9, 2026-12-01), or null to leave it alone. Only a Very high read
 * on a Pipeline company that no one has prioritised gets P1. A priority a person set is never touched.
 */
export function autoPriority(row: { status: string; priority: number | null; stage: ViewStage }): 1 | null {
  return row.status === "PIPELINE" && row.priority === null && row.stage === "VERY_HIGH" ? 1 : null;
}

// ─── Keys, labels and the five questions (§17.5) ───────────────────────────

export const FACTOR_KEYS = ["POSITION", "MOAT", "MARKET", "NUMBERS", "THESIS"] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];
export const FACTOR_NAMES: Record<FactorKey, string> = {
  POSITION: "Position",
  MOAT: "Moat",
  MARKET: "Market",
  NUMBERS: "Numbers",
  THESIS: "Thesis fit",
};
/** The five questions a read answers under "What was found" (no score). */
export const FACTOR_QUESTIONS: Record<FactorKey, string> = {
  POSITION: "Where does it rank among those doing the same thing, and how many have got this far?",
  MOAT: "What stops a well-funded rival, and what outside the deck shows it?",
  MARKET: "Is the market large and moving the right way for this company to reach listing scale?",
  NUMBERS: "Do the reported numbers, the public filings and the plan hold together?",
  THESIS: "How closely does it match how Niveshaay thinks? Principles first; the theme is context. What the funds already hold plays no part.",
};

export const CONFIDENCES = ["HIGH", "MEDIUM", "LOW"] as const;
export type Confidence = (typeof CONFIDENCES)[number];
export const CONFIDENCE_LABELS: Record<Confidence, string> = { HIGH: "High confidence", MEDIUM: "Medium confidence", LOW: "Low confidence" };

export const CHECK_STATUSES = ["CONFIRMED", "PARTLY", "CONTRADICTED", "NOT_FOUND"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = { CONFIRMED: "Confirmed", PARTLY: "Partly", CONTRADICTED: "Contradicted", NOT_FOUND: "Not found" };

export const SIDES = ["FOR", "AGAINST", "OPEN"] as const;
export type Side = (typeof SIDES)[number];
export const SIDE_LABELS: Record<Side, string> = { FOR: "For", AGAINST: "Against", OPEN: "Open" };

export const SOURCE_KINDS = ["SUBJECT", "RIVAL", "GOVT", "RATING", "REGISTRY", "RESEARCH", "NEWS", "TRADE"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  SUBJECT: "The company",
  RIVAL: "Another company",
  GOVT: "Government",
  RATING: "Rating agency",
  REGISTRY: "Registry",
  RESEARCH: "Research",
  NEWS: "News",
  TRADE: "Trade press",
};

/** What a schema 3 question's answer does to the case (§17.5, schema 3). */
export const EFFECTS = ["HELPS", "HURTS", "MIXED"] as const;
export type Effect = (typeof EFFECTS)[number];
export const EFFECT_LABELS: Record<Effect, string> = { HELPS: "Helps", HURTS: "Hurts", MIXED: "Mixed" };

/** Schema 3's research groups, in the order a read lists them and the page shows them. */
export const RESEARCH_GROUPS = ["FILINGS", "RIVALS_PRIVATE", "LISTED_PEERS", "CONCALLS", "REGISTRY", "DECK_VS_PUBLIC", "WEB", "SELLER_DOCS"] as const;
export type ResearchGroup = (typeof RESEARCH_GROUPS)[number];
export const RESEARCH_GROUP_LABELS: Record<ResearchGroup, string> = {
  FILINGS: "Company filings",
  RIVALS_PRIVATE: "Direct rivals (Private Circle)",
  LISTED_PEERS: "Listed peers (Screener)",
  CONCALLS: "Concalls",
  REGISTRY: "Registry and listing",
  DECK_VS_PUBLIC: "Deck vs public record",
  WEB: "Web and press",
  SELLER_DOCS: "Seller documents",
};

/** Schema 4's nine parts of "The business", in the order a read lists them and the page shows them (2026-12-16). */
export const BUSINESS_PARTS = ["WHAT_IT_DOES", "PEOPLE", "MARKET", "POSITION", "MOAT", "QUALITY", "INDUSTRY_CALLS", "DEAL_EXIT", "DECK_VS_PUBLIC"] as const;
export type BusinessPart = (typeof BUSINESS_PARTS)[number];
export const BUSINESS_PART_TITLES: Record<BusinessPart, string> = {
  WHAT_IT_DOES: "What it does and how it makes money",
  PEOPLE: "The people",
  MARKET: "The market",
  POSITION: "Where it stands",
  MOAT: "The moat",
  QUALITY: "The numbers",
  INDUSTRY_CALLS: "What the industry's calls say",
  DEAL_EXIT: "The deal, the price and the exit",
  DECK_VS_PUBLIC: "Where the deck and the record differ",
};
/** The numbers' sub-heads that come before its scorecard (2026-12-23): the deciding numbers, shown as cards, then the money flow. */
export const DECIDING_NUMBERS = "The numbers that decide it";
export const BEFORE_SCORECARD: readonly string[] = [DECIDING_NUMBERS, "Where the money goes"];
/** A deck check in DECK_VS_PUBLIC: it matches the record, it does not, or the deck leaves it out. */
export const DECK_MARKS = ["OK", "MISMATCH", "MISSING"] as const;
export type DeckMark = (typeof DECK_MARKS)[number];
export const DECK_MARK_LABELS: Record<DeckMark, string> = { OK: "Matches", MISMATCH: "Does not match", MISSING: "Not in deck" };

export const RESEARCH_LISTS = ["howHard", "rank", "market", "record"] as const;
export type ResearchList = (typeof RESEARCH_LISTS)[number];
export const RESEARCH_TITLES: Record<ResearchList, string> = { howHard: "How hard is it", rank: "Where it ranks", market: "Market", record: "Public record" };

// ─── Shape (§17.5) ──────────────────────────────────────────────────────────

const str = (max: number) => z.string().trim().min(1).max(max);
const sourceIds = z.array(z.string().trim().min(1).max(20)).max(30);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-23").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, "Not a real date");

export const pointZ = z.strictObject({ text: str(400), sources: sourceIds, deck: z.boolean() });
export type Point = z.infer<typeof pointZ>;

export const sourceZ = z.strictObject({
  id: z.string().trim().min(1).max(20),
  kind: z.enum(SOURCE_KINDS),
  publisher: str(200),
  title: str(400),
  url: z.string().trim().min(1).max(2000),
  /** As precise as the source gives it: 2026, 2026-03 or 2026-03-14 */
  date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "Use 2026, 2026-03 or 2026-03-14").nullable(),
});
export type Source = z.infer<typeof sourceZ>;

/** What the reader may set: claimed (rests on the deck) or supported (outside sources back it). */
export const READ_HIGHLIGHT_STATES = ["CLAIMED", "SUPPORTED"] as const;

/** The parts both schemas share: the research, the checks against the deck and the thesis, and the sources. */
const researchFields = {
  company: str(200),
  readAt: isoDate,
  thesisLabel: str(20),
  author: str(120),
  deckFile: z.string().trim().min(1).max(300).nullable(),
  oneLine: str(240),
  research: z.strictObject({
    whoElse: z.array(z.strictObject({ name: str(200), what: str(400), scale: str(400), sources: sourceIds })).min(1).max(12),
    howHard: z.array(pointZ).min(1).max(8),
    rank: z.array(pointZ).min(1).max(8),
    market: z.array(pointZ).min(1).max(8),
    /** May be empty; then notChecked says why (§17.6) */
    record: z.array(pointZ).max(8),
  }),
  deckVsPublic: z.array(z.strictObject({ claim: str(400), found: str(600), status: z.enum(CHECK_STATUSES), sources: sourceIds })).max(8),
  thesis: z.array(z.strictObject({ code: z.string().trim().min(1).max(20), side: z.enum(SIDES), note: str(600) })).max(8),
  theme: z.strictObject({ code: z.string().trim().min(1).max(20).nullable(), note: str(600) }),
  highlights: z.array(z.strictObject({ code: z.string().trim().min(1).max(20), state: z.enum(READ_HIGHLIGHT_STATES), note: str(600) })).max(4),
  flags: z.array(z.strictObject({ label: str(120), value: str(400), sources: sourceIds })).max(8),
  openQuestions: z.array(str(400)).max(8),
  notChecked: z.array(str(400)).max(8),
  sources: z.array(sourceZ).max(30),
};

export const viewReasonZ = z.strictObject({ kind: z.enum(REASON_KINDS), text: str(400), sources: sourceIds, deck: z.boolean() });
export type ViewReason = z.infer<typeof viewReasonZ>;

/**
 * A read, schema 2 (SPEC §17.5, 2026-11-28): research and an AI view in words, no score. A strict object: a read that
 * carries `overall`, `scores` or any other score field is refused.
 */
export const readZ = z.strictObject({
  schema: z.literal(2),
  ...researchFields,
  type: z.enum(BUSINESS_TYPES),
  view: z.strictObject({
    stage: z.enum(VIEW_STAGES),
    reason: str(140),
    why: str(600),
    reasons: z.array(viewReasonZ).max(5),
  }),
  confidence: z.strictObject({ level: z.enum(CONFIDENCES), why: str(600) }),
  factors: z.array(z.strictObject({ key: z.enum(FACTOR_KEYS), finding: str(600), sources: sourceIds })).length(5),
});
export type Read = z.infer<typeof readZ>;

/**
 * Schema 1 (scored out of 10, loaded before 2026-11-28). Kept only to show stored reads without their scores
 * (SPEC §17.5, §17.10); nothing is loaded through it.
 */
export const readV1Z = z.strictObject({
  schema: z.literal(1),
  ...researchFields,
  overall: z.strictObject({ score: z.number(), why: str(600), confidence: z.enum(CONFIDENCES), confidenceWhy: str(600) }),
  scores: z.array(z.strictObject({ key: z.enum(FACTOR_KEYS), score: z.number(), why: str(600), sources: sourceIds })).length(5),
});
export type ReadV1 = z.infer<typeof readV1Z>;

/** A small table in a schema 3 read: up to 6 columns and 12 rows, cells up to 60 characters (an empty cell is fine). */
const cell = z.string().trim().max(60);
export const readTableZ = z.strictObject({ columns: z.array(cell).min(1).max(6), rows: z.array(z.array(cell).min(1).max(6)).min(1).max(12) });
export type ReadTable = z.infer<typeof readTableZ>;

/**
 * A read, schema 3 (2026-12-15): the verdict, the deal's own crux questions, what else is worth knowing, what would
 * change the view, and the research grouped by where it came from. No factors, research lists, deckVsPublic,
 * highlights or openQuestions. Still no score.
 */
export const readV3Z = z.strictObject({
  schema: z.literal(3),
  company: researchFields.company,
  readAt: researchFields.readAt,
  thesisLabel: researchFields.thesisLabel,
  author: researchFields.author,
  deckFile: researchFields.deckFile,
  oneLine: researchFields.oneLine,
  type: z.enum(BUSINESS_TYPES_V3),
  verdict: z.strictObject({ headline: str(240), catch: str(240) }),
  view: readZ.shape.view,
  confidence: readZ.shape.confidence,
  questions: z
    .array(z.strictObject({ q: str(160), found: z.array(pointZ).min(1).max(8), table: readTableZ.optional(), so: str(300), effect: z.enum(EFFECTS) }))
    .min(2)
    .max(5),
  alsoWorth: z.array(pointZ).max(6),
  flips: z.strictObject({ up: str(400), down: str(400) }),
  notChecked: researchFields.notChecked,
  researchGroups: z
    .array(
      z.strictObject({
        group: z.enum(RESEARCH_GROUPS),
        status: z.enum(["DONE", "FAILED"]),
        note: str(200).optional(),
        items: z.array(pointZ).max(12),
        table: readTableZ.optional(),
      }),
    )
    .min(1)
    .max(8),
  thesis: researchFields.thesis,
  theme: researchFields.theme,
  flags: researchFields.flags,
  sources: z.array(sourceZ).max(40),
});
export type ReadV3 = z.infer<typeof readV3Z>;

// Schema 4's visuals (2026-12-16; 2026-12-21: up to sixteen, square mixes, waterfalls, donuts, lines and dumbbells, and a sub-head label): each
// sits under one part of the business, and under one of that part's sub-heads when it names one. A title says the
// takeaway and a source says where the figures come from; both are required.
const num = z.number();
const highlight = z.boolean().optional();
const visualBase = { part: z.enum(BUSINESS_PARTS), label: str(40).optional(), title: str(120), source: str(200) };
const flowNodeZ = z.strictObject({ label: str(30), sub: z.array(str(30)).max(3).optional(), highlight });
const barFields = {
  ...visualBase,
  unit: str(20),
  categories: z.array(str(60)).min(1).max(10),
  series: z.array(z.strictObject({ name: str(30), values: z.array(num).min(1).max(10), highlight })).min(1).max(3),
};
const axisZ = z.strictObject({ label: str(60), unit: str(20).optional() });
export const visualZ = z.discriminatedUnion("kind", [
  z.strictObject({ ...visualBase, kind: z.literal("FLOW"), rows: z.array(z.array(flowNodeZ).min(2).max(6)).min(1).max(2), note: str(160).optional() }),
  z.strictObject({ ...barFields, kind: z.literal("BARS") }),
  z.strictObject({ ...barFields, kind: z.literal("STACKED_BARS") }),
  z.strictObject({
    ...visualBase,
    kind: z.literal("SCATTER"),
    x: axisZ,
    y: axisZ,
    points: z.array(z.strictObject({ label: str(25), x: num, y: num, highlight })).min(3).max(15),
  }),
  // Squares sized by share: up to three mixes side by side (segments, channels, a market and its players).
  z.strictObject({
    ...visualBase,
    kind: z.literal("TREEMAP"),
    unit: str(20),
    groups: z
      .array(
        z.strictObject({
          name: str(40),
          total: str(20).optional(),
          tiles: z.array(z.strictObject({ label: str(30), value: z.number().positive(), note: str(60).optional(), highlight })).min(2).max(10),
        }),
      )
      .min(1)
      .max(3),
  }),
  // Shares of one whole as a ring (2026-12-21): a few parts, one period.
  z.strictObject({
    ...visualBase,
    kind: z.literal("DONUT"),
    unit: str(20),
    center: str(20).optional(),
    slices: z.array(z.strictObject({ label: str(30), value: z.number().positive(), highlight })).min(2).max(8),
  }),
  // A trend: up to four series over time, one axis (2026-12-21).
  z.strictObject({
    ...visualBase,
    kind: z.literal("LINE"),
    unit: str(20),
    categories: z.array(str(30)).min(2).max(16),
    series: z.array(z.strictObject({ name: str(30), values: z.array(num).min(2).max(16), highlight })).min(1).max(4),
  }),
  // Each row moved from one figure to another: margins, shares, costs as % of revenue, company against peer (2026-12-21).
  z.strictObject({
    ...visualBase,
    kind: z.literal("DUMBBELL"),
    unit: str(20),
    from: str(20),
    to: str(20),
    rows: z.array(z.strictObject({ label: str(30), a: num, b: num, highlight })).min(2).max(10),
  }),
  // The money flow (2026-12-22): one year's revenue through each cost block to EBITDA and on to PAT, drawn as the
  // Sankey on Numbers → Money flow. Figures in ₹ Cr; a line that is a remainder says so with derived.
  z.strictObject({
    ...visualBase,
    kind: z.literal("MONEYFLOW"),
    unit: z.literal("₹ Cr"),
    period: str(20),
    revenue: z.number().positive(),
    split: z.strictObject({ label: str(40), parts: z.array(z.strictObject({ name: str(30), value: z.number().positive() })).min(2).max(8) }).optional(),
    costs: z
      .array(
        z.strictObject({
          name: str(30),
          value: num,
          after: str(30).optional(),
          derived: z.boolean().optional(),
          parts: z.array(z.strictObject({ name: str(30), value: num, derived: z.boolean().optional() })).min(2).max(6).optional(),
        }),
      )
      .min(1)
      .max(6),
    ebitda: num,
    below: z
      .strictObject({
        income: z.array(z.strictObject({ name: str(30), value: z.number().positive(), derived: z.boolean().optional() })).max(3).optional(),
        costs: z.array(z.strictObject({ name: str(30), value: z.number().positive(), derived: z.boolean().optional() })).min(1).max(5),
        pat: num,
      })
      .optional(),
  }),
  // A value walked down step by step: a price to what is left of it, a plan to its gaps. START and TOTAL stand on the base.
  z.strictObject({
    ...visualBase,
    kind: z.literal("WATERFALL"),
    unit: str(20),
    steps: z.array(z.strictObject({ label: str(30), value: num, kind: z.enum(["START", "STEP", "TOTAL"]), highlight })).min(3).max(8),
  }),
]);
export type ReadVisual = z.infer<typeof visualZ>;

/** How far a read's money flow may miss and still add up: ₹0.1 Cr, or 1% of revenue where that is more (rounded figures). */
export const moneyFlowTolerance = (revenue: number) => Math.max(0.1, Math.abs(revenue) * 0.01);
/**
 * A read's money flow must add up (2026-12-22): revenue less the cost blocks is EBITDA, each block's parts make the
 * block, the revenue split makes revenue, and EBITDA with other income less the costs below it is PAT. Returns each miss
 * as [path suffix, message].
 */
export function moneyFlowTies(v: Extract<ReadVisual, { kind: "MONEYFLOW" }>): [string, string][] {
  const out: [string, string][] = [];
  const tol = moneyFlowTolerance(v.revenue);
  const sum = (xs: readonly { value: number }[]) => xs.reduce((a, x) => a + x.value, 0);
  const f = (x: number) => (Math.round(x * 100) / 100).toString();
  const miss = v.revenue - sum(v.costs) - v.ebitda;
  if (Math.abs(miss) > tol) out.push([".ebitda", `revenue ${f(v.revenue)} less the costs ${f(sum(v.costs))} is ${f(v.revenue - sum(v.costs))}, not EBITDA ${f(v.ebitda)}.`]);
  v.costs.forEach((c, k) => {
    if (c.parts && Math.abs(sum(c.parts) - c.value) > tol) out.push([`.costs.${k}.parts`, `the parts add up to ${f(sum(c.parts))}, not ${f(c.value)}.`]);
  });
  if (v.split && Math.abs(sum(v.split.parts) - v.revenue) > tol) out.push([".split.parts", `the split adds up to ${f(sum(v.split.parts))}, not revenue ${f(v.revenue)}.`]);
  if (v.below) {
    const pat = v.ebitda + sum(v.below.income ?? []) - sum(v.below.costs);
    if (Math.abs(pat - v.below.pat) > tol) out.push([".below.pat", `EBITDA with other income less the costs below it is ${f(pat)}, not PAT ${f(v.below.pat)}.`]);
  }
  return out;
}

/**
 * A read, schema 4 (2026-12-16): schema 3 plus "The business", nine parts in a fixed order, every one present. The
 * business carries the facts, so the questions drop to 2 to 4 and also worth knowing to at most 4. Still no score.
 */
export const readV4Z = readV3Z.extend({
  schema: z.literal(4),
  business: z
    .array(
      z.strictObject({
        part: z.enum(BUSINESS_PARTS),
        items: z.array(pointZ.extend({ mark: z.enum(DECK_MARKS).optional(), label: str(40).optional(), figure: str(16).optional() })).max(14).default([]),
        table: readTableZ.optional(),
        read: str(300).optional(),
        gap: str(200).optional(),
      }),
    )
    .length(BUSINESS_PARTS.length),
  visuals: z.array(visualZ).max(16).optional(),
  questions: readV3Z.shape.questions.max(4),
  alsoWorth: readV3Z.shape.alsoWorth.max(4),
});
export type ReadV4 = z.infer<typeof readV4Z>;
/** A read that can be loaded: schema 2, 3 or 4. */
export type AnyRead = Read | ReadV3 | ReadV4;

// ─── Highlights as shown (§17.8) ────────────────────────────────────────────

/** A highlight on a stored read: the reader's CLAIMED or SUPPORTED, a person's CHECKED, or H02 ON (by code). */
export const highlightRowZ = z.object({ code: z.string(), state: z.enum(["CLAIMED", "SUPPORTED", "CHECKED", "ON"]), note: z.string().nullable() });
export type HighlightRow = z.infer<typeof highlightRowZ>;

/** A person's sweet spot check, kept on the stored read and carried to later reads (SPEC §17.8, §17.11). */
export const sweetCheckZ = z.object({ note: z.string(), by: z.string(), at: z.string() });
export type SweetCheck = z.infer<typeof sweetCheckZ>;

/** The read as stored in AnalystRead.body: the read as loaded, plus a person's sweet spot check. */
export const storedReadZ = readZ.extend({ sweetCheck: sweetCheckZ.nullable().optional() });
export type StoredRead = z.infer<typeof storedReadZ>;
const storedV1Z = readV1Z.extend({ sweetCheck: sweetCheckZ.nullable().optional() });
export type StoredReadV1 = z.infer<typeof storedV1Z>;
export const storedV3Z = readV3Z.extend({ sweetCheck: sweetCheckZ.nullable().optional() });
export type StoredReadV3 = z.infer<typeof storedV3Z>;
export const storedV4Z = readV4Z.extend({ sweetCheck: sweetCheckZ.nullable().optional() });
export type StoredReadV4 = z.infer<typeof storedV4Z>;
/** Any schema as stored: schema 1 reads stay in AnalystRead as history (SPEC §17.13). */
export const storedAnyZ = z.discriminatedUnion("schema", [storedReadZ, storedV1Z, storedV3Z, storedV4Z]);
export type StoredAny = z.infer<typeof storedAnyZ>;

/** The two parts of a stored read the table rows use (highlights and the check), without loading the whole body. */
export const rowReadBodyZ = z.object({ highlights: researchFields.highlights.nullish().transform((h) => h ?? []), sweetCheck: sweetCheckZ.nullable().optional() });

/**
 * A stored read as the Read tab shows it, whichever schema: the research and the five findings, with the AI view and
 * the kind of business only for schema 2. A schema 1 read's scores are dropped here and never reach the page.
 */
export interface ShownReadOld {
  schema: 1 | 2;
  company: string;
  readAt: string;
  author: string;
  deckFile: string | null;
  oneLine: string;
  type: BusinessType | null;
  view: Read["view"] | null;
  confidence: { level: Confidence; why: string };
  factors: { key: FactorKey; finding: string; sources: string[] }[];
  research: Read["research"];
  deckVsPublic: Read["deckVsPublic"];
  thesis: Read["thesis"];
  theme: Read["theme"];
  highlights: Read["highlights"];
  flags: Read["flags"];
  openQuestions: string[];
  notChecked: string[];
  sources: Source[];
  sweetCheck: SweetCheck | null;
}
/** A schema 3 read as shown: the read as loaded, with the check (no score to drop). */
export type ShownReadV3 = ReadV3 & { sweetCheck: SweetCheck | null };
/** A schema 4 read as shown: as loaded, with the check. */
export type ShownReadV4 = ReadV4 & { sweetCheck: SweetCheck | null };
export type ShownRead = ShownReadOld | ShownReadV3 | ShownReadV4;

export function shownRead(r: StoredAny): ShownRead {
  if (r.schema === 3 || r.schema === 4) {
    const { sweetCheck, ...rest } = r;
    return plainDeep({ ...rest, sweetCheck: sweetCheck ?? null });
  }
  return plainDeep(shownReadRaw(r));
}

/** Text as the app shows it: the team's shorthand for H01 becomes what it means (2026-12-01). */
export const plainWords = (s: string) => s.replace(/sweet[\s-]*spots?(?:\s+pattern)?/gi, (_m, offset: number) => (offset === 0 ? "Small qualified vendor" : "small qualified vendor"));

/** plainWords on every string inside a value (a read, a thesis row's data). URLs and codes carry no such words. */
export function plainDeep<T>(v: T): T {
  if (typeof v === "string") return plainWords(v) as T;
  if (Array.isArray(v)) return v.map(plainDeep) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainDeep(x)])) as T;
  return v;
}

function shownReadRaw(r: StoredReadV1 | StoredRead): ShownReadOld {
  const common = {
    company: r.company,
    readAt: r.readAt,
    author: r.author,
    deckFile: r.deckFile,
    oneLine: r.oneLine,
    research: r.research,
    deckVsPublic: r.deckVsPublic,
    thesis: r.thesis,
    theme: r.theme,
    highlights: r.highlights,
    flags: r.flags,
    openQuestions: r.openQuestions,
    notChecked: r.notChecked,
    sources: r.sources,
    sweetCheck: r.sweetCheck ?? null,
  };
  if (r.schema === 2) return { ...common, schema: 2, type: r.type, view: r.view, confidence: r.confidence, factors: r.factors };
  return {
    ...common,
    schema: 1,
    type: null,
    view: null,
    confidence: { level: r.overall.confidence, why: r.overall.confidenceWhy },
    // The finding is what the reader wrote under each question; the score beside it is left out.
    factors: r.scores.map((s) => ({ key: s.key, finding: s.why, sources: s.sources })),
  };
}

export const HIGHLIGHT_LABELS: Record<string, (h: HighlightRow) => string> = {
  // The team's shorthand for H01 is never shown (2026-12-01): the label says what it is.
  H01: (h) => (h.state === "CHECKED" ? "Small qualified vendor (checked)" : h.state === "SUPPORTED" ? "Small qualified vendor (supported)" : "Small qualified vendor (claimed)"),
  H02: () => "Priority theme",
};
export const highlightLabel = (h: HighlightRow) => HIGHLIGHT_LABELS[h.code]?.(h) ?? h.code;

/**
 * The highlights shown for a company (SPEC §17.8): H01 from the read, CHECKED once a person has checked it (the check
 * survives a later read even when that read leaves H01 out); H02 by code when the company's theme is a priority one.
 */
export function highlightsOf(read: { highlights?: { code: string; state: "CLAIMED" | "SUPPORTED"; note: string }[]; sweetCheck?: SweetCheck | null } | null, priorityTheme: boolean): HighlightRow[] {
  const out: HighlightRow[] = [];
  const h01 = read?.highlights?.find((h) => h.code === "H01");
  if (read?.sweetCheck) out.push({ code: "H01", state: "CHECKED", note: read.sweetCheck.note });
  else if (h01) out.push({ code: "H01", state: h01.state, note: h01.note });
  if (priorityTheme) out.push({ code: "H02", state: "ON", note: null });
  return out;
}

// ─── Checks (§17.6, §17.7) ──────────────────────────────────────────────────

export type ReasonCode =
  | "NOT_JSON"
  | "TOO_LARGE"
  | "SHAPE"
  | "EARLIER_FORMAT"
  | "FACTOR_KEYS"
  | "STAGE_VERY_HIGH"
  | "STAGE_HIGH"
  | "STAGE_ON_HOLD"
  | "BLOCKER_STAGE"
  | "BLOCKER_SOURCE"
  | "SPIKE_SOURCE"
  | "UNKNOWN_SOURCE"
  | "DUPLICATE_SOURCE"
  | "BAD_URL"
  | "NOT_CHECKED_EMPTY"
  | "BANNED_WORD"
  | "EM_DASH"
  | "SHORTHAND"
  | "UNKNOWN_PRINCIPLE"
  | "UNKNOWN_THEME"
  | "UNKNOWN_HIGHLIGHT"
  | "NO_COMPANY"
  | "SEVERAL_COMPANIES"
  | "NO_THESIS"
  | "GROUP_ORDER"
  | "GROUP_NOTE"
  | "GROUP_EMPTY"
  | "TABLE_SHAPE"
  | "PART_ORDER"
  | "PART_EMPTY"
  | "PART_TABLE"
  | "PART_READ"
  | "PART_MARK"
  | "PART_FIGURE"
  | "CODE_IN_TEXT"
  | "VISUAL_VALUES"
  | "VISUAL_LABEL"
  | "PART_ITEMS"
  | "FAILED";

/** One reason a read is refused: a code for scripts and logs, a message for people. Never carries the read's text. */
export interface Reason {
  code: ReasonCode;
  /** Where in the read, e.g. "view.reasons.1.sources" */
  at: string;
  message: string;
}

/** Codes a read is checked against: the current thesis's principles and company themes (SPEC §17.11 step 3). */
export interface ReadContext {
  principleCodes: string[];
  /** Current, non-cross-sector theme codes */
  themeCodes: string[];
}

/** http: or https: only (SPEC §17.6). Used on load and again before a link is rendered. */
export function safeUrl(u: string): string | null {
  try {
    const url = new URL(u.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Every string in a value with its path, for the em dash check. */
function strings(v: unknown, path: string, out: [string, string][]) {
  if (typeof v === "string") out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${path}.${i}`, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) strings(x, path ? `${path}.${k}` : k, out);
  return out;
}

/** zod issues → reasons (paths and messages only, no values from the read). */
export const shapeReasons = (e: z.ZodError): Reason[] =>
  e.issues.slice(0, 20).map((i) => ({ code: "SHAPE", at: i.path.join(".") || "(read)", message: `${i.path.join(".") || "The read"}: ${i.message}` }));

/** A schema 1 read is refused with this (SPEC §17.11). */
export const EARLIER_FORMAT: Reason = { code: "EARLIER_FORMAT", at: "schema", message: "Earlier format: write the read in schema 4." };

/**
 * Every reason a valid-shaped read is refused (SPEC §17.6 and §17.7, the checks marked "code"): the five factor keys
 * in order; the stage checks (Very high needs a thesis or spike reason, no clock needed; High needs a clock, thesis,
 * spike or trigger reason; On hold needs a blocker, a blocker only with On hold and always sourced or from the deck); a spike cites
 * a source from outside the company; source ids that resolve; http(s) URLs; a non-empty notChecked; no verdict word in
 * judgement text; no em dash anywhere; and principle, theme and highlight codes the current thesis knows.
 * Empty means the read can be loaded.
 */
export function checkRead(read: Read, ctx: ReadContext): Reason[] {
  const out: Reason[] = [];
  const add = (code: ReasonCode, at: string, message: string) => out.push({ code, at, message });

  // The five factors, in order
  if (read.factors.map((f) => f.key).join() !== FACTOR_KEYS.join()) add("FACTOR_KEYS", "factors", `The five factors must be ${FACTOR_KEYS.join(", ")}, in that order.`);

  // Sources
  const byId = new Map<string, Source>();
  read.sources.forEach((s, i) => {
    if (byId.has(s.id)) add("DUPLICATE_SOURCE", `sources.${i}.id`, `Source id ${s.id} is used twice.`);
    byId.set(s.id, s);
    if (!safeUrl(s.url)) add("BAD_URL", `sources.${i}.url`, `Source ${s.id}: the link must start with http: or https:.`);
  });
  const cited: [string, string[]][] = [
    ...read.view.reasons.map((r, i): [string, string[]] => [`view.reasons.${i}.sources`, r.sources]),
    ...read.factors.map((f, i): [string, string[]] => [`factors.${i}.sources`, f.sources]),
    ...read.research.whoElse.map((w, i): [string, string[]] => [`research.whoElse.${i}.sources`, w.sources]),
    ...RESEARCH_LISTS.flatMap((l) => read.research[l].map((p, i): [string, string[]] => [`research.${l}.${i}.sources`, p.sources])),
    ...read.deckVsPublic.map((d, i): [string, string[]] => [`deckVsPublic.${i}.sources`, d.sources]),
    ...read.flags.map((f, i): [string, string[]] => [`flags.${i}.sources`, f.sources]),
  ];
  for (const [at, ids] of cited) {
    for (const id of ids) if (!byId.has(id)) add("UNKNOWN_SOURCE", at, `${at} cites ${id}, which is not in the sources list.`);
  }

  // The stage (§17.7)
  const kinds = new Set(read.view.reasons.map((r) => r.kind));
  const has = (...k: ReasonKind[]) => k.some((x) => kinds.has(x));
  const stage = VIEW_STAGE_LABELS[read.view.stage];
  if (read.view.stage === "VERY_HIGH" && !has("THESIS", "SPIKE"))
    add("STAGE_VERY_HIGH", "view.reasons", `${stage} needs a thesis match or a spike that says why the business is exceptional.`);
  if (read.view.stage === "HIGH" && !has("CLOCK", "THESIS", "SPIKE", "TRIGGER")) add("STAGE_HIGH", "view.reasons", `${stage} needs a clock, a thesis match, a spike or an outside trigger.`);
  if (read.view.stage === "ON_HOLD" && !has("BLOCKER")) add("STAGE_ON_HOLD", "view.reasons", `${stage} needs a blocker.`);
  read.view.reasons.forEach((r, i) => {
    if (r.kind === "BLOCKER" && read.view.stage !== "ON_HOLD") add("BLOCKER_STAGE", `view.reasons.${i}.kind`, "A blocker is allowed only with On hold.");
    if (r.kind === "BLOCKER" && !r.sources.length && !r.deck) add("BLOCKER_SOURCE", `view.reasons.${i}.sources`, "A blocker cites a source or is marked as from the deck.");
    // A spike needs outside proof (§17.6): a marketing claim in a deck is not a spike.
    if (r.kind === "SPIKE" && !r.sources.some((id) => { const s = byId.get(id); return s !== undefined && s.kind !== "SUBJECT"; }))
      add("SPIKE_SOURCE", `view.reasons.${i}.sources`, "A spike must cite at least one source from outside the company.");
  });

  // What was not checked
  if (!read.notChecked.length) add("NOT_CHECKED_EMPTY", "notChecked", "Say what was not checked: notChecked cannot be empty.");

  // Judgement text carries no verdict
  const judgement: [string, string][] = [
    ["oneLine", read.oneLine],
    ["view.reason", read.view.reason],
    ["view.why", read.view.why],
    ...read.factors.map((f, i): [string, string] => [`factors.${i}.finding`, f.finding]),
    ...read.thesis.map((t, i): [string, string] => [`thesis.${i}.note`, t.note]),
  ];
  for (const [at, text] of judgement) {
    if (hasBannedWord(text)) add("BANNED_WORD", at, `${at} uses a word a read may not use (invest, pass, reject, recommend, buy or avoid).`);
  }

  // No em dashes anywhere, and never the team's shorthand for H01 (2026-12-01): say what it is instead
  for (const [at, text] of strings(read, "", [])) {
    if (text.includes(EM_DASH)) add("EM_DASH", at, `${at} has an em dash. Use a comma, colon or en dash.`);
    if (SHORTHAND.test(text)) add("SHORTHAND", at, `${at} uses "sweet spot". Say what it is: a small company that is already a qualified vendor.`);
  }

  // Codes the current thesis knows
  const principles = new Set(ctx.principleCodes);
  read.thesis.forEach((t, i) => {
    if (!principles.has(t.code)) add("UNKNOWN_PRINCIPLE", `thesis.${i}.code`, `${t.code} is not a principle in the current thesis.`);
  });
  if (read.theme.code !== null && !ctx.themeCodes.includes(read.theme.code)) add("UNKNOWN_THEME", "theme.code", `${read.theme.code} is not a company theme in the current thesis.`);
  read.highlights.forEach((h, i) => {
    if (h.code !== "H01") add("UNKNOWN_HIGHLIGHT", `highlights.${i}.code`, `${h.code}: a read can only set H01 (small qualified vendor).`);
  });
  return out;
}

type Add = (code: ReasonCode, at: string, message: string) => void;
type Cited = [string, string[]];
const citedBy = (prefix: string, list: { sources: string[] }[]): Cited[] => list.map((x, i) => [`${prefix}.${i}.sources`, x.sources]);

/** Source ids used once, http(s) links, and every cited id in the list. Returns the sources by id. */
function checkSources(sources: Source[], cited: Cited[], add: Add): Map<string, Source> {
  const byId = new Map<string, Source>();
  sources.forEach((s, i) => {
    if (byId.has(s.id)) add("DUPLICATE_SOURCE", `sources.${i}.id`, `Source id ${s.id} is used twice.`);
    byId.set(s.id, s);
    if (!safeUrl(s.url)) add("BAD_URL", `sources.${i}.url`, `Source ${s.id}: the link must start with http: or https:.`);
  });
  for (const [at, ids] of cited) for (const id of ids) if (!byId.has(id)) add("UNKNOWN_SOURCE", at, `${at} cites ${id}, which is not in the sources list.`);
  return byId;
}

/** On hold needs a blocker; a blocker only with On hold, always sourced or from the deck; a spike cites an outside source. */
function checkHoldAndSpike(view: Read["view"], byId: Map<string, Source>, add: Add) {
  if (view.stage === "ON_HOLD" && !view.reasons.some((r) => r.kind === "BLOCKER")) add("STAGE_ON_HOLD", "view.reasons", `${VIEW_STAGE_LABELS.ON_HOLD} needs a blocker.`);
  view.reasons.forEach((r, i) => {
    if (r.kind === "BLOCKER" && view.stage !== "ON_HOLD") add("BLOCKER_STAGE", `view.reasons.${i}.kind`, "A blocker is allowed only with On hold.");
    if (r.kind === "BLOCKER" && !r.sources.length && !r.deck) add("BLOCKER_SOURCE", `view.reasons.${i}.sources`, "A blocker cites a source or is marked as from the deck.");
    if (r.kind === "SPIKE" && !r.sources.some((id) => { const s = byId.get(id); return s !== undefined && s.kind !== "SUBJECT"; }))
      add("SPIKE_SOURCE", `view.reasons.${i}.sources`, "A spike must cite at least one source from outside the company.");
  });
}

/** Banned words in judgement text; em dashes and the shorthand anywhere; principle and theme codes the thesis knows. */
function checkWordsAndCodes(read: AnyRead, judgement: [string, string][], ctx: ReadContext, add: Add) {
  if (!read.notChecked.length) add("NOT_CHECKED_EMPTY", "notChecked", "Say what was not checked: notChecked cannot be empty.");
  for (const [at, text] of judgement) {
    if (hasBannedWord(text)) add("BANNED_WORD", at, `${at} uses a word a read may not use (invest, pass, reject, recommend, buy or avoid).`);
  }
  for (const [at, text] of strings(read, "", [])) {
    if (text.includes(EM_DASH)) add("EM_DASH", at, `${at} has an em dash. Use a comma, colon or en dash.`);
    if (SHORTHAND.test(text)) add("SHORTHAND", at, `${at} uses "sweet spot". Say what it is: a small company that is already a qualified vendor.`);
  }
  const principles = new Set(ctx.principleCodes);
  read.thesis.forEach((t, i) => {
    if (!principles.has(t.code)) add("UNKNOWN_PRINCIPLE", `thesis.${i}.code`, `${t.code} is not a principle in the current thesis.`);
  });
  if (read.theme.code !== null && !ctx.themeCodes.includes(read.theme.code)) add("UNKNOWN_THEME", "theme.code", `${read.theme.code} is not a company theme in the current thesis.`);
}

/** Every row of a table has as many cells as it has columns. */
function checkTable(t: ReadTable | undefined, at: string, add: Add) {
  t?.rows.forEach((row, i) => {
    if (row.length !== t.columns.length) add("TABLE_SHAPE", `${at}.rows.${i}`, `${at}: row ${i + 1} has ${row.length} cells for ${t.columns.length} columns.`);
  });
}

/**
 * Every reason a valid-shaped schema 3 read is refused (2026-12-15). Stage: On hold needs a blocker and a blocker is
 * allowed only with On hold; a spike cites a source from outside the company; Very high and High need no particular
 * reason kind (stages are relative to the live pipeline). Sources resolve, links are http(s), notChecked is not empty,
 * no verdict word in judgement text (oneLine, the AI view, the verdict, the questions and their answers, also worth
 * knowing, thesis notes), no em dash anywhere, known codes, research groups in order, each at most once, a failed group
 * says why, a done group has items, and tables are square.
 */
export function checkReadV3(read: ReadV3, ctx: ReadContext): Reason[] {
  const out: Reason[] = [];
  checkShared(read, [], [], ctx, (code, at, message) => out.push({ code, at, message }));
  return out;
}

/** The checks schemas 3 and 4 share. `cited` and `judgement` are what schema 4's business adds to them. */
function checkShared(read: ReadV3 | ReadV4, cited: Cited[], judgement: [string, string][], ctx: ReadContext, add: Add) {
  const byId = checkSources(read.sources, [
    ...citedBy("view.reasons", read.view.reasons),
    ...read.questions.flatMap((q, i) => citedBy(`questions.${i}.found`, q.found)),
    ...citedBy("alsoWorth", read.alsoWorth),
    ...read.researchGroups.flatMap((g, i) => citedBy(`researchGroups.${i}.items`, g.items)),
    ...citedBy("flags", read.flags),
    ...cited,
  ], add);
  checkHoldAndSpike(read.view, byId, add);

  let last = -1;
  const seen = new Set<ResearchGroup>();
  read.researchGroups.forEach((g, i) => {
    const at = `researchGroups.${i}`;
    const pos = RESEARCH_GROUPS.indexOf(g.group);
    if (seen.has(g.group)) add("GROUP_ORDER", `${at}.group`, `${at}: ${g.group} is listed twice.`);
    else if (pos < last) add("GROUP_ORDER", `${at}.group`, `${at}: research groups go in the order ${RESEARCH_GROUPS.join(", ")}.`);
    seen.add(g.group);
    last = Math.max(last, pos);
    if (g.status === "FAILED" && !g.note) add("GROUP_NOTE", `${at}.note`, `${at}: a failed group says why in its note.`);
    if (g.status === "DONE" && !g.items.length && !g.table) add("GROUP_EMPTY", `${at}.items`, `${at}: a done group lists what was found.`);
    checkTable(g.table, `${at}.table`, add);
  });
  read.questions.forEach((q, i) => checkTable(q.table, `questions.${i}.table`, add));

  checkWordsAndCodes(read, [
    ["oneLine", read.oneLine],
    ["verdict.headline", read.verdict.headline],
    ["verdict.catch", read.verdict.catch],
    ["view.reason", read.view.reason],
    ["view.why", read.view.why],
    ...read.questions.flatMap((q, i): [string, string][] => [[`questions.${i}.q`, q.q], [`questions.${i}.so`, q.so]]),
    ...read.alsoWorth.map((a, i): [string, string] => [`alsoWorth.${i}.text`, a.text]),
    ...read.thesis.map((t, i): [string, string] => [`thesis.${i}.note`, t.note]),
    ...judgement,
  ], ctx, add);
}

/** A thesis code (PR01, T06, H01) written into a sentence: readers see plain words, never codes. */
const CODE_IN_TEXT = /\b(?:PR|T|H)\d\d\b/;

/**
 * Every reason a valid-shaped schema 4 read is refused (2026-12-16): all of schema 3's checks, plus the business. The
 * nine parts are all there, in order; a part with no items says why in its gap; "Where it stands" and "Is it a good
 * business" have a table or a gap; every part has a read or a gap; a mark sits on every deck check and nowhere else;
 * tables are square; a chart has one value per category, and a stacked bar no negative. Business text and the titles of
 * visuals are judgement text (no verdict word), and no thesis code appears in what is read.
 */
export function checkReadV4(read: ReadV4, ctx: ReadContext): Reason[] {
  const out: Reason[] = [];
  const add: Add = (code, at, message) => out.push({ code, at, message });

  if (read.business.map((b) => b.part).join() !== BUSINESS_PARTS.join()) add("PART_ORDER", "business", `The business has nine parts, in this order: ${BUSINESS_PARTS.join(", ")}.`);
  read.business.forEach((b, i) => {
    const at = `business.${i}`;
    if (!b.items.length && !b.gap) add("PART_EMPTY", `${at}.items`, `${at}: ${b.part} has no items, so its gap must say what could not be filled.`);
    if ((b.part === "POSITION" || b.part === "QUALITY") && !b.table && !b.gap) add("PART_TABLE", `${at}.table`, `${at}: ${b.part} needs a table, or a gap that says why there is none.`);
    if (!b.read && !b.gap) add("PART_READ", `${at}.read`, `${at}: ${b.part} needs a read or a gap.`);
    b.items.forEach((x, j) => {
      if (b.part === "DECK_VS_PUBLIC" && !x.mark) add("PART_MARK", `${at}.items.${j}.mark`, `${at}: every deck check has a mark: ${DECK_MARKS.join(", ")}.`);
      if (b.part !== "DECK_VS_PUBLIC" && x.mark) add("PART_MARK", `${at}.items.${j}.mark`, `${at}: a mark is allowed only in DECK_VS_PUBLIC.`);
      if (x.figure && (b.part !== "QUALITY" || x.label !== DECIDING_NUMBERS)) add("PART_FIGURE", `${at}.items.${j}.figure`, `${at}: a figure is allowed only in QUALITY, under "${DECIDING_NUMBERS}".`);
      else if (x.figure && !x.text.includes(x.figure)) add("PART_FIGURE", `${at}.items.${j}.figure`, `${at}: a figure is written exactly as it is in the item's text.`);
    });
    if (b.items.length > 8 && !b.items.every((x) => x.label)) add("PART_ITEMS", `${at}.items`, `${at}: more than eight items only when every item has a sub-head label.`);
    checkTable(b.table, `${at}.table`, add);
  });

  const visuals = read.visuals ?? [];
  visuals.forEach((v, i) => {
    if (v.label && !read.business.some((b) => b.part === v.part && b.items.some((x) => x.label === v.label)))
      add("VISUAL_LABEL", `visuals.${i}.label`, `visuals.${i}: no item in ${v.part} has the sub-head "${v.label}".`);
    if (v.kind === "WATERFALL" && v.steps[0]?.kind !== "START") add("VISUAL_VALUES", `visuals.${i}.steps.0.kind`, `visuals.${i}: a waterfall starts with a START step.`);
    if (v.kind === "MONEYFLOW") moneyFlowTies(v).forEach(([at, msg]) => add("VISUAL_VALUES", `visuals.${i}${at}`, `visuals.${i}${at}: ${msg}`));
    if (v.kind === "LINE")
      v.series.forEach((s, j) => {
        if (s.values.length !== v.categories.length) add("VISUAL_VALUES", `visuals.${i}.series.${j}.values`, `visuals.${i}.series.${j}.values: ${s.values.length} values for ${v.categories.length} categories.`);
      });
    if (v.kind !== "BARS" && v.kind !== "STACKED_BARS") return;
    v.series.forEach((s, j) => {
      const at = `visuals.${i}.series.${j}.values`;
      if (s.values.length !== v.categories.length) add("VISUAL_VALUES", at, `${at}: ${s.values.length} values for ${v.categories.length} categories.`);
      if (v.kind === "STACKED_BARS" && s.values.some((x) => x < 0)) add("VISUAL_VALUES", at, `${at}: a stacked bar cannot hold a negative value. Use BARS.`);
    });
  });

  const text = [
    ...visuals.map((v, i): [string, string] => [`visuals.${i}.title`, v.title]),
    ...read.business.flatMap((b, i): [string, string][] => [
    ...b.items.map((x, j): [string, string] => [`business.${i}.items.${j}.text`, x.text]),
    ...(b.read ? [[`business.${i}.read`, b.read] as [string, string]] : []),
    ...(b.gap ? [[`business.${i}.gap`, b.gap] as [string, string]] : []),
    ]),
  ];
  const plain: [string, string][] = [
    ["oneLine", read.oneLine],
    ["verdict.headline", read.verdict.headline],
    ["verdict.catch", read.verdict.catch],
    ...read.questions.map((q, i): [string, string] => [`questions.${i}.so`, q.so]),
    ...read.alsoWorth.map((a, i): [string, string] => [`alsoWorth.${i}.text`, a.text]),
    ...text,
  ];
  for (const [at, t] of plain) if (CODE_IN_TEXT.test(t)) add("CODE_IN_TEXT", at, `${at} has a thesis code in it. Say it in plain words.`);

  checkShared(read, read.business.flatMap((b, i) => citedBy(`business.${i}.items`, b.items)), text, ctx, add);
  return out;
}

/**
 * Parse and check in one go: the read, or every reason it is refused. `schema: 4` is checked as schema 4 and
 * `schema: 3` as schema 3; anything else as schema 2, as before. A schema 1 read is refused as earlier format.
 */
export function parseRead(input: unknown, ctx: ReadContext): { ok: true; read: AnyRead } | { ok: false; reasons: Reason[] } {
  const size = new TextEncoder().encode(JSON.stringify(input ?? null)).length;
  if (size > MAX_READ_BYTES) return { ok: false, reasons: [{ code: "TOO_LARGE", at: "(read)", message: "A read is at most 96 KB." }] };
  const schema = (input as { schema?: unknown } | null)?.schema;
  if (schema === 1) return { ok: false, reasons: [EARLIER_FORMAT] };
  if (schema === 3) {
    const p = readV3Z.safeParse(input);
    if (!p.success) return { ok: false, reasons: shapeReasons(p.error) };
    const reasons = checkReadV3(p.data, ctx);
    return reasons.length ? { ok: false, reasons } : { ok: true, read: p.data };
  }
  if (schema === 4) {
    const p = readV4Z.safeParse(input);
    if (!p.success) return { ok: false, reasons: shapeReasons(p.error) };
    const reasons = checkReadV4(p.data, ctx);
    return reasons.length ? { ok: false, reasons } : { ok: true, read: p.data };
  }
  const p = readZ.safeParse(input);
  if (!p.success) return { ok: false, reasons: shapeReasons(p.error) };
  const reasons = checkRead(p.data, ctx);
  return reasons.length ? { ok: false, reasons } : { ok: true, read: p.data };
}

/** The company name the read is for, if it can be found without validating the rest. */
export const readCompany = (input: unknown): string | null => {
  const c = (input as { company?: unknown } | null)?.company;
  return typeof c === "string" ? c.trim().slice(0, 200) : null;
};

/** Name match for loading (SPEC §17.11): ignoring case and outer spaces. */
export const sameCompanyName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The JSON the hash is taken over: sorted keys, so field order does not make a second copy. */
export const canonicalRead = (read: AnyRead): string => canonicalJson(read);

// ─── Out of date (§17.7) ────────────────────────────────────────────────────

export const STALE_REASONS = ["NEW_DECK", "NEW_MODEL", "THESIS_CHANGED", "OLD"] as const;
export type StaleReason = (typeof STALE_REASONS)[number];
export const STALE_LABELS: Record<StaleReason, string> = {
  NEW_DECK: "New deck since the read",
  NEW_MODEL: "New model since the read",
  THESIS_CHANGED: "Thesis changed since the read",
  OLD: "Read is over 90 days old",
};

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * Why a read is out of date, or null (SPEC §17.7): a deck uploaded after the read was loaded, a thesis version newer
 * than the read's, or `readAt` more than 90 days before today (Asia/Kolkata date). The first that applies wins.
 */
export function readStale(
  read: { readAt: string; loadedAt: string; thesisVersion: number },
  now: { lastDeckAt: string | null; lastModelAt?: string | null; thesisVersion: number | null; today: string },
): StaleReason | null {
  if (now.lastDeckAt && now.lastDeckAt > read.loadedAt) return "NEW_DECK";
  if (now.lastModelAt && now.lastModelAt > read.loadedAt) return "NEW_MODEL";
  if (now.thesisVersion !== null && now.thesisVersion !== read.thesisVersion) return "THESIS_CHANGED";
  if (daysBetween(read.readAt, now.today) > READ_MAX_AGE_DAYS) return "OLD";
  return null;
}

/** Why a pipeline deal is on the "Waiting for a read" list, or null when it is not (SPEC §17.3). */
export type WaitingReason = "NO_READ" | StaleReason;
export const WAITING_LABELS: Record<WaitingReason, string> = { NO_READ: "No read yet", ...STALE_LABELS };

export function waitingReason(c: { status: string; hasDeck: boolean; read: { stale: StaleReason | null } | null }): WaitingReason | null {
  if (c.status !== "PIPELINE" || !c.hasDeck) return null;
  if (!c.read) return "NO_READ";
  return c.read.stale;
}
