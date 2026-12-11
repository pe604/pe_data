import { describe, expect, it } from "vitest";
import { buildMarkdown } from "@/lib/summary/markdown";
import {
  allowedScales,
  cleanFinancials,
  deckNumbers,
  isMetricLabel,
  isPartYear,
  pagesWithFigures,
  parseFigure,
  pickColumns,
  unverifiedFigures,
} from "@/lib/summary/verify";

describe("own financials only", () => {
  it("accepts metric labels and rejects company names", () => {
    for (const l of ["Revenue", "Operating EBITDA", "EBITDA %", "PAT", "Gross margin %", "Revenue incl. GMV", "Order book"]) {
      expect(isMetricLabel(l), l).toBe(true);
    }
    for (const l of ["Bharat Dynamics Ltd", "Munitions India Ltd", "Premier Explosives Ltd", "Solar Industries", "Skyroot", ""]) {
      expect(isMetricLabel(l), l).toBe(false);
    }
  });

  it("drops a peer-comparison table entirely", () => {
    const peers = {
      financials: {
        unit: "₹ Cr",
        columns: ["FY23", "FY24"],
        rows: [
          { label: "Bharat Dynamics Ltd", values: ["2,469", "2,350"] },
          { label: "Premier Explosives Ltd", values: ["205", "300"] },
        ],
        growth: null,
      },
    };
    expect(cleanFinancials(peers).financials).toBeNull();
  });

  it("keeps metric rows and removes stray company rows", () => {
    const mixed = {
      financials: {
        unit: "₹ Cr",
        columns: ["FY25"],
        rows: [
          { label: "Revenue", values: ["1,538"] },
          { label: "Solar Industries Ltd", values: ["7,540"] },
        ],
        growth: null,
      },
    };
    expect(cleanFinancials(mixed).financials?.rows?.map((r) => r.label)).toEqual(["Revenue"]);
  });

  it("trims long tables to 8 columns (earliest actual, latest actuals, nearest projections) instead of failing", () => {
    const cols = ["FY23", "FY24", "FY25", "FY26E", "FY27E", "FY28E", "FY29E", "FY30E", "FY31E"];
    expect(pickColumns(cols).map((i) => cols[i])).toEqual(["FY23", "FY24", "FY25", "FY26E", "FY27E", "FY28E", "FY29E", "FY30E"]);
    const mostlyActual = ["FY16", "FY17", "FY18", "FY19", "FY20", "FY21", "FY22", "FY23", "FY24", "FY25", "FY26P"];
    // The earliest actual year stays; middle actual years go first.
    expect(pickColumns(mostlyActual).map((i) => mostlyActual[i])).toEqual(["FY16", "FY20", "FY21", "FY22", "FY23", "FY24", "FY25", "FY26P"]);
    expect(pickColumns(["FY24", "FY25"])).toEqual([0, 1]);
    const j = {
      financials: {
        unit: "₹ Cr",
        columns: cols,
        rows: [{ label: "Revenue", values: ["15", "30", "61", "107", "193", "394", "634", "941", "1,345"] }],
        growth: null,
      },
    };
    const out = cleanFinancials(j).financials;
    expect(out?.columns).toHaveLength(8);
    expect(out?.rows?.[0].values).toEqual(["15", "30", "61", "107", "193", "394", "634", "941"]);
  });

  it("finds the pages the figures come from", () => {
    const text = "[Page 1]\nMarket size $500B\n\n[Page 11]\nBharat Dynamics 2,500 3,300 2,350\n\n[Page 20]\nContracts worth 30 cr";
    const j = { financials: { unit: "₹ Cr", columns: ["FY26", "FY25"], rows: [{ label: "Revenue", values: ["2,500", "3,300"] }], growth: null } };
    const pages = pagesWithFigures(j, text);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("[Page 11]");
  });
});

const filler = " ".repeat(10) + "Market overview and strategy. ".repeat(12);
const crDeck =
  "EBITDA Positive Achieved in FY 2025-26. Amount in INR Cr. 1,407 1,538 2,080 3,032 4,228 5,880 " +
  "-198.2 -150.3 +3.3 +59.8 +135.5 +246.6 Operating EBITDA% -9.0% 0.2% 2.0% 10 lakh+ unique visitors" + filler;

const fin = (rows: { label: string; values: (string | null)[] }[]) => ({
  financials: { unit: "₹ Cr", columns: ["FY24", "FY25", "FY26"], rows, growth: null },
});

describe("figure parsing", () => {
  it("reads numbers with separators, brackets and percent signs", () => {
    expect(deckNumbers("Rev 2,080 cr; EBITDA (150.3); 1,00,000")).toEqual([2080, 150.3, 100000]);
    expect(parseFigure("(198.2)")).toBe(198.2);
    expect(parseFigure("12.8%")).toBe(12.8);
    expect(parseFigure("₹ 2,080")).toBe(2080);
    expect(parseFigure(null)).toBeNull();
    expect(parseFigure("–")).toBeNull();
  });

  it("allows rescaling only for rupee units the deck states", () => {
    expect(allowedScales(crDeck)).toEqual([1]); // "10 lakh+ visitors" is not a rupee unit
    expect(allowedScales("Figures in INR Mn")).toContain(0.1);
    expect(allowedScales("₹ in Lakhs")).toContain(0.01);
  });
});

describe("unverifiedFigures", () => {
  it("flags revenue that was divided by 10 when the deck is already in Cr", () => {
    const j = fin([{ label: "Revenue", values: ["140.7", "153.8", "208.0"] }]);
    expect(unverifiedFigures(j, crDeck)).toEqual(["FY24 Revenue 140.7", "FY25 Revenue 153.8", "FY26 Revenue 208.0"]);
  });

  it("accepts figures copied from the deck, including losses and printed margins", () => {
    const j = fin([
      { label: "Revenue", values: ["1,407", "1,538", "2,080"] },
      { label: "EBITDA", values: ["(198.2)", "(150.3)", "3.3"] },
      { label: "EBITDA %", values: [null, "(9.0%)", "0.2%"] },
    ]);
    expect(unverifiedFigures(j, crDeck)).toEqual([]);
  });

  it("accepts margins computed from two rows in the same column", () => {
    const j = fin([
      { label: "Revenue", values: ["1,407", "1,538", "2,080"] },
      { label: "EBITDA", values: ["(198.2)", "(150.3)", "3.3"] },
      { label: "EBITDA %", values: ["(14.1%)", null, null] },
    ]);
    expect(unverifiedFigures(j, crDeck)).toEqual([]);
  });

  it("accepts Mn → Cr conversion when the deck is in INR Mn", () => {
    const deck = "Financials (INR Mn): revenue 236 and 1,450" + filler;
    const j = fin([{ label: "Revenue", values: ["23.6", "145.0", null] }]);
    expect(unverifiedFigures(j, deck)).toEqual([]);
  });

  it("lists unmatched figures under the financials table", () => {
    const md = buildMarkdown(fin([{ label: "Revenue", values: ["1,407", "1,538", "208.0"] }]), ["FY26 Revenue 208.0"]);
    expect(md).toContain("| Revenue | 1,407 | 1,538 | 208.0 |");
    expect(md).toContain("Check against the deck (not found in its text): FY26 Revenue 208.0");
    expect(buildMarkdown(fin([{ label: "Revenue", values: ["1,407", null, null] }]))).not.toContain("Check against");
  });

  it("skips checking when the deck has almost no text (scanned PDF)", () => {
    expect(unverifiedFigures(fin([{ label: "Revenue", values: ["1"] }]), "Page 1")).toBeNull();
  });
});

describe("part-year columns and wider tables (SPEC §9.2, 2026-12-11)", () => {
  it("recognises part-year actual labels, not projections", () => {
    for (const l of ["H1 FY27", "H2 FY26", "9M FY26", "6M FY27", "Q1 FY27", "Q3 FY'26", " h1 fy27 "]) expect(isPartYear(l), l).toBe(true);
    for (const l of ["FY27", "FY27E", "H1 FY27E", "Q1 FY27P", "FY27 H1", "1H27", "H1", "CY26"]) expect(isPartYear(l), l).toBe(false);
  });

  it("keeps the earliest actual year and the part-year column when trimming", () => {
    const cols = ["FY21", "FY22", "FY23", "FY24", "FY25", "FY26", "H1 FY27", "FY27E", "FY28E", "FY29E", "FY30E"];
    expect(pickColumns(cols).map((i) => cols[i])).toEqual(["FY21", "FY24", "FY25", "FY26", "H1 FY27", "FY27E", "FY28E", "FY29E"]);
    const fits = ["FY21", "FY22", "FY23", "FY24", "FY25", "FY26", "H1 FY27", "FY27E"];
    expect(pickColumns(fits).map((i) => fits[i])).toEqual(fits);
  });

  it("keeps at most one part-year column, the latest", () => {
    const cols = ["FY25", "FY26", "Q1 FY27", "H1 FY27", "FY27E"];
    expect(pickColumns(cols).map((i) => cols[i])).toEqual(["FY25", "FY26", "H1 FY27", "FY27E"]);
  });

  it("keeps 4 metric rows, a margin row included, and drops a fifth", () => {
    const cols = ["FY24", "FY25", "H1 FY26", "FY26E"];
    const out = cleanFinancials({
      financials: {
        unit: "₹ Cr",
        columns: cols,
        rows: [
          { label: "Revenue", values: ["10", "12", "7", "16"] },
          { label: "EBITDA", values: ["1", "2", "1", "3"] },
          { label: "PAT", values: ["0.5", "1", "0.4", "2"] },
          { label: "Gross margin %", values: ["30%", "25%", null, null] },
          { label: "EBITDA %", values: ["10%", "16.7%", null, "18.8%"] },
        ],
        growth: null,
      },
    }).financials;
    expect(out?.columns).toEqual(cols);
    expect(out?.rows?.map((r) => r.label)).toEqual(["Revenue", "EBITDA", "PAT", "Gross margin %"]);
  });

  it("checks part-year figures against the deck text like any other", () => {
    const deck = "Revenue (₹ Cr) FY24 64.2 FY25 71.5 H1 FY26 38.9 FY26E 90.0. Gross margin 27.4% fell to 11.2%." + filler;
    const j = {
      financials: {
        unit: "₹ Cr",
        columns: ["FY24", "FY25", "H1 FY26", "FY26E"],
        rows: [
          { label: "Revenue", values: ["64.2", "71.5", "38.9", "90.0"] },
          { label: "Gross margin %", values: [null, "27.4%", "11.2%", null] },
        ],
        growth: null,
      },
    };
    expect(unverifiedFigures(j, deck)).toEqual([]);
    const wrong = { financials: { ...j.financials, rows: [{ label: "Revenue", values: ["64.2", "71.5", "3.89", "90.0"] }] } };
    expect(unverifiedFigures(wrong, deck)).toEqual(["H1 FY26 Revenue 3.89"]);
  });
});
