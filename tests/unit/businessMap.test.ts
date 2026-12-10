import { describe, expect, it } from "vitest";
import {
  causeText,
  columnPeriods,
  fileSlips,
  impliedRate,
  layoutLinks,
  matchRows,
  parseFormula,
  periodMonthsCount,
  proveLink,
  rateSlips,
  rowFormula,
  unitFix,
} from "@/lib/domain/businessMap";

// Figures here are made up (never a real company's).

describe("parseFormula", () => {
  it("reads sums, with a minus as sign -1", () => {
    expect(parseFormula("D16+D17-D18")).toEqual({
      op: "SUM",
      terms: [
        { ref: { sheet: null, col: "D", row: 16 }, sign: 1 },
        { ref: { sheet: null, col: "D", row: 17 }, sign: 1 },
        { ref: { sheet: null, col: "D", row: 18 }, sign: -1 },
      ],
    });
  });
  it("expands SUM ranges and mixes them with refs", () => {
    const f = parseFormula("=D11+SUM(D15:D17)");
    expect(f?.op).toBe("SUM");
    expect(f && f.op === "SUM" ? f.terms.map((t) => t.ref.row) : []).toEqual([11, 15, 16, 17]);
  });
  it("reads a ratio", () => {
    expect(parseFormula("D25/D24")).toEqual({ op: "RATIO", num: { sheet: null, col: "D", row: 25 }, den: { sheet: null, col: "D", row: 24 } });
  });
  it("reads a cross-sheet ref, quoted or not, with $", () => {
    expect(parseFormula("'BU-wise'!$K$14")).toEqual({ op: "REF", ref: { sheet: "BU-wise", col: "K", row: 14 } });
    expect(parseFormula("Summary!K17")).toEqual({ op: "REF", ref: { sheet: "Summary", col: "K", row: 17 } });
  });
  it("refuses constants, products and other functions", () => {
    expect(parseFormula("N7+1.64")).toBeNull();
    expect(parseFormula("0.56*698.3")).toBeNull();
    expect(parseFormula("AVERAGE(D1:D3)")).toBeNull();
    expect(parseFormula("D1D2")).toBeNull();
  });
});

describe("rowFormula", () => {
  it("takes the formula most cells share, ignoring roll-ups of periods along the row", () => {
    const f = new Map([
      ["D", "D10+D11"],
      ["E", "E10+E11"],
      ["F", "F10+F11"],
      ["M", "SUM(J9:L9)"], // a year = its quarters: not a link
    ]);
    expect(rowFormula("S", 9, f)).toEqual({ op: "SUM", terms: [{ ref: { sheet: "S", row: 10 }, sign: 1 }, { ref: { sheet: "S", row: 11 }, sign: 1 }] });
  });
  it("makes a cross-sheet ref an equality (a sum of one), but not a ref within the sheet", () => {
    expect(rowFormula("Summary", 16, new Map([["K", "'BU-wise'!K14"]]))).toEqual({ op: "SUM", terms: [{ ref: { sheet: "BU-wise", row: 14 }, sign: 1 }] });
    expect(rowFormula("S", 7, new Map([["E", "W7"]]))).toBeNull();
    expect(rowFormula("S", 8, new Map([["E", "E7"]]))).toBeNull();
  });
});

describe("proveLink (the tie-out)", () => {
  const ps = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4"];
  it("keeps a sum that ties within 2% in at least 75% of shared periods", () => {
    const p = proveLink("SUM", { "FY26-Q1": 100, "FY26-Q2": 110, "FY26-Q3": 121, "FY26-Q4": 130 }, [
      { series: { "FY26-Q1": 60, "FY26-Q2": 66, "FY26-Q3": 72, "FY26-Q4": 80 }, sign: 1 },
      { series: { "FY26-Q1": 40, "FY26-Q2": 44, "FY26-Q3": 49, "FY26-Q4": 51 }, sign: 1 },
    ], ps);
    expect(p.ties).toBe(4);
    expect(p.kept).toBe(true);
  });
  it("drops one that ties in under 75%, or in fewer than 2 periods", () => {
    const p = proveLink("SUM", { "FY26-Q1": 100, "FY26-Q2": 150, "FY26-Q3": 90 }, [{ series: { "FY26-Q1": 100, "FY26-Q2": 100, "FY26-Q3": 100 }, sign: 1 }, { series: { "FY26-Q1": 0, "FY26-Q2": 0, "FY26-Q3": 0 }, sign: 1 }], ps);
    expect(p.kept).toBe(false);
    expect(proveLink("SUM", { "FY26-Q1": 1 }, [{ series: { "FY26-Q1": 1 }, sign: 1 }], ps).kept).toBe(false);
  });
  it("subtracts with sign -1 (CM1 = revenue − direct costs) and divides for a ratio in percent", () => {
    const p = proveLink("SUM", { "FY26-Q1": 80, "FY26-Q2": 90 }, [{ series: { "FY26-Q1": 100, "FY26-Q2": 110 }, sign: 1 }, { series: { "FY26-Q1": 20, "FY26-Q2": 20 }, sign: -1 }], ps);
    expect(p.ties).toBe(2);
    const r = proveLink("RATIO", { "FY26-Q1": 40, "FY26-Q2": 50 }, [{ series: { "FY26-Q1": 4, "FY26-Q2": 5 }, sign: 1 }, { series: { "FY26-Q1": 10, "FY26-Q2": 10 }, sign: -1 }], ps, true);
    expect(r.ties).toBe(2);
  });
  it("names a part 10× off as a unit slip and still keeps the link", () => {
    const parent = { "FY26-Q1": 300, "FY26-Q2": 330, "FY26-Q3": 360, "FY26-Q4": 400 };
    const a = { "FY26-Q1": 200, "FY26-Q2": 220, "FY26-Q3": 240, "FY26-Q4": 26.5 }; // Q4 read 10× too low
    const b = { "FY26-Q1": 100, "FY26-Q2": 110, "FY26-Q3": 120, "FY26-Q4": 135 };
    const p = proveLink("SUM", parent, [{ series: a, sign: 1 }, { series: b, sign: 1 }], ps);
    expect(p.kept).toBe(true);
    const q4 = p.periods.find((x) => x.period === "FY26-Q4");
    expect(q4?.status).toBe("UNIT");
    expect(q4?.cause).toEqual({ kind: "UNIT", fixes: [{ member: 0, factor: 10 }] });
    expect(causeText(q4?.cause ?? { kind: "UNKNOWN" }, { parent: "Assets", children: ["Fee-based", "Non-fee"] })).toBe("Fee-based looks 10× too low (unit slip)");
  });
  it("finds the parent and a part both off (two figures scaled)", () => {
    // Non-fee 24.1 and its 1P 10.15 both read 10× too low; 3P 75 and UGC 64.6 right: 241 = 101.5 + 75 + 64.6.
    expect(unitFix("SUM", 24.1, [{ series: { p: 10.15 }, sign: 1 }, { series: { p: 75 }, sign: 1 }, { series: { p: 64.6 }, sign: 1 }], "p", false)).toEqual([
      { member: -1, factor: 10 },
      { member: 0, factor: 10 },
    ]);
  });
  it("does not call a small miss a unit slip, however some scaling closes it", () => {
    // CM1 % 96.05 vs 9.8/10 = 98%: a 2% restatement, not 1000× on two figures.
    expect(unitFix("RATIO", 96.05, [{ series: { p: 9.8 }, sign: 1 }, { series: { p: 10 }, sign: -1 }], "p", true)).toBeNull();
    // CM1 7.01 vs revenue 7.2 − direct costs 0.36 = 6.84: not "direct costs 10× too high".
    expect(unitFix("SUM", 7.01, [{ series: { p: 7.2 }, sign: 1 }, { series: { p: 0.36 }, sign: -1 }], "p", false)).toBeNull();
  });
  it("calls a run of breaks at the start a definition change, and a short sum a missing part", () => {
    const parent = { "FY26-Q1": 150, "FY26-Q2": 160, "FY26-Q3": 100, "FY26-Q4": 110 };
    const kid = { "FY26-Q1": 100, "FY26-Q2": 106, "FY26-Q3": 100, "FY26-Q4": 110 };
    const p = proveLink("SUM", parent, [{ series: kid, sign: 1 }, { series: { "FY26-Q1": 0, "FY26-Q2": 0, "FY26-Q3": 0, "FY26-Q4": 0 }, sign: 1 }], ps);
    expect(p.periods[0]?.cause).toEqual({ kind: "DEFINITION" });
    const one = proveLink("SUM", { "FY26-Q1": 100, "FY26-Q2": 100, "FY26-Q3": 130, "FY26-Q4": 100 }, [{ series: { "FY26-Q1": 100, "FY26-Q2": 100, "FY26-Q3": 100, "FY26-Q4": 100 }, sign: 1 }], ps);
    expect(one.periods[2]?.cause).toEqual({ kind: "PART_MISSING" });
  });
});

describe("fileSlips and factor words", () => {
  it("finds figures a power of ten from the file's", () => {
    expect(fileSlips({ a: 338.1, b: 500, c: 12 }, { a: 3381, b: 500, c: 13 })).toEqual([{ period: "a", shown: 338.1, file: 3381, factor: 0.1 }]);
  });
  it("calls 100× on a count in lakhs 'lakh vs thousand'", () => {
    expect(causeText({ kind: "UNIT", fixes: [{ member: -1, factor: 100 }] }, { parent: "Users", children: [] }, ["# lakhs"])).toBe("Users looks 100× (lakh vs thousand) too low (unit slip)");
  });
});

describe("implied rates", () => {
  it("annualises a stock base and gives a flow base per unit", () => {
    expect(periodMonthsCount("FY27-Q2")).toBe(3);
    expect(periodMonthsCount("YTD-2026-09")).toBe(6);
    const y = impliedRate({ "FY27-Q2": 50 }, { "FY27-Q2": 10_000 }, { stock: true, pct: true });
    expect(y["FY27-Q2"]).toBeCloseTo(2, 6); // 50 / 10,000 × 4 = 2% a year
    const perOrder = impliedRate({ "FY27-Q2": 3 }, { "FY27-Q2": 6 }, { stock: false, pct: false });
    expect(perOrder["FY27-Q2"]).toBeCloseTo(0.5, 6);
  });
  it("flags a period whose rate jumps by a power of ten", () => {
    expect(rateSlips({ a: 1.8, b: 1.7, c: 18.2, d: 1.9, e: 1.75 })).toEqual([{ period: "c", factor: 10 }]);
    expect(rateSlips({ a: 1.8, b: 1.7, c: 1.9 })).toEqual([]);
  });
});

describe("matching sheet rows to lines", () => {
  it("matches by figures, allowing a 10× slip when the labels agree, and votes columns to periods", () => {
    const rows = [
      // Made-up figures and company (Larkspur Invest): no real portfolio figure in tests.
      { sheet: "S", row: 14, label: "Assets in portfolios", values: { q1: 24120, q2: 26500, q3: 29340 }, toCr: 1 },
      { sheet: "S", row: 20, label: "Fee-based assets – 1P", values: { q1: 410, q2: 455, q3: 520 }, toCr: 1 },
    ];
    const m = matchRows(rows, [
      { id: "L1", label: "Assets in portfolios", section: "Key Metrics", unit: "INR_CR", values: { q1: 2412, q2: 2650, q3: 29340 } },
      { id: "L2", label: "Fee-based Assets – 1P", section: "Larkspur Assets", unit: "INR_CR", values: { q1: 410, q2: 455, q3: 520 } },
    ]);
    expect(m.find((x) => x.lineId === "L1")).toMatchObject({ row: 14, equal: 1, slips: [{ period: "q1" }, { period: "q2" }] });
    expect(m.find((x) => x.lineId === "L2")).toMatchObject({ row: 20, equal: 3 });
    const cols = columnPeriods([
      { sheet: "S", col: "K", period: "FY27-Q1" },
      { sheet: "S", col: "K", period: "FY27-Q1" },
      { sheet: "S", col: "K", period: "FY26-Q1" },
      { sheet: "S", col: "L", period: "FY27-Q2" },
      { sheet: "S", col: "L", period: "FY27-Q2" },
    ]);
    expect(cols.get("S|K")).toBe("FY27-Q1");
    expect(cols.get("S|L")).toBe("FY27-Q2");
  });
});

describe("layoutLinks", () => {
  it("makes '<total> – <part>' labels parts of the total, 'Less:' subtracting", () => {
    const l = (id: string, label: string) => ({ id, label, section: "Credit", unit: "INR_CR", entity: "" });
    expect(layoutLinks([l("t", "Net Loan Book"), l("a", "Net Loan Book – Enabled"), l("b", "Net Loan Book – Sourced"), l("x", "Disbursed")])).toEqual([
      { parentId: "t", children: [{ lineId: "a", sign: 1 }, { lineId: "b", sign: 1 }] },
    ]);
  });
});
