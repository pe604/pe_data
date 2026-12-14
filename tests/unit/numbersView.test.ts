import { describe, expect, it } from "vitest";
import { parseBasis } from "@/lib/domain/basis";
import { alignHeadline, annualTtm, growthBoxes, growthCells, memoRows, pickColumns, screenerView, segmentMenus, withShare } from "@/lib/domain/numbersView";
import type { Cell, StatementLine, TableRow } from "@/lib/domain/statements";

const c = (v: number | null): Cell => ({ value: v, how: null, issue: false });
const tr = (id: string, vs: (number | null)[], ttm: number | null = null): TableRow => ({
  id,
  label: id,
  unit: "INR_CR",
  unitLabel: null,
  kind: "FLOW",
  depth: 0,
  key: false,
  children: [],
  parent: null,
  group: "",
  cells: vs.map(c),
  ttm,
});
const basis = parseBasis(JSON.stringify({ rules: [{ to: "2025-03", label: "Standalone" }, { from: "2025-04", label: "Consolidated" }] }));

describe("growth rows (Numbers, Screener view)", () => {
  it("works out YoY on the same quarter a year before", () => {
    const qs = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4", "FY27-Q1"];
    const g = growthCells([100, 110, 120, 130, 150].map(c), qs, null);
    expect(g[0]?.value).toBeNull();
    expect(g[4]?.value).toBeCloseTo(50);
  });

  it("is n.m. across a basis break and from a zero or negative base", () => {
    const ys = ["FY24", "FY25", "FY26", "FY27"];
    const g = growthCells([0, 100, 120, -5].map(c), ys, basis);
    expect(g[1]?.nm).toBe(true); // FY24 → FY25: zero base
    expect(g[2]?.nm).toBe(true); // FY25 standalone → FY26 consolidated
    expect(g[3]?.value).toBeCloseTo(-104.1667, 3);
  });
});

describe("% of revenue", () => {
  it("is the column's cost over the column's revenue, TTM a ratio of the sums", () => {
    const r = withShare(tr("sc:exp", [40, null, 30], 70), tr("sc:sales", [100, 50, 0], 150));
    expect(r.cells.map((x) => x.share)).toEqual([40, null, null]);
    expect(r.ttmShare).toBeCloseTo(46.667, 2);
  });
});

describe("annual TTM and growth boxes", () => {
  const qs = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4", "FY27-Q1", "FY27-Q2", "FY27-Q3", "FY27-Q4"];
  const q = [tr("sc:sales", [10, 10, 10, 10, 20, 20, 20, 20]), tr("sc:op", [1, 1, 1, 1, 2, 3, 2, 3])];

  it("adds the last four quarters, OPM a ratio of the sums", () => {
    const t = annualTtm(q, qs, basis);
    expect(t?.period).toBe("FY27-Q4");
    expect(t?.values.get("sc:sales")).toBe(80);
    expect(t?.values.get("sc:opm")).toBeCloseTo(12.5);
  });

  it("gives no TTM when the last four quarters cross a basis break", () => {
    const early = ["FY25-Q3", "FY25-Q4", "FY26-Q1", "FY26-Q2"];
    expect(annualTtm([tr("sc:sales", [1, 1, 1, 1])], early, basis)).toBeNull();
  });

  it("compounds over 3 and 2 years, n.m. across a basis break", () => {
    const ys = ["FY26", "FY27", "FY28", "FY29"];
    const boxes = growthBoxes([tr("sc:sales", [100, 110, 121, 133.1])], ys, basis, null);
    expect(boxes[0]?.items.find((i) => i.k === "3Y")?.value).toBeCloseTo(10);
    const broken = growthBoxes([tr("sc:sales", [100, 110, 121, 133.1])], ["FY25", "FY26", "FY27", "FY28"], basis, null);
    expect(broken[0]?.items.find((i) => i.k === "3Y")?.nm).toBe(true);
    expect(broken[0]?.items.find((i) => i.k === "2Y")?.value).toBeCloseTo(10);
  });
});

describe("one EBITDA per company (G20)", () => {
  const line = (values: Record<string, number>): StatementLine => ({ values, none: {} }) as unknown as StatementLine;

  it("takes the P&L's operating profit, a strict blank stays blank, a loose one keeps the headline", () => {
    const h = alignHeadline({ ebitda: line({ FY26: 5, FY27: 6, "FY27-Q1": 1 }) }, { FY26: { op: 7, sales: 70 }, FY27: { op: null, sales: null }, "FY27-Q1": { op: null, sales: null, strict: true } });
    expect(h?.ebitda?.values).toEqual({ FY26: 7, FY27: 6 });
    expect(h?.ebitda?.none).toEqual({ "FY27-Q1": true });
  });
});

describe("cutting columns", () => {
  it("keeps the asked periods in order, blank where not built", () => {
    const r = pickColumns([tr("x", [1, 2, 3])], ["A", "B", "C"], ["C", "A", "D"]);
    expect(r[0]?.cells.map((x) => x.value)).toEqual([3, 1, null]);
  });
});

describe("segments tie to their base (G22)", () => {
  const kid = (id: string, label: string, vs: (number | null)[]) => ({ ...tr(id, vs), label, parent: "sc:sales" });
  const ps = ["FY27-Q1", "FY27-Q2"];
  it("never shows a balancing line as a part; the Unallocated row is revenue less the parts, every period", () => {
    const rows = [{ ...tr("sc:sales", [100, 60]), children: ["a", "b", "u"] }, kid("a", "North", [40, 30]), kid("b", "South", [57, 29]), kid("u", "Unallocated (consolidated)", [3, 1])];
    const m = segmentMenus(rows, ps, [])[0];
    expect(m?.parts.map((x) => x.label)).toEqual(["North", "South"]);
    expect(m?.unrec?.map((c) => c.value)).toEqual([3, 1]);
    expect(m?.base.label).toBe("Revenue");
  });
  it("ties to one of revenue's own lines when the parts are that line's", () => {
    const rows = [{ ...tr("sc:sales", [100, 90]), children: ["stay", "fnb"] }, kid("stay", "Stay revenue", [80, 70]), kid("fnb", "F&B revenue", [20, 20])];
    const clusters = [{ ...tr("o", [null, null]), label: "Other breakdowns", parent: "sc:sales", children: ["byc"] }, { ...tr("byc", [null, null]), label: "By cluster", parent: "o", children: ["c1", "c2"] }, { ...tr("c1", [50, 40]), label: "East", parent: "byc" }, { ...tr("c2", [30, 30]), label: "West", parent: "byc" }];
    const all = [{ ...rows[0], children: ["stay", "fnb", "o"] } as TableRow, ...rows.slice(1), ...clusters] as TableRow[];
    const m = segmentMenus(all, ps, []).find((x) => x.label === "Cluster");
    expect(m?.base.label).toBe("Stay revenue");
    expect(m?.unrec).toBeNull();
  });
});

describe("restored rows (2026-12-14): margins, bridge rows, memo lines, every split", () => {
  const ps = ["FY26", "FY27"];
  const k = (id: string, vs: (number | null)[], o: Partial<TableRow> = {}): TableRow => ({ ...tr(id, vs), ...o });
  const rows = (): TableRow[] => [
    k("sc:sales", [100, 200], { label: "Sales", key: true, children: ["d:s:a", "d:s:b", "d:s:gmv"] }),
    k("d:s:a", [60, 120], { label: "Product A", parent: "sc:sales", depth: 1, children: ["d:s:a1", "d:s:a2"] }),
    k("d:s:a1", [40, 70], { label: "A one", parent: "d:s:a", depth: 2 }),
    k("d:s:a2", [20, 50], { label: "A two", parent: "d:s:a", depth: 2 }),
    k("d:s:b", [40, 80], { label: "Product B", parent: "sc:sales", depth: 1 }),
    k("d:s:gmv", [130, 260], { label: "GMV", parent: "sc:sales", depth: 1 }),
    k("sc:exp", [70, 150], { label: "Expenses", children: ["sc:cogs", "d:e:gp"] }),
    k("sc:cogs", [50, 110], { label: "Cost of materials", parent: "sc:exp", depth: 1 }),
    k("d:e:gp", [50, 90], { label: "Gross profit", parent: "sc:exp", depth: 1, key: true, children: ["d:e:mfg"] }),
    k("d:e:mfg", [5, 6], { label: "Manufacturing costs", parent: "d:e:gp", depth: 2 }),
    k("sc:op", [30, 50], { label: "Operating profit", key: true }),
    k("sc:oi", [2, 3], { label: "Other income", children: ["d:oi:ti", "d:oi:dup"] }),
    k("d:oi:ti", [102, 203], { label: "Total income", parent: "sc:oi", depth: 1 }),
    k("d:oi:dup", [2, 3], { label: "Other income", parent: "sc:oi", depth: 1 }),
    k("sc:pbt", [30, 50], { label: "Profit before tax", key: true }),
    k("sc:taxpct", [25, 25], { label: "Tax %", unit: "PCT", kind: "MARGIN", children: ["sc:tax"] }),
    k("sc:tax", [7.5, 12.5], { label: "Tax", parent: "sc:taxpct", depth: 1 }),
    k("sc:pat", [22.5, 37.5], { label: "Net profit", key: true, children: ["d:p:cur", "d:p:memo"] }),
    k("d:p:cur", [7, 12], { label: "Current tax", parent: "sc:pat", depth: 1 }),
    k("d:p:memo", [9, 9], { label: "Advances received from customers (per the accounts)", parent: "sc:pat", depth: 1 }),
  ];
  it("adds Gross profit with Gross margin % under it, and Net profit margin %", () => {
    const v = screenerView(rows(), ps, null, "Y");
    const gp = v.find((r) => r.id === "sc:gp");
    expect(gp?.cells.map((x) => x.value)).toEqual([50, 90]);
    expect(v.find((r) => r.id === "sc:gpm")?.parent).toBe("sc:gp");
    expect(v.find((r) => r.id === "sc:gpm")?.cells[1]?.value).toBeCloseTo(45);
    expect(v.find((r) => r.id === "sc:pat:npm")?.cells[0]?.value).toBeCloseTo(22.5);
    // The cost line under gross profit stays among the file's cost lines
    expect(v.find((r) => r.id === "d:e:mfg")?.parent).toBe("sc:exp:own");
  });
  it("keeps a bridge row and a tax part, drops a repeat, and lists memo lines apart", () => {
    const v = screenerView(rows(), ps, null, "Y");
    expect(v.some((r) => r.id === "d:oi:ti")).toBe(true);
    expect(v.find((r) => r.id === "d:p:cur")?.parent).toBe("sc:tax");
    expect(v.some((r) => r.id === "d:oi:dup")).toBe(false);
    expect(v.some((r) => r.id === "d:p:memo")).toBe(false);
    expect(memoRows(rows()).map((r) => r.label)).toEqual(["Advances received from customers (per the accounts)"]);
  });
  it("keeps a revenue line that is no segment part under Sales +, and gives every split row a menu", () => {
    const v = screenerView(rows(), ps, null, "Y");
    expect(v.find((r) => r.id === "d:s:gmv")?.parent).toBe("sc:sales:own");
    expect(v.some((r) => r.id === "d:s:a1")).toBe(false);
    const menus = segmentMenus(rows(), ps, []);
    expect(menus.map((m) => m.title)).toEqual(["Revenue split", "Product A split"]);
    expect(menus[1]?.base.label).toBe("Product A");
    expect(menus[1]?.unrec).toBeNull();
  });
});
