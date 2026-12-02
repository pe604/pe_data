import { describe, expect, it } from "vitest";
import { sourceOfFile } from "@/lib/domain/figures";

describe("statements by their short names are statements (2026-12-02)", () => {
  it("reads CFS, SFS, consol FS and audit reports as statements", () => {
    expect(sourceOfFile("CPPL CFS FY 25-26.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("CPPL SFS FY 25-26.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("Case Platform Consol FS 24-25.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("CPPL CFS Audit Report FY 25-26.pdf", "MIS")).toBe("STATEMENT");
  });
  it("leaves MIS and result notes alone", () => {
    expect(sourceOfFile("MIS & Metrics - CASE Platforms_till Sep 2026.xlsx", "MIS")).toBe("MIS");
    expect(sourceOfFile("Kimbal MIS Data_October'26.xlsx", "MIS")).toBe("MIS");
    expect(sourceOfFile("Quarterly Brief_Q2FY27.pdf", "MIS")).toBe("MIS");
    expect(sourceOfFile("Result Snapshot_Q2FY27.jpeg", "RESULT_NOTE")).toBe("RESULT");
  });
});

import { isActualPeriod, periodsFor, type StatementLine } from "@/lib/domain/statements";

describe("projections are not figures (2026-12-02, SriChakra)", () => {
  it("a period that ended after the upload is a projection", () => {
    expect(isActualPeriod("FY26-Q4", "2026-08")).toBe(true);
    expect(isActualPeriod("FY28", "2026-08")).toBe(false);
    expect(isActualPeriod("FY27-Q2", "2026-08")).toBe(false); // ends Sep 2026, file from Aug
    expect(isActualPeriod("2026-08", "2026-08")).toBe(true);
  });
  it("the page never offers a period after this month", () => {
    const l: StatementLine = { id: "r", section: "P&L", label: "Revenue", unit: "INR_CR", kind: "FLOW", std: "REV_OPS", entity: "", unitLabel: null, sortOrder: 0, values: { "FY27-Q1": 90, "FY27-Q2": 92, FY28: 500, FY29: 600 } };
    const cap: StatementLine = { ...l, id: "c", label: "Capacity", std: null, kind: "STOCK", unit: "NUM", values: { FY28: 178000, FY29: 187600 } };
    expect(periodsFor("Q", [l, cap], "2026-12")).toEqual(["FY27-Q1", "FY27-Q2"]);
    expect(periodsFor("Y", [l, cap], "2026-12")).not.toContain("FY28");
  });
});

describe("annual reports and statements named with _ or -", () => {
  it("are statements", () => {
    expect(sourceOfFile("EWIL_Annual-Report_2526.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("INSOLARE_Annual_Report_25-26_final.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("Provisional_Financial_Statements_FY26.pdf", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("Management Meet Note_Q2FY26 (Nov 2025).pdf", "MIS")).toBe("MIS");
  });
});

import { defaultGrain } from "@/lib/domain/statements";

describe("the page opens on the view the files cover", () => {
  const rev = (values: Record<string, number>): StatementLine => ({ id: "r", section: "P&L", label: "Revenue", unit: "INR_CR", kind: "FLOW", std: "REV_OPS", entity: "", unitLabel: null, sortOrder: 0, values });
  it("quarterly when most quarters have revenue", () => {
    expect(defaultGrain([rev({ "FY26-Q1": 1, "FY26-Q2": 1, "FY26-Q3": 1, "FY26-Q4": 1, "FY27-Q1": 1 })], "2026-12")).toBe("Q");
  });
  it("annual when the files are yearly statements and a half-year", () => {
    expect(defaultGrain([rev({ FY25: 10, FY26: 12, "FY27-H1": 7, "FY26-Q4": 3 })], "2026-12")).toBe("Y");
  });
});

import { sameNameTwin } from "@/lib/domain/figures";

describe("the same name kept twice is joined; different measures stay apart", () => {
  const ln = (id: string, label: string, values: Record<string, number>) => ({ id, label, unit: "INR_CR", kind: "FLOW", entity: "", std: null, values });
  it("joins People split by a restatement (21.33 vs 21.26)", () => {
    const old = ln("a", "People", { "FY25-Q3": 19.53, "FY25-Q4": 19.8, "FY26-Q1": 21.33, "FY26-Q2": 21.91, "FY26-Q3": 24.96 });
    const neu = ln("b", "People", { "FY26-Q1": 21.26, "FY26-Q2": 22.04, "FY26-Q3": 25.3, "FY26-Q4": 24.56, "FY27-Q1": 26.47, "FY27-Q2": 26.3 });
    expect(sameNameTwin([old, neu])?.map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("keeps CASE People and AMC People apart", () => {
    const caseP = ln("a", "People", { "FY26-Q1": 21.26, "FY26-Q2": 22.04 });
    const amcP = ln("b", "People", { "FY26-Q1": 3.2, "FY26-Q2": 3.4 });
    expect(sameNameTwin([caseP, amcP])).toBeNull();
  });
});

import { apartBy, sameNameApart } from "@/lib/domain/figures";

describe("split and join use the same 25% yardstick", () => {
  const ln = (id: string, label: string, values: Record<string, number>) => ({ id, label, unit: "INR_CR", kind: "FLOW", entity: "", std: null, values });
  it("joins a series restated by up to 25% on every shared period", () => {
    const a = ln("a", "Fixed Costs", { "FY26-Q1": 26.38, "FY26-Q2": 27.45, "FY26-Q3": 31.25 });
    const b = ln("b", "Fixed Costs", { "FY26-Q1": 30.3, "FY26-Q2": 32.6, "FY26-Q3": 37.2, "FY26-Q4": 37.3 }); // ~15-19% higher (AMC folded in)
    expect(apartBy(a.values, b.values)).toBeLessThan(0.25);
    expect(sameNameTwin([a, b])).not.toBeNull();
  });
  it("lists what is still apart, with how far", () => {
    const a = ln("a", "1 Phase meters (RF)", { "FY26-Q1": 1260485, "FY26-Q2": 1991416 });
    const b = ln("b", "1 Phase meters (RF)", { "FY26-Q1": 291.24, "FY26-Q2": 461.2 });
    const left = sameNameApart([a, b]);
    expect(left).toHaveLength(1);
    expect(left[0]?.apart).toBeGreaterThan(0.25);
  });
});

import { whyApart } from "@/lib/domain/figures";

describe("the check says why same-named lines are apart (2026-12-03)", () => {
  const ln = (id: string, values: Record<string, number>, unit = "INR_CR", kind = "FLOW", std: string | null = null) => ({ id, label: "LT/CT meters", unit, kind, entity: "", std, values });
  it("a count and a ₹ figure that never share a period are different measures, not a missed join", () => {
    const units = ln("a", { "FY25-Q1": 1200 }, "COUNT");
    const rev = ln("b", { "FY26-Q1": 14.2 });
    expect(whyApart(units, rev)).toMatch(/different units/);
    expect(sameNameApart([units, rev])[0]?.shared).toBe(0);
  });
  it("a stock and a flow are different measures", () => {
    expect(whyApart(ln("a", { "FY26-Q1": 5 }, "INR_CR", "STOCK"), ln("b", { "FY26-Q2": 5 }))).toMatch(/different kinds/);
  });
  it("joins clashing standard tags when the figures are the same figure in 2+ periods", () => {
    const lodr = ln("a", { "FY25-Q4": 41.2, "FY26-Q1": 38.9, "FY26-Q2": 44.0 }, "INR_CR", "FLOW", "TOTAL_EXP");
    const mis = ln("b", { "FY26-Q1": 38.9, "FY26-Q2": 44.0, "FY26-Q3": 47.1 }, "INR_CR", "FLOW", "OPEX");
    expect(sameNameTwin([lodr, mis])).not.toBeNull();
    expect(whyApart(lodr, mis)).toBeNull();
  });
  it("keeps clashing standard tags apart when they share one period or fewer", () => {
    const a = ln("a", { "FY26-Q1": 38.9 }, "INR_CR", "FLOW", "TOTAL_EXP");
    const b = ln("b", { "FY26-Q1": 38.9, "FY26-Q2": 44 }, "INR_CR", "FLOW", "OPEX");
    expect(sameNameTwin([a, b])).toBeNull();
    expect(whyApart(a, b)).toMatch(/different standard lines/);
  });
});
