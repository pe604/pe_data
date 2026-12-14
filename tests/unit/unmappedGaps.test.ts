// Unmapped lines (2026-12-14): another name for a line, a part an older file lacks, a level built on part of revenue,
// a margin on part of revenue, the default grain, one EBITDA without an EBITDA line. Made-up figures only.
import { describe, expect, it } from "vitest";
import { alignHeadline, companyView } from "@/lib/domain/numbersView";
import { pnlSpecZ, specProblems, specRows, specValue, type PnlSpec } from "@/lib/domain/pnlSpec";
import { defaultGrain, type StatementLine, type TableRow, type Cell } from "@/lib/domain/statements";

const line = (id: string, values: Record<string, number>, label = id, std: string | null = null): StatementLine => ({ id, section: "P&L", label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values });
const val = (spec: PnlSpec, lines: StatementLine[], id: string, p: string) =>
  specValue(id, p, new Map(specRows(spec.rows).map((r) => [r.id, r])), new Map(lines.map((l) => [l.id, l])))?.value ?? null;

describe("a setting row reads an older file's name for its line", () => {
  const lines = [line("new", { "FY27-Q1": 3 }), line("old", { "FY26-Q4": 2, "FY27-Q1": 9 })];
  const spec = pnlSpecZ.parse({ fileName: "m.xlsx", setAt: "2026-12-14", rows: [{ id: "f", label: "Fixed", line: "new", alt: ["old"] }] });
  it("the line where it has a figure, else the other name", () => {
    expect(val(spec, lines, "f", "FY27-Q1")).toBe(3);
    expect(val(spec, lines, "f", "FY26-Q4")).toBe(2);
    expect(val(spec, lines, "f", "FY26-Q3")).toBeNull();
  });
  it("an unknown other name is a problem", () => {
    expect(specProblems({ ...spec, rows: [{ id: "f", label: "Fixed", line: "new", alt: ["nope"] }] }, lines)).toContain("f: no such line nope");
  });
});

describe("a sum part an older file has no line for counts as nothing", () => {
  const lines = [line("a", { "FY25-Q4": 5, "FY26-Q1": 5 }), line("b", { "FY26-Q1": 1 }), line("c", { "FY25-Q4": 2, "FY26-Q1": 2 })];
  const spec = pnlSpecZ.parse({ fileName: "m.xlsx", setAt: "2026-12-14", rows: [{ id: "t", label: "Other costs", sum: [{ id: "ra", sign: 1 }, { id: "rb", sign: 1, opt: true }, { id: "rc", sign: 1 }], children: [{ id: "ra", label: "A", line: "a" }, { id: "rb", label: "B", line: "b" }, { id: "rc", label: "C", line: "c" }] }] });
  it("adds the parts there are; a missing required part still blanks the sum", () => {
    expect(val(spec, lines, "t", "FY26-Q1")).toBe(8);
    expect(val(spec, lines, "t", "FY25-Q4")).toBe(7);
    expect(val(spec, [lines[0] as StatementLine, lines[1] as StatementLine], "t", "FY25-Q4")).toBeNull();
  });
  it("a sum whose every part may be missing is refused", () => {
    expect(specProblems({ ...spec, rows: [{ id: "t", label: "T", sum: [{ id: "t2", sign: 1, opt: true }] }, { id: "t2", label: "T2", line: "a" }] }, lines)).toContain("t: every part of the sum may be missing");
  });
});

const cell = (v: number | null): Cell => ({ value: v, how: null, issue: false });
const stdRow = (id: string, vals: (number | null)[]): TableRow => ({ id, label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "", cells: vals.map(cell), ttm: null });

describe("Company view: a level built on one part of revenue, the other business as its own block", () => {
  const P = ["FY27-Q1", "FY27-Q2"];
  const lines = [
    line("rev-a", { "FY27-Q1": 20, "FY27-Q2": 30 }), line("rev-b", { "FY27-Q1": 5, "FY27-Q2": 6 }),
    line("dir", { "FY27-Q1": 2, "FY27-Q2": 3 }), line("cm1", { "FY27-Q1": 18, "FY27-Q2": 27 }),
    line("fix", { "FY27-Q1": 10, "FY27-Q2": 12 }), line("ebitda-a", { "FY27-Q1": 8, "FY27-Q2": 15 }),
    line("bcost", { "FY27-Q1": 4, "FY27-Q2": 4 }), line("ebitda-b", { "FY27-Q1": 1, "FY27-Q2": 2 }),
    line("ebitda", { "FY27-Q1": 9, "FY27-Q2": 17 }, "EBITDA", "EBITDA"),
  ];
  const spec = pnlSpecZ.parse({ fileName: "m.xlsx", setAt: "2026-12-14", rows: [
    { id: "nr", label: "Net revenue", key: true, sum: [{ id: "a", sign: 1 }, { id: "b", sign: 1 }], children: [{ id: "a", label: "A net revenue", line: "rev-a" }, { id: "b", label: "B net revenue", line: "rev-b" }] },
    { id: "cm1", label: "A CM1", key: true, line: "cm1", children: [{ id: "dir", label: "Direct costs", line: "dir" }] },
    { id: "eb", label: "EBITDA", key: true, line: "ebitda", children: [
      { id: "eb-a", label: "A EBITDA", line: "ebitda-a", children: [{ id: "fix", label: "Fixed costs", line: "fix" }] },
      { id: "eb-b", label: "B EBITDA", line: "ebitda-b", children: [{ id: "bc", label: "Variable costs", line: "bcost" }] },
    ] },
  ] });
  const std = [stdRow("sc:sales", [25, 36]), stdRow("sc:op", [9, 17])];
  const rows = companyView({ spec, lines, periods: P, issues: new Set(), std, basis: null, grain: "Q", ttm: false }) ?? [];
  const get = (id: string) => rows.find((r) => r.id === id);
  it("the part is a level; its parts show under revenue", () => {
    expect(get("co:a:base")?.key).toBe(true);
    expect(get("co:nr")?.children).toEqual(expect.arrayContaining(["co:a", "co:b"]));
    expect(get("co:cm1:pct")?.label).toBe("A CM1 % (of A net revenue)");
    expect(get("co:cm1:pct")?.cells[0]?.value).toBeCloseTo(90);
  });
  it("the other business's EBITDA is added before EBITDA, the part's own costs taken away; nothing unreconciled", () => {
    expect(get("co:eb-b")?.label).toBe("B EBITDA (its own block, added)");
    expect(get("co:fix")).toBeTruthy();
    expect(rows.some((r) => /unrec/.test(r.id) && r.cells.some((c) => c.value !== null))).toBe(false);
    expect(rows.some((r) => r.id.endsWith(":before"))).toBe(false);
  });
});

describe("Company view: gross margin over all revenue, a margin on goods only under it", () => {
  const P = ["FY26-Q4", "FY27-Q1"];
  const lines = [
    line("rev", { "FY26-Q4": 100, "FY27-Q1": 110 }), line("goods", { "FY27-Q1": 100 }), line("svc", { "FY27-Q1": 10 }),
    line("cogs", { "FY26-Q4": 60, "FY27-Q1": 70 }), line("gp", { "FY26-Q4": 40, "FY27-Q1": 40 }), line("mm", { "FY27-Q1": 30 }),
    line("cost", { "FY27-Q1": 25 }), line("ebitda", { "FY26-Q4": 12, "FY27-Q1": 15 }, "EBITDA", "EBITDA"),
  ];
  const spec = pnlSpecZ.parse({ fileName: "m.xlsx", setAt: "2026-12-14", rows: [
    { id: "rev", label: "Total revenue", key: true, line: "rev", children: [{ id: "goods", label: "Goods", line: "goods" }, { id: "svc", label: "Services", line: "svc" }] },
    { id: "cogs", label: "Cost of materials", line: "cogs" },
    { id: "gm", label: "Gross margin", key: true, line: "gp", sum: [{ id: "rev", sign: 1 }, { id: "cogs", sign: -1 }], children: [{ id: "mm", label: "Material margin (goods only)", line: "mm" }, { id: "mm-pct", label: "Material margin % (of goods revenue)", ratio: { num: "mm", den: "goods" } }] },
    { id: "cost", label: "Indirect expenses", line: "cost" },
    { id: "eb", label: "EBITDA", key: true, line: "ebitda" },
  ] });
  const std = [stdRow("sc:sales", [100, 110]), stdRow("sc:op", [12, 15])];
  const rows = companyView({ spec, lines, periods: P, issues: new Set(), std, basis: null, grain: "Q", ttm: false }) ?? [];
  const get = (id: string) => rows.find((r) => r.id === id);
  it("the memo margin is a % of goods revenue; no gap from services", () => {
    expect(get("co:mm-pct")?.cells[1]?.value).toBeCloseTo(30);
    expect(get("co:gm:unrec")).toBeUndefined();
  });
  it("a column whose file splits no costs works them out in a row of their own", () => {
    expect(get("co:eb:before")?.cells[0]?.value).toBe(28);
    expect(get("co:eb:before")?.cells[1]?.value).toBeNull();
    expect(get("co:eb:unrec")).toBeUndefined();
  });
});

describe("default grain and one EBITDA", () => {
  const rev = (values: Record<string, number>) => line("r", values, "Revenue", "REV_OPS");
  it("fewer than four quarters open on the years", () => {
    expect(defaultGrain([rev({ "FY26-Q4": 1, "FY27-Q1": 1, "FY27-Q2": 1, FY26: 3 })], "2026-12")).toBe("Y");
    expect(defaultGrain([rev({ "FY27-Q1": 1, FY26: 3 })], "2026-12")).toBe("Y");
    expect(defaultGrain([rev({ "FY26-Q2": 1, "FY26-Q3": 1, "FY26-Q4": 1, "FY27-Q1": 1, FY26: 3 })], "2026-12")).toBe("Q");
  });
  it("no EBITDA line: the headline EBITDA is the P&L's Operating profit", () => {
    const h = alignHeadline({ revenue: rev({ FY26: 10 }) }, { FY26: { op: -0.5, sales: 10, strict: true } });
    expect(h?.ebitda?.values.FY26).toBe(-0.5);
    expect(h?.ebitda?.label).toBe("EBITDA");
  });
});
