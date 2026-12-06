import { describe, expect, it } from "vitest";
import { checkSegments, dropSpikes, keyFigures, kpiRows, MAX_KEY_FIGURES, planZ, type Metric } from "@/lib/domain/dashPlan";
import { activityOf, buildTable, fitColumns, foldAll, groupCashFlow, visibleRows, windowOf, type StatementLine, type TableRow } from "@/lib/domain/statements";

// Made-up figures only (no company's real numbers).
let order = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: p.label ?? "x", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: order++, values: {}, ...p });
const qs = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4"];
const vals = (xs: (number | null)[]) => Object.fromEntries(qs.flatMap((q, i) => (xs[i] === null || xs[i] === undefined ? [] : [[q, xs[i] as number]])));

const rev = line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", values: vals([100, 110, 120, 130]) });
const segA = line({ id: "a", section: "Revenue", label: "Meters", values: vals([70, 77, 84, 91]) });
const segB = line({ id: "b", section: "Revenue", label: "Services", values: vals([30, 33, 36, 39]) });
const odd = line({ id: "odd", section: "Revenue", label: "One customer", values: vals([5, 5, 5, 5]) });

describe("revenue segments (Screener's Sales +)", () => {
  it("keeps parts that add up to revenue, drops a split that doesn't", () => {
    expect(checkSegments(["a", "b"], [rev, segA, segB])).toEqual(["a", "b"]);
    expect(checkSegments(["a", "odd"], [rev, segA, odd])).toEqual([]); // 96 of 130: not revenue's split
    expect(checkSegments(["a"], [rev, segA])).toEqual([]); // one part is no split
    expect(checkSegments(["rev", "a", "b"], [rev, segA, segB])).toEqual(["a", "b"]);
  });
  it("puts the segments under revenue in the P&L, closed until opened", () => {
    const rows = buildTable([rev, segA, segB], "pnl", qs, new Set(), false, undefined, ["a", "b"]);
    const r = rows.find((x) => x.id === "rev") as TableRow;
    expect(r.children).toEqual(["a", "b"]);
    expect(visibleRows(rows, new Set()).map((x) => x.id)).not.toContain("a");
    expect(visibleRows(rows, new Set(["rev"])).map((x) => x.id)).toContain("a");
  });
  it("old stored plans without segments still parse", () => {
    expect(planZ.parse({ business: "", metrics: [], charts: [] }).segments).toEqual([]);
  });
});

describe("KPIs: a few, by their analyst names", () => {
  const users = line({ id: "u", section: "Key metrics", label: "Active Investors", unit: "NUM", kind: "STOCK", unitLabel: "000s", values: vals([1860, 1917, 32.3, 2013]) });
  const aum = line({ id: "aum", section: "Key metrics", label: "Assets in smallcases", kind: "STOCK", values: vals([20000, 22000, 24000, 26000]) });
  const m = (p: Partial<Metric>): Metric => ({ id: "m", label: "M", as: "VALUE", line: null, num: null, den: null, why: "", ...p });
  it("one bad reading is blanked for cards and charts, not the whole KPI", () => {
    expect(dropSpikes([1860, 1917, 32.3, 2013])).toEqual([1860, 1917, null, 2013]);
    expect(dropSpikes([10, 100, 1000])).toEqual([10, 100, 1000]); // real tenfold growth stays
  });
  it("rows carry the plan's label, the North Star in bold, and where each figure came from", () => {
    const rows = kpiRows([m({ id: "aum", label: "Assets on platform", line: "aum" }), m({ id: "rpu", label: "AUM per investor", as: "PER_UNIT", num: "aum", den: "u" })], [aum, users], qs);
    expect(rows.map((r) => r.label)).toEqual(["Assets on platform", "AUM per investor"]);
    expect(rows[0]?.key).toBe(true);
    expect(rows[0]?.cells[0]?.how).toContain("Assets in smallcases");
    expect(rows[1]?.unit).toBe("INR");
  });
  it("at most eight cards on top", () => {
    const many = Array.from({ length: 12 }, (_, i) => line({ id: `k${i}`, section: "Key metrics", label: `K${i}`, unit: "NUM", kind: "STOCK", values: vals([1, 2, 3, 4 + i]) }));
    const extra = many.map((l) => m({ id: l.id, label: l.label, line: l.id }));
    expect(keyFigures([rev, ...many], qs, "Q", extra).length).toBe(MAX_KEY_FIGURES);
  });
  it("every card shows the same quarter; one with no figure for it shows the last it has", () => {
    const last = qs[qs.length - 1] ?? "";
    const cash = line({ id: "c", section: "Balance sheet", label: "Cash", std: "CASH", kind: "STOCK", values: Object.fromEntries(qs.slice(0, -1).map((q, i) => [q, 1 + i])) });
    const f = keyFigures([rev, cash], qs, "Q");
    expect(f.map((x) => x.period)).toEqual([last, last]);
    expect(f[1]?.value).toBeNull();
    expect(f[1]?.last?.period).toBe(qs[qs.length - 2]);
  });
  it("every other line folds under one closed row", () => {
    const rows = foldAll(buildTable([aum, users], "ops", qs), "ops:all", (n) => `All lines (${n})`);
    expect(rows[0]?.label).toBe("All lines (2)");
    expect(visibleRows(rows, new Set()).map((r) => r.id)).toEqual(["ops:all"]);
  });
});

describe("cash flow, grouped as Screener", () => {
  const cf = (label: string, xs: number[], std: string | null = null) => line({ id: label, section: "Cash flow", label, std, values: vals(xs) });
  const lines = [
    cf("Net cash from operating activities", [50, 60, 70, 80]),
    cf("Changes in trade receivables", [-10, -5, -5, -5]),
    cf("Income tax paid", [-3, -3, -3, -3]),
    cf("Purchase of property, plant and equipment", [-20, -20, -25, -30]),
    cf("Net cash used in investing activities", [-25, -22, -28, -35]),
    cf("Proceeds from borrowings", [10, 0, 0, 5]),
    cf("Net cash from financing activities", [5, -10, -10, -5]),
  ];
  it("knows each line's activity", () => {
    expect(activityOf("Proceeds from borrowings")).toBe("fin");
    expect(activityOf("Purchase of fixed assets")).toBe("inv");
    expect(activityOf("Changes in trade receivables")).toBe("op");
  });
  it("totals on top, their lines under them, then net cash flow and free cash flow", () => {
    const rows = buildTable(lines, "cf", qs);
    const top = rows.filter((r) => r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Cash from operating activities", "Cash from investing activities", "Cash from financing activities", "Net cash flow", "Free cash flow"]);
    expect(rows.find((r) => r.id === "cf:net")?.cells[0]?.value).toBe(50 - 25 + 5);
    expect(rows.find((r) => r.id === "cf:fcf")?.cells[3]?.value).toBe(80 - 30);
    expect(visibleRows(rows, new Set()).some((r) => r.label === "Income tax paid")).toBe(false);
  });
  it("a lone capex line is left as it is", () => {
    const only = [cf("Capex", [-20, -20, -25, -30])];
    const rows = buildTable(only, "cf", qs);
    expect(groupCashFlow(rows, qs)).toEqual(rows);
  });
});

describe("columns that fit the screen", () => {
  it("8 quarters on a wide screen, fewer on a laptop or phone, never fewer than 3", () => {
    expect(fitColumns(1500, "Q", 230, 88, 1)).toBe(8);
    expect(fitColumns(900, "Q", 190, 88, 1)).toBe(7);
    expect(fitColumns(360, "Q", 140)).toBe(3);
    expect(fitColumns(2400, "Y", 230)).toBe(10);
  });
  it("the window ends at the latest period and steps back", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    expect(windowOf(xs, 8, 0).items).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(windowOf(xs, 8, 7)).toEqual({ items: [1, 2, 3, 4, 5, 6, 7, 8], start: 0, back: 4 });
  });
});

import { checkPnl } from "@/lib/domain/dashPlan";

describe("the P&L as the business reads it (consumer: CM1, CM2)", () => {
  const rv = line({ id: "rv", label: "Revenue from operations", std: "REV_OPS", values: vals([100, 100, 100, 100]) });
  const dc = line({ id: "dc", section: "Unit economics", label: "Direct Costs", values: vals([20, 20, 20, 20]) });
  const cm1 = line({ id: "cm1", section: "Unit economics", label: "Contribution Margin 1 (CM1)", values: vals([80, 80, 80, 80]) });
  const cm1p = line({ id: "cm1p", section: "Unit economics", label: "CM1 %", unit: "PCT", kind: "RATIO", values: vals([80, 80, 80, 80]) });
  const mk = line({ id: "mk", section: "Unit economics", label: "Sales & Marketing Costs", values: vals([30, 30, 30, 30]) });
  const perf = line({ id: "perf", section: "Unit economics", label: "Performance Marketing", values: vals([20, 20, 20, 20]) });
  const brand = line({ id: "brand", section: "Unit economics", label: "Brand Marketing", values: vals([10, 10, 10, 10]) });
  const cm2 = line({ id: "cm2", section: "Unit economics", label: "Contribution Margin 2 (CM2)", values: vals([50, 50, 50, 50]) });
  const fx = line({ id: "fx", section: "Unit economics", label: "Fixed Costs", values: vals([40, 40, 40, 40]) });
  const eb = line({ id: "eb", label: "EBITDA", std: "EBITDA", values: vals([10, 10, 10, 10]) });
  const te = line({ id: "te", label: "Total expenses", std: "TOTAL_EXP", values: vals([90, 90, 90, 90]) });
  const pat = line({ id: "pat", label: "Profit after tax", std: "PAT", values: vals([5, 5, 5, 5]) });
  const all = [rv, dc, cm1, cm1p, mk, perf, brand, cm2, fx, eb, te, pat];
  const plan = [
    { line: "dc", parent: null, pct: null },
    { line: "cm1", parent: null, pct: "cm1p" },
    { line: "mk", parent: null, pct: null },
    { line: "perf", parent: "mk", pct: null },
    { line: "brand", parent: "mk", pct: null },
    { line: "cm2", parent: null, pct: null },
    { line: "fx", parent: null, pct: null },
  ];
  it("keeps only rows that make sense", () => {
    const bad = [...plan, { line: "eb", parent: null, pct: null }, { line: "pat", parent: null, pct: null }, { line: "perf", parent: "ghost", pct: null }, { line: "x", parent: null, pct: null }];
    expect(checkPnl(bad, all)).toEqual(plan);
  });
  it("only the subtotals on view; each cost one + away under the subtotal it leads to; total expenses folded", () => {
    const rows = buildTable(all, "pnl", qs, new Set(), false, { keep: new Set() }, [], plan);
    const top = visibleRows(rows, new Set()).filter((r) => r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Revenue from operations", "Contribution Margin 1 (CM1)", "Contribution Margin 2 (CM2)", "EBITDA", "Profit after tax", "More lines from the files (1)"]);
    expect(visibleRows(rows, new Set()).map((r) => r.label)).toContain("CM1 %");
    // CM1 + opens to Direct costs; CM2 + to Marketing, whose + opens to its parts; EBITDA + to Fixed costs.
    expect(visibleRows(rows, new Set(["cm1"])).map((r) => r.label)).toContain("Direct Costs");
    expect(visibleRows(rows, new Set(["cm2"])).map((r) => r.label)).toContain("Sales & Marketing Costs");
    expect(visibleRows(rows, new Set(["cm2"])).map((r) => r.label)).not.toContain("Performance Marketing");
    expect(visibleRows(rows, new Set(["cm2", "mk"])).map((r) => r.label)).toContain("Performance Marketing");
    expect(visibleRows(rows, new Set(["eb"])).map((r) => r.label)).toContain("Fixed Costs");
  });
  it("a standard P&L the same way: materials under gross profit, employee and other costs under EBITDA", () => {
    const r = line({ id: "r9", label: "Revenue from operations", std: "REV_OPS", values: vals([100, 100, 100, 100]) });
    const c = line({ id: "c9", label: "Cost of materials consumed", std: "COGS", values: vals([40, 40, 40, 40]) });
    const g = line({ id: "g9", label: "Gross profit", std: "GROSS_PROFIT", values: vals([60, 60, 60, 60]) });
    const e = line({ id: "e9", label: "Employee benefit expense", std: "EMPLOYEE", values: vals([20, 20, 20, 20]) });
    const o = line({ id: "o9", label: "Other expenses", std: "OTHER_EXP", values: vals([20, 20, 20, 20]) });
    const b = line({ id: "b9", label: "EBITDA", std: "EBITDA", values: vals([20, 20, 20, 20]) });
    const d = line({ id: "d9", label: "Depreciation and amortisation", std: "DEP", values: vals([5, 5, 5, 5]) });
    const p = line({ id: "p9", label: "Profit before tax", std: "PBT", values: vals([15, 15, 15, 15]) });
    const t = line({ id: "t9", label: "Tax expense", std: "TAX", values: vals([4, 4, 4, 4]) });
    const n = line({ id: "n9", label: "Profit after tax", std: "PAT", values: vals([11, 11, 11, 11]) });
    const rows = buildTable([r, c, g, e, o, b, d, p, t, n], "pnl", qs, new Set(), false, { keep: new Set() });
    expect(visibleRows(rows, new Set()).filter((x) => x.depth === 0).map((x) => x.label)).toEqual(["Revenue from operations", "Gross profit", "EBITDA", "Profit before tax", "Profit after tax"]);
    expect(visibleRows(rows, new Set(["g9"])).map((x) => x.label)).toContain("Cost of materials consumed");
    expect(visibleRows(rows, new Set(["b9"])).map((x) => x.label)).toEqual(expect.arrayContaining(["Employee benefit expense", "Other expenses"]));
    expect(visibleRows(rows, new Set(["n9"])).map((x) => x.label)).toContain("Tax expense");
  });
});

import { buildRatios } from "@/lib/domain/statements";
import { metricValue } from "@/lib/domain/dashPlan";

describe("ratios that fit the business (smallcase: no debtor days)", () => {
  const rev = line({ id: "rev2", label: "Revenue from operations", std: "REV_OPS", values: vals([25, 25, 25, 25]) });
  const rec = line({ id: "rec2", label: "Trade receivables", std: "RECEIVABLES", kind: "STOCK", values: vals([10, 10, 10, 10]) });
  const nw = line({ id: "nw2", label: "Net worth", std: "NET_WORTH", kind: "STOCK", values: vals([400, 400, 400, 400]) });
  const pat2 = line({ id: "pat2", label: "Profit after tax", std: "PAT", values: vals([-20, -20, -20, -20]) });
  const aum = line({ id: "aum2", section: "Key metrics", label: "Assets in smallcases", kind: "STOCK", values: vals([40000, 40000, 40000, 40000]) });
  it("keeps only the standard ratios the plan names", () => {
    expect(buildRatios([rev, rec, nw, pat2], qs).map((r) => r.id)).toContain("ratio:debtor");
    expect(buildRatios([rev, rec, nw, pat2], qs, ["roe"]).map((r) => r.id)).toEqual(["ratio:roe"]);
  });
  it("a quarter's revenue over AUM is a yearly yield", () => {
    const byId = new Map([rev, aum].map((l) => [l.id, l]));
    const y = metricValue({ id: "y", label: "Revenue yield on AUM", as: "PCT", line: null, num: "rev2", den: "aum2", why: "" }, byId, "FY26-Q2");
    expect(y).toBeCloseTo(0.25); // 25 x 4 / 40,000 = 0.25%
  });
});

import { countScale } from "@/lib/domain/dashPlan";

describe("per-unit figures over counts kept in thousands or lakhs", () => {
  it("reads the scale from the unit label", () => {
    expect(countScale("# (000s)")).toBe(1e3);
    expect(countScale("lakhs")).toBe(1e5);
    expect(countScale("# (lakhs)")).toBe(1e5);
    expect(countScale("Mn")).toBe(1e6);
    expect(countScale("meters")).toBe(1);
    expect(countScale(null)).toBe(1);
  });
  it("revenue per investor uses the real count", () => {
    const rv = line({ id: "rvx", label: "Revenue from operations", std: "REV_OPS", values: vals([33.69, 33.69, 33.69, 33.69]) });
    const inv = line({ id: "inv", section: "Key metrics", label: "Active investors", unit: "NUM", kind: "STOCK", unitLabel: "# (000s)", values: vals([3521, 3521, 3521, 3521]) });
    const v = metricValue({ id: "rpi", label: "Revenue per active investor", as: "PER_UNIT", line: null, num: "rvx", den: "inv", why: "" }, new Map([rv, inv].map((l) => [l.id, l])), "FY26-Q2");
    expect(v).toBeCloseTo(95.68, 1);
  });
});

describe("the files' own P&L lines placed by their names (Theater, 2026-12-03)", () => {
  const rv = line({ id: "rv", label: "Revenue from operations", std: "REV_OPS", values: vals([15, 12, 6, 10]) });
  const gmv = line({ id: "gmv", label: "Total GMV (before Discount)", values: vals([27, 23, 12, 19]) });
  const ret = line({ id: "ret", label: "Less: Returns", values: vals([4, 3, 2.5, 4.4]) });
  const gst = line({ id: "gst", label: "Less: GST on Net Revenue", values: vals([1.6, 1.3, 0.9, 1.4]) });
  const gp = line({ id: "gp", label: "Gross profit", std: "GROSS_PROFIT", values: vals([9.8, 7, 3.6, 5.7]) });
  const gpp = line({ id: "gpp", label: "Gross margin %", std: "GROSS_PCT", unit: "PCT", kind: "RATIO", values: { [qs[2] as string]: 58.1, [qs[3] as string]: 59.6 } });
  const cm1 = line({ id: "cm1", label: "CM 1", values: vals([7.9, 4.2, 2.6, 4.2]) });
  const cm2 = line({ id: "cm2", label: "CM 2", values: vals([2.8, -0.2, 0.01, 0.31]) });
  const cm2p = line({ id: "cm2p", label: "CM2 %", unit: "PCT", kind: "RATIO", values: vals([19, -2, 0.1, 3.2]) });
  const cm3 = line({ id: "cm3", label: "CM 3", values: vals([2.6, -0.3, -0.1, 0.02]) });
  const eb = line({ id: "eb", label: "EBITDA", std: "EBITDA", values: vals([1.2, -2.6, -1.6, -1.8]) });
  const ebt = line({ id: "ebt", label: "EBTDA", values: vals([1.2, -2.6, -1.6, -1.8]) });
  const pbt = line({ id: "pbt", label: "Profit before tax", std: "PBT", values: vals([1.2, -2.6, -1.6, -1.8]) });
  const pbtp = line({ id: "pbtp", label: "PBT%", unit: "PCT", kind: "RATIO", values: vals([8, -22, -26, -19]) });
  const all = [rv, gmv, ret, gst, gp, gpp, cm1, cm2, cm2p, cm3, eb, ebt, pbt, pbtp];
  const plan = [{ line: "gp", parent: null, pct: "gpp" }, { line: "cm1", parent: null, pct: null }];
  const rows = buildTable(all, "pnl", qs, new Set(), false, { keep: new Set() }, [], plan);
  it("CM2 and CM3 sit in the waterfall; nothing is left in More lines", () => {
    const top = visibleRows(rows, new Set()).filter((r) => r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Revenue from operations", "Gross profit", "CM 1", "CM 2", "CM 3", "EBITDA", "Profit before tax"]);
  });
  it("the revenue build-up opens under Revenue +, EBTDA under EBITDA +, CM2 % and PBT% as margins", () => {
    expect(rows.find((r) => r.id === "rv")?.children).toEqual(expect.arrayContaining(["gmv", "ret", "gst"]));
    expect(rows.find((r) => r.id === "eb")?.children).toContain("ebt");
    expect(rows.find((r) => r.id === "cm2p")?.owner).toBe("cm2");
    expect(rows.find((r) => r.id === "pbtp")?.owner).toBe("pbt");
  });
  it("a margin the files give for some quarters is worked out for the rest", () => {
    const m = rows.find((r) => r.id === "gpp");
    expect(m?.cells[0]?.value).toBeCloseTo((9.8 / 15) * 100);
    expect(m?.cells[0]?.how).toBe("Worked out from the two lines");
    // The file's 58.1% is 1.9 points off the lines shown (60%): the worked-out margin shows (review of 2026-12-04, B2).
    expect(m?.cells[2]?.value).toBeCloseTo(60);
    expect(m?.cells[2]?.how).toMatch(/the file gives 58\.1%/);
  });
});
