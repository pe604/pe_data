import { describe, expect, it } from "vitest";
import { blockFile, blockOf, columnSlip, cumulativeColumn, cumulativeRead, cumulativeWindows, earlierInYear, fromBlock, isProfitLine, isTaxAudit, misdatedFiles, notTaxAudit, pnlTies, shiftedColumns, tenSteps, tieChoice } from "@/lib/domain/figureChecks";
import type { Reading } from "@/lib/domain/figures";

// Checks on the figures shown (review of 2026-12-04). Made-up figures, never a company's.
const r = (fileId: string, value: number, source: Reading["source"] = "MIS", asOf = "2026-09"): Reading => ({ value, source, fileId, fileName: fileId, uploadedAt: "2026-10-01T00:00:00.000Z", asOf });

describe("one file per statement block (B1)", () => {
  it("takes the block from the best file that gives it, not each line's best", () => {
    // The statement gives only PAT; the MIS gives PBT, tax and PAT. Per line, PAT would come from the statement and
    // PBT − tax = PAT would break.
    const byLine = new Map([
      ["PBT", [r("mis", 10)]],
      ["TAX", [r("mis", 3)]],
      ["PAT", [r("mis", 7), r("stmt", 6.5, "STATEMENT")]],
    ]);
    const b = blockFile(byLine);
    expect(b).toEqual({ fileId: "mis", mixed: false });
    expect(fromBlock(byLine.get("PAT") ?? [], b.fileId).map((x) => x.fileId)).toEqual(["mis"]);
  });
  it("takes an audited statement that gives 2 or more of the block's lines over a fuller unaudited file (2026-12-09)", () => {
    const st = (fileId: string, value: number, fileName: string): Reading => ({ ...r(fileId, value, "STATEMENT", "2026-03"), fileName, period: "FY25" });
    const byLine = new Map([
      ["REV", [st("aud", 100, "Northwind Financials FY25.pdf"), st("prov", 100, "Provisional Financial Statements_FY26.xlsx")]],
      ["PBT", [st("aud", 10, "Northwind Financials FY25.pdf"), st("prov", 10, "Provisional Financial Statements_FY26.xlsx")]],
      ["TOTAL_EXP", [st("prov", 90, "Provisional Financial Statements_FY26.xlsx")]],
      ["EXCEPTIONAL", [st("prov", 0, "Provisional Financial Statements_FY26.xlsx")]],
    ]);
    expect(blockFile(byLine)).toEqual({ fileId: "aud", mixed: true });
  });
  it("prefers a statement that gives the whole block, and says when no one file does", () => {
    const whole = new Map([
      ["PBT", [r("mis", 10), r("stmt", 9.8, "STATEMENT")]],
      ["TAX", [r("mis", 3), r("stmt", 2.9, "STATEMENT")]],
      ["PAT", [r("mis", 7), r("stmt", 6.9, "STATEMENT")]],
    ]);
    expect(blockFile(whole).fileId).toBe("stmt");
    const split = new Map([
      ["PBT", [r("a", 10)]],
      ["TAX", [r("b", 3, "RESULT")]],
      ["PAT", [r("c", 7, "STATEMENT")]],
    ]);
    expect(blockFile(split)).toEqual({ fileId: null, mixed: true });
  });
  it("never takes the block from a complete file that disagrees with the best readings on revenue or costs", () => {
    // The newer MIS gives revenue and PAT only; an older file gives the whole block, but year to date.
    const byLine = new Map([
      ["REV_OPS", [r("new", 600, "MIS", "2026-01"), r("ytd", 1130, "MIS", "2025-09")]],
      ["COGS", [r("ytd", 740, "MIS", "2025-09")]],
      ["PAT", [r("new", 48, "MIS", "2026-01"), r("ytd", 104, "MIS", "2025-09")]],
    ]);
    expect(blockFile(byLine, (k) => k === "PAT").fileId).toBeNull();
    // A restatement within 10% is the same block.
    const close = new Map([
      ["REV_OPS", [r("new", 600, "MIS", "2026-01"), r("full", 590, "MIS", "2025-09")]],
      ["COGS", [r("full", 400, "MIS", "2025-09")]],
      ["PAT", [r("new", 48, "MIS", "2026-01"), r("full", 30, "MIS", "2025-09")]],
    ]);
    expect(blockFile(close, (k) => k === "PAT").fileId).toBe("full");
  });
  it("lets a later MIS keep its own figure on a line the block's file also gives (2026-12-06)", () => {
    // A result note gives the whole block; the latest MIS gives revenue and EBITDA only, restated.
    const note = (v: number) => r("note", v, "RESULT", "2025-09");
    const mis = (v: number) => r("mis", v, "MIS", "2026-10");
    expect(fromBlock([note(-10.9), mis(-11.2)], "note").map((x) => x.fileId)).toEqual(["note", "mis"]);
    // Older MISes than the block's file don't.
    expect(fromBlock([note(-10.9), r("old", -11, "MIS", "2025-06")], "note").map((x) => x.fileId)).toEqual(["note"]);
    // Audited statements keep the block.
    expect(fromBlock([r("stmt", 6.9, "STATEMENT", "2026-03"), mis(7)], "stmt").map((x) => x.fileId)).toEqual(["stmt"]);
  });
  it("knows the blocks: money lines only", () => {
    expect(blockOf("PAT")).toBe("P&L");
    expect(blockOf("CASH")).toBe("Balance sheet");
    expect(blockOf("EBITDA_PCT")).toBeNull();
    expect(blockOf(null)).toBeNull();
  });
});

describe("power-of-ten steps within a line (B3, B4)", () => {
  it("finds a 10× step between quarters and a 1,000× step between months", () => {
    expect(tenSteps({ "FY26-Q2": 5, "FY26-Q3": 5.5, "FY26-Q4": 56, "FY27-Q1": 60 }, "INR_CR")).toEqual([{ from: "FY26-Q3", to: "FY26-Q4", factor: 10 }]);
    expect(tenSteps({ "2025-03": 40, "2025-04": 0.041 }, "INR_CR")).toEqual([{ from: "2025-03", to: "2025-04", factor: 0.001 }]);
  });
  it("leaves real growth, sign changes, percentages and tiny figures alone", () => {
    expect(tenSteps({ "FY26-Q1": 5, "FY26-Q2": 25 }, "INR_CR")).toEqual([]); // 5×
    expect(tenSteps({ "FY26-Q1": -1, "FY26-Q2": 10 }, "INR_CR")).toEqual([]);
    expect(tenSteps({ "FY26-Q1": 2, "FY26-Q2": 20 }, "PCT")).toEqual([]);
    expect(tenSteps({ "FY26-Q1": 0.001, "FY26-Q2": 0.01 }, "INR_CR")).toEqual([]);
    expect(tenSteps({ FY25: 5, "FY26-Q1": 50 }, "INR_CR")).toEqual([]); // different grains are not neighbours
  });
});

describe("tax audit reports only where nothing else gives the figure (2026-12-04)", () => {
  it("drops a tax audit's reading when an MIS, result or statement has one, and keeps it when alone", () => {
    const audit = { ...r("ta", 23.6, "STATEMENT"), fileName: "Tax Audit Report_ABC_2024-25.pdf" };
    expect(isTaxAudit("Tax_Audit report FY25.pdf")).toBe(true);
    expect(isTaxAudit("Consolidated Audit report FY 24-25.pdf")).toBe(false);
    expect(notTaxAudit([audit, r("cons", 15.7, "STATEMENT"), r("mis", 15.7)]).map((x) => x.fileId)).toEqual(["cons", "mis"]);
    expect(notTaxAudit([audit]).map((x) => x.fileId)).toEqual(["ta"]);
  });
});

describe("profit lines are not checked for steps (2026-12-04)", () => {
  it("knows profit lines by code or name", () => {
    expect(isProfitLine("PBT", "Profit before tax")).toBe(true);
    expect(isProfitLine(null, "Operating profit")).toBe(true);
    expect(isProfitLine(null, "EBITDA (adjusted)")).toBe(true);
    expect(isProfitLine("REV_OPS", "Revenue from operations")).toBe(false);
    expect(isProfitLine(null, "Meters installed")).toBe(false);
  });
});

describe("a quarter adds up within itself (B5, 2026-12-04)", () => {
  const q = new Map([
    ["EBITDA", 24],
    ["DEP", 5],
    ["FIN_COST", 3],
    ["OTHER_INC", 0],
    ["TAX", 4],
    ["PAT", 12],
  ]);
  it("ties PBT with EBITDA − D&A − finance cost and with PAT + tax, allowing a whole-crore note's rounding", () => {
    expect(pnlTies("PBT", 16, q)).toBe(true);
    expect(pnlTies("PBT", 1.6, q)).toBe(false);
    // Rounded to whole crores: 24 − 5 − 3 = 16, but the note says 15 and PAT 12 + tax 4 = 16.
    expect(pnlTies("PBT", 15, q)).toBe(true);
    // Other income inside EBITDA or not: either way may tie.
    expect(pnlTies("PBT", 18, new Map([["EBITDA", 20], ["DEP", 2], ["FIN_COST", 2], ["OTHER_INC", 2]]))).toBe(true);
    expect(pnlTies("PBT", 16, new Map([["EBITDA", 20]]))).toBeNull(); // no complete equation
  });
  it("picks the reading a power of ten apart with which the quarter adds up, even from a lower-ranked file", () => {
    const rs = [r("note", 1.6, "RESULT"), r("mis", 16)];
    expect(tieChoice(rs, "PBT", q)?.map((x) => x.fileId)).toEqual(["mis"]);
  });
  it("changes nothing when the readings agree, no equation is complete, or neither ties", () => {
    expect(tieChoice([r("a", 16), r("b", 16.2)], "PBT", q)).toBeNull();
    expect(tieChoice([r("a", 16), r("b", 1.6)], "PBT", new Map())).toBeNull();
    expect(tieChoice([r("a", 160), r("b", 1.6)], "PBT", q)).toBeNull();
    expect(tieChoice([r("a", 16), r("b", 1.6)], null, q)).toBeNull();
  });
});

describe("a quarter column read off its own months (2026-12-04)", () => {
  it("finds the factor when the file's months add up to ten times its quarter on 2 lines or more", () => {
    const lines = [
      { "2026-04": 3.1, "2026-05": 4.6, "2026-06": 1.5, "FY27-Q1": 0.92 },
      { "2026-04": 0.8, "2026-05": 1.1, "2026-06": 0.7, "FY27-Q1": 0.26 },
    ];
    expect(columnSlip(lines, "FY27-Q1")).toBe(10);
  });
  it("leaves a column alone when its months add up, it has one line to judge by, or the factors differ", () => {
    expect(columnSlip([{ "2026-04": 3, "2026-05": 4, "2026-06": 2, "FY27-Q1": 9 }, { "2026-04": 1, "2026-05": 1, "2026-06": 1, "FY27-Q1": 0.3 }], "FY27-Q1")).toBeNull();
    expect(columnSlip([{ "2026-04": 3, "2026-05": 4, "2026-06": 2, "FY27-Q1": 0.9 }], "FY27-Q1")).toBeNull();
    expect(columnSlip([{ "2026-04": 3, "2026-05": 4, "2026-06": 2, "FY27-Q1": 0.9 }, { "2026-04": 1, "2026-05": 1, "2026-06": 1, "FY27-Q1": 0.03 }], "FY27-Q1")).toBeNull();
    expect(columnSlip([{ "2026-04": 3, "2026-05": 4, "FY27-Q1": 0.9 }, { "2026-04": 1, "2026-05": 1, "FY27-Q1": 0.3 }], "FY27-Q1")).toBeNull(); // a month missing
    expect(columnSlip([{ "2026-04": 3 }], "2026-04")).toBeNull();
  });
});

describe("half years and years to date are never a quarter (2026-12-04)", () => {
  it("knows the year's earlier periods", () => {
    expect(earlierInYear("FY26-Q3")).toEqual(["FY26-Q2", "FY26-Q1"]);
    expect(earlierInYear("FY26-Q1")).toEqual([]);
    expect(earlierInYear("2025-06")).toEqual(["2025-05", "2025-04"]);
    expect(earlierInYear("2025-04")).toEqual([]);
    expect(earlierInYear("2026-02")).toHaveLength(10);
    expect(earlierInYear("FY26-H1")).toEqual([]);
  });
  it("finds a half year read as Q2 and a year to date read as Q3, whatever file would win", () => {
    // Q1 524, Q2 610: a file giving 1,134 for Q2 gave the half year.
    expect(cumulativeRead(1134, [610], [524], "INR_CR")).toBe(true);
    // Q1 500, Q2 520, Q3 540: 1,560 for Q3 is the nine months.
    expect(cumulativeRead(1560, [540], [520, 500], "INR_CR")).toBe(true);
  });
  it("counts only half-year, year-to-date and quarter-to-date windows, and a whole column, never one line", () => {
    expect(cumulativeWindows("FY26-Q2")).toEqual([1]);
    expect(cumulativeWindows("FY26-Q3")).toEqual([2]); // nine months; Q2 + Q3 is no window
    expect(cumulativeWindows("FY26-Q4")).toEqual([1, 3]);
    expect(cumulativeWindows("2025-08")).toEqual([1, 4]); // Jul–Aug, Apr–Aug
    expect(cumulativeWindows("2025-10")).toEqual([6]); // Oct starts a quarter and a half: only Apr–Oct
    expect(cumulativeWindows("2026-02")).toEqual([1, 4, 10]); // Jan–Feb, Oct–Feb, Apr–Feb
    // Oct = Aug + Sep + Oct is a run that starts mid-quarter: not cumulative.
    expect(cumulativeRead(22.5, [7.1], [7.5, 7.9], "INR_CR", cumulativeWindows("2025-10"))).toBe(false);
    expect(cumulativeColumn(1, 0)).toBe(false);
    expect(cumulativeColumn(7, 2)).toBe(true);
    expect(cumulativeColumn(3, 5)).toBe(false);
  });
  it("leaves real growth, agreeing files and missing earlier figures alone", () => {
    expect(cumulativeRead(700, [610], [524], "INR_CR")).toBe(false);
    expect(cumulativeRead(612, [610], [524], "INR_CR")).toBe(false);
    expect(cumulativeRead(1134, [610], [undefined], "INR_CR")).toBe(false);
    expect(cumulativeRead(1134, [610, 1130], [524], "INR_CR")).toBe(false); // another file gives the same: not judged
  });
});

describe("a column holding another period's figures (2026-12-04)", () => {
  const at = (rows: [string, string, number][]) => {
    const m = new Map<string, { fileId: string; value: number }[]>();
    for (const [line, fileId, value] of rows) m.set(line, [...(m.get(line) ?? []), { fileId, value }]);
    return m;
  };
  it("finds a result note whose Q2 column is Q3's", () => {
    const byPeriod = new Map([
      ["FY25-Q2", at([["REV", "q3note", 80.8], ["REV", "q4note", 65.7], ["COGS", "q3note", 62.1], ["COGS", "q4note", 52.3], ["EBITDA", "q3note", 11.0], ["EBITDA", "q4note", 3.34], ["PBT", "q3note", 8.6], ["PBT", "q4note", 0.74]])],
      // The working agrees with the Q3 note's Q2 column: its own columns are in place, so it is not flagged for Q3.
      ["FY25-Q3", at([["REV", "work", 65.67], ["REV", "q3note", 63.8], ["REV", "q4note", 163], ["COGS", "work", 52.31], ["COGS", "q3note", 49.3], ["COGS", "q4note", 129], ["EBITDA", "work", 3.34], ["EBITDA", "q3note", 7.24], ["EBITDA", "q4note", 378], ["PBT", "work", 0.735], ["PBT", "q3note", 4.69], ["PBT", "q4note", 1538]])],
    ]);
    byPeriod.get("FY25-Q2")?.set("REV", [...(byPeriod.get("FY25-Q2")?.get("REV") ?? []), { fileId: "work", value: 80.9 }]);
    byPeriod.get("FY25-Q2")?.set("COGS", [...(byPeriod.get("FY25-Q2")?.get("COGS") ?? []), { fileId: "work", value: 62.0 }]);
    byPeriod.get("FY25-Q2")?.set("EBITDA", [...(byPeriod.get("FY25-Q2")?.get("EBITDA") ?? []), { fileId: "work", value: 11.1 }]);
    byPeriod.get("FY25-Q2")?.set("PBT", [...(byPeriod.get("FY25-Q2")?.get("PBT") ?? []), { fileId: "work", value: 8.65 }]);
    expect([...shiftedColumns(byPeriod)]).toEqual(["q4note|FY25-Q2"]);
  });
  it("needs 3 lines, and leaves a file that agrees with its own period", () => {
    const two = new Map([
      ["FY25-Q2", at([["REV", "a", 80], ["REV", "b", 65.7], ["COGS", "a", 62], ["COGS", "b", 52.3]])],
      ["FY25-Q3", at([["REV", "c", 65.7], ["COGS", "c", 52.3]])],
    ]);
    expect(shiftedColumns(two).size).toBe(0);
    const flat = new Map([
      ["FY25-Q2", at([["REV", "a", 50], ["REV", "b", 50], ["COGS", "a", 30], ["COGS", "b", 30], ["PBT", "a", 5], ["PBT", "b", 5]])],
      ["FY25-Q3", at([["REV", "c", 50], ["COGS", "c", 30], ["PBT", "c", 5]])],
    ]);
    expect(shiftedColumns(flat).size).toBe(0);
  });
});

describe("a column dated to the wrong period (2026-12-04)", () => {
  it("leaves out a file that differs from the others on every line, when two others agree", () => {
    const byLine = [
      [{ fileId: "noteA", value: 200 }, { fileId: "noteB", value: 199 }, { fileId: "brief", value: 610 }],
      [{ fileId: "noteA", value: 16 }, { fileId: "brief", value: 90 }],
      [{ fileId: "noteA", value: 7 }, { fileId: "brief", value: 48 }],
    ];
    expect([...misdatedFiles(byLine)]).toEqual(["brief"]);
  });
  it("keeps restatements, unit slips, and two files that differ with nothing to back either", () => {
    expect(misdatedFiles([[{ fileId: "a", value: 200 }, { fileId: "b", value: 205 }], [{ fileId: "a", value: -8 }, { fileId: "b", value: -2 }]]).size).toBe(0);
    expect(misdatedFiles([[{ fileId: "a", value: 200 }, { fileId: "b", value: 20 }, { fileId: "c", value: 200 }], [{ fileId: "a", value: 16 }, { fileId: "b", value: 1.6 }]]).size).toBe(0);
    expect(misdatedFiles([[{ fileId: "a", value: 200 }, { fileId: "b", value: 610 }], [{ fileId: "a", value: 16 }, { fileId: "b", value: 90 }]]).size).toBe(0);
  });
});
