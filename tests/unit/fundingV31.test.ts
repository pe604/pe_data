import { describe, expect, it } from "vitest";
import { periodStats, weekOf, type FundingDealItem } from "@/lib/domain/funding";
import { factKey, fmtAmount, fmtFact, monYear, type CardFact } from "@/lib/domain/fundingBrief";
import { editDistance, nearDuplicates, subsidiaryOf } from "@/lib/domain/fundingChecks";
import { buildFigures } from "@/lib/domain/fundingV3";
import { BANNED_PHRASES, largestRound, writingProblems, type WritingDraft, type WritingRules } from "@/lib/domain/fundingWriting";

// Prompt 19.1: fixes after the first W52 note. Made-up companies and people only.

let n = 0;
const deal = (o: Partial<FundingDealItem> = {}): FundingDealItem => ({
  id: `d${++n}`,
  company: "Brightloop",
  amountUsdM: 10,
  round: "Series A",
  stage: "EARLY",
  kind: "EQUITY",
  sector: "Fintech",
  subSector: null,
  businessModel: null,
  region: "IN",
  indiaPull: null,
  indiaNote: null,
  hq: null,
  origin: "NEWS",
  edited: false,
  suggestion: null,
  what: null,
  lead: null,
  investors: [],
  date: "2026-12-22",
  sources: [],
  hidden: false,
  ours: null,
  ...o,
});
const f = (value: number, o: Partial<CardFact> = {}): CardFact => ({ value, unit: "Rs crore", estimate: false, loss: false, ...o });

describe("card figures are atomic and code formats them", () => {
  it("formats amounts in every unit", () => {
    expect(fmtAmount(f(38.25))).toBe("Rs 38 Cr");
    expect(fmtAmount(f(4.36))).toBe("Rs 4.4 Cr");
    expect(fmtAmount({ value: 40, unit: "Rs lakh" })).toBe("Rs 40 lakh");
    expect(fmtAmount({ value: 250, unit: "Rs lakh" })).toBe("Rs 2.5 Cr");
    expect(fmtAmount({ value: 9.1, unit: "USD million" })).toBe("$9.1M");
    expect(fmtAmount({ value: 1.6, unit: "USD billion" })).toBe("$1.6bn");
  });
  it("inserts only the formatted value, never the article's sentence", () => {
    expect(fmtFact(f(38.25, { period: "FY26", basis: "consolidated operating revenue" }))).toBe("Rs 38 Cr (FY26)");
    expect(fmtFact(f(4.36, { period: "FY26", loss: true }))).toBe("Rs 4.4 Cr (FY26)");
    expect(factKey("profit", f(4.36, { loss: true }))).toBe("loss");
    expect(fmtAmount({ value: 1234, unit: "Rs crore" })).toBe("Rs 1,234 Cr");
    expect(fmtFact(f(640, { estimate: true, source: "Example Daily" }))).toBe("~Rs 640 Cr (Example Daily est.)");
  });
  it("reads a month and year in either form", () => {
    expect(monYear("2026-03")).toBe("Mar 2026");
    expect(monYear("March 2026")).toBe("Mar 2026");
    expect(monYear("March")).toBeUndefined();
  });
});

describe("undisclosed amounts", () => {
  it("are never written as $0", () => {
    const rows = [deal({ amountUsdM: 20, sector: "Fintech" }), deal({ amountUsdM: null, sector: "Healthcare" })];
    const figs = buildFigures({ india: periodStats(rows), indiaDeals: rows, prev: null, trend: [], us: null, usDeals: [], formD: { count: 0, total: 0 }, ids: new Map() });
    expect(figs["sector:Healthcare.amount"]).toBe("an undisclosed amount");
    // Sector figures only: a true zero elsewhere (no Form D filings) is a count, not an undisclosed amount.
    expect(Object.entries(figs).filter(([k]) => k.startsWith("sector:")).some(([, v]) => /^\$0(M)?$/.test(v))).toBe(false);
  });
});

describe("near duplicates", () => {
  it("measures edit distance", () => {
    expect(editDistance("velorant", "velarant")).toBe(1);
    expect(editDistance("brightloop", "brightlop")).toBe(1);
    expect(editDistance("kelpventures", "quillonworks", 2)).toBeGreaterThan(2);
  });
  it("flags two spellings in one week, not other weeks or short names", () => {
    const a = deal({ company: "Velorant", sector: "Consumer brands" });
    const b = deal({ company: "Velarant", sector: "Consumer tech and commerce" });
    const later = deal({ company: "Velorint", date: "2026-12-30" });
    const short = [deal({ company: "Ombo" }), deal({ company: "Ombx" })];
    const pairs = nearDuplicates([a, b, later, ...short], weekOf);
    expect(pairs.map((p) => [p.a.company, p.b.company])).toEqual([["Velorant", "Velarant"]]);
    expect(nearDuplicates([{ ...a, checked: true }, { ...b, checked: true }], weekOf)).toEqual([]);
  });
});

describe("money that went to a subsidiary", () => {
  it("is stored against the unit and held", () => {
    const s = subsidiaryOf("Kelpworks", "Kelpworks Components");
    expect(s?.company).toBe("Kelpworks Components");
    expect(s?.hold).toMatch(/^Subsidiary: .*confirm the company and its sector$/);
    expect(subsidiaryOf("Kelpworks", "Kelpworks")).toBeNull();
    expect(subsidiaryOf("Kelpworks", null)).toBeNull();
  });
});

describe("the writing checks", () => {
  const draft = (o: Partial<WritingDraft> = {}): WritingDraft => ({
    headline: "Brand money moves to proven categories",
    standfirst: "Rounds of $10M or more were {in.big.vsAvg4} the 4-week average.",
    argument: ["This week extends last week's story. [[Quillon]] (cookware), [[Tessaro]] (ice cream) and [[Brightloop]] (payments) raised.", "Second paragraph."],
    sectors: [{ name: "Fintech", headline: "Payments lenders draw growth cheques", text: "" }],
    usLessons: [{ name: "Robots sell by the hour", forIndia: "Look for usage-based pricing in an Indian robotics deck.", text: "" }],
    forUs: [{ label: "Pipeline", text: "Revisit Orbix Fabrication's deck." }],
    watch: [],
    ...o,
  });
  const rules: WritingRules = { shared: false, largest: "Quillon", hasLast: true, names: ["Orbix Fabrication"], noValuation: ["Tessaro"] };
  it("passes a draft that meets them", () => {
    expect(writingProblems(draft(), rules)).toEqual([]);
  });
  it("rejects every banned phrase", () => {
    for (const p of BANNED_PHRASES) expect(writingProblems(draft({ argument: [`This extends last week. ${p}. [[Quillon]], [[Tessaro]] and [[Brightloop]].`] }), rules).join(" ")).toContain(p);
  });
  it("needs the largest round, three companies and a line on last week", () => {
    const p = writingProblems(draft({ argument: ["Brands raised money. [[Tessaro]] led."] }), rules).join(" | ");
    expect(p).toContain("largest India round, [[Quillon]]");
    expect(p).toContain("names 1 companies");
    expect(p).toContain("confirms, extends or breaks");
    expect(largestRound([deal({ company: "Small", amountUsdM: 5 }), deal({ company: "Big", amountUsdM: 61 }), deal({ company: "Hidden", amountUsdM: 90, hidden: true })])).toBe("Big");
  });
  it("needs a named, specific For us, arguing headlines and usable US lessons", () => {
    const p = writingProblems(
      draft({
        forUs: [{ label: "Portfolio marks", text: "Use [[Tessaro]] as a comparable for our consumer holdings." }],
        sectors: [{ name: "Healthcare", headline: "Healthcare was thin", text: "" }],
        usLessons: [{ name: "Robots", forIndia: "Indian founders can point to US pricing.", text: "" }],
      }),
      rules,
    ).join(" | ");
    expect(p).toContain("must name a specific deck, holding or investor");
    expect(p).toContain("calls [[tessaro]] a comparable");
    expect(p).toContain("Sector headline for Healthcare");
    expect(p).toContain("could fit any week");
  });
  it("keeps page 1 on one baseline", () => {
    expect(writingProblems(draft({ standfirst: "The total was {in.vsAvg4} the 4-week average." }), rules).join(" ")).toContain("one baseline");
  });
  it("skips For us and continuity when they do not apply", () => {
    expect(writingProblems(draft({ forUs: [], argument: ["Brands raised. [[Quillon]], [[Tessaro]] and [[Brightloop]]."] }), { ...rules, shared: true, hasLast: false })).toEqual([]);
  });
});

describe("old articles never feed a new round (Prompt 19.1)", () => {
  it("reads a date from meta tags, JSON-LD and the link", async () => {
    const { publishedDate, staleArticle } = await import("@/lib/domain/fundingArticle");
    expect(publishedDate('<meta property="article:published_time" content="2021-10-27T08:00:00Z">', "https://x.example/a")).toBe("2021-10-27");
    expect(publishedDate('<script>{"datePublished": "2026-12-20"}</script>', "https://x.example/a")).toBe("2026-12-20");
    expect(publishedDate("<p>none</p>", "https://x.example/world/india/brand-raises-2021-10-27/")).toBe("2021-10-27");
    expect(publishedDate("<p>none</p>", "https://x.example/a")).toBeNull();
    expect(staleArticle("2021-10-27", "2026-12-22")).toBe(true);
    expect(staleArticle("2026-12-20", "2026-12-22")).toBe(false);
    expect(staleArticle(null, "2026-12-22")).toBe(false);
  });
  it("a stale source never counts as agreement for a card correction", async () => {
    const { cardCorrection } = await import("@/lib/domain/fundingChecks");
    const row = {
      amountUsdM: 60, round: "Undisclosed round", kind: "EQUITY", date: "2026-12-22",
      sources: [
        { outlet: "A", url: "https://a.example/x", title: "Brandco raises Rs 500 crore" },
        { outlet: "B", url: "https://b.example/brandco-raises-250-mln-2021-10-27/", title: "Brandco raises $250 mln" },
      ],
    };
    const out = cardCorrection(row, { amountUsdM: 250, round: null });
    expect(out.amountUsdM).toBeUndefined();
    expect(out.hold).toMatch(/disagree/);
  });
  it("the gap filler drops search results from years before", async () => {
    const { staleUrl } = await import("@/lib/domain/funding");
    expect(staleUrl("https://x.example/2021/10/27/story", "2026-12-22")).toBe(true);
    expect(staleUrl("https://x.example/2026/12/21/story", "2026-12-22")).toBe(false);
    expect(staleUrl("https://x.example/story", "2026-12-22")).toBe(false);
  });
});

describe("a card only changes a round to a real, different stage (Prompt 19.1)", () => {
  it("tidies labels and refuses vague ones", async () => {
    const { roundLabel, roundForm } = await import("@/lib/domain/fundingChecks");
    expect(roundLabel("pre seed")).toBe("Pre-seed");
    expect(roundLabel("seed funding round")).toBe("Seed");
    expect(roundLabel("extended pre-Series A")).toBe("Extended Pre-Series A");
    expect(roundLabel("Series A1")).toBe("Series A1");
    expect(roundLabel("Second round of funding")).toBeNull();
    expect(roundLabel("Equity")).toBeNull();
    expect(roundForm("Pre-seed round")).toBe(roundForm("pre seed"));
  });
  it("leaves the row when the card only rewords its round", async () => {
    const { cardCorrection } = await import("@/lib/domain/fundingChecks");
    const row = { amountUsdM: 1, round: "Pre-seed", kind: "EQUITY", sources: [{ outlet: "A", url: "https://a.example", title: "Brandco raises pre seed round" }] };
    expect(cardCorrection(row, { amountUsdM: null, round: "pre seed round" }).round).toBeUndefined();
    expect(cardCorrection({ ...row, round: "Undisclosed round" }, { amountUsdM: null, round: "Second round of funding" }).round).toBeUndefined();
    expect(cardCorrection({ ...row, round: "Undisclosed round" }, { amountUsdM: null, round: "series b" }).round).toBe("Series B");
  });
});

describe("the last-round line fits two card lines (Prompt 19.1)", () => {
  it("drops to the first lead, then no lead", async () => {
    const { lastRoundLine, LAST_MAX } = await import("@/lib/domain/fundingV3");
    const s = lastRoundLine({ round: "Series D", date: "Oct 2021", amount: "$210M", lead: "Example Growth and Another Long Name Capital" });
    expect(s.length).toBeLessThanOrEqual(LAST_MAX);
    expect(s).toBe("Series D, Oct 2021: $210M, led by Example Growth");
  });
});

describe("logo sites come only from links in the article (Prompt 19.1)", () => {
  it("keeps links whose address matches the company, never news or social sites", async () => {
    const { linkedDomains } = await import("@/lib/domain/fundingArticle");
    const html = '<p><a href="https://www.brandco.in/">Brandco</a> <a href="https://linkedin.com/company/brandco">x</a> <a href="https://otherthing.com/">y</a> <a href="https://inc42.com/brandco">z</a></p>';
    expect(linkedDomains(html, "Brandco")).toEqual(["brandco.in"]);
    expect(linkedDomains(html, "Zz")).toEqual([]);
  });
});
