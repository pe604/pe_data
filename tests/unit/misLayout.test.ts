import { describe, expect, it } from "vitest";
import { buildMisLayout, cellPeriod, misTableRows, tieScore, type LayoutCell, type LayoutSheetIn } from "@/lib/domain/misLayout";
import type { StatementLine } from "@/lib/domain/statements";

// Made-up figures only.
const t = (text: string, extra: Partial<LayoutCell> = {}): LayoutCell => ({ text, num: null, pct: false, ...extra });
const n = (num: number): LayoutCell => ({ text: String(num), num, pct: false });
const sheet = (name: string, rows: [number, [string, LayoutCell][]][]): LayoutSheetIn => ({ name, rows: new Map(rows.map(([r, cells]) => [r, new Map(cells)])) });

const grid = sheet("Financials", [
  [2, [["B", t("Particulars")], ["C", t("Unit")], ["D", t("FY26-Q1")], ["E", t("FY26-Q2")], ["F", t("FY26-Q3")]]],
  [3, [["B", t("Business", { bold: true })]]],
  [4, [["B", t("Revenue", { bold: true })], ["C", t("INR cr")], ["D", n(10)], ["E", n(12)], ["F", n(14)]]],
  [5, [["B", t("Product A", { indent: 1 })], ["C", t("INR cr")], ["D", n(6)], ["E", n(7)], ["F", n(8)]]],
  [6, [["B", t("Others", { indent: 1 })], ["C", t("INR cr")], ["D", n(4)], ["E", n(5)], ["F", n(6)]]],
  [8, [["B", t("Margin")], ["C", t("%")], ["D", { text: "20%", num: 0.2, pct: true }], ["E", { text: "25%", num: 0.25, pct: true }], ["F", { text: "30%", num: 0.3, pct: true }]]],
]);

describe("cellPeriod", () => {
  it("reads date cells as months and headers as periods", () => {
    expect(cellPeriod("2026-07-31")).toBe("2026-07");
    expect(cellPeriod("FY26-Q1")).toBe("FY26-Q1");
    expect(cellPeriod("Particulars")).toBeNull();
  });
});

describe("tieScore", () => {
  it("finds the scale at which figures tie", () => {
    expect(tieScore({ a: 1, b: 2 }, [{ a: 100, b: 200 }])).toMatchObject({ factor: 100, tied: 2, shared: 2 });
  });
  it("does not count periods where both are zero", () => {
    expect(tieScore({ a: 0, b: 0, c: 5 }, [{ a: 0, b: 0, c: 5 }])).toMatchObject({ tied: 1, shared: 1 });
  });
  it("does not tie tiny figures at a tiny scale", () => {
    expect(tieScore({ a: 11, b: 13, c: 17 }, [{ a: 0.012, b: 0.009, c: 0.011 }]).tied).toBeLessThan(3);
  });
});

describe("buildMisLayout", () => {
  const cands = [
    { id: "rev", label: "Revenue from operations", unit: "INR_CR", values: [{ "FY26-Q1": 10, "FY26-Q2": 12, "FY26-Q3": 14, "FY25-Q4": 9 }] },
    { id: "a", label: "Product A", unit: "INR_CR", values: [{ "FY26-Q1": 6, "FY26-Q2": 7, "FY26-Q3": 8 }] },
    // A sparse line read for only three periods still ties when all three do.
    { id: "oth", label: "Other revenue", unit: "INR_CR", values: [{ "FY26-Q1": 4, "FY26-Q2": 5, "FY26-Q3": 6 }] },
    { id: "m", label: "EBITDA margin", unit: "PCT", values: [{ "FY26-Q1": 20, "FY26-Q2": 25, "FY26-Q3": 30 }] },
  ];
  const layout = buildMisLayout({ id: "f1", name: "MIS.xlsx" }, [grid], cands);

  it("keeps the sheet's order, headings and indents, and ties rows by figures", () => {
    const rows = layout.sheets[0]?.rows ?? [];
    expect(rows.map((r) => [r.kind, r.label, r.depth, r.lineId])).toEqual([
      ["head", "Business", 0, null],
      ["line", "Revenue", 0, "rev"],
      ["line", "Product A", 1, "a"],
      ["line", "Others", 1, "oth"],
      ["line", "Margin", 0, "m"],
    ]);
    expect(layout.matched).toBe(4);
  });

  it("fills older periods from the line and keeps the file's own where the line has none", () => {
    const lines: StatementLine[] = [
      { id: "rev", section: "P&L", label: "Revenue from operations", unit: "INR_CR", kind: "FLOW", std: "REV_OPS", entity: "", unitLabel: null, sortOrder: 0, values: { "FY25-Q4": 9, "FY26-Q1": 10 } },
    ];
    const rows = misTableRows(layout, lines, ["FY25-Q4", "FY26-Q2"], new Set());
    const rev = rows.find((r) => r.label === "Revenue");
    expect(rev?.cells.map((c) => c.value)).toEqual([9, 12]);
    expect(rev?.cells[1]?.how).toBe("From MIS.xlsx");
    expect(rows[0]?.group).toBe("Financials");
    expect(rows.every((r) => r.pinned)).toBe(true);
  });
});
