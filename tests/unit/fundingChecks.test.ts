import { describe, expect, it } from "vitest";
import { majority, mergeDeal, sameCompany, sameRound, unnamedCompany, fundingKey, type DealRowData } from "@/lib/domain/funding";
import { amountInText, cardCorrection, holdReason, identicalAmounts, isBank, roundCeiling, snippetText, textAmounts, titleNames } from "@/lib/domain/fundingChecks";
import { asCard, checkCard, cleanDomain, type CardAnswer } from "@/lib/domain/fundingBrief";

// Letters v3, part A (SPEC §15.16.3). Made-up companies only.

const row = (o: Partial<DealRowData> = {}): DealRowData => ({
  company: "Brightloop",
  key: "brightloop",
  amountUsdM: 12,
  round: "Series A",
  stage: "EARLY",
  kind: "EQUITY",
  sector: "Fintech",
  what: null,
  lead: "Acme Capital",
  investors: ["Acme Capital"],
  date: "2026-12-10",
  sources: [{ outlet: "Entrackr", url: "https://x.test/1", title: "Brightloop raises $12M in Series A", snippet: "Brightloop raised $12 million led by Acme Capital", amountUsdM: 12, round: "Series A" }],
  ...o,
});

describe("amounts written in a text", () => {
  it("reads every unit", () => {
    expect(textAmounts("raises $1.2bn")).toEqual([1200]);
    expect(textAmounts("raises $1,200M")).toEqual([1200]);
    expect(textAmounts("US$ 12 million round")).toEqual([12]);
    expect(textAmounts("bags $500,000 seed")).toEqual([0.5]);
    expect(textAmounts("raises Rs 90 crore")).toEqual([10]);
    expect(textAmounts("₹45 lakh angel round")).toEqual([0.05]);
    expect(textAmounts("INR 1,800 Cr growth round")).toEqual([200]);
    expect(textAmounts("€10 million")).toEqual([11]);
    expect(textAmounts("Rs 600-crore round")).toEqual([66.67]);
  });
  it("finds the row's amount within 2%", () => {
    expect(amountInText(66.7, ["Zorvex raises Rs 600 crore"])).toBe(true);
    expect(amountInText(12, ["Zorvex raises $12.2 million"])).toBe(true);
    expect(amountInText(12, ["Zorvex raises funding", "valued at $120 million"])).toBe(false);
  });
});

describe("holds", () => {
  it("holds a size that does not fit its round, unless two sources agree", () => {
    expect(roundCeiling("Seed")).toBe(30);
    expect(roundCeiling("Series A")).toBe(120);
    expect(roundCeiling("Series B")).toBe(250);
    expect(roundCeiling("Series E")).toBe(1000);
    const big = row({ amountUsdM: 10_000, round: "Series A", sources: [{ outlet: "A", url: "u", title: "Orbix raises $10bn Series A", snippet: "Orbix raised $10 billion", amountUsdM: 10_000 }] });
    expect(holdReason({ ...big, region: "US" })).toMatch(/^Size does not fit the round/);
    const two = { ...big, sources: [...big.sources, { outlet: "B", url: "v", title: "Orbix lands $10bn", snippet: "$10 billion", amountUsdM: 10_000 }] };
    expect(holdReason({ ...two, round: "Series F", region: "US" })).toBeNull(); // above $1bn: two agreeing sources release it
    expect(holdReason({ ...big, round: "Series F", region: "US" })).toMatch(/Size does not fit/); // one source: held
    expect(holdReason({ ...two, region: "US" })).toBeNull();
    expect(holdReason({ ...row({ amountUsdM: 31, round: "Seed", sources: [{ outlet: "A", url: "u", title: "X raises $31M seed", snippet: "$31 million" }] }), region: "IN" })).toMatch(/Size/);
    expect(holdReason({ ...row({ amountUsdM: 130, round: "Series A" }), region: "IN" })).toMatch(/Size/);
    expect(holdReason({ ...row({ amountUsdM: 260, round: "Series B" }), region: "IN" })).toMatch(/Size/);
  });
  it("holds an amount written nowhere (rows with snippets only)", () => {
    expect(holdReason({ ...row({ amountUsdM: 15 }), region: "IN" })).toMatch(/^Amount not found/);
    expect(holdReason({ ...row(), region: "IN" })).toBeNull();
    const old = row({ amountUsdM: 15, sources: [{ outlet: "A", url: "u", title: "Brightloop raises funding" }] });
    expect(holdReason({ ...old, region: "IN" })).toBeNull(); // read before snippets: not judged
  });
  it("holds unnamed companies, bank acquirers and the wrong region", () => {
    expect(holdReason({ ...row({ company: "SpaceX-inspired heat pump startup" }), region: "US" })).toMatch(/^Unnamed/);
    expect(holdReason({ ...row({ kind: "ACQUISITION", lead: "Bank of Brightwater" }), region: "IN" })).toMatch(/^Unlikely acquisition/);
    expect(isBank("Morgan Stanley Infrastructure Partners")).toBe(false);
    expect(holdReason({ ...row(), region: "US" }, { wrongRegion: true })).toMatch(/^Wrong region/);
  });
  it("flags identical amounts across two companies", () => {
    expect(identicalAmounts([{ company: "Zorvex", amountUsdM: 66.7 }, { company: "Brightloop", amountUsdM: 66.7 }, { company: "Kelvo", amountUsdM: 5 }])).toEqual([{ amount: 66.7, companies: ["Zorvex", "Brightloop"] }]);
    expect(identicalAmounts([{ company: "Zorvex", amountUsdM: 66.7 }, { company: "Zorvex Pvt Ltd", amountUsdM: 66.7 }])).toEqual([]);
    expect(identicalAmounts([{ company: "Zorvex", amountUsdM: 10 }, { company: "Brightloop", amountUsdM: 10 }])).toEqual([]); // a round size
  });
});

describe("unnamed companies", () => {
  it("catches descriptions whatever their case", () => {
    expect(unnamedCompany("SpaceX-inspired heat pump startup")).toBe(true);
    expect(unnamedCompany("Former SpaceX welder")).toBe(true);
    expect(unnamedCompany("Unspecified")).toBe(true);
    expect(unnamedCompany("Indian Consumer-Focused Firm")).toBe(true);
    expect(unnamedCompany("heat pump startup")).toBe(true);
  });
  it("keeps real names", () => {
    expect(unnamedCompany("Bombay Shaving Company")).toBe(false);
    expect(unnamedCompany("Zorvex")).toBe(false);
    expect(unnamedCompany("Brightloop Technologies")).toBe(false);
  });
});

describe("same company, on whole words", () => {
  it("matches keys exactly or whole-word names", () => {
    expect(sameCompany("tessolve", "tessolve")).toBe(true);
    expect(sameCompany(fundingKey("Tessolve"), fundingKey("Tessolve Semiconductor"), "Tessolve", "Tessolve Semiconductor")).toBe(true);
  });
  it("no longer merges on a key prefix", () => {
    expect(sameCompany("spacex", "spacexinspiredheatpumpstartup")).toBe(false);
    expect(sameCompany("spacex", fundingKey("SpaceX-inspired heat pump startup"), "SpaceX", "SpaceX-inspired heat pump startup")).toBe(false);
    expect(sameCompany("zorvex", "zorvexia", "Zorvex", "Zorvexia")).toBe(false);
  });
  it("keeps two rounds of one company apart when the amounts differ by more than 10%", () => {
    const a = { key: "brightloop", company: "Brightloop", kind: "EQUITY", date: "2026-12-01", amountUsdM: 12, sector: "Fintech" };
    expect(sameRound(a, { ...a, date: "2026-12-20", amountUsdM: 30 })).toBe(false);
    expect(sameRound(a, { ...a, date: "2026-12-20", amountUsdM: 12.5 })).toBe(true);
    expect(sameRound(a, { ...a, date: "2026-12-20", amountUsdM: null })).toBe(true);
  });
});

describe("the amount most sources agree on", () => {
  it("votes, with the stored value counting once", () => {
    const same = (x: number, y: number) => Math.abs(x - y) < 0.1;
    expect(majority([12, 12, 15], 15, same)).toBe(12);
    expect(majority([15], 12, same)).toBe(12); // one new source never overrides
    expect(majority([15, 12], 12, same)).toBe(12); // a tie keeps the stored value
    expect(majority([15], null, same)).toBe(15);
  });
  it("mergeDeal takes the majority amount and round", () => {
    const cur = row({ amountUsdM: 15, round: "Series B", sources: [{ outlet: "A", url: "a", amountUsdM: 15, round: "Series B" }] });
    const one = row({ sources: [{ outlet: "B", url: "b", amountUsdM: 12, round: "Series A" }] });
    expect(mergeDeal({ ...cur, edited: false }, one).amountUsdM).toBeUndefined();
    const withB = { ...cur, sources: [...cur.sources, { outlet: "B", url: "b", amountUsdM: 12, round: "Series A" }] };
    const m = mergeDeal({ ...withB, edited: false }, row({ sources: [{ outlet: "C", url: "c", amountUsdM: 12, round: "Series A" }] }));
    expect(m.amountUsdM).toBe(12);
    expect(m.round).toBe("Series A");
    expect(mergeDeal({ ...withB, edited: true }, row({ sources: [{ outlet: "C", url: "c", amountUsdM: 12 }] })).amountUsdM).toBeUndefined();
  });
});

const fact = (value: number, unit: "Rs crore" | "USD million", o: Partial<{ period: string; basis: string; source: string; estimate: boolean; loss: boolean; growthPct: number }> = {}) => ({ value, unit, period: o.period ?? null, basis: o.basis ?? null, source: o.source ?? null, estimate: o.estimate ?? false, loss: o.loss ?? false, growthPct: o.growthPct ?? null });
describe("the deal card", () => {
  const answer: CardAnswer = {
    amount: "$12 million",
    round: "Series A",
    valuation: fact(80, "USD million", { basis: "post-money" }),
    revenue: fact(40, "Rs crore", { period: "FY26", basis: "revenue", growthPct: 59 }), // growth not in the text: dropped
    profit: fact(99, "Rs crore"), // not in the text: dropped
    secondary: null,
    leadIsNew: true,
    useOfFunds: "hiring and new cities",
    earlier: null,
    investors: ["Acme Capital", "Acme Capital", "Kelp Ventures"],
    lead: "Acme Capital",
    what: "Payments software for small grocers across India and the Gulf region today",
    website: "https://www.brightloop.in/about",
    quote: null,
    previousRound: { date: "March 2024", round: "Seed", amount: fact(2, "USD million"), lead: null, valuation: null },
    recipient: null,
    instrument: "equity",
    money: "new",
  };
  const text = "Brightloop raised $12 million in a Series A at a post-money $80 million. FY26 revenue Rs 40 crore. It raised $2 million in March 2024.";
  it("keeps only lines whose numbers are in the articles, and trims what", () => {
    const { brief, dropped } = checkCard(answer, text, []);
    expect(brief.card.profit).toBeUndefined();
    expect(dropped).toBe(1);
    expect(brief.card.what?.split(" ").length).toBe(12);
    expect(brief.card.website).toBe("brightloop.in");
    expect(brief.card.investors).toEqual(["Acme Capital", "Kelp Ventures"]);
    expect(brief.card.previousRound).toMatchObject({ date: "Mar 2024", round: "Seed", amount: "$2.0M".replace(".0", "") });
    expect(brief.card.facts?.revenue).toEqual({ value: 40, unit: "Rs crore", period: "FY26", basis: "revenue", estimate: false, loss: false });
    expect(brief.valuation).toMatch(/80/);
    expect(asCard(brief)?.leadIsNew).toBe(true);
    expect(cleanDomain("not a domain")).toBeNull();
  });
  it("corrects the row when a source agrees, holds it when none does", () => {
    const r = { amountUsdM: 10, round: "Series A", kind: "EQUITY", sources: [{ outlet: "A", url: "a", title: "Brightloop raises $10M", snippet: "Brightloop raised $12 million" }] };
    expect(cardCorrection(r, { amountUsdM: 12, round: null })).toMatchObject({ amountUsdM: 12 });
    expect(cardCorrection({ ...r, sources: [{ outlet: "A", url: "a", title: "Brightloop raises $10M" }] }, { amountUsdM: 12, round: null }).hold).toMatch(/^Card and row disagree/);
    expect(cardCorrection({ ...r, round: "Undisclosed round" }, { amountUsdM: null, round: "Series A" }).round).toBe("Series A");
    expect(cardCorrection(r, { amountUsdM: 10, round: "Series B" }).hold).toMatch(/Series B/);
  });
  it("checks a page title before a domain is kept", () => {
    expect(titleNames("Brightloop | Payments for grocers", "Brightloop")).toBe(true);
    expect(titleNames("Hotel Bright Loop, Miami", "Kelp Robotics")).toBe(false);
  });
  it("strips a snippet", () => {
    expect(snippetText('<a href="x">Brightloop raises $12M</a>&nbsp;<font>Entrackr</font>')).toBe("Brightloop raises $12M Entrackr");
  });
});
