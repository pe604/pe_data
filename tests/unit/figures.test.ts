import { describe, expect, it } from "vitest";
import { cleanEntity, differs, entityFromFileName, isStatementSection, joinProblem, pickReading, placeRow, sourceOfFile, stdFor, unitFactor, type LineRef, type RowRef } from "@/lib/domain/figures";

// Made-up lines and figures only.
const line = (p: Partial<LineRef>): LineRef => ({ id: p.label ?? "x", entity: "", section: "P&L", label: "x", aliases: [], std: null, unit: "INR_CR", kind: "FLOW", values: {}, ...p });
const row = (p: Partial<RowRef>): RowRef => ({ entity: "", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", values: [], ...p });

describe("standard lines (SPEC §15.17)", () => {
  it("knows the usual names for the same figure", () => {
    for (const n of ["Revenue from operations", "Total revenue", "Revenue", "Net Sales", "Revenue from Operations (I)"]) expect(stdFor(n, "INR_CR", "FLOW", "P&L")?.code).toBe("REV_OPS");
    for (const n of ["Profit after tax for the year", "Consolidated PAT", "PAT", "Net profit"]) expect(stdFor(n, "INR_CR", "FLOW", "P&L")?.code).toBe("PAT");
    expect(stdFor("Depreciaiton", "INR_CR", "FLOW", "P&L")?.code).toBe("DEP");
    expect(stdFor("Interest (net)", "INR_CR", "FLOW", "P&L")?.code).toBe("FIN_COST");
    expect(stdFor("Total Income", "INR_CR", "FLOW", "P&L")?.code).toBe("TOTAL_INC");
    expect(stdFor("Total group debt", "INR_CR", "STOCK", "Debt")?.code).toBe("DEBT");
    // Ind AS statement wording
    expect(stdFor("Profit / (Loss) for the period before tax", "INR_CR", "FLOW", "P&L")?.code).toBe("PBT");
    expect(stdFor("Profit /( Loss ) for the period after tax", "INR_CR", "FLOW", "P&L")?.code).toBe("PAT");
    expect(stdFor("Total Tax", "INR_CR", "FLOW", "P&L")?.code).toBe("TAX");
    expect(stdFor("EBIDTA Margin %", "PCT", "RATIO", "P&L")?.code).toBe("EBITDA_PCT");
  });
  it("lets the unit decide between a margin amount and a margin %", () => {
    expect(stdFor("Gross margin", "INR_CR", "FLOW", "P&L")?.code).toBe("GROSS_PROFIT");
    expect(stdFor("Gross margin", "PCT", "RATIO", "P&L")?.code).toBe("GROSS_PCT");
    expect(stdFor("EBITDA %", "PCT", "FLOW", "P&L")?.code).toBe("EBITDA_PCT");
  });
  it("never takes a segment's or product's revenue for the company's", () => {
    expect(stdFor("Revenue", "INR_CR", "FLOW", "Amazon.in")).toBeUndefined();
    expect(stdFor("Total revenue (INR mn)", "INR_CR", "FLOW", "Operational MIS – Production")).toBeUndefined();
    expect(isStatementSection("P&L – Revenue from operations")).toBe(true);
    expect(isStatementSection("smallcase Assets")).toBe(false);
  });
  it("needs the right kind: a revenue balance is not revenue", () => {
    expect(stdFor("Revenue", "INR_CR", "STOCK", "P&L")).toBeUndefined();
    expect(stdFor("Revenue", "NUM", "FLOW", "P&L")).toBeUndefined();
  });
});

describe("placing a row on a line", () => {
  const lines = [
    line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", aliases: ["Total revenue"] }),
    line({ id: "wc", section: "Debt", label: "Working capital debt", kind: "STOCK", aliases: [] }),
    line({ id: "sg", entity: "Singapore", label: "Revenue from operations", std: "REV_OPS" }),
    line({ id: "aum", section: "Key metrics", label: "AUM", kind: "STOCK" }),
  ];
  it("joins the standard line whatever the file calls it", () => {
    expect(placeRow(row({ label: "Revenue" }), lines)).toEqual({ lineId: "rev" });
    expect(placeRow(row({ label: "Total revenue" }), lines)).toEqual({ lineId: "rev" });
    expect(placeRow(row({ entity: "Singapore", label: "Net sales" }), lines)).toEqual({ lineId: "sg" });
  });
  it("adopts an un-coded line that is a standard one, or makes a new standard line", () => {
    const old = [line({ id: "pat0", label: "PAT" })];
    expect(placeRow(row({ label: "Profit after tax" }), old)).toMatchObject({ std: { code: "PAT" }, adopt: "pat0" });
    expect(placeRow(row({ label: "EBITDA" }), [])).toMatchObject({ std: { code: "EBITDA" } });
  });
  it("finds the only line with that name in another section, and asks otherwise", () => {
    expect(placeRow(row({ section: "Business metrics", label: "AUM", kind: "STOCK" }), lines)).toEqual({ lineId: "aum" });
    expect(placeRow(row({ section: "Funds, Capex and WC", label: "WC Debt", kind: "STOCK" }), lines)).toBeNull();
  });
  it("accepts a proposed line only when unit, kind and figures agree", () => {
    const wc = line({ id: "wc", section: "Debt", label: "Working capital debt", kind: "STOCK", values: { "2026-09": 41.2 } });
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", values: [{ period: "2026-09", value: 41.21 }] }), wc)).toBeNull();
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", values: [{ period: "2026-09", value: 44 }] }), wc)).toMatch(/figures differ/);
    expect(joinProblem(row({ label: "WC Debt", kind: "FLOW" }), wc)).toMatch(/kind/);
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", unit: "NUM" }), wc)).toMatch(/unit/);
    expect(joinProblem(row({ entity: "Singapore", kind: "STOCK" }), wc)).toMatch(/entity/);
  });
});

describe("which figure shows", () => {
  const r = (source: "STATEMENT" | "RESULT" | "MIS", value: number, uploadedAt: string, fileId = source + uploadedAt) => ({ source, value, uploadedAt, fileId, fileName: fileId });
  it("statements win, then result notes, then the latest MIS", () => {
    expect(pickReading([r("MIS", 48.2, "2026-10-05"), r("STATEMENT", 47.9, "2026-06-01"), r("RESULT", 48.0, "2026-11-01")])?.value).toBe(47.9);
    expect(pickReading([r("MIS", 48.2, "2026-10-05"), r("RESULT", 48.0, "2026-09-01")])?.value).toBe(48.0);
    expect(pickReading([r("MIS", 48.2, "2026-10-05"), r("MIS", 48.4, "2026-11-05")])?.value).toBe(48.4);
    expect(pickReading([])).toBeUndefined();
  });
  it("counts a difference over 0.5% (and over rounding) as a disagreement", () => {
    expect(differs(100, 100.4)).toBe(false);
    expect(differs(100, 100.6)).toBe(true);
    expect(differs(0.001, 0.004)).toBe(false); // rounding
    expect(differs(-12, -12.1)).toBe(true);
  });
  it("spots a unit read wrongly", () => {
    expect(unitFactor(482, 48.2)).toBe(10);
    expect(unitFactor(0.482, 48.2)).toBe(0.01);
    expect(unitFactor(4820, 48.21)).toBe(100);
    expect(unitFactor(52, 48.2)).toBeNull();
    expect(unitFactor(0, 48.2)).toBeNull();
  });
});

describe("files and entities", () => {
  it("tells statements, results and MIS apart", () => {
    expect(sourceOfFile("Ind AS Financial Statements_Q3FY26.xlsx", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("FY27 Q1 Consolidated Financials.xlsx", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("Result Snapshot_Q2FY27.jpeg", "RESULT_NOTE")).toBe("RESULT");
    expect(sourceOfFile("MIS_Aug 2026.xlsx", "MIS")).toBe("MIS");
  });
  it("reads a subsidiary or standalone entity from the file name", () => {
    expect(entityFromFileName("Acme Singapore - Provisional Financial Statements_Q3FY26.xlsx")).toBe("Singapore");
    expect(entityFromFileName("Standalone financials FY26.pdf")).toBe("Standalone");
    expect(entityFromFileName("FY27 Q1 Consolidated Financials.xlsx")).toBe("");
    expect(entityFromFileName("MIS_Aug 2026.xlsx")).toBe("");
    expect(entityFromFileName("Business update.pdf")).toBe(""); // "us" inside a word is not the US
  });
  it("treats the main company as consolidated", () => {
    expect(cleanEntity("", "Acme")).toBe("");
    expect(cleanEntity("Consolidated", "Acme")).toBe("");
    expect(cleanEntity("Acme", "Acme")).toBe("");
    expect(cleanEntity(" Singapore ", "Acme")).toBe("Singapore");
  });
});
