import { describe, expect, it } from "vitest";
import { basisOf, parseBasis } from "@/lib/domain/basis";
import { chartSet, keyFigures, sameBasis } from "@/lib/domain/dashPlan";
import { headlineLines } from "@/lib/domain/headline";
import { pnlSpecZ, type PnlSpec } from "@/lib/domain/pnlSpec";
import { preferFileFigures } from "@/lib/domain/resultFigures";
import { buildScreenerPnl, plFigures, type PlRecipe } from "@/lib/domain/screenerPnl";
import { figure, type StatementLine, type TableRow } from "@/lib/domain/statements";

// The P&L in Screener's layout (SPEC §15.20, 2026-12-12). Made-up names and figures only.
const line = (id: string, values: Record<string, number>, std: string | null = null, label = id, sources: Record<string, string> = {}): StatementLine => ({
  id, section: "P&L", label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values, sources,
});
const build = (lines: StatementLine[], periods: string[], spec: PnlSpec | null = null, recipe: PlRecipe | null = null) =>
  buildScreenerPnl({ lines, spec, headline: headlineLines(lines, spec), periods, issues: new Set(), recipe });
const row = (rows: TableRow[], id: string) => rows.find((r) => r.id === id);
const vals = (rows: TableRow[], id: string) => row(rows, id)?.cells.map((c) => c.value);

describe("standard rows from a statement", () => {
  const P = ["FY27-Q1"];
  const lines = [
    line("rev", { "FY27-Q1": 100 }, "REV_OPS", "Revenue from operations"),
    line("cogs", { "FY27-Q1": 50 }, "COGS", "Cost of materials consumed"),
    line("inv", { "FY27-Q1": -5 }, null, "(Increase)/ decrease in inventories of finished goods"),
    line("emp", { "FY27-Q1": 10 }, "EMPLOYEE", "Employee benefit expense"),
    line("oth", { "FY27-Q1": 15 }, "OTHER_EXP", "Other expenses"),
    line("oi", { "FY27-Q1": 2 }, "OTHER_INC", "Other income"),
    line("fin", { "FY27-Q1": 3 }, "FIN_COST", "Finance cost"),
    line("dep", { "FY27-Q1": 4 }, "DEP", "Depreciation"),
    line("pbt", { "FY27-Q1": 25 }, "PBT", "Profit before tax"),
    line("pat", { "FY27-Q1": 19 }, "PAT", "Profit after tax"),
  ];
  const { rows } = build(lines, P);
  const f = plFigures(rows, 0);

  it("lays out Screener's rows in order", () => {
    const top = rows.filter((r) => r.id.startsWith("sc:") && r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Sales", "Expenses", "Operating profit", "OPM %", "Other income", "Interest", "Depreciation", "Profit before tax", "Tax %", "Net profit", "Other comprehensive income", "Total comprehensive income"]);
  });
  it("adds the change in inventories to cost of materials, and Expenses is its parts", () => {
    expect(f.cogs).toBe(45);
    expect(f.exp).toBe(70);
    expect(row(rows, "sc:exp")?.cells[0]?.derived).toBe(true);
  });
  it("works out EBITDA from PBT where the files give none, and tax as PBT − PAT", () => {
    expect(f.op).toBe(30); // 25 + 3 + 4 − 2
    expect(row(rows, "sc:op")?.cells[0]?.how).toMatch(/Derived/);
    expect(f.tax).toBe(6);
    expect(f.sales! - f.exp!).toBe(f.op);
  });
  it("shows the change in inventories under cost of materials, and no standard line twice", () => {
    expect(rows.some((r) => r.parent?.startsWith("d:cogs") || r.parent === "sc:cogs")).toBe(true);
    expect(rows.filter((r) => r.label === "Employee benefit expense")).toHaveLength(0);
  });
  it("gives a reason for a blank cell", () => {
    expect(row(rows, "sc:tci")?.cells[0]?.value).toBeNull();
    expect(row(rows, "sc:tci")?.cells[0]?.how).toBe("No line in the files for this period");
  });
  it("says why Expenses is blank where the files give no cost line at all", () => {
    const r = build([line("rev", { "FY27-Q1": 100 }, "REV_OPS", "Revenue from operations"), line("pbt", { "FY27-Q1": 9 }, "PBT", "Profit before tax")], P).rows;
    expect(row(r, "sc:exp")?.cells[0]?.value).toBeNull();
    expect(row(r, "sc:exp")?.cells[0]?.how).toMatch(/don't break out costs/);
  });
});

describe("a company that names a row two ways", () => {
  // Q1 from statements (employee benefit expense), Q2 from an MIS (direct + indirect employee cost); the MIS's EBITDA.
  const P = ["FY27-Q1", "FY27-Q2"];
  const lines = [
    line("rev", { "FY27-Q1": 100, "FY27-Q2": 120 }, "REV_OPS", "Revenue from operations"),
    line("gp", { "FY27-Q1": 40, "FY27-Q2": 50 }, "GROSS_PROFIT", "Gross profit"),
    line("emp", { "FY27-Q1": 13 }, "EMPLOYEE", "Employee benefit expense"),
    line("de", { "FY27-Q1": 5, "FY27-Q2": 6 }, null, "Direct employee expenses"),
    line("ie", { "FY27-Q1": 6, "FY27-Q2": 8 }, null, "Indirect employee expenses"),
    line("oth", { "FY27-Q1": 9 }, "OTHER_EXP", "Other expenses"),
    line("dx", { "FY27-Q1": 4, "FY27-Q2": 5 }, null, "Direct expenses"),
    line("ix", { "FY27-Q1": 6, "FY27-Q2": 7 }, null, "Indirect expenses"),
    line("ebitda", { "FY27-Q1": 19, "FY27-Q2": 24 }, "EBITDA", "EBITDA"),
  ];
  const { rows, feeds } = build(lines, P);

  it("fills each period from whichever lines tie to that period's EBITDA", () => {
    // Q1: 100 − 60 − 11 − 10 = 19 (the MIS lines tie; the statement's 13 + 9 would not)
    expect(vals(rows, "sc:emp")).toEqual([11, 14]);
    expect(vals(rows, "sc:oexp")).toEqual([10, 12]);
    expect(vals(rows, "sc:cogs")).toEqual([60, 70]);
    expect(row(rows, "sc:op:unrec")).toBeUndefined();
  });
  it("never leaves a row blank where a line feeding it has a figure (G1)", () => {
    for (const [id, fed] of Object.entries(feeds)) fed.forEach((x, i) => x && expect(row(rows, id)?.cells[i]?.value, `${id} ${P[i]}`).not.toBeNull());
  });
});

describe("figures that don't tie", () => {
  const lines = [
    line("rev", { "FY27-Q1": 100 }, "REV_OPS"),
    line("cogs", { "FY27-Q1": 60 }, "COGS"),
    line("emp", { "FY27-Q1": 10 }, "EMPLOYEE"),
    line("oth", { "FY27-Q1": 10 }, "OTHER_EXP"),
    line("ebitda", { "FY27-Q1": 18 }, "EBITDA"),
  ];
  it("shows the gap in an Unreconciled row and changes no figure", () => {
    const { rows } = build(lines, ["FY27-Q1"]);
    expect(vals(rows, "sc:op")).toEqual([18]);
    expect(vals(rows, "sc:exp")).toEqual([80]);
    expect(vals(rows, "sc:op:unrec")).toEqual([2]);
  });
});

describe("a layout's own rows (MIS)", () => {
  const P = ["FY27-Q1"];
  const lines = [
    line("rev", { "FY27-Q1": 100 }, "REV_OPS", "Net revenue"),
    line("web", { "FY27-Q1": 70 }, null, "Website"),
    line("mkt", { "FY27-Q1": 25 }, null, "Marketplaces"),
    line("cogs", { "FY27-Q1": 40 }, "COGS", "COGS"),
    line("ship", { "FY27-Q1": 8 }, null, "Shipping"),
    line("ads", { "FY27-Q1": 20 }, null, "Performance marketing"),
    line("emp", { "FY27-Q1": 12 }, "EMPLOYEE", "Employee cost"),
    line("rent", { "FY27-Q1": 5 }, null, "Rent"),
    line("ebitda", { "FY27-Q1": 15 }, "EBITDA", "EBITDA"),
  ];
  const spec: PnlSpec = pnlSpecZ.parse({
    fileName: "Made up MIS.xlsx",
    setAt: "2026-12-12",
    rows: [
      { id: "rev", label: "Net revenue", line: "rev", children: [{ id: "w", label: "Website", line: "web" }, { id: "m", label: "Marketplaces", line: "mkt" }] },
      { id: "cogs", label: "COGS", line: "cogs" },
      { id: "gm", label: "Gross margin", sum: [{ id: "rev", sign: 1 }, { id: "cogs", sign: -1 }] },
      { id: "ship", label: "Shipping", line: "ship" },
      { id: "cm1", label: "CM1", sum: [{ id: "gm", sign: 1 }, { id: "ship", sign: -1 }] },
      { id: "ads", label: "Performance marketing", line: "ads" },
      { id: "opex", label: "Operating costs", sum: [{ id: "e", sign: 1 }, { id: "r", sign: 1 }], children: [{ id: "e", label: "Employee cost", line: "emp" }, { id: "r", label: "Rent", line: "rent" }] },
      { id: "ebitda", label: "EBITDA", line: "ebitda" },
    ],
  });
  const { rows } = build(lines, P, spec);

  it("reads other expenses from the layout's cost blocks, less the employee cost inside them", () => {
    expect(vals(rows, "sc:emp")).toEqual([12]);
    expect(vals(rows, "sc:oexp")).toEqual([33]); // 8 + 20 + 17 − 12
    expect(vals(rows, "sc:op")).toEqual([15]);
    expect(row(rows, "sc:op:unrec")).toBeUndefined();
  });
  it("puts the revenue split under Sales, and shows the gap where it doesn't add up (G3)", () => {
    expect(rows.filter((r) => r.parent === "sc:sales").map((r) => r.label)).toEqual(["Website", "Marketplaces", "Unreconciled (rows under Sales vs Sales)"]);
    expect(vals(rows, "sc:sales:unrec")).toEqual([5]);
  });
  it("a recipe's exclusive group row stays blank rather than show one entity's line", () => {
    const own: PlRecipe = { exclusive: true, rows: { pbt: [{ spec: "missing" }] } };
    const withPbt = [...lines, line("pbt", { "FY27-Q1": 9 }, "PBT")];
    expect(vals(build(withPbt, P, spec, own).rows, "sc:pbt")).toEqual([null]);
    expect(vals(build(withPbt, P, spec, null).rows, "sc:pbt")).toEqual([9]);
  });
});

describe("a layout's revenue line with figures for some periods only (G1)", () => {
  it("fills Sales from the standard Revenue from operations line where the layout's line has no figure", () => {
    const P = ["FY27-Q1", "FY27-Q2"];
    const lines = [line("seg", { "FY27-Q2": 50 }, null, "Revenue from projects"), line("rev", { "FY27-Q1": 30, "FY27-Q2": 50 }, "REV_OPS", "Revenue from operations")];
    const spec: PnlSpec = pnlSpecZ.parse({ fileName: "Made up MIS.xlsx", setAt: "2026-12-12", rows: [{ id: "seg", label: "Revenue from projects", line: "seg" }] });
    const { rows } = build(lines, P, spec);
    expect(vals(rows, "sc:sales")).toEqual([30, 50]);
    expect(row(rows, "sc:sales")?.cells[0]?.how).toMatch(/^Revenue from operations \(the headline revenue line has no figure/);
  });
});

describe("a results note's figure gives way (G5)", () => {
  it("shows the statement's or the latest MIS's figure, never over a pinned one", () => {
    const l = line("rev", { "FY27-Q1": 374, "FY27-Q2": 400 }, "REV_OPS", "Revenue", { "FY27-Q1": "RESULT", "FY27-Q2": "RESULT" });
    const readings = [
      { lineId: "rev", period: "FY27-Q1", fileId: "f1", value: 373.62, source: "MIS", at: 1 },
      { lineId: "rev", period: "FY27-Q1", fileId: "f2", value: 373.7, source: "MIS", at: 2 },
      { lineId: "rev", period: "FY27-Q2", fileId: "f3", value: 399.8, source: "MIS", at: 1 },
    ];
    const [out] = preferFileFigures([l], readings, new Set(["rev|FY27-Q2"]));
    expect(out?.values).toEqual({ "FY27-Q1": 373.7, "FY27-Q2": 400 });
    expect(out?.sources?.["FY27-Q1"]).toBe("MIS");
    expect(l.values["FY27-Q1"]).toBe(374); // the stored line is untouched
  });
});

describe("no growth across a basis break (G6)", () => {
  const basis = parseBasis(JSON.stringify({ rules: [{ to: "2027-03", label: "Old basis standalone" }, { from: "2027-04", label: "New basis consolidated" }] }));
  const P = ["FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4", "FY28-Q1", "FY28-Q2", "FY28-Q3", "FY28-Q4", "FY29-Q1", "FY29-Q2", "FY29-Q3"];
  const lines = [line("rev", Object.fromEntries(P.map((p, i) => [p, 100 + i * 10])), "REV_OPS", "Revenue")];
  it("says n.m. on the tile and leaves the chart's point out", () => {
    expect(basis && basisOf(basis, "FY28-Q1")).not.toBe(basis && basisOf(basis, "FY27-Q1"));
    expect(sameBasis(basis, "FY28-Q1", "FY27-Q1")).toBe(false);
    const upTo = (p: string) => P.slice(0, P.indexOf(p) + 1);
    const tile = keyFigures(lines, upTo("FY28-Q2"), "Q", [], {}, basis).find((f) => f.period === "FY28-Q2");
    expect(tile?.yoy?.nm).toBe(true);
    expect(tile?.yoy?.text).toBe("n.m.");
    // a year later, both periods are on the new basis: the change shows
    expect(keyFigures(lines, P, "Q", [], {}, basis).find((f) => f.period === "FY29-Q1")?.yoy?.nm).toBeFalsy();
    const chart = chartSet(lines, P, [], {}, basis).find((c) => c.id === "revenue");
    const g = chart?.kind === "pair" ? chart.bottom[0]?.values : undefined;
    expect(g?.slice(4, 8)).toEqual([null, null, null, null]);
    expect(g?.[8]).not.toBeNull();
    // without a basis setting the change is shown
    expect(keyFigures(lines, upTo("FY28-Q2"), "Q", [], {}).find((f) => f.period === "FY28-Q2")?.yoy?.nm).toBeFalsy();
  });
});

describe("round 2: years, quarters and other sources (G9–G13)", () => {
  const Y = ["FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4"];
  const q = (xs: number[]) => Object.fromEntries(Y.map((p, i) => [p, xs[i] ?? 0]));
  it("works out Operating profit as Sales − Expenses where the three cost parts are there (G10)", () => {
    const r = build([
      line("rev", { "FY27-Q1": 100 }, "REV_OPS"), line("cogs", { "FY27-Q1": 60 }, "COGS"),
      line("emp", { "FY27-Q1": 10 }, "EMPLOYEE"), line("oth", { "FY27-Q1": 20 }, "OTHER_EXP"),
    ], ["FY27-Q1"]).rows;
    expect(vals(r, "sc:op")).toEqual([10]);
    expect(row(r, "sc:op")?.cells[0]?.derived).toBe(true);
    expect(vals(r, "sc:opm")).toEqual([10]);
  });
  it("shows where a year and its quarters don't add up, and why (G9)", () => {
    const rev = line("rev", { ...q([10, 10, 10, 10]), FY27: 45 }, "REV_OPS", "Revenue", { "FY27-Q1": "STATEMENT", "FY27-Q2": "MIS", "FY27-Q3": "MIS", "FY27-Q4": "RESULT", FY27: "STATEMENT" });
    const r = build([rev], ["FY27"]).rows;
    const gap = row(r, "sc:sales:qsum");
    expect(gap?.cells[0]?.value).toBe(5);
    expect(gap?.cells[0]?.how).toMatch(/Q1 audited statement, Q2–Q3 MIS, Q4 results note; year: audited statement/);
    expect(vals(r, "sc:sales")).toEqual([45]);
  });
  it("shows a negative worked-out other income as Other items, with its inputs (G13)", () => {
    const own: PlRecipe = { rows: { oi: [{ all: [{ label: "^interest income$" }, { label: "^one time items$", sign: -1 }] }] } };
    const r = build([line("rev", { "FY27-Q1": 100 }, "REV_OPS"), line("ii", { "FY27-Q1": 1 }, null, "Interest income"), line("ot", { "FY27-Q1": 4 }, null, "One time items")], ["FY27-Q1"], null, own).rows;
    expect(vals(r, "sc:oi")).toEqual([null]);
    expect(vals(r, "sc:oi:other")).toEqual([-3]);
    expect(row(r, "sc:oi:other")?.label).toBe("Other items (derived, unexplained)");
    expect(row(r, "sc:oi:other")?.cells[0]?.how).toMatch(/Interest income − One time items/);
  });
  it("fills a year the group's lines don't give from its audited consolidated statement (G11)", () => {
    const group = [line("rev", { "FY27-Q1": 5 }, "REV_OPS")];
    const stat = [line("srev", { FY27: 50 }, "REV_OPS", "Revenue from operations"), line("spbt", { FY27: 4 }, "PBT", "Profit before tax")].map((l) => ({ ...l, entity: "Consolidated (statutory)" }));
    const r = buildScreenerPnl({ lines: group, spec: null, headline: headlineLines(group, null), periods: ["FY27"], issues: new Set(), allLines: [...group, ...stat] }).rows;
    expect(vals(r, "sc:sales")).toEqual([50]);
    expect(row(r, "sc:sales")?.cells[0]?.how ?? "").toMatch(/^Consolidated \(statutory\), audited/);
  });
  it("prefers the audited year to one only the standard revenue line gives, the layout's revenue line having none", () => {
    const group = [line("seg", { "FY27-Q1": 5 }, null, "Group revenue"), line("rev", { FY27: 45 }, "REV_OPS", "Revenue from operations", { FY27: "MIS" })];
    const spec: PnlSpec = pnlSpecZ.parse({ fileName: "Made up MIS.xlsx", setAt: "2026-12-12", rows: [{ id: "seg", label: "Group revenue", line: "seg" }] });
    const stat = [line("srev", { FY27: 50 }, "REV_OPS", "Revenue from operations")].map((l) => ({ ...l, entity: "Consolidated (statutory)" }));
    const t = buildScreenerPnl({ lines: group, spec, headline: headlineLines(group, spec), periods: ["FY27"], issues: new Set(), allLines: [...group, ...stat] });
    expect(vals(t.rows, "sc:sales")).toEqual([50]);
    expect(t.salesStd).toEqual([false]);
  });
  it("reads an older MIS's employee and other costs given together, and its EBITDA where it ties", () => {
    const own: PlRecipe = { together: "^people and other costs$", opTies: [{ std: "EBITDA" }] };
    const r = build([
      line("rev", { "FY27-Q1": 100 }, "REV_OPS"), line("cogs", { "FY27-Q1": 60 }, "COGS"), line("both", { "FY27-Q1": 25 }, null, "People and other costs"),
      line("emp", { "FY27-Q2": 9 }, "EMPLOYEE"), line("oth", { "FY27-Q2": 9 }, "OTHER_EXP"), line("e", { "FY27-Q1": 15 }, "EBITDA"),
    ], ["FY27-Q1", "FY27-Q2"], null, own).rows;
    expect(vals(r, "sc:exp")?.[0]).toBe(85);
    expect(vals(r, "sc:op")?.[0]).toBe(15);
    expect(row(r, "sc:emp")?.cells[0]?.how).toMatch(/together/);
  });
  it("works out a quarter from a results note's own figures where a file's figure took the year (one kind)", () => {
    const pat = line("pat", { "YTD-2026-12": 6, FY27: 9 }, "PAT", "Profit after tax", { "YTD-2026-12": "RESULT", FY27: "MIS" });
    const [shown] = preferFileFigures([{ ...pat, sources: { "YTD-2026-12": "RESULT", FY27: "RESULT" }, values: { "YTD-2026-12": 6, FY27: 10 } }], [{ lineId: "pat", period: "FY27", fileId: "f", value: 9, source: "MIS", at: 1 }], new Set());
    expect(shown?.values.FY27).toBe(9);
    expect(figure(shown as StatementLine, "FY27-Q4")?.value).toBe(4);
  });
});

describe("a basis rule for some grains only", () => {
  const b = { rules: [{ to: "2025-12", label: "One entity", grains: ["M", "Q"] as ("M" | "Q")[] }, { label: "Group", grains: ["Y"] as "Y"[] }] };
  it("labels quarters and years by their own rules", () => {
    expect(basisOf(b, "FY25-Q4")).toBe("One entity");
    expect(basisOf(b, "FY25")).toBe("Group");
    expect(basisOf(b, "2026-01")).toBeNull();
  });
});

describe("round 3: audited years, Operating profit, holes (G14–G16)", () => {
  it("reads a year from the group's own audited statement where Sales came from an MIS layout", () => {
    const S = { FY27: "STATEMENT" };
    const lines = [
      line("mrev", { FY27: 110 }, null, "Net revenue (MIS)", { FY27: "MIS" }),
      line("rev", { FY27: 100 }, "REV_OPS", "Revenue from operations", S), line("emp", { FY27: 60 }, "EMPLOYEE", "Employee benefit expense", S),
      line("oexp", { FY27: 50 }, "OTHER_EXP", "Other expenses", S), line("pbt", { FY27: -12 }, "PBT", "Profit before tax", S),
    ];
    const spec: PnlSpec = pnlSpecZ.parse({ fileName: "Made up MIS.xlsx", setAt: "2026-12-12", rows: [{ id: "nr", label: "Net revenue (MIS)", line: "mrev" }] });
    const { rows } = buildScreenerPnl({ lines, spec, headline: headlineLines(lines, spec), periods: ["FY27"], issues: new Set(), recipe: { nil: ["cogs"], rows: {} } });
    expect(vals(rows, "sc:sales")).toEqual([100]);
    expect(row(rows, "sc:sales")?.cells[0]?.how).toMatch(/^Audited statement/);
    expect(vals(rows, "sc:op")).toEqual([-10]); // Sales − Expenses, not PBT + interest + depreciation − other income
  });
  it("works out Operating profit as Sales − Expenses before PBT's route, leaving the rest under PBT", () => {
    const r = build([
      line("rev", { FY27: 100 }, "REV_OPS"), line("cogs", { FY27: 50 }, "COGS"), line("emp", { FY27: 20 }, "EMPLOYEE"), line("oexp", { FY27: 20 }, "OTHER_EXP"),
      line("oi", { FY27: 2 }, "OTHER_INC"), line("int", { FY27: 1 }, "FIN_COST"), line("dep", { FY27: 1 }, "DEP"), line("pbt", { FY27: 7 }, "PBT"),
    ], ["FY27"]).rows;
    expect(vals(r, "sc:op")).toEqual([10]);
    expect(vals(r, "sc:pbt:unrec")).toEqual([3]);
  });
  it("works out a blank Q4 as the year less Q1–Q3, and says why another quarter can't be", () => {
    const Q = ["FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4"];
    // quarters from an MIS, the year from a statement: the load's own Q4 rule (one kind of file) doesn't apply
    const rev = line("rev", { "FY27-Q1": 10, "FY27-Q2": 20, "FY27-Q3": 30, FY27: 100 }, "REV_OPS", "Revenue from operations", { "FY27-Q1": "MIS", "FY27-Q2": "MIS", "FY27-Q3": "MIS", FY27: "STATEMENT" });
    const r = build([rev], Q).rows;
    expect(vals(r, "sc:sales")).toEqual([10, 20, 30, 40]);
    expect(row(r, "sc:sales")?.cells[3]?.how).toMatch(/^Derived: FY27/);
    const two = build([line("rev", { "FY27-Q1": 10, "FY27-Q4": 40, FY27: 100 }, "REV_OPS", "Revenue from operations")], Q).rows;
    expect(vals(two, "sc:sales")).toEqual([10, null, null, 40]);
    expect(row(two, "sc:sales")?.cells[1]?.how).toMatch(/Q2 FY27 and Q3 FY27 are not in the files/);
  });
});

describe("data issues on the standard rows", () => {
  it("shows a month's open issue on the quarter and year it falls in, as the files' own tables do", () => {
    const lines = [line("rev", { "FY27-Q1": 30, "FY27-Q2": 36, FY27: 140 }, "REV_OPS", "Revenue from operations")];
    const periods = ["FY27-Q1", "FY27-Q2", "FY27"];
    const { rows } = buildScreenerPnl({ lines, spec: null, headline: headlineLines(lines, null), periods, issues: new Set(["rev|2026-09"]) });
    expect(row(rows, "sc:sales")?.cells.map((c) => c.issue)).toEqual([false, true, true]);
  });
});
