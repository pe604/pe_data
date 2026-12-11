import { describe, expect, it } from "vitest";
import { chartSet, change, keyFigures } from "@/lib/domain/dashPlan";
import { ebitdaChip, headlineLines } from "@/lib/domain/headline";
import {
  derivationZ,
  derivedTip,
  dropEmptyColumns,
  dropEmptyRows,
  growthPct,
  latestYear,
  marginPct,
  markDerived,
  quartersBehind,
  staleBalanceNote,
  startAtFirstData,
} from "@/lib/domain/numbersRules";
import { pnlSpecZ, specTableRows, type PnlSpec } from "@/lib/domain/pnlSpec";
import { figure, workedEbitda, type StatementLine, type TableRow } from "@/lib/domain/statements";

// Made-up names and figures only.
const line = (id: string, values: Record<string, number>, std: string | null = null, label = id): StatementLine => ({
  id, section: "P&L", label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values,
});
const P = ["FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4", "FY28-Q1"];

describe("tile = chip = P&L cell (D1)", () => {
  // A group EBITDA that is CASE + AMC, and a different standard EBITDA line the old chip used to read.
  const lines = [
    line("rev", { "FY27-Q1": 40, "FY27-Q2": 42, "FY27-Q3": 45, "FY27-Q4": 50, "FY28-Q1": 55 }, "REV_OPS", "Net revenue"),
    line("e1", { "FY27-Q1": 1, "FY27-Q2": 2, "FY27-Q3": 3, "FY27-Q4": 4, "FY28-Q1": 5 }, null, "Alpha EBITDA"),
    line("e2", { "FY27-Q1": 0.5, "FY27-Q2": 1, "FY27-Q3": 1.5, "FY27-Q4": 2, "FY28-Q1": 2.5 }, null, "Beta EBITDA"),
    line("decoy", { "FY27-Q1": 9, "FY27-Q2": 9, "FY27-Q3": 9, "FY27-Q4": 9, "FY28-Q1": 9 }, "EBITDA", "EBITDA (other basis)"),
  ];
  const spec: PnlSpec = pnlSpecZ.parse({
    fileName: "Made up MIS.xlsx",
    setAt: "2026-12-10T00:00:00.000Z",
    rows: [
      { id: "r", label: "Net revenue", line: "rev", key: true },
      { id: "a", label: "Alpha EBITDA", line: "e1" },
      { id: "b", label: "Beta EBITDA", line: "e2" },
      { id: "g", label: "Group EBITDA", sum: [{ id: "a", sign: 1 }, { id: "b", sign: 1 }], key: true, note: "Excl. other income" },
    ],
  });

  it("reads one series everywhere", () => {
    const h = headlineLines(lines, spec);
    const tile = keyFigures(lines, P, "Q", [], h).find((f) => f.id === "ebitda");
    const chart = chartSet(lines, P, [], h).find((c) => c.id === "ebitda");
    const chip = ebitdaChip(h, "FY28-Q1");
    const cell = specTableRows(spec, lines, ["FY28-Q1"], new Set()).find((r) => r.id === "g")?.cells[0]?.value;
    expect(tile?.value).toBe(7.5);
    expect(chart?.kind === "pair" && chart.top[0]?.values.at(-1)).toBe(7.5);
    expect(chip?.ebitda).toBe(7.5);
    expect(cell).toBe(7.5);
    expect(chip?.margin).toBeCloseTo((7.5 / 55) * 100, 6);
    // the margin series on the chart is the same margin
    expect(chart?.kind === "pair" && chart.bottom[0]?.values.at(-1)).toBeCloseTo((7.5 / 55) * 100, 6);
  });

  it("standard company: worked-out EBITDA is the tile, the chip and the P&L row, named EBITDA", () => {
    const std = [
      line("r", { FY26: 100, FY27: 120 }, "REV_OPS"),
      line("pbt", { FY26: 10, FY27: 12 }, "PBT"),
      line("fin", { FY26: 2, FY27: 2 }, "FIN_COST"),
      line("dep", { FY26: 3, FY27: 3 }, "DEP"),
    ];
    const w = workedEbitda(std);
    expect(w?.label).toBe("EBITDA");
    expect(w?.note).toBe("Worked out from the statement");
    const all = w ? [...std, w] : std;
    const h = headlineLines(all, null);
    const tile = keyFigures(all, ["FY26", "FY27"], "Y", [], h).find((f) => f.id === "ebitda");
    expect(tile?.value).toBe(17);
    expect(ebitdaChip(h, "FY27")?.ebitda).toBe(17);
    expect(figure(w as StatementLine, "FY27")?.value).toBe(17);
  });
});

describe("n.m.", () => {
  it("growth", () => {
    expect(growthPct(5, 0)).toBe("nm");
    expect(growthPct(5, -2)).toBe("nm");
    expect(growthPct(70, 10)).toBe("nm"); // +600%
    expect(growthPct(15, 10)).toBeCloseTo(50, 6);
    expect(growthPct(null, 10)).toBeNull();
  });
  it("margin", () => {
    expect(marginPct(5, 0.4)).toBe("nm");
    expect(marginPct(30, 10)).toBe("nm"); // 300%
    expect(marginPct(-30, 10)).toBe("nm");
    expect(marginPct(2, 10)).toBeCloseTo(20, 6);
    expect(marginPct(2, 0)).toBeNull();
  });
  it("a tile's change", () => {
    expect(change(5, -1, "INR_CR")?.nm).toBe(true);
    expect(change(150, 100, "INR_CR")?.text).toBe("+50.0%");
  });
});

describe("old balances (D8)", () => {
  it("counts quarters behind", () => {
    expect(quartersBehind("FY25-Q4", "FY27-Q2")).toBe(6);
    expect(staleBalanceNote("FY27-Q1", "FY27-Q2")).toBeNull();
    expect(staleBalanceNote("FY26-Q4", "FY27-Q2")).toBe("2 quarters old");
  });
});

const row = (id: string, vals: (number | null)[], over: Partial<TableRow> = {}): TableRow => ({
  id, label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "",
  cells: vals.map((v) => ({ value: v, how: null, issue: false })), ttm: null, ...over,
});

describe("blanks (D6, Part H)", () => {
  it("drops rows empty in every period, keeps a parent of a kept row, and tidies children", () => {
    const rows = [row("a", [1, 2], { children: ["a1", "a2"] }), row("a1", [1, 2], { depth: 1, parent: "a" }), row("a2", [null, null], { depth: 1, parent: "a" }), row("z", [null, null])];
    const out = dropEmptyRows(rows);
    expect(out.map((r) => r.id)).toEqual(["a", "a1"]);
    expect(out[0]?.children).toEqual(["a1"]);
  });
  it("drops all-empty columns", () => {
    const r = dropEmptyColumns([row("a", [1, null, 3]), row("b", [null, null, 2])], ["P1", "P2", "P3"]);
    expect(r.periods).toEqual(["P1", "P3"]);
    expect(r.rows[0]?.cells.map((c) => c.value)).toEqual([1, 3]);
  });
  it("starts at the first quarter where revenue or a part of it has a figure", () => {
    // Group revenue = Home + Abroad; Abroad starts a quarter later. Home's rows open the view a quarter earlier.
    const home = line("home", { "FY27-Q1": 10, "FY27-Q2": 11, "FY27-Q3": 12 });
    const abroad = line("abroad", { "FY27-Q2": 2, "FY27-Q3": 3 });
    const spec: PnlSpec = pnlSpecZ.parse({ fileName: "x.xlsx", setAt: "2026-12-11", rows: [
      { id: "rev", label: "Group revenue", sum: [{ id: "h", sign: 1 }, { id: "a", sign: 1 }], children: [{ id: "h", label: "Home", line: "home" }, { id: "a", label: "Abroad", line: "abroad" }] },
      { id: "pct", label: "Home share %", ratio: { num: "h", den: "rev" } },
    ] });
    const periods = ["FY26-Q4", "FY27-Q1", "FY27-Q2", "FY27-Q3"];
    const rows = specTableRows(spec, [home, abroad], periods, new Set());
    expect(startAtFirstData(periods, rows, { id: "spec:rev" })).toEqual(["FY27-Q1", "FY27-Q2", "FY27-Q3"]);
    // A cost with figures before any revenue part doesn't open the view.
    const cost = line("cost", { "FY26-Q4": 4, "FY27-Q1": 5 });
    const withCost: PnlSpec = pnlSpecZ.parse({ ...spec, rows: [...spec.rows, { id: "c", label: "Costs", line: "cost" }] });
    expect(startAtFirstData(periods, specTableRows(withCost, [home, abroad, cost], periods, new Set()), { id: "spec:rev" })).toEqual(["FY27-Q1", "FY27-Q2", "FY27-Q3"]);
    // A revenue part of exactly 0 doesn't open a column (the reading stays).
    const zero = line("home", { "FY26-Q4": 0, "FY27-Q1": 10, "FY27-Q2": 11, "FY27-Q3": 12 });
    const z = specTableRows(spec, [zero, abroad], periods, new Set());
    expect(startAtFirstData(periods, z, { id: "spec:rev" })).toEqual(["FY27-Q1", "FY27-Q2", "FY27-Q3"]);
    expect(z.find((r) => r.id === "h")!.cells[0]!.value).toBe(0); // row "h" is in the spec above
    // ...unless that quarter has a PBT or PAT figure (a real pre-revenue quarter).
    expect(startAtFirstData(periods, z, { id: "spec:rev" }, (p) => p === "FY26-Q4")).toEqual(periods);
    // Without a revenue row, any non-margin row counts.
    expect(startAtFirstData(periods, specTableRows(withCost, [home, abroad, cost], periods, new Set()))).toEqual(periods);
    // Nothing anywhere: all kept, as before.
    expect(startAtFirstData(periods, specTableRows(spec, [line("home", {}), line("abroad", {})], periods, new Set()))).toEqual(periods);
  });
  it("a ratio alone doesn't open a quarter", () => {
    const rows: TableRow[] = [{ id: "m", label: "Margin", unit: "PCT", unitLabel: null, kind: "RATIO", depth: 0, key: false, children: [], parent: null, group: "", cells: [{ value: 5, how: null, issue: false }, { value: null, how: null, issue: false }], ttm: null },
      { id: "r", label: "Revenue", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "", cells: [{ value: null, how: null, issue: false }, { value: 1, how: null, issue: false }], ttm: null }];
    expect(startAtFirstData(["Q1", "Q2"], rows)).toEqual(["Q2"]);
  });
  it("annual only: the latest year", () => {
    expect(latestYear(["FY25", "FY26"])).toBe("FY26");
    expect(latestYear([])).toBeNull();
  });
});

describe("derived figures", () => {
  it("validates and words the tooltip, tolerating null", () => {
    expect(derivationZ.safeParse({ method: "FY26 − Q1 + Q2 + Q3", inputFiles: ["f1", "f2"] }).success).toBe(true);
    expect(derivationZ.safeParse({ method: "", inputFiles: [] }).success).toBe(false);
    const names = new Map([["f1", "Annual report FY26.pdf"], ["f2", "MIS Sep 2026.xlsx"]]);
    expect(derivedTip({ method: "FY26 − Q1 + Q2 + Q3", inputFiles: ["f1", "f2"] }, names)).toBe("Derived: FY26 − Q1 + Q2 + Q3 (Annual report FY26.pdf, MIS Sep 2026.xlsx)");
    expect(derivedTip(null, names)).toBe("Derived");
  });
  it("marks the cell", () => {
    const rows = [row("a", [1, 2], { line: "L" })];
    const out = markDerived(rows, ["P1", "P2"], { "L|P2": "Derived: x" });
    expect(out[0]?.cells[1]).toMatchObject({ derived: true, how: "Derived: x" });
    expect(out[0]?.cells[0]?.derived).toBeUndefined();
  });
});
