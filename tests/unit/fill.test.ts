import { describe, expect, it } from "vitest";
import { findGaps, pickFillFiles, type FillFile } from "@/lib/domain/fill";
import type { StatementLine } from "@/lib/domain/statements";

// Made-up figures only.
let n = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: `l${n++}`, section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: n, values: {}, ...p });
const q = (keys: string[], v = 10) => Object.fromEntries(keys.map((k) => [k, v]));

describe("targeted fill: the gaps", () => {
  it("finds a quarter with no revenue, and one where many lines go missing", () => {
    const all = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4", "FY27-Q1"];
    const lines = [
      line({ std: "REV_OPS", values: q(["FY26-Q1", "FY26-Q3", "FY26-Q4", "FY27-Q1"]) }), // FY26-Q2 missing
      ...[1, 2, 3, 4].map(() => line({ section: "Key metrics", values: q(all.filter((x) => x !== "FY26-Q4")) })), // 4 lines miss FY26-Q4
      line({ values: q(all) }),
    ];
    const g = findGaps(lines, "2026-12");
    expect(g.map((x) => x.quarter)).toEqual(["FY26-Q2", "FY26-Q4"]);
    expect(g[0]?.noRevenue).toBe(true);
    expect(g[1]?.missing).toBe(4);
  });
  it("a line that simply started later is not a gap, nor is the future", () => {
    const lines = [line({ std: "REV_OPS", values: q(["FY26-Q1", "FY26-Q2", "FY26-Q3"]) }), line({ values: q(["FY26-Q3", "FY28-Q4"]) })];
    expect(findGaps(lines, "2026-12")).toEqual([]);
  });
});

describe("targeted fill: the files", () => {
  const f = (name: string, quarter: string, kind = "MIS", day = 1): FillFile => ({ id: name, name, kind, quarter, uploadedAt: new Date(Date.UTC(2026, 0, day)) });
  const files = [
    f("MIS_Jul 2025.xlsx", "FY26-Q2"),
    f("MIS_Dec 2025.xlsx", "FY26-Q3"),
    f("MIS_Feb 2026.xlsx", "FY26-Q4"),
    f("Results Note_Q2FY26.pdf", "FY26-Q2", "RESULT_NOTE"),
    f("MIS_Aug 2026.xlsx", "FY27-Q2"),
    f("Kimbal MIS Data_October'26.xlsx", "FY27-Q3"),
    f("CPPL CFS FY 25-26.pdf", "FY26-Q4"),
  ];
  it("one file per gap (the last of its year), the latest MIS, statements for the quarter", () => {
    const picked = pickFillFiles(files, ["FY26-Q2", "FY26-Q4"]).map((p) => p.file.name);
    expect(picked).toEqual(["MIS_Feb 2026.xlsx", "CPPL CFS FY 25-26.pdf", "Kimbal MIS Data_October'26.xlsx"]);
  });
  it("adds the latest file that dropped a same-name table", () => {
    const picked = pickFillFiles(files, [], new Set(["MIS_Dec 2025.xlsx", "MIS_Aug 2026.xlsx"])).map((p) => p.file.name);
    expect(picked).toEqual(["MIS_Aug 2026.xlsx", "Kimbal MIS Data_October'26.xlsx"]);
  });
  it("a gap with no file of its year takes the same quarter a year later, never another quarter", () => {
    const fs = [f("PL - APRIL TO JUNE.xlsx", "FY27-Q1"), f("Result_Q3FY27.pdf", "FY27-Q3", "RESULT_NOTE"), f("MIS_Mar 2027.xlsx", "FY27-Q4")];
    expect(pickFillFiles(fs, ["FY26-Q3"]).map((p) => p.why)).toEqual(["covers FY26-Q3", "latest MIS (five years of history)"]);
    expect(pickFillFiles(fs, ["FY26-Q3"])[0]?.file.name).toBe("Result_Q3FY27.pdf");
    expect(pickFillFiles([f("PL - APRIL TO JUNE.xlsx", "FY27-Q1")], ["FY26-Q3"]).map((p) => p.why)).toEqual(["latest MIS (five years of history)"]);
  });
});
