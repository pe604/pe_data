import { describe, expect, it } from "vitest";
import {
  bridgeSteps,
  change,
  checkPlan,
  defaultPlan,
  fmtMetric,
  growthTable,
  keyFigures,
  latestMonth,
  linesKey,
  metricValue,
  monthsOf,
  periodBefore,
  planZ,
  type DashPlanInput,
  type Metric,
} from "@/lib/domain/dashPlan";
import type { StatementLine } from "@/lib/domain/statements";

// A made-up company: six months of P&L with costs, a revenue split, a debt balance and a subscriber count.
let order = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: p.label ?? "x", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: order++, values: {}, ...p });
const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const series = (xs: number[]) => Object.fromEntries(months.map((m, i) => [m, xs[i] ?? 0]));
const lines: StatementLine[] = [
  line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", values: series([10, 10, 10, 12, 12, 12]) }),
  line({ id: "goods", section: "P&L – Revenue from operations", label: "Sale of goods", values: series([7, 7, 7, 8, 8, 8]) }),
  line({ id: "svc", section: "P&L – Revenue from operations", label: "Sale of services", values: series([3, 3, 3, 4, 4, 4]) }),
  line({ id: "emp", label: "Employee cost", std: "EMPLOYEE", values: series([4, 4, 4, 4, 4, 4]) }),
  line({ id: "oth", label: "Other expenses", std: "OTHER_EXP", values: series([-4, -4, -4, -5, -5, -5]) }), // printed negative
  line({ id: "ebitda", label: "EBITDA", std: "EBITDA", values: series([2, 2, 2, 3, 3, 3]) }),
  line({ id: "dep", label: "Depreciation", std: "DEP", values: series([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) }),
  line({ id: "pat", label: "Profit after tax", std: "PAT", values: series([1, 1, 1, 1.5, 1.5, 1.5]) }),
  line({ id: "debt", section: "Debt", label: "Total debt", std: "DEBT", kind: "STOCK", values: series([50, 49, 48, 47, 46, 45]) }),
  line({ id: "subs", section: "Customers", label: "Paid subscribers", unit: "NUM", kind: "STOCK", values: series([1000, 1100, 1200, 1300, 1400, 1500]) }),
  line({ id: "gm", label: "Gross margin %", unit: "PCT", kind: "RATIO", values: series([40, 40, 40, 41, 41, 41]) }),
];
const byId = new Map(lines.map((l) => [l.id, l]));
const metric = (p: Partial<Metric>): Metric => ({ id: "m", label: "M", as: "VALUE", line: null, num: null, den: null, why: "", ...p });

describe("dashboard plan: code checks the model's plan (SPEC §15.17 phase 3)", () => {
  it("keeps only items that name lines the company has, with units that make sense", () => {
    const raw: DashPlanInput = {
      business: "Sells luggage online and in stores.",
      metrics: [
        metric({ id: "rev", label: "Revenue", line: "rev" }),
        metric({ id: "ghost", label: "Ghost", line: "nope" }), // no such line
        metric({ id: "margin", label: "EBITDA margin", as: "PCT", num: "ebitda", den: "rev" }),
        metric({ id: "bad-pct", label: "Bad", as: "PCT", num: "rev", den: "subs" }), // ₹ over a count is not a %
        metric({ id: "arpu", label: "Revenue per subscriber", as: "PER_UNIT", num: "rev", den: "subs" }),
        metric({ id: "bad-unit", label: "Bad", as: "PER_UNIT", num: "subs", den: "rev" }),
        metric({ id: "pct-in", label: "Bad", as: "TIMES", num: "gm", den: "rev" }), // a % line can't be divided
        metric({ id: "rev", label: "Revenue again", line: "rev" }), // repeated id
        metric({ id: "lev", label: "Debt to EBITDA", as: "TIMES", num: "debt", den: "ebitda", line: "rev" }),
      ],
      charts: [
        { type: "TREND", title: "Revenue", metric: "rev", total: null, parts: [], why: "" },
        { type: "TREND", title: "Ghost", metric: "ghost", total: null, parts: [], why: "" },
        { type: "MIX", title: "Revenue mix", metric: null, total: "rev", parts: ["goods", "svc", "rev"], why: "" },
        { type: "MIX", title: "Bad mix", metric: null, total: "rev", parts: ["goods", "subs"], why: "" },
        { type: "BRIDGE", title: "Revenue to PAT", metric: null, total: null, parts: [], why: "" },
        { type: "BRIDGE", title: "Again", metric: null, total: null, parts: [], why: "" },
      ],
    };
    const r = checkPlan(raw, lines);
    expect(r?.plan.metrics.map((m) => m.id)).toEqual(["rev", "margin", "arpu", "lev"]);
    expect(r?.plan.metrics.find((m) => m.id === "lev")?.line).toBeNull(); // stray field cleared
    expect(r?.plan.charts.map((c) => c.title)).toEqual(["Revenue", "Revenue mix", "Revenue to PAT"]);
    expect(r?.plan.charts[1]?.parts).toEqual(["goods", "svc"]); // the total isn't its own part
    expect(r?.dropped).toBe(8);
    expect(planZ.safeParse(r?.plan).success).toBe(true);
  });
  it("returns nothing when no metric survives", () => {
    expect(checkPlan({ business: "", metrics: [metric({ line: "nope" })], charts: [] }, lines)).toBeNull();
  });
  it("makes a standard plan from the standard lines, with revenue's parts and the bridge", () => {
    const p = defaultPlan(lines, months);
    expect(p.metrics.map((m) => m.label)).toEqual(["Revenue", "EBITDA", "EBITDA margin", "PAT"]);
    expect(p.charts.some((c) => c.type === "MIX" && c.parts.join() === "goods,svc")).toBe(true);
    expect(p.charts.some((c) => c.type === "BRIDGE")).toBe(true);
    expect(checkPlan(p, lines)?.dropped).toBe(0);
  });
  it("fingerprints the line list, whatever its order", () => {
    expect(linesKey(lines)).toBe(linesKey([...lines].reverse()));
    expect(linesKey(lines)).not.toBe(linesKey(lines.slice(1)));
  });
});

describe("dashboard figures", () => {
  it("works a metric out for a quarter from its months: flows add up, balances take the last month", () => {
    expect(metricValue(metric({ line: "rev" }), byId, "FY27-Q2")).toBe(36);
    expect(metricValue(metric({ as: "PCT", num: "ebitda", den: "rev" }), byId, "FY27-Q2")).toBeCloseTo(25);
    // ₹36 Cr over 1,500 subscribers at the quarter's end = ₹2,40,000 each
    expect(metricValue(metric({ as: "PER_UNIT", num: "rev", den: "subs" }), byId, "FY27-Q2")).toBeCloseTo(240000);
    expect(metricValue(metric({ as: "TIMES", num: "debt", den: "ebitda" }), byId, "FY27-Q2")).toBeCloseTo(5);
    expect(metricValue(metric({ line: "rev" }), byId, "FY26-Q4")).toBeNull();
  });
  it("steps back to the previous period and the same period a year earlier", () => {
    expect(periodBefore("2026-07", 1)).toBe("2026-06");
    expect(periodBefore("2026-01", 12)).toBe("2025-01");
    expect(periodBefore("FY27-Q1", 1)).toBe("FY26-Q4");
    expect(periodBefore("FY27-Q2", 4)).toBe("FY26-Q2");
    expect(periodBefore("FY27", 1)).toBe("FY26");
  });
  it("shows change as % (pp for percentages), and n.m. from zero, a negative or beyond 500% (SPEC 15.20)", () => {
    expect(change(36, 30, "INR_CR")).toEqual({ text: "+20.0%", up: true });
    expect(change(-2, -4, "INR_CR")?.text).toBe("n.m.");
    expect(change(25, 20, "PCT")).toEqual({ text: "+5.0 pp", up: true });
    expect(change(10, 0.2, "INR_CR")?.text).toBe("n.m."); // +4,900%
    expect(change(50, 10, "INR_CR")?.text).toBe("+400%"); // under the 500% cap: still a figure
    expect(change(5, 0, "INR_CR")?.nm).toBe(true);
    expect(change(5, -1, "INR_CR")?.nm).toBe(true);
    expect(fmtMetric(240000, "INR")).toBe("₹2,40,000");
    expect(fmtMetric(-1.5, "INR_CR")).toBe("(1.50)");
    expect(fmtMetric(5, "TIMES")).toBe("5.00x");
  });
  it("opens a quarter's or year's months", () => {
    expect(monthsOf("FY27-Q2")).toEqual({ from: "2026-07", to: "2026-09" });
    expect(monthsOf("FY27")).toEqual({ from: "2026-04", to: "2027-03" });
    expect(monthsOf("2026-07")).toBeNull();
  });
});

describe("compounded growth, as Screener shows it", () => {
  it("compounds from the latest full year, TTM from the last eight quarters, nothing from a loss", () => {
    const yr = (xs: Record<string, number>) => xs;
    const g = [
      line({ id: "r", std: "REV_OPS", values: yr({ FY21: 100, FY22: 110, FY23: 121, FY24: 133.1, FY25: 146.41, FY26: 161.051 }) }),
      line({ id: "p", std: "PAT", values: yr({ FY25: -5, FY26: 10 }) }),
      line({
        id: "e",
        std: "EBITDA",
        values: { "FY26-Q1": 10, "FY26-Q2": 10, "FY26-Q3": 10, "FY26-Q4": 10, "FY27-Q1": 12, "FY27-Q2": 12, "FY27-Q3": 12, "FY27-Q4": 12 },
      }),
    ];
    const quarters = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4", "FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4"];
    const rows = growthTable(g, quarters, ["FY21", "FY22", "FY23", "FY24", "FY25", "FY26", "FY27"]);
    const rev = rows.find((r) => r.label === "Revenue");
    expect(rev?.year).toBe("FY26");
    expect(rev?.y1).toBeCloseTo(10);
    expect(rev?.y3).toBeCloseTo(10);
    expect(rev?.y5).toBeCloseTo(10);
    expect(rev?.ttm).toBeNull();
    const e = rows.find((r) => r.label === "EBITDA");
    expect(e?.ttm).toBeCloseTo(20);
    expect(e?.year).toBe("FY27"); // a year from its four quarters
    expect(e?.y1).toBeCloseTo(20);
    expect(rows.find((r) => r.label === "PAT")).toBeUndefined(); // only growth out of a loss: none
  });
  it("knows the latest month with a figure", () => {
    expect(latestMonth(lines)).toBe("2026-09");
  });
});

describe("bridge from revenue to PAT", () => {
  it("lands on the PAT the files give, costs down whatever their printed sign, the rest as other items", () => {
    const s = bridgeSteps(lines, "FY27-Q2");
    expect(s?.map((x) => [x.label, Math.round(x.value * 100) / 100])).toEqual([
      ["Revenue", 36],
      ["Employees", -12],
      ["Other exp.", -15],
      ["EBITDA", 9],
      ["D&A", -1.5],
      ["Other", -3],
      ["PAT", 4.5],
    ]);
    // Revenue + steps = PAT
    const total = (s ?? []).filter((x) => !x.total || x.label === "Revenue").reduce((a, x) => a + x.value, 0);
    expect(total).toBeCloseTo(4.5);
  });
  it("needs revenue and PAT", () => {
    expect(bridgeSteps(lines.filter((l) => l.std !== "PAT"), "FY27-Q2")).toBeNull();
  });
});

describe("key figures at one whole quarter (2026-12-09)", () => {
  const ln = (id: string, std: string | null, kind: StatementLine["kind"], unit: StatementLine["unit"], values: Record<string, number>): StatementLine => ({ id, section: "P&L", label: id, unit, unitLabel: null, kind, std, entity: "", sortOrder: 0, values });
  const rev = ln("rev", "REV_OPS", "FLOW", "INR_CR", { "2026-04": 1, "2026-05": 1, "2026-06": 1, "2026-07": 2 });
  it("a balance KPI shows the quarter's closing figure, never a later month", () => {
    const villas = ln("villas", null, "STOCK", "NUM", { "2025-07": 1000, "2026-06": 1200, "2026-07": 1212 });
    const m = { id: "k", label: "Closing villas", as: "VALUE" as const, line: "villas", num: null, den: null, why: "" };
    const v = keyFigures([rev, villas], ["FY27-Q1"], "Q", [m]).find((f) => f.id === "k");
    expect(v?.value).toBe(1200);
    expect(v?.period).toBe("FY27-Q1");
  });
  it("a ratio KPI's quarter is the ratio of the quarter's sums, never an average of the months' ratios", () => {
    const nights = ln("n", null, "FLOW", "NUM", { "2026-04": 90, "2026-05": 20, "2026-06": 50 });
    const avail = ln("a", null, "FLOW", "NUM", { "2026-04": 100, "2026-05": 200, "2026-06": 100 });
    const m = { id: "occ", label: "Occupancy", as: "PCT" as const, line: null, num: "n", den: "a", why: "" };
    // Months 90%, 10%, 50% (average 50%); the sums give 160 / 400 = 40%.
    expect(keyFigures([rev, nights, avail], ["FY27-Q1"], "Q", [m]).find((f) => f.id === "occ")?.value).toBeCloseTo(40, 6);
  });
});