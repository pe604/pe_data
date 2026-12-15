import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkReadV3, parseRead, readV3Z, readZ, shownRead, storedAnyZ, rowReadBodyZ, highlightsOf, type ReadContext, type ReadV3 } from "@/lib/domain/read";

// A made-up schema 3 read for a made-up company, in the shape of the reader's brief (3-output.md). Real reads are
// confidential and never used here.
const good = (): ReadV3 => ({
  schema: 3,
  company: "Saucewell Foods",
  readAt: "2026-12-15",
  thesisLabel: "1.2",
  author: "Test reader",
  deckFile: "saucewell-deck.pdf",
  oneLine: "Twice the size of the old category leader on filed revenue; thin margins are the category's.",
  type: "PRE_IPO",
  verdict: {
    headline: "The best-placed challenger in its category, twice the size of the old leader on filed numbers.",
    catch: "Like its rivals it earns low single digit margins, and a listing will be priced on them.",
  },
  view: {
    stage: "HIGH",
    reason: "Leads its direct rivals on filed revenue.",
    why: "Rests on rivals, founders and numbers; held back by price.",
    reasons: [{ kind: "SPIKE", text: "Filed revenue twice the old leader's.", sources: ["s2"], deck: false }],
  },
  confidence: { level: "MEDIUM", why: "Revenue and profit are filed; share claims rest on a seller study." },
  questions: [
    {
      q: "Are thin margins a company problem or a category problem?",
      found: [{ text: "The old leader earns a similar margin (FY25).", sources: ["s2"], deck: false }],
      table: { columns: ["", "Revenue", "EBITDA"], rows: [["Saucewell FY26", "₹100 Cr", "3.0%"], ["Old Leader FY25", "₹50 Cr", "5.0%"]] },
      so: "The category: it earns about what the old leader does, at twice the size.",
      effect: "MIXED",
    },
    {
      q: "Is the brand strong enough to charge more?",
      found: [{ text: "Its jar sells below the old leader's per 100 g online.", sources: ["s3"], deck: false }],
      so: "Not yet: it wins on taste and range, not price.",
      effect: "HURTS",
    },
  ],
  alsoWorth: [{ text: "The founder's second build in this category.", sources: ["s3"], deck: false }],
  flips: { up: "Independent share data shows leadership.", down: "Margins fall back once marketing returns." },
  notChecked: ["Concall: the transcript service refused access."],
  researchGroups: [
    { group: "FILINGS", status: "DONE", items: [{ text: "FY26 revenue and profit as filed.", sources: ["s1"], deck: false }] },
    { group: "CONCALLS", status: "FAILED", note: "The transcript service refused access.", items: [] },
  ],
  thesis: [{ code: "PR01", side: "FOR", note: "A maker of its own products." }],
  theme: { code: "T01", note: "Consumer brands." },
  flags: [{ label: "Tag", value: "Pre-IPO", sources: [] }],
  sources: [
    { id: "s1", kind: "REGISTRY", publisher: "Registry", title: "Saucewell filings", url: "https://registry.example/a", date: "2026-12-15" },
    { id: "s2", kind: "REGISTRY", publisher: "Registry", title: "Old Leader filings", url: "https://registry.example/b", date: "2026-12-15" },
    { id: "s3", kind: "NEWS", publisher: "News site", title: "Founder profile", url: "https://news.example/c", date: "2024-11" },
  ],
});
const ctx: ReadContext = { principleCodes: ["PR01", "PR02"], themeCodes: ["T01", "T02"] };
const edit = (f: (r: ReadV3) => void): ReadV3 => {
  const r = good();
  f(r);
  return r;
};
const refused = (input: unknown) => {
  const p = parseRead(input, ctx);
  if (p.ok) throw new Error("should be refused");
  return p.reasons;
};
const codes = (r: ReadV3) => checkReadV3(r, ctx).map((x) => x.code);

describe("schema 3 reads (2026-12-15)", () => {
  it("loads a good read", () => {
    const p = parseRead(good(), ctx);
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.read.schema).toBe(3);
  });
  it("is not a schema 2 read, and a schema 2 read is not schema 3", () => {
    expect(readZ.safeParse({ ...good(), schema: 2 }).success).toBe(false);
    expect(readV3Z.safeParse({ ...good(), factors: [] }).success).toBe(false);
    for (const k of ["research", "deckVsPublic", "highlights", "openQuestions"]) expect(readV3Z.safeParse({ ...good(), [k]: [] }).success).toBe(false);
  });
  it("refuses a bad shape with clear reasons: one question, a long verdict, a bad effect, OTHER as type", () => {
    const one = refused({ ...good(), questions: good().questions.slice(0, 1) });
    expect(one[0]).toMatchObject({ code: "SHAPE", at: "questions" });
    expect(refused(edit((r) => (r.verdict.headline = "x".repeat(241))))[0]).toMatchObject({ code: "SHAPE", at: "verdict.headline" });
    expect(refused(edit((r) => ((r.questions[0] as { effect: string }).effect = "GOOD")))[0]).toMatchObject({ at: "questions.0.effect" });
    expect(refused({ ...good(), type: "OTHER" })[0]).toMatchObject({ at: "type" });
    expect(refused(edit((r) => (r.questions = Array.from({ length: 6 }, () => good().questions[1] as ReadV3["questions"][number]))))[0]).toMatchObject({ at: "questions" });
    expect(refused(edit((r) => ((r.questions[0] as ReadV3["questions"][number]).table = { columns: ["a"], rows: [["x".repeat(61)]] })))[0]).toMatchObject({ code: "SHAPE" });
  });
  it("stage rules: On hold needs a blocker, a blocker only with On hold, a spike needs an outside source", () => {
    expect(codes(edit((r) => (r.view.stage = "ON_HOLD")))).toContain("STAGE_ON_HOLD");
    expect(codes(edit((r) => (r.view.reasons = [{ kind: "BLOCKER", text: "Round closed.", sources: ["s3"], deck: false }])))).toContain("BLOCKER_STAGE");
    expect(codes(edit((r) => { r.view.stage = "ON_HOLD"; r.view.reasons = [{ kind: "BLOCKER", text: "Round closed.", sources: ["s3"], deck: false }]; }))).toEqual([]);
    expect(codes(edit((r) => (r.sources[1] = { ...(r.sources[1] as ReadV3["sources"][number]), kind: "SUBJECT" })))).toContain("SPIKE_SOURCE");
  });
  it("Very high and High need no particular reason kind", () => {
    expect(codes(edit((r) => { r.view.stage = "VERY_HIGH"; r.view.reasons = []; }))).toEqual([]);
    expect(codes(edit((r) => { r.view.stage = "HIGH"; r.view.reasons = [{ kind: "CLOCK", text: "A listing next year.", sources: [], deck: true }]; }))).toEqual([]);
  });
  it("banned words in the verdict, questions, answers and also worth knowing; em dashes anywhere", () => {
    expect(checkReadV3(edit((r) => (r.verdict.catch = "We would avoid it.")), ctx)[0]).toMatchObject({ code: "BANNED_WORD", at: "verdict.catch" });
    expect(codes(edit((r) => ((r.questions[1] as ReadV3["questions"][number]).q = "Should we invest now?")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => ((r.questions[0] as ReadV3["questions"][number]).so = "Pass for now.")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => ((r.alsoWorth[0] as ReadV3["alsoWorth"][number]).text = "Recommended by peers.")))).toContain("BANNED_WORD");
    expect(codes(edit((r) => (r.flips.up = "Share data — independent.")))).toContain("EM_DASH");
    // Research text may report what others did
    expect(codes(edit((r) => ((r.researchGroups[0] as ReadV3["researchGroups"][number]).items[0] = { text: "A fund passed on the round.", sources: [], deck: false })))).toEqual([]);
  });
  it("sources, groups and tables", () => {
    expect(codes(edit((r) => ((r.questions[0] as ReadV3["questions"][number]).found[0] = { text: "x", sources: ["s9"], deck: false })))).toContain("UNKNOWN_SOURCE");
    expect(codes(edit((r) => (r.researchGroups = [...r.researchGroups].reverse())))).toContain("GROUP_ORDER");
    expect(codes(edit((r) => (r.researchGroups = [r.researchGroups[0] as ReadV3["researchGroups"][number], r.researchGroups[0] as ReadV3["researchGroups"][number]])))).toContain("GROUP_ORDER");
    expect(codes(edit((r) => delete (r.researchGroups[1] as ReadV3["researchGroups"][number]).note))).toContain("GROUP_NOTE");
    expect(codes(edit((r) => ((r.researchGroups[0] as ReadV3["researchGroups"][number]).items = [])))).toContain("GROUP_EMPTY");
    expect(codes(edit((r) => ((r.questions[0] as ReadV3["questions"][number]).table = { columns: ["", "A"], rows: [["x"]] })))).toContain("TABLE_SHAPE");
    expect(codes(edit((r) => (r.notChecked = [])))).toContain("NOT_CHECKED_EMPTY");
    expect(codes(edit((r) => (r.theme.code = "T99")))).toContain("UNKNOWN_THEME");
  });
  it("is stored and shown as itself, and the table rows read it without highlights", () => {
    const stored = storedAnyZ.parse({ ...good(), sweetCheck: null });
    const shown = shownRead(stored);
    expect(shown.schema).toBe(3);
    if (shown.schema === 3) expect(shown.questions).toHaveLength(2);
    const row = rowReadBodyZ.parse({ highlights: null, sweetCheck: null });
    expect(highlightsOf(row, true).map((h) => h.code)).toEqual(["H02"]);
  });
});

// The reader's brief carries the schema 3 example (git-ignored thesis/ folder): where present, it must load.
const BRIEF = process.env.READ_BRIEF_OUTPUT ?? "thesis/read-brief/3-output.md";
describe.skipIf(!existsSync(BRIEF))("the reader's brief, schema 3", () => {
  it("its example read loads", () => {
    const block = /```json\s*\n([\s\S]*?)\n```/.exec(readFileSync(BRIEF, "utf8"))?.[1];
    const example = JSON.parse(block ?? "null") as { thesis: { code: string }[]; theme: { code: string | null } };
    const p = parseRead(example, { principleCodes: example.thesis.map((t) => t.code), themeCodes: example.theme.code ? [example.theme.code] : [] });
    expect(p.ok ? [] : p.reasons).toEqual([]);
  });
});
