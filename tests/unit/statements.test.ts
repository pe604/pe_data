import { describe, expect, it } from "vitest";
import { buildRatios, buildTable, defaultRange, endMonth, figure, inRange, lastQuarter, partialQuarter, periodsFor, quarterOfMonth, tabOf, visibleRows, workedEbitda, yearOfMonth, type StatementLine } from "@/lib/domain/statements";

describe("EBITDA worked out from statements (SPEC §15.17)", () => {
  const l = (id: string, std: string | null, values: Record<string, number>): StatementLine => ({ id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values });
  it("is PBT + finance cost + depreciation − other income where the files give no EBITDA", () => {
    const e = workedEbitda([l("p", "PBT", { FY25: 10, FY26: 12 }), l("f", "FIN_COST", { FY25: 3, FY26: 4 }), l("d", "DEP", { FY25: 2, FY26: 2 }), l("o", "OTHER_INC", { FY26: 1 })]);
    expect(e?.values).toEqual({ FY25: 15, FY26: 17 });
  });
  it("is not worked out when the files give an EBITDA, or a part is missing", () => {
    expect(workedEbitda([l("e", "EBITDA", { FY26: 5 }), l("p", "PBT", { FY26: 1 }), l("f", "FIN_COST", { FY26: 1 }), l("d", "DEP", { FY26: 1 })])).toBeNull();
    expect(workedEbitda([l("p", "PBT", { FY26: 1 }), l("f", "FIN_COST", { FY26: 1 })])).toBeNull();
  });
});

// A made-up company: six months of P&L, a revenue split, a debt balance and one operating metric.
let order = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: p.label ?? "x", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: order++, values: {}, ...p });
const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const series = (xs: number[]) => Object.fromEntries(months.map((m, i) => [m, xs[i] ?? 0]));
const lines: StatementLine[] = [
  line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", values: series([10, 10, 10, 12, 12, 12]) }),
  line({ id: "goods", section: "P&L – Revenue from operations", label: "Sale of goods", values: series([7, 7, 7, 8, 8, 8]) }),
  line({ id: "svc", section: "P&L – Revenue from operations", label: "Sale of services", values: series([3, 3, 3, 4, 4, 4]) }),
  line({ id: "ebitda", label: "EBITDA", std: "EBITDA", values: series([2, 2, 2, 3, 3, 3]) }),
  line({ id: "pat", label: "Profit after tax", std: "PAT", values: series([1, 1, 1, 1.5, 1.5, 1.5]) }),
  line({ id: "debt", section: "Debt", label: "Total debt", std: "DEBT", kind: "STOCK", values: series([50, 49, 48, 47, 46, 45]) }),
  line({ id: "units", section: "Production", label: "Meters produced", unit: "NUM", unitLabel: "units", values: series([100, 110, 120, 130, 140, 150]) }),
];

describe("periods (SPEC §15.17)", () => {
  it("knows the FY quarter and year of a month, and a period's last month", () => {
    expect(quarterOfMonth("2026-04")).toBe("FY27-Q1");
    expect(quarterOfMonth("2026-12")).toBe("FY27-Q3");
    expect(quarterOfMonth("2027-03")).toBe("FY27-Q4");
    expect(yearOfMonth("2027-03")).toBe("FY27");
    expect(endMonth("FY27-Q2")).toBe("2026-09");
    expect(endMonth("FY27")).toBe("2027-03");
    expect(endMonth("FY27-H1")).toBe("2026-09");
    expect(endMonth("YTD-2026-06")).toBe("2026-06");
  });
  it("offers only periods with figures, saved or worked out", () => {
    expect(periodsFor("M", lines)).toEqual(months);
    expect(periodsFor("Q", lines)).toEqual(["FY27-Q1", "FY27-Q2"]);
    expect(periodsFor("Y", lines)).toEqual([]); // half a year is not a year
  });
  it("defaults to the latest periods and keeps a chosen range in order", () => {
    expect(defaultRange("M", months)).toEqual({ from: "2026-04", to: "2026-09" });
    expect(inRange(months, "2026-08", "2026-05", "M")).toEqual(["2026-05", "2026-06", "2026-07", "2026-08"]);
    expect(inRange(months, "nope", null, "M")).toEqual(months);
  });
});

describe("tables", () => {
  it("puts each line on its statement", () => {
    expect(tabOf(lines[0] as StatementLine)).toBe("pnl");
    expect(tabOf(lines[5] as StatementLine)).toBe("bs");
    expect(tabOf(lines[6] as StatementLine)).toBe("ops");
    expect(tabOf({ std: null, section: "Cash flow statement", kind: "FLOW", unit: "INR_CR" })).toBe("cf");
  });
  it("works out quarters from months, adds margins, and puts parts under their total", () => {
    const rows = buildTable(lines, "pnl", ["FY27-Q1", "FY27-Q2"], new Set(["ebitda|FY27-Q2"]), true);
    const rev = rows.find((r) => r.id === "rev");
    expect(rev?.cells.map((c) => c.value)).toEqual([30, 36]);
    expect(rev?.cells[0]?.how).toMatch(/Apr|2026-04|\+/);
    expect(rev?.key).toBe(true);
    expect(rev?.children).toEqual(["goods", "svc"]);
    expect(rows.find((r) => r.id === "goods")?.depth).toBe(1);
    const margin = rows.find((r) => r.id === "ebitda:margin");
    expect(margin?.cells.map((c) => Math.round((c.value ?? 0) * 10) / 10)).toEqual([20, 25]);
    expect(rows.find((r) => r.id === "ebitda")?.cells[1]?.issue).toBe(true);
    // An issue on a month shows on its quarter
    const monthly = buildTable(lines, "pnl", ["FY27-Q1", "FY27-Q2"], new Set(["ebitda|2026-09"]));
    expect(monthly.find((r) => r.id === "ebitda")?.cells.map((c) => c.issue)).toEqual([false, true]);
    // As Screener: YoY growth under revenue (none here: no year-earlier figures), then the parts.
    expect(rows.map((r) => r.id).slice(0, 5)).toEqual(["rev", "rev:growth", "goods", "svc", "ebitda"]);
    expect(rows.find((r) => r.id === "rev:growth")?.cells.every((c) => c.value === null)).toBe(true);
  });
  it("never makes a standard line a part of the company's own line, however the figures add up", () => {
    // Made up: "Revenue from metering" = revenue from operations + component sales, figure for figure
    const own: StatementLine[] = [
      line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", values: series([10, 10, 10, 12, 12, 12]) }),
      line({ id: "comp", label: "Sale of components", values: series([1, 1, 1, 1, 1, 1]) }),
      line({ id: "meter", label: "Revenue from metering", values: series([11, 11, 11, 13, 13, 13]) }),
    ];
    const t = buildTable(own, "pnl", ["FY27-Q1", "FY27-Q2"], new Set(), false, { keep: new Set() });
    expect(t.find((r) => r.id === "rev")?.depth).toBe(0);
    expect(t.find((r) => r.id === "rev")?.parent).toBeNull();
  });
  it("opens total expenses to its standard parts, and works out ratios from the balance sheet", () => {
    const more: StatementLine[] = [
      ...lines,
      line({ id: "exp", label: "Total expenses", std: "TOTAL_EXP", values: series([8, 8, 8, 9, 9, 9]) }),
      line({ id: "emp", label: "Employee cost", std: "EMPLOYEE", values: series([3, 3, 3, 3, 3, 3]) }),
      line({ id: "recv", section: "Working capital", label: "Trade receivables", std: "RECEIVABLES", kind: "STOCK", values: series([10, 10, 10, 12, 12, 12]) }),
    ];
    const t = buildTable(more, "pnl", ["FY27-Q2"]);
    expect(t.find((r) => r.id === "exp")?.children).toEqual(["emp"]);
    const r = buildRatios(more, ["FY27-Q2"]);
    // Receivables 12 over revenue 36 a quarter (144 a year), × 365
    expect(r.find((x) => x.label === "Debtor days")?.cells[0]?.value).toBeCloseTo((12 / 144) * 365);
    expect(r.find((x) => x.label === "ROE %")).toBeUndefined(); // no net worth: not shown
  });
  it("shows balances at the period's last month and hides parts until opened", () => {
    const bs = buildTable(lines, "bs", ["FY27-Q1", "FY27-Q2"]);
    expect(bs.find((r) => r.id === "debt")?.cells.map((c) => c.value)).toEqual([48, 45]);
    const rows = buildTable(lines, "pnl", ["FY27-Q1", "FY27-Q2"]);
    expect(visibleRows(rows, new Set()).map((r) => r.id)).not.toContain("goods");
    expect(visibleRows(rows, new Set(["rev"])).map((r) => r.id)).toContain("goods");
  });
  it("gives TTM only with four quarters in", () => {
    const rows = buildTable(lines, "pnl", ["FY27-Q1", "FY27-Q2"], new Set(), true);
    expect(rows.find((r) => r.id === "rev")?.ttm).toBeNull();
  });
});

describe("a partial quarter (2026-12-09)", () => {
  const mk = (id: string, kind: StatementLine["kind"], values: Record<string, number>): StatementLine => ({ id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind, std: null, entity: "", sortOrder: 0, values });
  const q1 = { "2026-04": 1, "2026-05": 2, "2026-06": 3 };
  it("is the months after the last whole quarter, as one column, never a quarter", () => {
    const rev = mk("rev", "FLOW", { ...q1, "2026-07": 4 });
    expect(partialQuarter([rev])).toEqual({ key: "2026-07", label: "Jul-26 (1 of 3 months)" });
    expect(periodsFor("Q", [rev])).toEqual(["FY27-Q1"]);
    const two = mk("rev", "FLOW", { ...q1, "2026-07": 4, "2026-08": 5 });
    expect(partialQuarter([two])).toEqual({ key: "QTD-2026-08", label: "Jul–Aug-26 (2 of 3 months)" });
    expect(figure(two, "QTD-2026-08")?.value).toBe(9);
    expect(figure(mk("villas", "STOCK", { "2026-07": 10, "2026-08": 12 }), "QTD-2026-08")?.value).toBe(12);
    expect(endMonth("QTD-2026-08")).toBe("2026-08");
  });
  it("is none when the latest month ends a quarter, the quarter has its own figure, or after the cut-off", () => {
    expect(partialQuarter([mk("rev", "FLOW", q1)])).toBeNull();
    expect(partialQuarter([mk("rev", "FLOW", { ...q1, "2026-07": 4, "FY27-Q2": 15 })])).toBeNull();
    expect(partialQuarter([mk("rev", "FLOW", { ...q1, "2026-07": 4 })], "2026-06")).toBeNull();
  });
  it("leaves TTM on the last whole quarter", () => {
    expect(lastQuarter(["FY26-Q4", "FY27-Q1", "2026-07"])).toBe("FY27-Q1");
    expect(lastQuarter(["2026-07"])).toBe("");
  });
});