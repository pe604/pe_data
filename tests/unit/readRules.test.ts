import { describe, expect, it } from "vitest";
import { columnHeaders, columnSkip, copyRepeats, pickColumns, readingProfileZ, rowDrop, sheetUse, type HeaderCell } from "@/lib/domain/readRules";
import { adjustedHeadline, partsProblems, type PnlSpecRow } from "@/lib/domain/pnlSpec";
import { buildMisLayout, type LayoutCell } from "@/lib/domain/misLayout";
import type { StatementLine } from "@/lib/domain/statements";

// Made-up layouts and figures only.
const grid = (rows: Record<number, Record<string, string | number>>) =>
  new Map(
    Object.entries(rows).map(([r, cells]) => [
      Number(r),
      new Map<string, HeaderCell & LayoutCell>(Object.entries(cells).map(([c, v]) => [c, typeof v === "number" ? { text: String(v), num: v, pct: false } : { text: v, num: null, pct: false }])),
    ]),
  );

describe("sheets", () => {
  it("skips projection, plan and assumption sheets; dashboards and summaries are copies, a P&L summary is not", () => {
    expect(sheetUse("3-Year Projection")).toBe("skip");
    expect(sheetUse("Assumptions")).toBe("skip");
    expect(sheetUse("Business Plan")).toBe("skip");
    expect(sheetUse("Dashboard New")).toBe("copy");
    expect(sheetUse("Investor Summary")).toBe("copy");
    expect(sheetUse("PL Summary")).toBe("read");
    expect(sheetUse("Overall PnL")).toBe("read");
  });

  it("follows a profile: only these sheets (any dash), or sheets to skip and copies", () => {
    const only = readingProfileZ.parse({ only: ["Monthly FY 2026-27", "Financials — Actual"] });
    expect(sheetUse("Financials - Actual", only)).toBe("read");
    expect(sheetUse("Investor Summary", only)).toBe("skip");
    const p = readingProfileZ.parse({ skipSheets: ["^Revenue by"], copySheets: ["LODR"] });
    expect(sheetUse("Revenue by Customer", p)).toBe("skip");
    expect(sheetUse("LODR Statement", p)).toBe("copy");
  });

  it("refuses a profile with a broken pattern", () => {
    expect(readingProfileZ.safeParse({ skipSheets: ["("] }).success).toBe(false);
  });
});

describe("columns", () => {
  it("skips budget, plan, projection, YTD, growth, % and total columns", () => {
    for (const h of ["Apr 26 B-Plan", "Budget", "FY28E", "6m actual + 6m projected", "FY27 YTD", "Growth %", "%", "as % of revenue", "Total"]) expect(columnSkip([h]), h).not.toBeNull();
    for (const h of ["Apr-26", "Q1 FY26-27", "INR", "FY 2025-26", "Actual"]) expect(columnSkip([h]), h).toBeNull();
  });

  it("carries a group heading over the months under it", () => {
    const rows = grid({ 5: { B: "Particulars", C: "ACTUAL — H1", F: "PROJECTION — H2" }, 6: { C: "Apr-26", D: "May-26", E: "Jun-26", F: "Jul-26", G: "Aug-26" } });
    const h = columnHeaders(rows, [5, 6], ["C", "D", "E", "F", "G"]);
    expect(h.get("D")?.carried).toEqual(["ACTUAL — H1"]);
    expect(h.get("G")?.carried).toEqual(["PROJECTION — H2"]);
    const cols = ["C", "D", "E", "F", "G"].map((col, i) => ({ col, period: `2026-0${4 + i}` }));
    expect(pickColumns(cols, h, "2026-12").keep.map((c) => c.col)).toEqual(["C", "D", "E"]);
  });

  it("takes a dated month header's month, whatever the model guessed (headers built +30 days)", () => {
    const rows = grid({ 3: { B: "INR mn", C: "2026-01-29", D: "2026-02-01", E: "2026-03-03", F: "2026-04-02" } });
    const h = columnHeaders(rows, [3], ["C", "D", "E", "F"]);
    const guessed = [
      { col: "C", period: "2026-01" },
      { col: "D", period: "2026-01" },
      { col: "E", period: "2026-02" },
      { col: "F", period: "2026-03" },
    ];
    expect(pickColumns(guessed, h, "2026-12").keep.map((c) => c.period)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
  });

  it("reads 'Apr-25' that Excel stored as 25 Apr of the typing year as Apr 2025", () => {
    const rows = grid({ 5: { B: "Particulars", D: "2026-11-25", E: "2026-12-25", F: "2026-01-26", G: "2026-02-26" } });
    const h = columnHeaders(rows, [5], ["D", "E", "F", "G"]);
    const cols = ["D", "E", "F", "G"].map((col) => ({ col, period: "2026-01" }));
    expect(pickColumns(cols, h, "2026-12").keep.map((c) => c.period)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    // Month ends (30th, 31st) are real dates.
    const ends = columnHeaders(grid({ 3: { C: "2026-04-30", D: "2026-05-31", E: "2026-06-30" } }), [3], ["C", "D", "E"]);
    expect(pickColumns(["C", "D", "E"].map((col) => ({ col, period: "2026-01" })), ends, "2026-12").keep.map((c) => c.period)).toEqual(["2026-04", "2026-05", "2026-06"]);
  });
  it("drops prior-year comparatives, totals of the months given, and periods not ended", () => {
    const rows = grid({ 3: { C: "2026-04-30", D: "Apr 26 B-Plan", E: "2025-04-30", F: "2026-05-31", G: "2025-05-31", H: "FY27", I: "2026-12-31" } });
    const h = columnHeaders(rows, [3], ["C", "D", "E", "F", "G", "H", "I"]);
    const cols = [
      { col: "C", period: "2026-04" },
      { col: "D", period: "2026-04" },
      { col: "E", period: "2025-04" },
      { col: "F", period: "2026-05" },
      { col: "G", period: "2025-05" },
      { col: "H", period: "FY27" },
      { col: "I", period: "2026-12" },
    ];
    const { keep, skipped } = pickColumns(cols, h, "2026-12");
    expect(keep.map((c) => c.col)).toEqual(["C", "F"]);
    expect(Object.fromEntries(skipped.map((s) => [s.col, s.why]))).toEqual({ D: "not an actual", E: "prior year", G: "prior year", H: "a total of its months", I: "not ended" });
  });

  it("keeps a quarter's prior-year column out but a year with no quarters of its own in", () => {
    const h = columnHeaders(grid({ 4: { B: "Q1 FY26-27", C: "Q1 FY25-26", D: "FY 25-26" } }), [4], ["B", "C", "D"]);
    const { keep } = pickColumns([{ col: "B", period: "FY27-Q1" }, { col: "C", period: "FY26-Q1" }, { col: "D", period: "FY26" }], h, "2026-12");
    expect(keep.map((c) => c.period)).toEqual(["FY27-Q1", "FY26"]);
  });
});

describe("rows", () => {
  it("drops 'as % of revenue' and check rows, and the profile's list", () => {
    expect(rowDrop("P&L", "COGS as % of Net Revenue", null)).not.toBeNull();
    expect(rowDrop("P&L", "Sumcheck", null)).not.toBeNull();
    expect(rowDrop("P&L", "Gross margin %", null)).toBeNull();
    expect(rowDrop("P&L", "Growth mom %", null)).not.toBeNull();
    expect(rowDrop("P&L", "YoY Growth %", null)).not.toBeNull();
    const p = readingProfileZ.parse({ drop: [{ sheet: "Employee", label: ".", unless: "total" }, { label: "petty cash" }] });
    expect(rowDrop("FY27 Employee Count", "Administration", p)).not.toBeNull();
    expect(rowDrop("FY27 Employee Count", "Total employees", p)).toBeNull();
    expect(rowDrop("Retail Pnl", "Petty cash", p)).not.toBeNull();
    expect(rowDrop("Overall PnL", "Administration", p)).toBeNull();
  });

  it("drops a summary's row that repeats a source row, by name or by figures", () => {
    const out = copyRepeats([
      { copy: false, label: "Total expenses", unit: "INR_CR", values: { "FY27-Q1": 10, "FY26": 40 } },
      { copy: true, label: "Total expenses", unit: "INR_CR", values: { "FY27-Q1": 10 } },
      { copy: true, label: "Opex", unit: "INR_CR", values: { "FY27-Q1": 10, "FY26": 40 } },
      { copy: true, label: "Order book", unit: "INR_CR", values: { "FY27-Q1": 300 } },
    ]);
    expect([...out]).toEqual([1, 2]);
  });
});

describe("the layout follows the same column rules", () => {
  it("never reads a B-Plan or prior-year column as the month", () => {
    const sheet = {
      name: "PL Summary",
      rows: grid({
        3: { B: "Particulars", C: "2026-04-30", D: "Apr 26 B-Plan", E: "2025-04-30", F: "2026-05-31", G: "May 26 B-Plan", H: "2025-05-31", I: "2026-06-30" },
        4: { B: "Net sales", C: 100, D: 999, E: 80, F: 110, G: 999, H: 90, I: 120 },
        5: { B: "Gross profit", C: 40, D: 99, E: 30, F: 44, G: 99, H: 33, I: 48 },
        7: { B: "EBITDA", C: 10, D: 99, E: 8, F: 11, G: 99, H: 9, I: 12 },
        6: { B: "Cost as % of Net Revenue", C: 90, D: 90, E: 90, F: 90, G: 90, H: 90, I: 90 },
      }),
    };
    const cands = [
      { id: "ns", label: "Net sales", unit: "INR_CR", values: [{ "2026-04": 100, "2026-05": 110, "2026-06": 120 }] },
      { id: "g", label: "Gross profit", unit: "INR_CR", values: [{ "2026-04": 40, "2026-05": 44, "2026-06": 48 }] },
      { id: "e", label: "EBITDA", unit: "INR_CR", values: [{ "2026-04": 10, "2026-05": 11, "2026-06": 12 }] },
    ];
    const l = buildMisLayout({ id: "f", name: "Made up.xlsx" }, [sheet, { ...sheet, name: "Dashboard" }], cands, { asOf: "2026-12" });
    expect(l.sheets.map((s) => s.name)).toEqual(["PL Summary"]);
    expect(l.sheets[0]?.rows.map((r) => `${r.label}:${r.lineId}`)).toEqual(["Net sales:ns", "Gross profit:g", "EBITDA:e"]);
  });
});

describe("the P&L: adjusted EBITDA headline, and totals checked", () => {
  const row = (id: string, label: string, line?: string): PnlSpecRow => ({ id, label, ...(line ? { line } : {}) });
  it("puts the one-offs and the reported EBITDA under the adjusted EBITDA", () => {
    const out = adjustedHeadline([row("r", "Revenue"), row("a", "Adjusted EBITDA"), row("o1", "One-time cost"), row("o2", "ESOP liquidation"), row("e", "EBITDA"), row("d", "Depreciation")]);
    expect(out.map((r) => r.id)).toEqual(["r", "a", "d"]);
    expect(out[1]).toMatchObject({ key: true });
    expect(out[1]?.children?.map((r) => r.label)).toEqual(["One-time cost", "ESOP liquidation", "EBITDA (reported)"]);
    expect(adjustedHeadline([row("r", "Revenue"), row("e", "EBITDA")]).map((r) => r.id)).toEqual(["r", "e"]);
  });

  it("says where a total isn't the sum of its parts", () => {
    const l = (id: string, values: Record<string, number>): StatementLine => ({ id, section: "", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std: null, entity: "", sortOrder: 0, values });
    const byId = new Map([l("t", { "FY27-Q1": 10, "FY27-Q2": 12 }), l("a", { "FY27-Q1": 6, "FY27-Q2": 6 }), l("b", { "FY27-Q1": 4, "FY27-Q2": 4 })].map((x) => [x.id, x]));
    const rows: PnlSpecRow[] = [{ id: "t", label: "Revenue", line: "t", children: [row("a", "A", "a"), row("b", "B", "b")] }];
    expect(partsProblems(rows, byId)).toEqual(["Revenue ≠ the sum of its parts in FY27-Q2"]);
  });
});
