import { describe, expect, it } from "vitest";
import { AUTO_READ_AUTHOR, autoReadNote, DEFAULT_READ_MODEL, isAutoRead, reusableSearch, numberSources, readJsonSchema, readModelFor, searchQueries, settleAutoRead } from "@/lib/domain/autoRead";
import { rejectsTemperature } from "@/lib/domain/aiModels";

// SPEC §17.14. Made-up company and sources only: never a real deck or read.

describe("automatic read: searches use public facts only", () => {
  it("builds short queries from the name, sector and sub-sector, nothing else", () => {
    const q = searchQueries({ name: " Acme  Widgets ", sector: "Industrials", subSector: "Smart meter enclosures" });
    expect(q.map((x) => x.key)).toEqual(["subject", "record", "rivals", "market"]);
    expect(q[0]?.query).toBe("Acme Widgets Smart meter enclosures company India");
    for (const x of q) expect(x.query).not.toMatch(/\s{2}/);
  });

  it("falls back to the sector, and skips the market searches with neither", () => {
    expect(searchQueries({ name: "Acme", sector: "Consumer", subSector: null })[2]?.query).toContain("Consumer companies in India");
    expect(searchQueries({ name: "Acme", sector: null, subSector: "  " }).map((x) => x.key)).toEqual(["subject", "record"]);
  });
});

describe("automatic read: sources", () => {
  it("numbers results, drops duplicates and unsafe links, caps at 30", () => {
    const s = numberSources([
      { url: "https://a.example/x", title: "A", content: "one" },
      { url: "https://a.example/x", title: "A again", content: "dup" },
      { url: "javascript:alert(1)", title: "bad", content: "" },
      { url: "http://b.example/", title: "", content: "two" },
    ]);
    expect(s.map((x) => [x.id, x.url, x.title])).toEqual([
      ["s1", "https://a.example/x", "A"],
      ["s2", "http://b.example/", "http://b.example/"],
    ]);
    const many = numberSources(Array.from({ length: 40 }, (_, i) => ({ url: `https://e.example/${i}`, title: "t", content: "" })));
    expect(many).toHaveLength(30);
  });
});

describe("automatic read: settle", () => {
  const sources = numberSources([
    { url: "https://rival.example/", title: "Rival site", content: "" },
    { url: "https://news.example/a", title: "News", content: "" },
  ]);
  const given = { company: "Acme", readAt: "2026-12-03", thesisLabel: "1.2", deckFile: "acme.pdf", sources };

  it("sets the fields code owns, keeps only given sources with their real URLs, drops other citations, fixes em dashes", () => {
    const out = settleAutoRead(
      {
        schema: 1,
        company: "ACME LTD",
        readAt: "x",
        author: "me",
        oneLine: "Makes widgets — fast.",
        view: { stage: "HIGH", reason: "r", why: "w", reasons: [{ kind: "SPIKE", text: "t", sources: ["s1", "s9"], deck: false }] },
        factors: [{ key: "POSITION", finding: "f", sources: ["s2", "s7"] }],
        research: { whoElse: [{ name: "R", what: "w", scale: "s", sources: ["s1"] }], howHard: [], rank: [], market: [], record: [] },
        deckVsPublic: [],
        flags: [],
        sources: [
          { id: "s1", kind: "RIVAL", publisher: "Rival", title: "", url: "https://made-up.example/", date: null },
          { id: "s1", kind: "NEWS", publisher: "Dup", title: "Dup", url: "https://dup.example/", date: null },
          { id: "s9", kind: "NEWS", publisher: "Invented", title: "Invented", url: "https://invented.example/", date: null },
        ],
      },
      given,
    ) as {
      schema: number;
      company: string;
      readAt: string;
      thesisLabel: string;
      author: string;
      deckFile: string;
      oneLine: string;
      sources: unknown[];
      view: { reasons: { sources: string[] }[] };
      factors: { sources: string[] }[];
      research: { whoElse: { sources: string[] }[] };
    };
    expect(out.schema).toBe(2);
    expect(out.company).toBe("Acme");
    expect(out.readAt).toBe("2026-12-03");
    expect(out.thesisLabel).toBe("1.2");
    expect(out.author).toBe(AUTO_READ_AUTHOR);
    expect(out.deckFile).toBe("acme.pdf");
    expect(out.sources).toEqual([{ id: "s1", kind: "RIVAL", publisher: "Rival", title: "Rival site", url: "https://rival.example/", date: null }]);
    expect(out.view.reasons[0].sources).toEqual(["s1"]);
    expect(out.factors[0].sources).toEqual([]);
    expect(out.research.whoElse[0].sources).toEqual(["s1"]);
    expect(out.oneLine).toBe("Makes widgets – fast.");
  });

  it("leaves a non-object answer alone for the checks to refuse", () => {
    expect(settleAutoRead("nope", given)).toBe("nope");
  });
});

describe("automatic read: schema for the model", () => {
  it("keeps only structured-output keywords and lists every property as required", () => {
    const s = readJsonSchema() as { required: string[]; properties: Record<string, unknown>; additionalProperties: boolean };
    expect(s.additionalProperties).toBe(false);
    expect(s.required.sort()).toEqual(Object.keys(s.properties).sort());
    const text = JSON.stringify(s);
    for (const k of ["maxLength", "minLength", "maxItems", "minItems", "pattern", "$schema", "\"const\""]) expect(text).not.toContain(k);
    expect(s.properties.schema).toEqual({ type: "number", enum: [2] });
  });
});

describe("the read's model (2026-12-04)", () => {
  it("is Claude Sonnet by default", () => {
    expect(DEFAULT_READ_MODEL).toBe("anthropic/claude-sonnet-5.5");
    expect(readModelFor(undefined)).toMatch(/^anthropic\/claude-sonnet-/);
    expect(readModelFor("")).toBe(DEFAULT_READ_MODEL);
    expect(readModelFor("  ")).toBe(DEFAULT_READ_MODEL);
  });
  it("never falls back to the summary model; OPENROUTER_READ_MODEL only overrides", () => {
    expect(readModelFor("anthropic/claude-opus-5.5")).toBe("anthropic/claude-opus-5.5");
    expect(readModelFor(undefined)).not.toMatch(/gemini/);
  });
  it("sends Sonnet 5 no temperature (its OpenRouter endpoints refuse it)", () => {
    expect(rejectsTemperature(DEFAULT_READ_MODEL)).toBe(true);
    expect(rejectsTemperature("anthropic/claude-opus-5.5")).toBe(true);
    expect(rejectsTemperature("google/gemini-3.5-flash")).toBe(false);
  });
});
describe("auto read label (2026-12-04)", () => {
  it("names an automatic read as unreviewed, the old author included", () => {
    expect(AUTO_READ_AUTHOR).toBe("Auto read (unreviewed)");
    expect(isAutoRead({ author: "Auto read (unreviewed)" })).toBe(true);
    expect(isAutoRead({ author: "the dashboard's AI" })).toBe(true);
    expect(isAutoRead({ author: "Claude, for the PE team" })).toBe(false);
  });
  it("puts the model in the History note", () => {
    expect(autoReadNote("anthropic/claude-sonnet-5.5", "High")).toBe("Auto read (unreviewed), anthropic/claude-sonnet-5.5: AI view High");
  });
});
describe("saved searches (2026-12-04)", () => {
  const facts = { name: "Acme Robotics", sector: "Industrials", subSector: "Robotics" };
  const saved = { at: "2026-12-01T10:00:00Z", facts, sources: [{ id: "s1", url: "https://example.com", title: "t", content: "c" }], failed: [] };
  it("reuses searches under 7 days old for the same facts", () => {
    expect(reusableSearch(saved, facts, new Date("2026-12-04T10:00:00Z"))?.sources).toHaveLength(1);
  });
  it("searches again after 7 days, or when the name or sector changed", () => {
    expect(reusableSearch(saved, facts, new Date("2026-12-08T10:00:01Z"))).toBeNull();
    expect(reusableSearch(saved, { ...facts, sector: "Energy" }, new Date("2026-12-02T10:00:00Z"))).toBeNull();
    expect(reusableSearch({ at: "nope" }, facts, new Date())).toBeNull();
    expect(reusableSearch(null, facts, new Date())).toBeNull();
  });
});