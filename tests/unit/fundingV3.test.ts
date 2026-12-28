import { describe, expect, it } from "vitest";
import type { FundingDealItem } from "@/lib/domain/funding";
import { chequeWriters, cleanReason, fillOrDrop, fillText, findSignals, foldedSectors, lastRoundLine, linkCandidates, mapStrings, ourHistory, PRICE_MAX, previousRound, priceLine, textProblems } from "@/lib/domain/fundingV3";
import type { CardFact, DealCard } from "@/lib/domain/fundingBrief";
import { periodStats } from "@/lib/domain/funding";
import { sectorIcon } from "@/lib/domain/fundingV3View";

// Letters v3, part B (SPEC §15.16.3). Made-up companies and people only.

let n = 0;
const deal = (o: Partial<FundingDealItem> = {}): FundingDealItem => ({
  id: `r${++n}`,
  company: "Brightloop",
  amountUsdM: 12,
  round: "Series A",
  stage: "EARLY",
  kind: "EQUITY",
  sector: "Fintech",
  subSector: "Payments",
  businessModel: null,
  region: "IN",
  indiaPull: null,
  indiaNote: null,
  hq: null,
  origin: "NEWS",
  edited: false,
  suggestion: null,
  what: "Payments for grocers",
  lead: "Acme Capital",
  investors: ["Acme Capital"],
  date: "2026-12-15",
  sources: [{ outlet: "Entrackr", url: "https://x.test/1" }],
  hidden: false,
  ours: null,
  brief: null,
  ...o,
});

describe("placeholders", () => {
  const figs = { "in.total": "$427.4M", "sector:Consumer brands.share": "32%", "deal:D3.amount": "$66.7M", "card:D3.valuation": "post-money $80 million" };
  it("fills known placeholders", () => {
    expect(fillText("India raised {in.total}; consumer brands took {sector:Consumer brands.share}.", figs)).toEqual({ text: "India raised $427.4M; consumer brands took 32%.", missing: [], stray: false });
    expect(fillText("[[Zorvex]] raised {deal:D3.amount} at a {card:D3.valuation}.", figs).text).toBe("[[Zorvex]] raised $66.7M at a post-money $80 million.");
  });
  it("finds unknown placeholders and typed figures", () => {
    expect(fillText("It raised {deal:D9.amount}.", figs).missing).toEqual(["{deal:D9.amount}"]);
    expect(fillText("It raised $66.7M.", figs).stray).toBe(true);
    expect(fillText("Up 34.5% on the year.", figs).stray).toBe(true);
    expect(fillText("Rs 600 crore came in.", figs).stray).toBe(true);
    expect(fillText("A Series E2 in FY26, three rounds in 2026.", figs).stray).toBe(false);
  });
  it("names each bad sentence, and drops it on the final pass", () => {
    const t = "India raised {in.total}. It raised $5M more. Consumer took {sector:Consumer brands.share}.";
    expect(textProblems(t, figs)).toHaveLength(1);
    const r = fillOrDrop(t, figs);
    expect(r.text).toBe("India raised $427.4M. Consumer took 32%.");
    expect(r.dropped).toEqual(["It raised $5M more."]);
  });
  it("fills prose fields only, never ids", () => {
    const out = mapStrings({ headline: "{in.total}", picks: [{ id: "{in.total}", why: "{in.total}" }] }, (s) => fillText(s, figs).text);
    expect(out).toEqual({ headline: "$427.4M", picks: [{ id: "{in.total}", why: "$427.4M" }] });
  });
});

describe("link candidates", () => {
  it("lists the same company, then the same lead, then the same sub-sector, from 6 months before", () => {
    const now = [deal({ company: "Brightloop", lead: "Acme Capital", subSector: "Payments" })];
    const pool = [
      deal({ company: "Kelvo", lead: "Other", subSector: "Payments", date: "2026-11-01", amountUsdM: 50 }),
      deal({ company: "Zorvex", lead: "Acme Capital", subSector: "Lending", date: "2026-10-01" }),
      deal({ company: "Brightloop", round: "Seed", date: "2026-09-10", amountUsdM: 2 }),
      deal({ company: "Old", subSector: "Payments", date: "2026-01-01" }),
      deal({ company: "Unrelated", subSector: "Insurtech", lead: "Nobody", date: "2026-11-01" }),
    ];
    const c = linkCandidates(now, pool, "2026-12-14", (d) => d.company);
    expect(c.map((x) => x.company)).toEqual(["Brightloop", "Zorvex", "Kelvo"]);
    expect(c[0]?.why).toMatch(/same company/);
  });
});

describe("previous round", () => {
  it("takes our tape first, then the card, else none on record", () => {
    const now = deal({ company: "Brightloop", date: "2026-12-15" });
    const earlier = deal({ company: "Brightloop", round: "Seed", amountUsdM: 2, date: "2026-09-10", lead: "Kelp Ventures" });
    expect(previousRound(now, [earlier, now])).toEqual({ text: "Seed, Sep 2026: $2M, led by Kelp Ventures", source: "tape" });
    const f = (value: number, unit: "Rs crore" | "USD million", o: Partial<CardFact> = {}): CardFact => ({ value, unit, estimate: false, loss: false, ...o });
    const withCard = deal({ brief: { money: "new", sources: [], card: { leadIsNew: true, investors: [], instrument: "equity", previousRound: { date: "Apr 2022", round: "Series B", lead: "Kelp", amountF: f(16, "USD million"), valuationF: f(127, "USD million", { estimate: true, source: "Example" }) } } } });
    expect(previousRound(withCard, [withCard])).toEqual({ text: "Series B, Apr 2022: $16M, ~$127M post (Example est.)", source: "articles" });
    // An older card's free text is never pasted; a missing round or date is said.
    const oldText = deal({ brief: { money: "new", sources: [], card: { leadIsNew: null, investors: [], instrument: "equity", previousRound: { amount: "Rs 50 crore, Rs 500 crore" } } } });
    expect(previousRound(oldText, [oldText])).toEqual({ text: "none on record", source: "none" });
    expect(lastRoundLine({ amount: "Rs 30 Cr" })).toBe("Earlier round, date not stated: Rs 30 Cr");
    expect(previousRound(deal(), [])).toEqual({ text: "none on record", source: "none" });
    expect(priceLine(deal())).toBe("Valuation not disclosed");
  });
  it("writes the price line from figures: two facts, at most 70 characters", () => {
    const f = (value: number, o: Partial<CardFact> = {}): CardFact => ({ value, unit: "Rs crore", estimate: false, loss: false, ...o });
    const card = (facts: NonNullable<DealCard["facts"]>) => deal({ brief: { money: "new", sources: [], card: { leadIsNew: null, investors: [], instrument: "equity", facts } } });
    const both = priceLine(card({ revenue: f(180, { period: "FY26", growthPct: 47.2 }), profit: f(21.5, { loss: true, period: "FY26" }), valuation: f(640, { estimate: true, source: "Example Daily" }) }));
    expect(both).toBe("Rev Rs 180 Cr FY26, +47%; val ~Rs 640 Cr (Example Daily est.)");
    expect(priceLine(card({ revenue: f(38.25, { period: "FY26" }), profit: f(4.36, { loss: true, period: "FY26" }) }))).toBe("Rev Rs 38 Cr FY26; Loss Rs 4.4 Cr FY26");
    expect(priceLine(card({ profit: f(4.36, { loss: true }) }))).toBe("Loss Rs 4.4 Cr");
    const long = priceLine(card({ revenue: f(180, { period: "FY26 consolidated operating, audited and restated", growthPct: 47 }), valuation: f(640, { estimate: true, source: "a long-named outlet that estimates" }) }));
    expect(long.length).toBeLessThanOrEqual(PRICE_MAX);
  });
});

describe("our history", () => {
  it("drops people's names from a rejection reason", () => {
    expect(cleanReason("Sir said too early for us", [])).toBe("too early for us");
    expect(cleanReason("Ravindra felt docking is still far ahead", ["Ravindra Kumar"])).toBe("docking is still far ahead");
    expect(cleanReason("Too early, as Meera said", ["Meera Shah"])).toBe("too early");
    expect(cleanReason("Valuation too high", ["Meera Shah"])).toBe("valuation too high");
  });
  it("writes one line per round whose company is ours", () => {
    const d = deal({ company: "Kelvo Robotics" });
    const h = ourHistory([d, deal({ company: "Stranger" })], [{ name: "Kelvo Robotics", status: "REJECTED", stage: "Internal Discussion", dateReceived: "2026-09-01", exitAt: "2026-10-14", rejectReason: "Sir said too early for us" }], []);
    expect(h).toEqual([{ dealId: d.id, status: "REJECTED", line: "We rejected it on 14 Oct 2026 at internal discussion: too early for us" }]);
  });
});

describe("built by code", () => {
  it("finds who wrote cheques, names normalised", () => {
    const a = deal({ company: "A", lead: "360 ONE Asset", investors: ["360 ONE Asset"], amountUsdM: 60 });
    const b = deal({ company: "B", lead: "360 One Asset", investors: [], amountUsdM: 20 });
    const c = deal({ company: "C", lead: "Kelp Ventures", investors: [], amountUsdM: 70 });
    const w = chequeWriters([a, b, c]);
    expect(w[0]).toEqual({ name: "360 ONE Asset", rounds: [a.id, b.id], role: "rounds" });
    expect(w.some((x) => x.name === "Kelp Ventures" && x.role === "led")).toBe(true);
  });
  it("finds the signals", () => {
    const e2 = deal({ company: "E", round: "Series E2", brief: { money: "new", sources: [], card: { leadIsNew: false, investors: [], instrument: "convertible" } } });
    const sec = deal({ company: "S", brief: { money: "mixed", sources: [] } });
    const debt = deal({ company: "F", kind: "DEBT", round: "Debt", amountUsdM: 40, sector: "Fintech" });
    const eq = deal({ company: "G", amountUsdM: 10, sector: "Fintech" });
    const twins = [deal({ company: "T1", amountUsdM: 66.7, sector: "Other" }), deal({ company: "T2", amountUsdM: 66.7, sector: "Other" })];
    const kinds = findSignals([e2, sec, debt, eq, ...twins]).map((s) => s.kind);
    expect(kinds).toEqual(expect.arrayContaining(["extension", "convertible", "secondary", "insider", "debt", "identical"]));
  });
  it("keeps a sector's own section only with 5% of the money and 2 disclosed rounds", () => {
    const rows = [
      deal({ amountUsdM: 100, sector: "Fintech" }),
      deal({ amountUsdM: 40, sector: "Fintech" }),
      deal({ amountUsdM: 30, sector: "Consumer brands" }), // one disclosed round, 17%
      deal({ amountUsdM: null, sector: "Consumer brands" }),
      deal({ amountUsdM: 6, sector: "Healthcare" }),
      deal({ amountUsdM: 2, sector: "Healthcare" }), // two rounds, but 4%
    ];
    expect(foldedSectors(periodStats(rows), rows).sort()).toEqual(["Consumer brands", "Healthcare"]);
  });
  it("draws sector icons by name, a stored Lucide name first, shapes otherwise", () => {
    expect(sectorIcon("Fintech")).toBe("landmark");
    expect(sectorIcon("Fintech", "M3 3h18")).toBe("landmark"); // an old stored SVG path is not a Lucide name
    expect(sectorIcon("Space robots", "rocket")).toBe("rocket");
    expect(sectorIcon("Space robots")).toBe("shapes");
  });
});
