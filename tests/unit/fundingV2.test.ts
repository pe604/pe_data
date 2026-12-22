import { describe, expect, it } from "vitest";
import { FILED_ROUND, dayFromFullIndex, formDHq, formDKey, formDMatch, formDsOnly, formDSector, formIndexUrl, fullIndexUrl, isNoiseFormD, isUsState, issuerName, parseFormD, parseFormIndex, primaryDocUrl } from "@/lib/domain/formD";
import { fundingNewsUrl, periodStats, rejectReason, sectorInfo, toDealRow, type ExtractedDeal, type FundingDealItem } from "@/lib/domain/funding";
import { echo, echoLine, largestThemes, radarTiles, themeMomentum, type RadarDeal } from "@/lib/domain/fundingRadar";
import {
  checkNewNames,
  cleanIndiaNote,
  cleanTags,
  fundingQuery,
  indiaRank,
  isOtherSub,
  nextFreeToken,
  normSubSector,
  otherSub,
  regionFromQuery,
  resolveSector,
  resolveSub,
  reviewTaxonomy,
  reasonFor,
  SEED_TAXONOMY,
  seedTaxonomy,
  sortRounds,
  subKey,
  subStatus,
  type ReviewDeal,
  type Taxonomy,
} from "@/lib/domain/fundingTaxonomy";

// Made-up companies, filings and figures only.

describe("funding v2: the seed list", () => {
  it("has 14 sectors plus Other, 3 to 5 sub-sectors each, and distinct colour tokens", () => {
    const named = SEED_TAXONOMY.filter((s) => s.name !== "Other");
    expect(named).toHaveLength(14);
    expect(SEED_TAXONOMY.at(-1)?.name).toBe("Other");
    for (const s of named) expect(s.subs.length).toBeGreaterThanOrEqual(3);
    expect(new Set(SEED_TAXONOMY.map((s) => s.slug)).size).toBe(SEED_TAXONOMY.length);
    for (const s of SEED_TAXONOMY.flatMap((x) => x.subs)) expect(normSubSector(s)).toBe(s);
    expect(nextFreeToken(SEED_TAXONOMY.map((s) => s.slug))).toBe("x1");
    expect(nextFreeToken([...SEED_TAXONOMY.map((s) => s.slug), "x1", "x2", "x3", "x4"])).toBeNull();
  });
  it("maps old sector names and keeps their colours", () => {
    const t = seedTaxonomy();
    expect(resolveSector("AI and software", t)).toBe("AI and enterprise software");
    expect(resolveSector("Media and gaming", t)).toBe("Consumer tech and commerce");
    expect(resolveSector("Fintech", t)).toBe("Fintech");
    expect(resolveSector("Made up", t)).toBe("Other");
    expect(sectorInfo("Consumer").slug).toBe("con");
    expect(sectorInfo("Energy and power").slug).toBe("en");
    expect(sectorInfo("Nothing like it").slug).toBe("oth");
  });
});

describe("funding v2: sub-sector names", () => {
  it("normalises names", () => {
    expect(normSubSector("  batteries  &  storage. ")).toBe("Batteries and storage");
    expect(normSubSector("AI Agents And Copilots")).toBe("AI agents and copilots");
    expect(normSubSector("Grid and T&D equipment")).toBe("Grid and T&D equipment");
    expect(normSubSector("Test prep and K-12")).toBe("Test prep and K-12");
    expect(normSubSector("Vertical SaaS and AI apps")).toBe("Vertical SaaS and AI apps");
    expect(normSubSector("one two three four five six")).toBeNull();
    expect(normSubSector("   ")).toBeNull();
    expect(normSubSector("Other in AI and enterprise software")).toBe("Other in AI and enterprise software");
  });
  it("treats singular and plural, & and and, as the same", () => {
    expect(subKey("EV maker")).toBe(subKey("EV makers"));
    expect(subKey("Batteries & storage")).toBe(subKey("battery and storage"));
    expect(subKey("Payments")).toBe(subKey("payment"));
    expect(subKey("Lending")).not.toBe(subKey("Payments"));
  });
  it("names the Other bucket per sector", () => {
    expect(otherSub("Fintech")).toBe("Other in fintech");
    expect(otherSub("AI and enterprise software")).toBe("Other in AI and enterprise software");
    expect(otherSub("Other")).toBe("Other");
    expect(isOtherSub("Other in fintech")).toBe(true);
    expect(isOtherSub("Lending")).toBe(false);
  });
  it("checks names from the model", () => {
    expect(checkNewNames(["Solid state  batteries", "Battery recycling"], ["Batteries and storage"])).toEqual(["Solid state batteries", "Battery recycling"]);
    expect(checkNewNames(["Batteries & storage"], ["Batteries and storage"])).toBeNull();
    expect(checkNewNames(["Other things"], [])).toBeNull();
    expect(checkNewNames(["a b c d e f"], [])).toBeNull();
    expect(checkNewNames(["Same", "same"], [])).toBeNull();
  });
});

describe("funding v2: statuses", () => {
  it("promotes NEW to ACTIVE after 60 days", () => {
    expect(subStatus({ status: "NEW", firstSeen: "2026-10-01" }, "2026-11-30")).toBe("NEW"); // 60 days
    expect(subStatus({ status: "NEW", firstSeen: "2026-10-01" }, "2026-12-01")).toBe("ACTIVE"); // 61 days
    expect(subStatus({ status: "RETIRED", firstSeen: "2020-01-01" }, "2026-12-01")).toBe("RETIRED");
    expect(subStatus({ status: "odd", firstSeen: "2026-01-01" }, "2026-12-01")).toBe("ACTIVE");
  });
  it("follows merges and retirements to the current names", () => {
    const t = seedTaxonomy();
    const lend = t.subs.find((s) => s.name === "Lending");
    const pay = t.subs.find((s) => s.name === "Payments");
    const ins = t.subs.find((s) => s.name === "Insurtech");
    if (!lend || !pay || !ins) throw new Error("seed changed");
    lend.status = "MERGED";
    lend.mergedInto = pay.id;
    ins.status = "RETIRED";
    expect(resolveSub("Fintech", "Lending", t)).toBe("Payments");
    expect(resolveSub("Fintech", "Insurtech", t)).toBe("Other in fintech");
    expect(resolveSub("Fintech", "payment", t)).toBe("Payments");
    expect(resolveSub("Fintech", "Nothing", t)).toBe("Other in fintech");
    expect(resolveSub("Fintech", null, t)).toBeNull();
  });
});

describe("funding v2: tags from the model", () => {
  const t = seedTaxonomy();
  it("refuses values outside the lists", () => {
    expect(cleanTags({ sector: "Fintech", subSector: "payments", businessModel: "Marketplace" }, t, "IN")).toEqual({ sector: "Fintech", subSector: "Payments", businessModel: "Marketplace", hq: null, indiaPull: null, indiaNote: null });
    expect(cleanTags({ sector: "Fintech", subSector: "Neo banks for pets", businessModel: "Rocket" }, t, "IN")).toMatchObject({ subSector: "Other in fintech", businessModel: null });
    expect(cleanTags({ sector: "Space cowboys", subSector: "Lending" }, t, "IN")).toMatchObject({ sector: "Other", subSector: "Other" });
    // A sub-sector from another sector is not accepted.
    expect(cleanTags({ sector: "Fintech", subSector: "EV makers" }, t, "IN").subSector).toBe("Other in fintech");
  });
  it("keeps India pull, note and HQ for US rounds only", () => {
    const raw = { sector: "Energy and power", subSector: "Batteries and storage", hq: "Austin, TX", indiaPull: "HIGH", indiaNote: "Cell lines need local suppliers India already has" };
    expect(cleanTags(raw, t, "US")).toMatchObject({ indiaPull: "HIGH", hq: "Austin, TX", indiaNote: "Cell lines need local suppliers India already has" });
    expect(cleanTags(raw, t, "IN")).toMatchObject({ indiaPull: null, hq: null, indiaNote: null });
    expect(cleanTags({ ...raw, indiaPull: "VERY" }, t, "US").indiaPull).toBeNull();
  });
  it("drops an India note with a figure or over 14 words", () => {
    expect(cleanIndiaNote("Grew 3x in a year")).toBeNull();
    expect(cleanIndiaNote("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen")).toBeNull();
    expect(cleanIndiaNote("Needs US hospital contracts")).toBe("Needs US hospital contracts");
    expect(cleanIndiaNote(null)).toBeNull();
  });
  it("keeps US companies only in the US run", () => {
    const x: ExtractedDeal = { key: "H1", company: "Zentrix", amount: 20, currency: "USD", round: "Series A", kind: "EQUITY", status: "DONE", indian: false, us: true, listed: false, startup: true, investors: ["Fund A"], lead: "Fund A", sector: "Fintech", what: "" };
    expect(rejectReason(x, "Zentrix raises $20M", "US")).toBeNull();
    expect(rejectReason({ ...x, us: false }, "Zentrix raises $20M", "US")).toBe("not_us");
    expect(rejectReason(x, "Zentrix raises $20M", "IN")).toBe("not_indian");
    const row = toDealRow({ ...x, subSector: "Payments", businessModel: "Software (SaaS)", hq: "Denver, CO", indiaPull: "MEDIUM", indiaNote: "Works with Indian banks after changes" }, { url: "https://example.com/z", outlet: "TechCrunch", title: "t", date: "2026-11-20" }, "US");
    expect(row).toMatchObject({ region: "US", subSector: "Payments", hq: "Denver, CO", indiaPull: "MEDIUM", amountUsdM: 20 });
  });
  it("searches Google News in the region's edition", () => {
    expect(fundingNewsUrl("techcrunch.com", "raises", { days: 3 }, "US")).toContain("hl=en-US&gl=US&ceid=US:en");
    expect(fundingNewsUrl("inc42.com", "raises", { days: 3 })).toContain("hl=en-IN&gl=IN&ceid=IN:en");
  });
  it("reads the region from the URL", () => {
    expect(regionFromQuery("?view=funding&region=us")).toBe("US");
    expect(regionFromQuery("?view=funding")).toBe("IN");
    expect(fundingQuery("US")).toBe("?view=funding&region=us");
    expect(fundingQuery("IN")).toBe("?view=funding");
  });
});

describe("funding v2: India relevance sort", () => {
  it("ranks HIGH, MEDIUM, LOW, none, then amount with undisclosed last, then newest", () => {
    expect([indiaRank("HIGH"), indiaRank("MEDIUM"), indiaRank("LOW"), indiaRank(null)]).toEqual([0, 1, 2, 3]);
    const r = (company: string, indiaPull: string | null, amountUsdM: number | null, date = "2026-11-10") => ({ company, indiaPull, amountUsdM, date });
    const rows = [r("A", null, 500), r("B", "LOW", 90), r("C", "HIGH", null), r("D", "HIGH", 5), r("E", "MEDIUM", 40), r("F", "HIGH", 5, "2026-11-20")];
    expect(sortRounds(rows, "india").map((x) => x.company)).toEqual(["F", "D", "C", "E", "B", "A"]);
    expect(sortRounds(rows, "largest").map((x) => x.company)).toEqual(["A", "B", "E", "F", "D", "C"]);
    expect(sortRounds(rows, "newest")[0].company).toBe("F");
  });
});

describe("funding v2: Form D", () => {
  const INDEX = [
    "Description:           Daily Index of EDGAR Dissemination Feed by Form Type",
    "Last Data Received:    December 2, 2026",
    "",
    "Form Type   Company Name                                                  CIK         Date Filed  File Name",
    "---------------------------------------------------------------------------------------------------------------------------------------------",
    "10-K        EXAMPLE HOLDINGS CORP                                         1000001     20261202    edgar/data/1000001/0001000001-26-000001.txt",
    "D           ZENTRIX ROBOTICS, INC.                                        2000002     20261202    edgar/data/2000002/0002000002-26-000007.txt",
    "D/A         OLD AMENDED FUND LP                                           3000003     20261202    edgar/data/3000003/0003000003-26-000002.txt",
    "D           MAPLE  GROWTH FUND II, L.P.                                   4000004     20261202    edgar/data/4000004/0004000004-26-000003.txt",
  ].join("\n");
  it("reads the daily form index and keeps new D filings only", () => {
    const rows = parseFormIndex(INDEX);
    expect(rows).toHaveLength(4);
    expect(rows[1]).toEqual({ form: "D", company: "ZENTRIX ROBOTICS, INC.", cik: "2000002", date: "2026-12-02", accession: "0002000002-26-000007" });
    expect(formDsOnly(rows).map((r) => r.accession)).toEqual(["0002000002-26-000007", "0004000004-26-000003"]);
    expect(formIndexUrl("2026-12-02")).toBe("https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261202.idx");
    expect(primaryDocUrl("2000002", "0002000002-26-000007")).toBe("https://www.sec.gov/Archives/edgar/data/2000002/000200000226000007/primary_doc.xml");
  });

  it("reads the quarter's full index (dates written 2026-12-07) and picks a day out of it", () => {
    const full = [
      "Form Type   Company Name                                                  CIK         Date Filed  File Name",
      "D           ZENTRIX ROBOTICS, INC.                                        2000002     2026-12-07  edgar/data/2000002/0002000002-26-000009.txt",
      "D           MAPLE  GROWTH FUND II, L.P.                                   4000004     2026-12-09  edgar/data/4000004/0004000004-26-000011.txt",
    ].join("\n");
    const rows = parseFormIndex(full);
    expect(rows.map((r) => [r.date, r.accession])).toEqual([["2026-12-07", "0002000002-26-000009"], ["2026-12-09", "0004000004-26-000011"]]);
    expect(dayFromFullIndex(rows, "2026-12-07")).toHaveLength(1);
    expect(dayFromFullIndex(rows, "2026-12-08")).toBe("none"); // a later day is listed: nothing filed
    expect(dayFromFullIndex(rows, "2026-12-10")).toBe("waiting"); // not listed yet
    expect(fullIndexUrl("2026-12-07")).toBe("https://www.sec.gov/Archives/edgar/full-index/2026/QTR4/form.idx");
    expect(fullIndexUrl("2027-01-04")).toBe("https://www.sec.gov/Archives/edgar/full-index/2027/QTR1/form.idx");
  });

  const XML = `<?xml version="1.0"?>
<edgarSubmission>
  <primaryIssuer>
    <cik>0002000002</cik>
    <entityName>ZENTRIX ROBOTICS, INC.</entityName>
    <issuerAddress><street1>1 Made Up Way</street1><city>AUSTIN</city><stateOrCountry>TX</stateOrCountry><zipCode>78701</zipCode></issuerAddress>
    <entityType>Corporation</entityType>
  </primaryIssuer>
  <offeringData>
    <industryGroup><industryGroupType>Other Technology</industryGroupType></industryGroup>
    <typeOfFiling><newOrAmendment><isAmendment>false</isAmendment></newOrAmendment><dateOfFirstSale><value>2026-11-25</value></dateOfFirstSale></typeOfFiling>
    <typesOfSecuritiesOffered><isEquityType>true</isEquityType></typesOfSecuritiesOffered>
    <offeringSalesAmounts><totalOfferingAmount>15000000</totalOfferingAmount><totalAmountSold>12500000</totalAmountSold><totalRemaining>2500000</totalRemaining></offeringSalesAmounts>
  </offeringData>
</edgarSubmission>`;
  it("parses a filing", () => {
    const f = parseFormD(XML);
    expect(f).toEqual({ name: "ZENTRIX ROBOTICS, INC.", city: "AUSTIN", state: "TX", industryGroup: "Other Technology", isAmendment: false, pooledFund: false, equity: true, debt: false, totalOffering: 15_000_000, totalSold: 12_500_000, firstSale: "2026-11-25" });
    expect(f && isNoiseFormD(f)).toBe(false);
    expect(issuerName("ZENTRIX ROBOTICS, INC.")).toBe("Zentrix Robotics");
    expect(issuerName("Brightloop Health LLC")).toBe("Brightloop Health");
    expect(f && formDHq(f)).toBe("Austin, TX");
    expect(parseFormD(XML.replace("<totalOfferingAmount>15000000", "<totalOfferingAmount>Indefinite"))?.totalOffering).toBeNull();
    expect(parseFormD(XML.replace("ZENTRIX ROBOTICS, INC.", "A &amp; B Labs"))?.name).toBe("A & B Labs");
    expect(parseFormD("<edgarSubmission></edgarSubmission>")).toBeNull();
    expect(FILED_ROUND).toBe("Filed, not announced");
  });
  it("maps industry groups to sectors", () => {
    expect(formDSector("Biotechnology")).toBe("Healthcare and life sciences");
    expect(formDSector("Pharmaceuticals")).toBe("Healthcare and life sciences");
    expect(formDSector("Manufacturing")).toBe("Manufacturing and industrials");
    expect(formDSector("Retailing")).toBe("Consumer brands");
    expect(formDSector("Restaurants")).toBe("Consumer brands");
    expect(formDSector("Other Technology")).toBe("AI and enterprise software");
    expect(formDSector("Computers")).toBe("AI and enterprise software");
    expect(formDSector("Energy Conservation")).toBe("Energy and power");
    expect(formDSector("Environmental Services")).toBe("Energy and power");
    expect(formDSector("Electric Utilities")).toBe("Energy and power");
    expect(formDSector("Agriculture")).toBe("Agri and food systems");
    expect(formDSector("Business Services")).toBe("Other");
    expect(formDSector(null)).toBe("Other");
  });
  it("drops pooled funds, real estate, banks and insurers, and small filings", () => {
    const ok = { industryGroup: "Biotechnology", pooledFund: false, totalSold: 5_000_000 };
    expect(isNoiseFormD(ok)).toBe(false);
    expect(isNoiseFormD({ ...ok, pooledFund: true })).toBe(true);
    expect(isNoiseFormD({ ...ok, industryGroup: "Pooled Investment Fund" })).toBe(true);
    expect(isNoiseFormD({ ...ok, industryGroup: "REITS and Finance" })).toBe(true);
    expect(isNoiseFormD({ ...ok, industryGroup: "Residential" })).toBe(true);
    expect(isNoiseFormD({ ...ok, industryGroup: "Commercial Banking" })).toBe(true);
    expect(isNoiseFormD({ ...ok, industryGroup: "Insurance" })).toBe(true);
    expect(isNoiseFormD({ ...ok, totalSold: 999_999 })).toBe(true);
    expect(isNoiseFormD({ ...ok, totalSold: 1_000_000 })).toBe(false);
    expect(isNoiseFormD({ ...ok, totalSold: null })).toBe(true);
    expect(isUsState("TX")).toBe(true);
    expect(isUsState("K3")).toBe(false);
  });
  it("matches a filing to a news round within 45 days", () => {
    const key = formDKey("ZENTRIX ROBOTICS, INC.");
    expect(formDMatch({ key, date: "2026-12-02" }, { key: "zentrixrobotics", date: "2026-10-18" })).toBe(true); // 45 days
    expect(formDMatch({ key, date: "2026-12-02" }, { key: "zentrixrobotics", date: "2026-10-17" })).toBe(false); // 46 days
    // Short name: matched on whole words when both names are given (SPEC §15.16.3), never on a key prefix alone.
    expect(formDMatch({ key, date: "2026-12-02", company: "Zentrix Robotics" }, { key: "zentrix", date: "2026-12-20", company: "Zentrix" })).toBe(true);
    expect(formDMatch({ key, date: "2026-12-02" }, { key: "zentrix", date: "2026-12-20" })).toBe(false);
    expect(formDMatch({ key, date: "2026-12-02" }, { key: "brightloop", date: "2026-12-02" })).toBe(false);
  });
});

const rd = (p: Partial<RadarDeal>): RadarDeal => ({ sector: "Energy and power", subSector: "Batteries and storage", amountUsdM: 10, lead: null, date: "2026-11-10", kind: "EQUITY", hidden: false, origin: "NEWS", ...p });
const many = (n: number, p: Partial<RadarDeal> = {}) => Array.from({ length: n }, (_, i) => rd({ lead: `Lead ${i}`, ...p }));

describe("funding v2: theme momentum", () => {
  it("heats up at 1.5 times the trailing average with at least 3 rounds", () => {
    const hist = [many(2), many(2), many(2)]; // average 2
    expect(themeMomentum(many(3), hist, {}, "2026-11-30")[0]).toMatchObject({ signal: "HEATING", rounds: 3, avgRounds: 2, roundsChange: 50 });
    // 2 rounds is never heating, even against nothing.
    expect(themeMomentum(many(2), [[], [], []], {}, "2026-11-30")[0].signal).toBe("STEADY");
    // Just under 1.5x.
    expect(themeMomentum(many(4), [many(3), many(3), many(3)], {}, "2026-11-30")[0].signal).toBe("STEADY");
    expect(themeMomentum(many(3), [[], [], []], {}, "2026-11-30")[0]).toMatchObject({ signal: "HEATING", roundsChange: null });
  });
  it("cools at half the trailing average, only with 3 or more trailing rounds", () => {
    expect(themeMomentum(many(1), [many(2), many(2), many(2)], {}, "2026-11-30")[0].signal).toBe("COOLING");
    // Trailing 2 rounds in all: too few to call cooling.
    expect(themeMomentum([], [many(1), many(1), []], {}, "2026-11-30")[0].signal).toBe("STEADY");
    expect(themeMomentum([], [many(1), many(1), many(1)], {}, "2026-11-30")[0]).toMatchObject({ signal: "COOLING", rounds: 0 });
  });
  it("marks sub-sectors first seen within 60 days as new", () => {
    const key = { "Energy and power|Batteries and storage": "2026-10-01" };
    expect(themeMomentum(many(1), [[], [], []], key, "2026-11-30")[0].signal).toBe("NEW"); // 60 days
    expect(themeMomentum(many(1), [[], [], []], key, "2026-12-01")[0].signal).toBe("STEADY"); // 61 days
  });
  it("calls nothing heating or cooling before 3 periods of history", () => {
    expect(themeMomentum(many(5), [many(1)], {}, "2026-11-30")[0].signal).toBe("STEADY");
  });
  it("leaves out Form D rows, hidden rounds and other kinds; finds new leads", () => {
    const now = [...many(3, { lead: "Fund A" }), rd({ lead: "Fund New" }), rd({ origin: "FORM_D" }), rd({ hidden: true }), rd({ kind: "DEBT" })];
    const [row] = themeMomentum(now, [[rd({ lead: "Fund A Capital" })], [], []], {}, "2026-11-30");
    expect(row.rounds).toBe(4);
    expect(row.newLeads).toEqual(["Fund New"]);
  });
  it("orders radar tiles heating, new, cooling, and leaves Other out", () => {
    const rows = themeMomentum(
      [...many(4, { subSector: "Solar and renewables" }), rd({ subSector: "Grid and T&D equipment" }), ...many(5, { subSector: "Other in energy and power" })],
      [many(3, { subSector: "Batteries and storage" }), many(3, { subSector: "Batteries and storage" }), many(3, { subSector: "Batteries and storage" })],
      { "Energy and power|Grid and T&D equipment": "2026-11-01" },
      "2026-11-30",
    );
    expect(radarTiles(rows).map((r) => [r.subSector, r.signal])).toEqual([
      ["Solar and renewables", "HEATING"],
      ["Grid and T&D equipment", "NEW"],
      ["Batteries and storage", "COOLING"],
    ]);
    expect(largestThemes(rows).every((r) => !isOtherSub(r.subSector))).toBe(true);
  });
});

describe("funding v2: echo", () => {
  it("counts the other region's rounds in 6 months", () => {
    const us = [rd({}), rd({}), rd({ subSector: "batteries & storage" }), rd({ origin: "FORM_D" }), rd({ hidden: true }), rd({ subSector: "Solar and renewables" })];
    expect(echo("Batteries and storage", us, "IN")).toBe("In the US: 3 rounds");
    expect(echo("Batteries and storage", [], "US")).toBe("In India: none in 6 months");
    expect(echoLine(1, "US")).toBe("In India: 1 round");
    expect(echoLine(4, "US")).toBe("In India: 4 rounds");
    expect(echoLine(12, "IN")).toBe("In the US: 12 rounds");
  });
});

describe("funding v2: sector figures by name", () => {
  it("groups by whatever sectors the rounds carry, with sub-sectors", () => {
    const d = (p: Partial<FundingDealItem>): FundingDealItem => ({
      id: p.company ?? "x", company: "Acme", amountUsdM: 10, round: "Series A", stage: "EARLY", kind: "EQUITY", sector: "Fintech", subSector: "Payments", businessModel: null, region: "IN", indiaPull: null, indiaNote: null, hq: null, origin: "NEWS", edited: false, suggestion: null, what: null, lead: null, investors: [], date: "2026-11-05", sources: [], hidden: false, ours: null, ...p,
    });
    const s = periodStats([d({ company: "A" }), d({ company: "B", subSector: "Lending", amountUsdM: 30 }), d({ company: "C", subSector: "Other in fintech" }), d({ company: "D", sector: "New thing", subSector: null })], [{ name: "New thing", slug: "x1", icon: "" }]);
    expect(s.sectors.map((x) => [x.name, x.slug, x.count])).toEqual([
      ["Fintech", "fin", 3],
      ["New thing", "x1", 1],
    ]);
    expect(s.sectors[0].subs.map((x) => x.name)).toEqual(["Lending", "Payments", "Other in fintech"]);
    expect(s.sectors[1].subs[0].name).toBe("Not tagged yet");
  });
});

describe("funding v2: monthly review", () => {
  const today = "2026-12-01";
  // Seeded long ago, so nothing is too young to change.
  const base = (): Taxonomy => seedTaxonomy("2026-01-01");
  const deals = (sector: string, sub: string, n: number, date = "2026-11-15"): ReviewDeal[] => Array.from({ length: n }, (_, i) => ({ id: `${sub}-${date}-${i}`, sector, subSector: sub, date, edited: false }));
  // Every Fintech sub-sector busy enough that only the rule under test fires.
  const busyFintech = () => ["Lending", "Payments", "Wealth and broking", "Insurtech", "Crypto and digital assets"].flatMap((s) => deals("Fintech", s, 3));
  const quietElsewhere = (t: Taxonomy) => t.sectors.filter((s) => s.name !== "Fintech" && s.name !== "Other").flatMap((s) => t.subs.filter((x) => x.sectorId === s.id && !isOtherSub(x.name)).flatMap((x) => deals(s.name, x.name, 3)));

  it("splits a crowded sub-sector", () => {
    const t = base();
    const c = reviewTaxonomy(t, [...quietElsewhere(t), ...busyFintech(), ...deals("Fintech", "Payments", 12)], today);
    expect(c.filter((x) => x.kind === "SPLIT")).toEqual([{ kind: "SPLIT", sector: "Fintech", sub: "Payments", rounds: 15, share: 55.6 }]);
    expect(reasonFor(c.find((x) => x.kind === "SPLIT") ?? c[0])).toBe("Payments had 15 rounds in 3 months, 55.6% of Fintech.");
  });
  it("adds from Other only with 5 rounds in 60 days", () => {
    const t = base();
    const four = reviewTaxonomy(t, [...quietElsewhere(t), ...busyFintech(), ...deals("Fintech", "Other in fintech", 4)], today);
    expect(four.some((x) => x.kind === "ADD")).toBe(false);
    const five = reviewTaxonomy(t, [...quietElsewhere(t), ...busyFintech(), ...deals("Fintech", "Other in fintech", 5)], today);
    expect(five.filter((x) => x.kind === "ADD")).toEqual([{ kind: "ADD", sector: "Fintech", rounds: 5 }]);
  });
  it("retires a sub-sector with no rounds in 6 months and merges two quiet ones", () => {
    const t = base();
    const fin = [...deals("Fintech", "Lending", 3), ...deals("Fintech", "Payments", 3), ...deals("Fintech", "Wealth and broking", 1), ...deals("Fintech", "Insurtech", 2)];
    const c = reviewTaxonomy(t, [...quietElsewhere(t), ...fin], today);
    expect(c.filter((x) => x.kind === "RETIRE")).toEqual([{ kind: "RETIRE", sector: "Fintech", sub: "Crypto and digital assets" }]);
    expect(c.filter((x) => x.kind === "MERGE")).toEqual([{ kind: "MERGE", sector: "Fintech", from: "Wealth and broking", into: "Insurtech", counts: [1, 2] }]);
  });
  it("never touches locked or young sub-sectors, nor goes under 3", () => {
    const t = base();
    for (const s of t.subs) if (s.name === "Crypto and digital assets") s.locked = true;
    for (const s of t.subs) if (s.name === "Wealth and broking") s.firstSeen = "2026-11-01";
    const fin = [...deals("Fintech", "Lending", 3), ...deals("Fintech", "Payments", 3), ...deals("Fintech", "Wealth and broking", 1), ...deals("Fintech", "Insurtech", 1)];
    const c = reviewTaxonomy(t, [...quietElsewhere(t), ...fin], today).filter((x) => x.kind !== "SECTOR_PROPOSAL" && x.sector === "Fintech");
    expect(c).toEqual([]);
    // Education has exactly 3: no retirement even when one is empty.
    const edu = reviewTaxonomy(t, deals("Education and skilling", "Vocational skilling", 3), today).filter((x) => x.sector === "Education and skilling" && x.kind === "RETIRE");
    expect(edu).toEqual([]);
  });
  it("makes at most 5 changes a month", () => {
    const t = base();
    expect(reviewTaxonomy(t, [], today).filter((x) => x.kind !== "SECTOR_PROPOSAL").length).toBeLessThanOrEqual(5);
  });
  it("proposes, never applies, sector changes", () => {
    const t = base();
    const months = ["2026-09-10", "2026-10-10", "2026-11-10"];
    const big = months.flatMap((m) => [...deals("Fintech", "Payments", 5, m), ...deals("Consumer brands", "Beauty and personal care", 12, m), ...deals("Education and skilling", "Vocational skilling", 3, m)]);
    const props = reviewTaxonomy(t, big, today).filter((x) => x.kind === "SECTOR_PROPOSAL");
    // Consumer brands 60% for 3 months: over 30%. Fintech 25%: not.
    expect(props).toContainEqual({ kind: "SECTOR_PROPOSAL", type: "SPLIT", sector: "Consumer brands", shares: [60, 60, 60] });
    expect(props.find((p) => p.kind === "SECTOR_PROPOSAL" && p.type === "SPLIT" && p.sector === "Fintech")).toBeUndefined();
  });
});
