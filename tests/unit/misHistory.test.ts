import { describe, expect, it } from "vitest";
import {
  comparePeriods,
  fmtLineValue,
  isPeriodKey,
  lineKey,
  matchLine,
  moneyToCr,
  headerToPeriod,
  monthsVsTotals,
  notInText,
  parsePastedTable,
  readingsDiffer,
  parseFigure,
  periodFy,
  periodLabel,
  periodMonths,
  periodType,
} from "@/lib/domain/misHistory";

describe("periods (SPEC §15.11)", () => {
  it("recognises the five kinds of period key", () => {
    expect(["2026-07", "FY27-Q2", "FY27-H1", "FY27", "YTD-2026-09"].map(periodType)).toEqual(["month", "quarter", "half", "year", "ytd"]);
    expect(isPeriodKey("Q2FY27")).toBe(false);
    expect(isPeriodKey("2026-13")).toBe(false);
  });

  it("labels them", () => {
    expect(["2026-07", "FY27-Q2", "FY27-H1", "FY27", "YTD-2026-09"].map(periodLabel)).toEqual(["Jul 2026", "Q2 FY27", "H1 FY27", "FY27", "Apr–Sep 26 (6 months, YTD)"]);
    expect(["YTD-2026-08", "YTD-2026-04", "YTD-2027-02", "YTD-2027-03"].map(periodLabel)).toEqual(["Apr–Aug 26 (5 months, YTD)", "Apr 26 (1 month, YTD)", "Apr 26–Feb 27 (11 months, YTD)", "Apr 26–Mar 27 (12 months, YTD)"]);
  });

  it("knows the months each covers (Indian financial year)", () => {
    expect(periodMonths("FY27-Q2")).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(periodMonths("FY27-Q4")).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(periodMonths("FY27-H2")).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(periodMonths("FY27")).toHaveLength(12);
    expect(periodMonths("FY27")[0]).toBe("2026-04");
    expect(periodMonths("YTD-2026-09")).toEqual(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"]);
    expect(periodMonths("YTD-2027-02")).toHaveLength(11);
    expect(periodFy("2027-02")).toBe("FY27");
  });

  it("sorts by end month, shortest first", () => {
    const ps = ["FY27", "YTD-2026-09", "FY27-H1", "FY27-Q2", "2026-09", "2026-08", "FY27-Q1"];
    expect([...ps].sort(comparePeriods)).toEqual(["FY27-Q1", "2026-08", "2026-09", "FY27-Q2", "FY27-H1", "YTD-2026-09", "FY27"]);
  });
});

describe("figures and units", () => {
  it("parses printed figures", () => {
    expect(parseFigure("(12,127,594)")).toBe(-12127594);
    expect(parseFigure("-0.10")).toBe(-0.1);
    expect(parseFigure("−3.41%")).toBe(-3.41);
    expect(parseFigure("1,23,456.7")).toBe(123456.7);
    expect(parseFigure("0.18x")).toBe(0.18);
    expect(parseFigure("-")).toBeNull();
    expect(parseFigure("NA")).toBeNull();
    expect(parseFigure(12.5)).toBe(12.5);
  });

  it("converts money scales to ₹ Cr", () => {
    expect(moneyToCr(123456789, "Rupees")).toBeCloseTo(12.3456789, 9);
    expect(moneyToCr(1250, "Mn")).toBeCloseTo(125, 9);
    expect(moneyToCr(93.1, "Lakh")).toBeCloseTo(0.931, 9);
    expect(moneyToCr(2, "Bn")).toBe(200);
  });

  it("formats for display", () => {
    expect(fmtLineValue(123.45, "INR_CR")).toBe("123.45");
    expect(fmtLineValue(-6.5, "INR_CR")).toBe("(6.50)");
    expect(fmtLineValue(98, "PCT")).toBe("98.0%");
    expect(fmtLineValue(1123200, "NUM")).toBe("11,23,200");
    expect(fmtLineValue(null, "NUM")).toBe("–");
  });
});

describe("matching lines", () => {
  const lines = [
    { id: "a", section: "P&L", label: "Net Revenue", aliases: ["Revenue from operations"] },
    { id: "b", section: "Amazon.in", label: "Sales", aliases: [] },
  ];
  it("matches by section and label, ignoring case and punctuation", () => {
    expect(lineKey("Contribution Margin - 1 (CM1)")).toBe("contribution margin 1 cm1");
    expect(lineKey("Sales & Marketing")).toBe("sales and marketing");
    expect(matchLine("P & L", "net revenue", lines)?.id).toBe("a");
    expect(matchLine("p&l", "Revenue From Operations", lines)?.id).toBe("a");
    expect(matchLine("Amazon.in", "Sales", lines)?.id).toBe("b");
    expect(matchLine("Shopify", "Sales", lines)).toBeNull();
  });
});

describe("checks", () => {
  const fmt = (n: number) => n.toFixed(2);
  it("flags months that don't add up to a printed quarter (flows only)", () => {
    const v = (period: string, value: number) => ({ period, value, raw: String(value) });
    const ok = [v("2026-07", 100), v("2026-08", 80), v("2026-09", 120), v("FY27-Q2", 300)];
    expect(monthsVsTotals("FLOW", ok, fmt)).toEqual([]);
    const bad = [v("2026-07", 100), v("2026-08", 80), v("2026-09", 120), v("FY27-Q2", 250)];
    expect(monthsVsTotals("FLOW", bad, fmt)).toEqual(["Q2 FY27: months add up to 300.00, file shows 250.00"]);
    expect(monthsVsTotals("RATIO", bad, fmt)).toEqual([]);
    // Balances: a quarter equals its last month.
    expect(monthsVsTotals("STOCK", [v("2026-09", 120), v("FY27-Q2", 120)], fmt)).toEqual([]);
    expect(monthsVsTotals("STOCK", bad, fmt)).toEqual(["Q2 FY27: 250.00 but Sep 2026 shows 120.00"]);
    // A quarter without all its months isn't checked.
    expect(monthsVsTotals("FLOW", [v("2026-07", 1), v("FY27-Q2", 9)], fmt)).toEqual([]);
  });

  it("doesn't hold a balance's quarter to its last month when all its months add up to it (a flow read as a balance)", () => {
    const r = (period: string, raw: string) => ({ period, value: Number(raw), raw });
    // Made-up revenue row classed as a balance: Jul + Aug + Sep = 4.1 + 4.3 + 4.6 = 13.0, the quarter column 13.0.
    const flowRow = [r("2026-07", "4.1"), r("2026-08", "4.3"), r("2026-09", "4.6"), r("FY27-Q2", "13.0")];
    expect(monthsVsTotals("STOCK", flowRow, fmt)).toEqual([]);
    // A real balance off its last month is still flagged: months present but not adding up to the quarter...
    const balance = [r("2026-07", "50"), r("2026-08", "52"), r("2026-09", "55"), r("FY27-Q2", "60")];
    expect(monthsVsTotals("STOCK", balance, fmt)).toEqual(["Q2 FY27: 60.00 but Sep 2026 shows 55.00"]);
    // ...or only the last month printed.
    expect(monthsVsTotals("STOCK", [r("2026-09", "55"), r("FY27-Q2", "60")], fmt)).toEqual(["Q2 FY27: 60.00 but Sep 2026 shows 55.00"]);
    // Two of three months add up to nothing: still checked against the last month.
    expect(monthsVsTotals("STOCK", [r("2026-08", "4.3"), r("2026-09", "4.6"), r("FY27-Q2", "13.0")], fmt)).toEqual(["Q2 FY27: 13.00 but Sep 2026 shows 4.60"]);
  });

  it("allows for figures rounded to the printed decimals", () => {
    const r = (period: string, raw: string) => ({ period, value: Number(raw), raw });
    // 0.7 + 0.7 + 0.7 = 2.1, printed quarter 2.2: within rounding of four one-decimal figures.
    expect(monthsVsTotals("FLOW", [r("2026-04", "0.7"), r("2026-05", "0.7"), r("2026-06", "0.7"), r("FY27-Q1", "2.2")], fmt)).toEqual([]);
    expect(monthsVsTotals("FLOW", [r("2026-04", "0.7"), r("2026-05", "0.7"), r("2026-06", "0.7"), r("FY27-Q1", "2.4")], fmt)).toHaveLength(1);
  });

  it("compares two readings of an image", () => {
    const r = (period: string, value: number) => ({ period, value, raw: String(value) });
    expect(readingsDiffer([r("FY27-Q2", 12.4), r("FY27-Q1", 10)], [r("FY27-Q1", 10), r("FY27-Q2", 12.4)], fmt)).toEqual([]);
    expect(readingsDiffer([r("FY27-Q2", 12.4)], [r("FY27-Q2", 12.9), r("FY26", 40)], fmt)).toEqual(["FY26 read as blank and 40.00", "Q2 FY27 read as 12.40 and 12.90"]);
  });

  it("flags printed figures missing from the file's text", () => {
    const text = "Total revenue 410 1,250 800 1,000 600 1,100 ".repeat(10);
    const vals = [
      { period: "2026-07", value: 100, raw: "1,000" },
      { period: "2026-08", value: 60, raw: "(601)" },
    ];
    expect(notInText(vals, text)).toEqual(["Aug 2026 (601)"]);
  });
});

describe("paste from Excel (SPEC §15.11)", () => {
  it("recognises period headers as people write them", () => {
    const cases: [string, string | null][] = [
      ["Q2 FY27", "FY27-Q2"],
      ["Q2FY27", "FY27-Q2"],
      ["2QFY27", "FY27-Q2"],
      ["Q2 FY2027", "FY27-Q2"],
      ["q1 fy 2026-27", "FY27-Q1"],
      ["FY27 Q3", "FY27-Q3"],
      ["H1 FY27", "FY27-H1"],
      ["1HFY27", "FY27-H1"],
      ["FY26", "FY26"],
      ["FY 2025-26", "FY26"],
      ["FY2026", "FY26"],
      ["Sep-26", "2026-09"],
      ["Sept 2026", "2026-09"],
      ["Sep'26", "2026-09"],
      ["September 2026", "2026-09"],
      ["2026-09", "2026-09"],
      ["YTD Sep-26", "YTD-2026-09"],
      ["Sep-26 YTD", "YTD-2026-09"],
      ["YoY %", null],
      ["Q2 FY27 YoY", null],
      ["Particulars", null],
    ];
    for (const [h, want] of cases) expect([h, headerToPeriod(h)]).toEqual([h, want]);
  });

  it("reads a pasted result table: periods, sections, units, skipped columns", () => {
    const text = [
      "Rs Cr\tQ2 FY26\tQ1 FY27\tQ2 FY27\tYoY %\tH1 FY27",
      "Revenue\t150.5\t170.1\t190.3\t16%\t360.4",
      "EBITDA\t(8.0)\t(7.5)\t(6.1)\t\t(13.6)",
      "EBITDA margin\t-5.1%\t-4.2%\t-3.2%\t\t-3.7%",
      "",
      "Key metrics",
      "Orders (lakh)\t1,250\t1,320\t-\t\t",
    ].join("\r\n");
    const t = parsePastedTable(text, "Cr", "P&L");
    expect(t.periods).toEqual(["FY26-Q2", "FY27-Q1", "FY27-Q2", "FY27-H1"]);
    expect(t.skipped).toEqual(["YoY %"]);
    expect(t.rows.map((r) => [r.section, r.label, r.unit, r.kind, r.values.length])).toEqual([
      ["P&L", "Revenue", "INR_CR", "FLOW", 4],
      ["P&L", "EBITDA", "INR_CR", "FLOW", 4],
      ["P&L", "EBITDA margin", "PCT", "RATIO", 4],
      ["Key metrics", "Orders (lakh)", "INR_CR", "FLOW", 2],
    ]);
    expect(t.rows[1].values[0]).toEqual({ period: "FY26-Q2", value: -8, raw: "(8.0)" });
    expect(t.rows[2].values[2].value).toBe(-3.2);
    // Money in lakh is stored in ₹ Cr.
    expect(parsePastedTable("x\tFY26\nRevenue\t2,500", "Lakh", "").rows[0].values[0].value).toBe(25);
    expect(parsePastedTable("no periods here\nRevenue\t1", "Cr", "P&L").rows).toEqual([]);
  });
});

import { sameFigures, textLineFigures } from "@/lib/domain/misHistory";

describe("PDF text-layer rows", () => {
  const text = [
    "Unit Q1FY25 Q2FY25 Q3FY25",
    "Transaction-based Rs. cr 4.6 4.4 3.9",
    "Fee-based Subscription-based Rs. cr 37.9 48.9 62.0",
    "Transaction-based Rs. cr 4.5 4.4 3.8",
    "EBITDA Rs. cr -1.6 (1.0) 0.4",
    "Active Investors # (000s) 1783 1829 1,860",
    "Cash collateral",
  ].join("\n");

  it("finds a row's figures on its line, skipping units", () => {
    expect(textLineFigures(text, "EBITDA", 3)).toEqual(["-1.6", "(1.0)", "0.4"]);
    expect(textLineFigures(text, "Active Investors", 3)).toEqual(["1783", "1829", "1,860"]);
    expect(textLineFigures(text, "Platform Revenues – Fee-based Subscription-based", 3)).toEqual(["37.9", "48.9", "62.0"]);
  });

  it("picks the n-th line when a label repeats, and refuses a count mismatch", () => {
    expect(textLineFigures(text, "Net Revenues – Transaction-based", 3, 1)).toEqual(["4.5", "4.4", "3.8"]);
    expect(textLineFigures(text, "EBITDA", 4)).toBeNull();
    expect(textLineFigures(text, "Cash collateral", 1)).toBeNull();
    expect(textLineFigures(text, "Missing row", 3)).toBeNull();
  });

  it("compares figures ignoring order", () => {
    expect(sameFigures([619, 826, null], [826, 619])).toBe(true);
    expect(sameFigures([619, 826], [619, 825])).toBe(false);
  });
});
