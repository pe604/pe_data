import { describe, expect, it } from "vitest";
import {
  allowedFigures,
  cleanRound,
  duplicateRounds,
  dollarFigures,
  fillPatch,
  gapsOf,
  looksLikeRound,
  namesCompany,
  outletFromUrl,
  unnamedCompany,
  fundingKey,
  lastFullWeek,
  linkPieces,
  mergeDeal,
  money,
  parseBenchmark,
  percentFigures,
  periodStats,
  rejectReason,
  sameRound,
  stageFor,
  toDealRow,
  toUsdM,
  uncheckedFigures,
  weekLabel,
  weekOf,
  weekRange,
  type ExtractedDeal,
  type FundingDealItem,
  type StoredRound,
} from "@/lib/domain/funding";

// Made-up companies and figures only.
const deal = (p: Partial<FundingDealItem>): FundingDealItem => ({
  id: p.company ?? "x",
  company: "Acme",
  amountUsdM: 10,
  round: "Series A",
  stage: "EARLY",
  kind: "EQUITY",
  sector: "AI and software",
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
  date: "2026-10-05",
  sources: [{ outlet: "Inc42", url: "https://example.com/a" }],
  hidden: false,
  ours: null,
  ...p,
});

const ex = (p: Partial<ExtractedDeal>): ExtractedDeal => ({
  key: "H1",
  company: "Acme",
  amount: 100,
  currency: "INR_CR",
  round: "Series A",
  kind: "EQUITY",
  status: "DONE",
  indian: true,
  listed: false,
  startup: true,
  investors: ["Fund One", "Fund Two"],
  lead: "Fund One",
  sector: "Fintech",
  what: "lending app",
  ...p,
});

describe("funding: amounts and stages", () => {
  it("converts crore at 90 to the dollar and keeps dollars", () => {
    expect(toUsdM(90, "INR_CR")).toBe(10);
    expect(toUsdM(12.5, "USD")).toBe(12.5);
    expect(toUsdM(null, "USD")).toBeNull();
    expect(toUsdM(5, "NONE")).toBeNull();
  });
  it("maps rounds to stages", () => {
    expect(stageFor("Seed")).toBe("SEED");
    expect(stageFor("Pre-Series A")).toBe("EARLY");
    expect(stageFor("Series A")).toBe("EARLY");
    expect(stageFor("Series B")).toBe("GROWTH");
    expect(stageFor("Series D")).toBe("LATE");
    expect(stageFor("Pre-IPO")).toBe("LATE");
    expect(stageFor("Undisclosed round")).toBe("OTHER");
    expect(cleanRound("Unspecified")).toBe("Undisclosed round");
  });
  it("formats money", () => {
    expect(money(66)).toBe("$66M");
    expect(money(5.55)).toBe("$5.6M");
    expect(money(1160)).toBe("$1.16bn");
    expect(money(277.8)).toBe("$278M");
    expect(money(null)).toBe("Undisclosed");
  });
});

describe("funding: weeks", () => {
  it("numbers ISO weeks and gives Monday to Monday", () => {
    expect(weekOf("2026-11-02")).toBe("2026-W45");
    expect(weekOf("2026-11-01")).toBe("2026-W44");
    expect(weekRange("2026-W44")).toEqual(["2026-10-26", "2026-11-02"]);
    expect(weekOf("2027-01-01")).toBe("2026-W53");
    expect(lastFullWeek("2026-11-02")).toBe("2026-W44");
    expect(lastFullWeek("2026-11-08")).toBe("2026-W44");
    expect(weekLabel("2026-W44")).toBe("26 Oct – 1 Nov");
  });
});

describe("funding: reading the news", () => {
  it("drops talks, listed companies, foreign companies and roundups", () => {
    expect(rejectReason(ex({}), "Acme raises Rs 100 Cr in Series A")).toBeNull();
    expect(rejectReason(ex({ status: "TALKS" }), "Acme in talks to raise")).toBe("not_done");
    expect(rejectReason(ex({}), "Acme in talks to raise $20M")).toBe("not_a_round");
    expect(rejectReason(ex({ listed: true }), "Acme QIP")).toBe("listed");
    expect(rejectReason(ex({ indian: false }), "US firm raises")).toBe("not_indian");
    expect(rejectReason(ex({}), "Indian startups raised $300M this week")).toBe("roundup");
    expect(rejectReason(ex({ kind: "ACQUISITION" }), "Fund acquires stake in Acme in block deal")).toBeNull();
    expect(rejectReason(ex({ company: "Pine Labs" }), "Pine Labs raises $100M")).toBe("listed");
    expect(rejectReason(ex({ startup: false }), "Big Corp JV gets Rs 600 Cr")).toBe("not_startup");
    expect(rejectReason(ex({ amount: 1000, currency: "USD", investors: [], lead: null }), "Acme gets $1 Bn")).toBe("implausible");
    expect(rejectReason(ex({ amount: 1000, currency: "USD" }), "Acme raises $1 Bn led by Fund One")).toBeNull();
    expect(rejectReason(ex({}), "Acme bags order for 40 aircraft")).toBe("not_a_round");
  });
  it("builds a row and merges a second report of the same round", () => {
    const a = toDealRow(ex({}), { url: "https://example.com/1", outlet: "The Economic Times", title: "t1", date: "2026-10-04" });
    expect(a).toMatchObject({ amountUsdM: 11.1, stage: "EARLY", sector: "Fintech", lead: "Fund One", key: "acme" });
    expect(a.sources[0].outlet).toBe("ET");
    const b = toDealRow(ex({ company: "Acme Technologies", amount: null, currency: "NONE", round: "Unspecified", investors: ["Fund Three"] }), { url: "https://example.com/2", outlet: "Inc42", title: "t2", date: "2026-10-02" });
    expect(sameRound(a, b)).toBe(true);
    const m = mergeDeal({ ...a, edited: false }, b);
    expect(m.sources).toHaveLength(2);
    expect(m.date).toBe("2026-10-02");
    expect(m.investors).toEqual(["Fund One", "Fund Two", "Fund Three"]);
    expect(m.amountUsdM).toBeUndefined(); // keeps the disclosed amount
    expect(mergeDeal({ ...a, edited: true }, b)).toEqual({ sources: m.sources });
    expect(sameRound(a, { ...b, date: "2026-12-20" })).toBe(false);
    expect(fundingKey("Zeta.ai")).toBe(fundingKey("Zeta AI"));
    // Outlets naming one company two ways: same amount, sector and kind within 10 days, names linked.
    const c = { ...a, company: "MyAcme", key: "myacme" };
    expect(sameRound(a, c)).toBe(true);
    expect(sameRound(a, { ...c, sector: "Consumer" })).toBe(false);
    expect(sameRound(a, { ...c, amountUsdM: 3 })).toBe(false);
    // The same amount alone is not enough: common round sizes would merge different companies.
    expect(sameRound(a, { ...a, company: "Other Name", key: "othername" })).toBe(false);
  });
  it("finds one round stored twice, however it came back", () => {
    const base = toDealRow(ex({ company: "Zorbex", amount: 85, currency: "USD", round: "Series E" }), { url: "https://example.com/z1", outlet: "Entrackr", title: "Zorbex raises $85 Mn", date: "2026-09-23" });
    // A later story about the same round, two months on: same company, kind and amount.
    const later = { ...base, date: "2026-11-19", sources: [{ outlet: "ET", url: "https://example.com/z2", title: "Fund Nine invests in Zorbex" }] };
    expect(sameRound(base, later)).toBe(true);
    expect(sameRound(base, { ...later, date: "2027-04-01" })).toBe(false); // past 180 days
    expect(sameRound(base, { ...later, amountUsdM: 40 })).toBe(false); // a new round
    // One round filed as equity and as debt: folded, and the named equity round wins over debt.
    const debt = { ...base, kind: "DEBT" as const, round: "Debt", stage: "OTHER" as const, date: "2026-09-24" };
    expect(sameRound(base, debt)).toBe(true);
    expect(mergeDeal({ ...debt, edited: false }, base)).toMatchObject({ kind: "EQUITY", round: "Series E" });
    expect(mergeDeal({ ...base, edited: false }, debt).kind).toBeUndefined();
    // Debt wins over an equity round with no name ("raises Rs 125 Cr" read as equity, "in debt" by another outlet).
    const vague = { ...base, round: "Undisclosed round", stage: "OTHER" as const };
    expect(mergeDeal({ ...vague, edited: false }, debt)).toMatchObject({ kind: "DEBT", round: "Debt" });
    expect(sameRound(base, { ...debt, date: "2026-11-01" })).toBe(false); // weeks apart: two deals
    expect(sameRound(base, { ...debt, amountUsdM: 10 })).toBe(false);
    // A parent's name in a headline about one company: same round.
    const parent = { ...base, company: "Movo Labs", key: fundingKey("Movo Labs"), amountUsdM: 3, date: "2026-10-01", sources: [{ outlet: "Inc42", url: "https://example.com/m1", title: "Zorbex Parent Movo Labs Raises Rs 27 Cr" }] };
    expect(sameRound({ ...base, amountUsdM: 3 }, parent)).toBe(true);
    // A roundup naming both is not.
    const roundup = { ...parent, sources: [{ outlet: "VCCircle", url: "https://example.com/r", title: "Zorbex, Movo Labs raise early-stage funding" }] };
    expect(sameRound({ ...base, amountUsdM: 3 }, roundup)).toBe(false);
  });
  it("folds rows already stored twice", () => {
    const row = (id: string, o: Partial<StoredRound>): StoredRound => ({
      ...toDealRow(ex({ company: "Zorbex", amount: 85, currency: "USD", round: "Series E" }), { url: `https://example.com/${id}`, outlet: "Entrackr", title: `t ${id}`, date: "2026-09-23" }),
      id, edited: false, hidden: false, origin: "NEWS", createdAt: `2026-09-23T0${id.length}:00:00Z`, ...o,
    });
    const a = row("a", {});
    const b = row("bb", { date: "2026-11-19" });
    const other = row("ccc", { company: "Quillo", key: "quillo", amountUsdM: 85 });
    const out = duplicateRounds([b, other, a]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ keep: { id: "a" }, drop: { id: "bb" } });
    expect(out[0]?.patch.sources).toHaveLength(2);
    // The team's edit stays: an edited row is kept, and two edited rows are left alone.
    expect(duplicateRounds([row("a", {}), row("bb", { date: "2026-11-19", edited: true })])[0]).toMatchObject({ keep: { id: "bb" }, drop: { id: "a" } });
    expect(duplicateRounds([row("a", { edited: true }), row("bb", { date: "2026-11-19", edited: true })])).toHaveLength(0);
    // A row the team left out goes before a visible one; Form D rows are never folded.
    expect(duplicateRounds([row("a", { hidden: true }), row("bb", { date: "2026-11-19" })])[0]).toMatchObject({ keep: { id: "bb" } });
    expect(duplicateRounds([row("a", { origin: "FORM_D" }), row("bb", {})])).toHaveLength(0);
    // Three reports of one round fold into one.
    expect(duplicateRounds([row("a", {}), row("bb", { date: "2026-10-01" }), row("ccc", { date: "2026-11-19" })])).toHaveLength(2);
  });
  it("reads a monthly report headline", () => {
    expect(parseBenchmark("Indian startup funding nosedives 47.5% to $678 Mn in October", "2026-10")).toEqual({ totalUsdM: 678, changePct: -47.5 });
    expect(parseBenchmark("Startup funding jumps 12% to $1.2 Bn in September", "2026-09")).toEqual({ totalUsdM: 1200, changePct: 12 });
    expect(parseBenchmark("Startup funding nosedives to $678 Mn in October", "2026-11")).toBeNull();
  });
});

describe("funding: US headline filter", () => {
  it("keeps headlines that could report a round", () => {
    for (const t of [
      "Acme Robotics raises $40M Series B",
      "Widgetco lands $12 million to scale its platform",
      "Seed round for a Denver soil-sensor startup",
      "Fooly secures funding led by Example Ventures",
      "Bar Labs closes $8M",
      "Exampleco valued at $2B after new investment",
    ])
      expect(looksLikeRound(t)).toBe(true);
  });
  it("drops headlines with no word of a round", () => {
    for (const t of ["The 10 best gadgets of the year", "Exampleco names a new chief executive", "Why AI agents need better memory"])
      expect(looksLikeRound(t)).toBe(false);
  });
});

describe("funding: figures", () => {
  const deals = [
    deal({ company: "A", amountUsdM: 50, stage: "GROWTH", lead: "Fund One" }),
    deal({ company: "B", amountUsdM: 30, lead: "Fund One Capital" }),
    deal({ company: "C", amountUsdM: 4, sector: "Consumer", stage: "SEED", lead: "Fund Two" }),
    deal({ company: "D", amountUsdM: null, sector: "Consumer" }),
    deal({ company: "E", amountUsdM: 200, kind: "DEBT", sector: "Energy transition" }),
    deal({ company: "F", amountUsdM: 900, hidden: true }),
  ];
  it("counts visible equity only", () => {
    const s = periodStats(deals);
    expect(s).toMatchObject({ total: 84, count: 4, disclosed: 3, median: 30, under5: 1 });
    expect(s.largest?.company).toBe("A");
    expect(s.sectors.map((x) => [x.name, x.amount, x.count])).toEqual([
      ["AI and software", 80, 2],
      ["Consumer", 4, 2],
    ]);
    expect(s.growth.amount).toBe(50);
    expect(s.investors[0]).toMatchObject({ amount: 80, count: 2 }); // "Fund One" and "Fund One Capital" are one investor
  });
  it("finds figures the data doesn't support", () => {
    expect(dollarFigures("raised $66M, then $1.16bn and $2.5 million")).toEqual([66, 1160, 2.5]);
    expect(percentFigures("down 47.5% and 12 per cent")).toEqual([47.5, 12]);
    const allowed = allowedFigures(deals, periodStats(deals), 100, null);
    expect(uncheckedFigures(["[[A]] raised $50M, [[B]] $30M, together $80M, about $84M in all, under $5M, debt of $200M"], allowed)).toEqual([]);
    expect(uncheckedFigures(["[[A]] raised $57M and the market fell 16%"], allowed)).toEqual(["$57M"]);
    expect(uncheckedFigures(["equity fell 16% on last month"], allowed)).toEqual([]); // 84 vs 100
  });
  it("splits [[Company]] links", () => {
    expect(linkPieces("[[A]] led, [[Zed]] too.", (n) => (n === "A" ? "https://example.com/a" : null))).toEqual([
      { t: "A", href: "https://example.com/a" },
      { t: " led, ", href: null },
      { t: "Zed", href: null },
      { t: " too.", href: null },
    ]);
  });
});

describe("filling gaps from a web search (SPEC §15.16)", () => {
  // Made-up round and pages.
  const base = { company: "Zorvex Global", amountUsdM: null, round: "Undisclosed round", lead: "Quillstone Fund", what: null, investors: ["Quillstone Fund"], sources: [{ outlet: "VCCircle", url: "https://www.vccircle.com/a", title: "Quillstone Fund invests in Zorvex Global" }] };
  const page = (url: string, content: string, title = "Zorvex Global raises funding") => ({ url, title, content });
  const results = [
    page("https://www.thehindu.com/b", "Zorvex Global, a precision parts maker, will receive Rs 300 crore from Quillstone Fund in a Series B round."),
    page("https://www.dealstreetasia.com/c", "Quillstone Fund invests $32m in Zorvex Global."),
    page("https://example.com/other", "An unrelated company raised money.", "Other news"),
  ];
  const ans = { company: "", companyQuote: "", what: "precision parts maker for aerospace and defence buyers today", amount: 300, currency: "INR_CR" as const, amountQuote: "Rs 300 crore", round: "Series B", lead: "Quillstone Fund" };

  it("lists the gaps", () => {
    expect(gapsOf(base)).toEqual(["amount", "round", "what"]);
    expect(gapsOf({ ...base, company: "Indian consumer-focused firm" })[0]).toBe("company");
    expect(gapsOf({ ...base, amountUsdM: 3, round: "Seed", what: "x" })).toEqual([]);
  });
  it("fills what the results back, and adds the sources that name the company", () => {
    const { patch, filled } = fillPatch(base, ans, results);
    expect(filled.sort()).toEqual(["amount", "round", "what"]);
    expect(patch.amountUsdM).toBe(33.3);
    expect(patch.round).toBe("Series B");
    expect(patch.stage).toBe("GROWTH");
    expect(patch.what).toBe("precision parts maker for aerospace and defence buyers");
    expect(patch.sources?.map((s) => s.outlet)).toEqual(["VCCircle", "The Hindu", "DealStreetAsia"]);
  });
  it("adds one link per outlet and writes rounds in sentence case", () => {
    const more = [...results, page("https://www.vccircle.com/z", "Quillstone Fund invests Rs 300 crore in Zorvex Global, a growth equity round.")];
    const { patch } = fillPatch({ ...base }, { ...ans, round: "growth equity" }, more);
    expect(patch.sources?.filter((s) => s.outlet === "VCCircle")).toHaveLength(1);
    expect(patch.round).toBe("Growth equity");
  });
  it("keeps no amount the results don't state word for word, in the stated currency", () => {
    expect(fillPatch(base, { ...ans, amountQuote: "Rs 350 crore", amount: 350 }, results).patch.amountUsdM).toBeUndefined();
    expect(fillPatch(base, { ...ans, amount: 310 }, results).patch.amountUsdM).toBeUndefined(); // number not in the quote
    expect(fillPatch(base, { ...ans, currency: "USD" }, results).patch.amountUsdM).toBeUndefined(); // quote is in crore
  });
  it("keeps no amount from a page that doesn't name the round's investors (an earlier round)", () => {
    const old = [page("https://x.com/old", "Zorvex Global raised Rs 300 crore from Brightwater Capital in 2023.")];
    expect(fillPatch(base, ans, old).patch.amountUsdM).toBeUndefined();
  });
  it("never overwrites a value the round already has", () => {
    const { patch, filled } = fillPatch({ ...base, amountUsdM: 30, round: "Series A", what: "parts" }, ans, results);
    expect(filled).toEqual([]);
    expect(patch).toEqual({});
  });
  it("needs a lead or round the results name", () => {
    const noLead = { ...base, lead: null, investors: [] };
    expect(fillPatch(noLead, { ...ans, lead: "Made Up Partners" }, results).patch.lead).toBeUndefined();
    expect(fillPatch(noLead, ans, results).patch.lead).toBe("Quillstone Fund");
    expect(fillPatch(base, { ...ans, round: "Series C" }, results).patch.round).toBeUndefined();
  });
  it("tells a described company from a named one", () => {
    expect(unnamedCompany("Indian consumer-focused firm")).toBe(true);
    expect(unnamedCompany("a Bengaluru-based fintech startup")).toBe(true);
    expect(unnamedCompany("Zorvex Global")).toBe(false);
    expect(unnamedCompany("Acme Platform")).toBe(false);
    expect(unnamedCompany("Hical Technologies")).toBe(false);
  });
  it("names a described company only when a result names it with an investor, and replaces the description", () => {
    const described = { ...base, company: "Indian consumer-focused firm", what: "consumer-focused firm", amountUsdM: 145, round: "Series C" };
    const pages = [page("https://www.vccircle.com/k", "Quillstone Fund invested about $145 million in Zorvex Learning Pvt Ltd, VCCircle has reported.", "Quillstone Fund injects $145 mn into Indian consumer-focused firm")];
    const named = { ...ans, company: "Zorvex Learning Pvt Ltd", companyQuote: "invested about $145 million in Zorvex Learning Pvt Ltd", what: "preschool and school chain" };
    const { patch, filled } = fillPatch(described, named, pages);
    expect(filled).toContain("company");
    expect(patch.company).toBe("Zorvex Learning");
    expect(patch.key).toBe(fundingKey("Zorvex Learning"));
    expect(patch.what).toBe("preschool and school chain");
    // Not in any result, or not with the investor: kept as it was
    expect(fillPatch(described, { ...named, companyQuote: "Zorvex Learning raised money" }, pages).patch.company).toBeUndefined();
    const noInvestor = [page("https://x.com/a", "Someone invested about $145 million in Zorvex Learning Pvt Ltd.")];
    expect(fillPatch(described, named, noInvestor).patch.company).toBeUndefined();
  });
  it("names companies by their distinctive name, as whole words", () => {
    expect(namesCompany("TASE GLOBAL secures funding", "TASE Global")).toBe(true);
    expect(namesCompany("Refroid raises Rs 50 crore", "Refroid Technologies Pvt. Ltd.")).toBe(true);
    expect(namesCompany("database startup raises", "Tase Global")).toBe(false);
  });
  it("names outlets from their web address", () => {
    expect(outletFromUrl("https://www.thehindubusinessline.com/x")).toBe("BusinessLine");
    expect(outletFromUrl("https://www.thehindu.com/x")).toBe("The Hindu");
    expect(outletFromUrl("https://economictimes.indiatimes.com/x")).toBe("ET");
    expect(outletFromUrl("https://www.sparkcapital.in/x.pdf")).toBe("Sparkcapital");
    expect(outletFromUrl("not a url")).toBe("Web");
  });
});