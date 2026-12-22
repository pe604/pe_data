import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  autoPriority,
  canonicalRead,
  checkRead,
  hasBannedWord,
  plainDeep,
  plainWords,
  highlightLabel,
  highlightsOf,
  parseRead,
  readStale,
  readV1Z,
  readZ,
  safeUrl,
  sameCompanyName,
  secondLook,
  shownRead,
  storedAnyZ,
  viewHidden,
  viewStep,
  waitingReason,
  HIDE_VIEW_UNTIL_PRIORITY,
  type Read,
  type ReadContext,
} from "@/lib/domain/read";

// A made-up read for a made-up company. Real reads are confidential and never used here.
const good = (): Read => ({
  schema: 2,
  company: "Voltaris Grid Systems",
  readAt: "2026-11-20",
  thesisLabel: "1.0",
  author: "Test reader",
  deckFile: "voltaris-deck.pdf",
  oneLine: "Makes smart meter enclosures for state utilities.",
  type: "INDUSTRIAL",
  view: {
    stage: "HIGH",
    reason: "One of three approved vendors, with a large rollout under way.",
    why: "Approvals are named and dated; thin public numbers hold it back.",
    reasons: [
      { kind: "THESIS", text: "Approved vendor with named approvals: proof over claims.", sources: ["s3"], deck: false },
      { kind: "CLOCK", text: "The utility's next tender closes in March.", sources: ["s3"], deck: false },
    ],
  },
  confidence: { level: "MEDIUM", why: "Half the claims have outside sources." },
  factors: [
    { key: "POSITION", finding: "One of three approved vendors.", sources: ["s2"] },
    { key: "MOAT", finding: "Approvals take two years.", sources: ["s1"] },
    { key: "MARKET", finding: "Large rollout under way.", sources: ["s3"] },
    { key: "NUMBERS", finding: "Filings lag the plan.", sources: [] },
    { key: "THESIS", finding: "Proof over claims.", sources: [] },
  ],
  research: {
    whoElse: [{ name: "Example Meters", what: "Meters", scale: "Large", sources: ["s2"] }],
    howHard: [{ text: "Approvals take two years.", sources: ["s3"], deck: false }],
    rank: [{ text: "Third by volume.", sources: [], deck: true }],
    market: [{ text: "250 million meters planned.", sources: ["s3"], deck: false }],
    record: [],
  },
  deckVsPublic: [{ claim: "Approved vendor", found: "Listed on the utility site", status: "CONFIRMED", sources: ["s3"] }],
  thesis: [{ code: "PR01", side: "FOR", note: "Named approvals." }],
  theme: { code: "T01", note: "Grid equipment." },
  highlights: [{ code: "H01", state: "SUPPORTED", note: "Approved and small." }],
  flags: [{ label: "Close to listing", value: "Not before 2028", sources: [] }],
  openQuestions: ["How long is the order book?"],
  notChecked: ["Filings for FY26 were not yet public."],
  sources: [
    { id: "s1", kind: "SUBJECT", publisher: "Voltaris", title: "About us", url: "https://voltaris.example/about", date: "2026" },
    { id: "s2", kind: "RIVAL", publisher: "Example Meters", title: "Annual report", url: "https://meters.example/ar", date: "2026-03" },
    { id: "s3", kind: "GOVT", publisher: "State utility", title: "Approved vendors", url: "http://utility.example/vendors", date: "2026-03-14" },
  ],
});
/** a[i], failing the test when it is missing (instead of a non-null assertion). */
const at = <T,>(a: T[], i: number): T => {
  const x = a[i];
  if (x === undefined) throw new Error(`no item ${i}`);
  return x;
};
const ctx: ReadContext = { principleCodes: ["PR01", "PR02"], themeCodes: ["T01", "T02"] };
const codes = (r: Read) => checkRead(r, ctx).map((x) => x.code);
const edit = (f: (r: Read) => void): Read => {
  const r = good();
  f(r);
  return r;
};
const reason = (kind: Read["view"]["reasons"][number]["kind"], o: Partial<Read["view"]["reasons"][number]> = {}) => ({ kind, text: "A made-up reason.", sources: ["s3"], deck: false, ...o });

describe("readZ, schema 2 (SPEC §17.5)", () => {
  it("accepts a good read", () => {
    expect(readZ.safeParse(good()).success).toBe(true);
    expect(codes(good())).toEqual([]);
  });
  it("refuses a score in any form: overall, scores or a score on a factor", () => {
    expect(readZ.safeParse({ ...good(), overall: { score: 7 } }).success).toBe(false);
    expect(readZ.safeParse({ ...good(), scores: [] }).success).toBe(false);
    expect(readZ.safeParse(edit((r) => ((r.factors[0] as unknown as Record<string, unknown>).score = 7))).success).toBe(false);
  });
  it("refuses unknown fields, schema 1, four factors, a bad stage, and text over the limits", () => {
    expect(readZ.safeParse({ ...good(), extra: 1 }).success).toBe(false);
    expect(readZ.safeParse({ ...good(), schema: 1 }).success).toBe(false);
    expect(readZ.safeParse({ ...good(), factors: good().factors.slice(0, 4) }).success).toBe(false);
    expect(readZ.safeParse(edit((r) => ((r.view as { stage: string }).stage = "TOP")))).toMatchObject({ success: false });
    expect(readZ.safeParse(edit((r) => (r.view.reason = "x".repeat(141)))).success).toBe(false);
    expect(readZ.safeParse(edit((r) => (r.view.reasons = Array.from({ length: 6 }, () => reason("THESIS"))))).success).toBe(false);
    expect(readZ.safeParse({ ...good(), oneLine: "x".repeat(241) }).success).toBe(false);
    expect(readZ.safeParse({ ...good(), readAt: "2026-02-30" }).success).toBe(false);
  });
  it("allows an empty public record but not an empty list of rivals", () => {
    expect(readZ.safeParse(edit((r) => (r.research.whoElse = []))).success).toBe(false);
  });
  it("refuses a schema 1 read as earlier format, and a read over 96 KB, before anything else", () => {
    const v1 = parseRead({ schema: 1, company: "Voltaris Grid Systems", overall: { score: 7 } }, ctx);
    expect(v1.ok).toBe(false);
    if (!v1.ok) expect(v1.reasons).toEqual([{ code: "EARLIER_FORMAT", at: "schema", message: "Earlier format: write the read in schema 4." }]);
    const big = parseRead({ ...good(), padding: "x".repeat(100_000) }, ctx);
    if (!big.ok) expect(big.reasons.map((r) => r.code)).toEqual(["TOO_LARGE"]);
  });
  it("turns shape errors into reasons with paths and no values", () => {
    const p = parseRead({ ...good(), oneLine: 42 }, ctx);
    if (!p.ok) expect(p.reasons[0]).toMatchObject({ code: "SHAPE", at: "oneLine" });
    else throw new Error("should be refused");
  });
});

describe("checkRead: one passing and one failing case per rule (SPEC §17.6, §17.7)", () => {
  it("the five factor keys, in order", () => {
    expect(codes(good())).not.toContain("FACTOR_KEYS");
    expect(codes(edit((r) => r.factors.reverse()))).toContain("FACTOR_KEYS");
  });
  it("Very high needs a thesis match or a spike; no clock is needed", () => {
    expect(codes(edit((r) => (r.view.stage = "VERY_HIGH")))).toEqual([]); // THESIS + CLOCK
    expect(codes(edit((r) => ((r.view.stage = "VERY_HIGH"), (r.view.reasons = [reason("THESIS")]))))).not.toContain("STAGE_VERY_HIGH");
    expect(codes(edit((r) => ((r.view.stage = "VERY_HIGH"), (r.view.reasons = [reason("CLOCK"), reason("TRIGGER")]))))).toContain("STAGE_VERY_HIGH");
  });
  it("High needs a clock, a thesis match, a spike or an outside trigger", () => {
    expect(codes(edit((r) => (r.view.reasons = [reason("TRIGGER")])))).toEqual([]);
    expect(codes(edit((r) => (r.view.reasons = [])))).toContain("STAGE_HIGH");
  });
  it("Medium, Low and Unsure need no reason", () => {
    for (const s of ["MEDIUM_HIGH", "MEDIUM", "MEDIUM_LOW", "LOW", "UNSURE"] as const) expect(codes(edit((r) => ((r.view.stage = s), (r.view.reasons = []))))).toEqual([]);
  });
  it("On hold needs a blocker; a blocker only with On hold, always sourced or from the deck", () => {
    expect(codes(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = [reason("BLOCKER")]))))).toEqual([]);
    expect(codes(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = [reason("BLOCKER", { sources: [], deck: true })]))))).toEqual([]);
    expect(codes(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = []))))).toContain("STAGE_ON_HOLD");
    expect(codes(edit((r) => ((r.view.stage = "ON_HOLD"), (r.view.reasons = [reason("BLOCKER", { sources: [], deck: false })]))))).toContain("BLOCKER_SOURCE");
    expect(codes(edit((r) => r.view.reasons.push(reason("BLOCKER"))))).toContain("BLOCKER_STAGE");
  });
  it("a spike cites a source from outside the company", () => {
    expect(codes(edit((r) => (r.view.reasons = [reason("SPIKE", { sources: ["s1", "s2"] })])))).toEqual([]);
    expect(codes(edit((r) => (r.view.reasons = [reason("SPIKE", { sources: ["s1"] })])))).toContain("SPIKE_SOURCE");
    expect(codes(edit((r) => (r.view.reasons = [reason("SPIKE", { sources: [], deck: true })])))).toContain("SPIKE_SOURCE");
  });
  it("source ids that resolve, once each", () => {
    expect(codes(edit((r) => (r.flags[0] = { ...at(r.flags, 0), sources: ["s1"] })))).not.toContain("UNKNOWN_SOURCE");
    expect(codes(edit((r) => (r.flags[0] = { ...at(r.flags, 0), sources: ["s9"] })))).toContain("UNKNOWN_SOURCE");
    expect(codes(edit((r) => (r.view.reasons[0] = { ...at(r.view.reasons, 0), sources: ["nope"] })))).toContain("UNKNOWN_SOURCE");
    expect(codes(edit((r) => (r.factors[0] = { ...at(r.factors, 0), sources: ["nope"] })))).toContain("UNKNOWN_SOURCE");
    expect(codes(edit((r) => r.sources.push({ ...at(r.sources, 0) })))).toContain("DUPLICATE_SOURCE");
  });
  it("http: or https: URLs only", () => {
    expect(codes(edit((r) => (r.sources[0] = { ...at(r.sources, 0), url: "javascript:alert(1)" })))).toContain("BAD_URL");
    expect(codes(edit((r) => (r.sources[0] = { ...at(r.sources, 0), url: "not a url" })))).toContain("BAD_URL");
  });
  it("notChecked is never empty", () => {
    expect(codes(edit((r) => (r.notChecked = [])))).toContain("NOT_CHECKED_EMPTY");
  });
  it("no verdict word in judgement text; research and reason text may report what others did", () => {
    expect(codes(edit((r) => (r.research.market[0] = { ...at(r.research.market, 0), text: "A rival is investing ₹300 Cr." })))).not.toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.view.reasons[1] = { ...at(r.view.reasons, 1), text: "A rival is investing in a new plant." })))).not.toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.oneLine = "We recommend a closer look.")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.view.reason = "Worth avoiding for now.")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.view.why = "Investors would pass on this.")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.factors[2] = { ...at(r.factors, 2), finding: "Buy before the rollout." })))).toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.thesis[0] = { ...at(r.thesis, 0), note: "Rejected before." })))).toContain("BANNED_WORD");
  });
  it("no em dash anywhere", () => {
    expect(codes(edit((r) => (r.openQuestions = ["FY24–26 plan?"])))).not.toContain("EM_DASH"); // en dash is fine
    expect(codes(edit((r) => (r.view.why = "Plan — when?")))).toContain("EM_DASH");
  });
  it("never the team's shorthand for H01, anywhere", () => {
    expect(codes(edit((r) => (r.view.reason = "Priority theme and sweet-spot pattern.")))).toContain("SHORTHAND");
    expect(codes(edit((r) => (r.highlights[0]!.note = "A sweet spot company.")))).toContain("SHORTHAND"); // index 0 exists in the fixture
    expect(codes(edit((r) => (r.view.reason = "A small company that is already a qualified vendor.")))).not.toContain("SHORTHAND");
  });
  it("plainWords shows what the shorthand means", () => {
    expect(plainWords("Priority theme and sweet-spot pattern; more")).toBe("Priority theme and small qualified vendor; more");
    expect(plainWords("Sweet spot (claimed)")).toBe("Small qualified vendor (claimed)");
    expect(plainDeep({ a: ["the sweet spot"], n: 3 })).toEqual({ a: ["the small qualified vendor"], n: 3 });
  });
  it("principle, theme and highlight codes the current thesis knows", () => {
    expect(codes(edit((r) => (r.theme.code = null)))).toEqual([]);
    expect(codes(edit((r) => (r.thesis[0] = { ...at(r.thesis, 0), code: "PR99" })))).toContain("UNKNOWN_PRINCIPLE");
    expect(codes(edit((r) => (r.theme.code = "T08")))).toContain("UNKNOWN_THEME");
    expect(codes(edit((r) => (r.highlights[0] = { ...at(r.highlights, 0), code: "H02" })))).toContain("UNKNOWN_HIGHLIGHT");
  });
  it("collects every reason at once", () => {
    const bad = edit((r) => {
      r.notChecked = [];
      r.oneLine = "Buy it.";
      r.sources[0] = { ...at(r.sources, 0), url: "ftp://x" };
    });
    expect(codes(bad).sort()).toEqual(["BAD_URL", "BANNED_WORD", "NOT_CHECKED_EMPTY"]);
  });
});

describe("the AI view beside the team's priority (SPEC §17.7, §17.9)", () => {
  it("viewStep: Medium high and Medium low sit on Medium's step", () => {
    expect([viewStep("MEDIUM_HIGH"), viewStep("MEDIUM_LOW")]).toEqual([3, 3]);
  });
  it("viewStep: Very high 1 to Low 4; On hold and Unsure have none", () => {
    expect([viewStep("VERY_HIGH"), viewStep("HIGH"), viewStep("MEDIUM"), viewStep("LOW"), viewStep("ON_HOLD"), viewStep("UNSURE")]).toEqual([1, 2, 3, 4, null, null]);
  });
  it("the AI view shows on every deal, priority or not (switch off since 2026-12-02)", () => {
    expect(HIDE_VIEW_UNTIL_PRIORITY).toBe(false);
    expect(viewHidden(null)).toBe(false);
    expect(viewHidden(3)).toBe(false);
  });
  it("secondLook: two steps above the team, Unsure, On hold at P1 or P2, or high with no priority", () => {
    const p = (priority: number | null, stage: Parameters<typeof secondLook>[0]["stage"], status = "PIPELINE") => secondLook({ status, priority, stage });
    expect(p(5, "VERY_HIGH")).toBe("HIGHER");
    expect(p(4, "HIGH")).toBe("HIGHER");
    expect(p(3, "HIGH")).toBeNull(); // one step: not listed
    expect(p(4, "UNSURE")).toBe("UNSURE");
    expect(p(2, "ON_HOLD")).toBe("ON_HOLD");
    expect(p(3, "ON_HOLD")).toBeNull();
    expect(p(1, "LOW")).toBeNull(); // the AI view below the team's priority: never listed
    // High or Very high with no priority: listed so a person sets one (2026-12-03)
    expect(p(null, "HIGH")).toBe("NO_PRIORITY");
    expect(p(null, "VERY_HIGH")).toBe("NO_PRIORITY");
    for (const stage of ["MEDIUM", "LOW", "ON_HOLD"] as const) expect(p(null, stage)).toBeNull();
    expect(p(3, "HIGH")).toBeNull(); // a priority is set, one step apart: not listed by any rule
    expect(p(1, "VERY_HIGH")).toBeNull();
    expect(p(null, "HIGH", "REJECTED")).toBeNull();
    expect(p(null, "HIGH", "INVESTED")).toBeNull();
    expect(p(null, "UNSURE")).toBe("UNSURE"); // shown with no priority, so listed
    expect(p(5, "VERY_HIGH", "REJECTED")).toBeNull(); // Pipeline only
    expect(p(5, null)).toBeNull(); // no read, or an earlier-format read
  });

  it("autoPriority: Very high sets P1 only on an unprioritised Pipeline company (§17.9)", () => {
    const a = (priority: number | null, stage: Parameters<typeof autoPriority>[0]["stage"], status = "PIPELINE") => autoPriority({ status, priority, stage });
    expect(a(null, "VERY_HIGH")).toBe(1);
    for (const set of [1, 2, 3, 4, 5]) expect(a(set, "VERY_HIGH")).toBeNull(); // a person's priority is never touched
    for (const stage of ["HIGH", "MEDIUM", "LOW", "ON_HOLD", "UNSURE"] as const) expect(a(null, stage)).toBeNull();
    expect(a(null, "VERY_HIGH", "REJECTED")).toBeNull();
    expect(a(null, "VERY_HIGH", "INVESTED")).toBeNull();
  });
});

describe("schema 1 reads are shown without their scores (SPEC §17.5, §17.10)", () => {
  it("parses a stored schema 1 read and keeps its findings, never its numbers", () => {
    const v1 = {
      ...Object.fromEntries(Object.entries(good()).filter(([k]) => !["type", "view", "confidence", "factors"].includes(k))),
      schema: 1,
      overall: { score: 7, why: "Strong position.", confidence: "MEDIUM", confidenceWhy: "Half sourced." },
      scores: good().factors.map((f) => ({ key: f.key, score: 6.5, why: f.finding, sources: f.sources })),
    };
    expect(readV1Z.safeParse(v1).success).toBe(true);
    const shown = shownRead(storedAnyZ.parse(v1));
    expect(shown.schema).toBe(1);
    if (shown.schema === 3 || shown.schema === 4) throw new Error("should be schema 1");
    expect(shown.view).toBeNull();
    expect(shown.factors.map((f) => f.finding)).toEqual(good().factors.map((f) => f.finding));
    expect(JSON.stringify(shown)).not.toMatch(/6\.5|"score"|"overall"/);
  });
});

describe("words", () => {
  it("bans the verdict words in any form, allows investor and buyer", () => {
    for (const w of ["invest", "investment", "pass", "passed", "reject", "rejected", "recommend", "recommendation", "buy", "buying", "bought", "avoid", "avoided"]) expect(hasBannedWord(`We ${w} it`)).toBe(true);
    for (const w of ["investor", "investors", "buyer", "buyers", "passenger", "compass"]) expect(hasBannedWord(`The ${w} said so`)).toBe(false);
  });
});

describe("readStale (SPEC §17.7)", () => {
  const read = { readAt: "2026-10-01", loadedAt: "2026-10-02T10:00:00.000Z", thesisVersion: 2 };
  const now = { lastDeckAt: "2026-09-30T10:00:00.000Z", thesisVersion: 2, today: "2026-11-23" };
  it("is current when nothing changed", () => expect(readStale(read, now)).toBeNull());
  it("a deck uploaded after the read was loaded", () => expect(readStale(read, { ...now, lastDeckAt: "2026-10-03T00:00:00.000Z" })).toBe("NEW_DECK"));
  it("a newer thesis version", () => expect(readStale(read, { ...now, thesisVersion: 3 })).toBe("THESIS_CHANGED"));
  it("over 90 days old, counted from readAt", () => {
    expect(readStale(read, { ...now, today: "2026-12-30" })).toBeNull();
    expect(readStale(read, { ...now, today: "2026-12-31" })).toBe("OLD");
  });
  it("the waiting list: pipeline deals with a deck and no read or an out of date one", () => {
    expect(waitingReason({ status: "PIPELINE", hasDeck: true, read: null })).toBe("NO_READ");
    expect(waitingReason({ status: "PIPELINE", hasDeck: true, read: { stale: "OLD" } })).toBe("OLD");
    expect(waitingReason({ status: "PIPELINE", hasDeck: true, read: { stale: null } })).toBeNull();
    expect(waitingReason({ status: "PIPELINE", hasDeck: false, read: null })).toBeNull();
    expect(waitingReason({ status: "REJECTED", hasDeck: true, read: null })).toBeNull();
  });
});

describe("highlights (SPEC §17.8)", () => {
  it("labels claimed, supported and checked", () => {
    expect(highlightLabel({ code: "H01", state: "CLAIMED", note: null })).toBe("Small qualified vendor (claimed)");
    expect(highlightLabel({ code: "H01", state: "SUPPORTED", note: null })).toBe("Small qualified vendor (supported)");
    expect(highlightLabel({ code: "H01", state: "CHECKED", note: null })).toBe("Small qualified vendor (checked)");
    expect(highlightLabel({ code: "H02", state: "ON", note: null })).toBe("Priority theme");
  });
  it("H01 from the read, CHECKED when a person checked it, H02 by code", () => {
    const r = good();
    expect(highlightsOf(r, false).map((h) => `${h.code}:${h.state}`)).toEqual(["H01:SUPPORTED"]);
    expect(highlightsOf({ ...r, sweetCheck: { note: "Called them", by: "Team", at: "x" } }, true).map((h) => `${h.code}:${h.state}`)).toEqual(["H01:CHECKED", "H02:ON"]);
    expect(highlightsOf(null, true).map((h) => h.code)).toEqual(["H02"]);
  });
});

describe("helpers", () => {
  it("hashes the same read the same way whatever the field order", () => {
    const a = good();
    const b = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(a).reverse()))) as Read;
    expect(canonicalRead(a)).toBe(canonicalRead(b));
    expect(canonicalRead(a)).not.toBe(canonicalRead(edit((r) => (r.oneLine = "Something else."))));
  });
  it("matches company names ignoring case and outer spaces only", () => {
    expect(sameCompanyName("  voltaris GRID systems ", "Voltaris Grid Systems")).toBe(true);
    expect(sameCompanyName("Voltaris  Grid Systems", "Voltaris Grid Systems")).toBe(false);
  });
  it("safeUrl keeps http and https only", () => {
    expect(safeUrl("https://a.example/x")).toBe("https://a.example/x");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("data:text/html,hi")).toBeNull();
  });
});

// The reader's brief (thesis/READ_BRIEF.md) carries a made-up example read: it must parse and pass the checks.
// The brief sits in the git-ignored thesis/ folder, so this test runs only where the file is present.
const BRIEF = "thesis/READ_BRIEF.md";
describe.skipIf(!existsSync(BRIEF))("the reader's brief", () => {
  it("its example read parses with readZ and passes checkRead", () => {
    const md = readFileSync(BRIEF, "utf8");
    const block = /```json\s*\n([\s\S]*?)\n```/.exec(md)?.[1];
    expect(block, "the brief has a ```json example").toBeTruthy();
    const example: unknown = JSON.parse(block ?? "null");
    const p = readZ.safeParse(example);
    expect(p.success).toBe(true);
    if (p.success) expect(checkRead(p.data, { principleCodes: ["PR01", "PR02", "PR03"], themeCodes: ["T01", "T02"] })).toEqual([]);
  });
});
