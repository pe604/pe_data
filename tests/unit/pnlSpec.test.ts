import { describe, expect, it } from "vitest";
import { autoPnl, pnlSpecZ, specProblems, specTableRows, type PnlSpec } from "@/lib/domain/pnlSpec";
import type { MisLayout, MisLayoutRow } from "@/lib/domain/misLayout";
import type { StatementLine } from "@/lib/domain/statements";

// Made-up figures only.
const line = (id: string, values: Record<string, number>, kind: StatementLine["kind"] = "FLOW"): StatementLine => ({
  id,
  section: "",
  label: id,
  unit: "INR_CR",
  unitLabel: null,
  kind,
  std: null,
  entity: "",
  sortOrder: 0,
  values,
});

const lines = [
  line("a", { "FY27-Q1": 20, "FY27-Q2": 30, "2026-10": 9 }),
  line("b", { "FY27-Q1": 5 }),
  line("a1", { "FY27-Q1": 12, "FY27-Q2": 18 }),
  line("g", { "FY27-Q1": 50, "FY27-Q2": 60 }),
];

const spec: PnlSpec = pnlSpecZ.parse({
  fileName: "Made up MIS.xlsx",
  setAt: "2026-12-04T00:00:00.000Z",
  rows: [
    {
      id: "top",
      label: "Total",
      key: true,
      sum: [
        { id: "ra", sign: 1 },
        { id: "rb", sign: 1 },
      ],
      children: [
        { id: "ra", label: "A", line: "a", children: [{ id: "ra1", label: "A1", line: "a1" }] },
        { id: "rb", label: "B", line: "b" },
      ],
      other: [
        { id: "rg", label: "Gross", line: "g" },
        { id: "take", label: "Take rate", ratio: { num: "top", den: "rg" } },
      ],
    },
    { id: "diff", label: "A less B", sum: [{ id: "ra", sign: 1 }, { id: "rb", sign: -1 }] },
  ],
});

describe("pnlSpec", () => {
  it("sums its parts, and shows no sum when a part is missing", () => {
    const rows = specTableRows(spec, lines, ["FY27-Q1", "FY27-Q2"], new Set());
    const top = rows.find((r) => r.id === "top");
    expect(top?.cells.map((c) => c.value)).toEqual([25, null]);
    expect(rows.find((r) => r.id === "diff")?.cells[0]?.value).toBe(15);
  });

  it("works out a ratio in percent", () => {
    const rows = specTableRows(spec, lines, ["FY27-Q1"], new Set());
    const take = rows.find((r) => r.id === "take");
    expect(take?.cells[0]?.value).toBe(50);
    expect(take?.unit).toBe("PCT");
  });

  it("nests children, then other breakdowns behind their own row", () => {
    const rows = specTableRows(spec, lines, ["FY27-Q1"], new Set());
    expect(rows.map((r) => `${r.depth}:${r.id}`)).toEqual(["0:top", "1:ra", "2:ra1", "1:rb", "1:top:other", "2:rg", "2:take", "0:diff"]);
    expect(rows.find((r) => r.id === "top")?.children).toEqual(["ra", "rb", "top:other"]);
    expect(rows.find((r) => r.id === "rg")?.parent).toBe("top:other");
  });

  it("never shows a lone month as a quarter", () => {
    const rows = specTableRows(spec, lines, ["FY27-Q3"], new Set());
    expect(rows.find((r) => r.id === "ra")?.cells[0]?.value).toBeNull();
  });

  it("marks a cell with an open issue on its line", () => {
    const rows = specTableRows(spec, lines, ["FY27-Q1"], new Set(["a|FY27-Q1"]));
    expect(rows.find((r) => r.id === "ra")?.cells[0]?.issue).toBe(true);
    expect(rows.find((r) => r.id === "top")?.cells[0]?.issue).toBe(false);
  });

  it("finds unknown lines, unknown rows and loops", () => {
    expect(specProblems(spec, lines)).toEqual([]);
    const bad = pnlSpecZ.parse({
      fileName: "x",
      setAt: "x",
      rows: [
        { id: "p", label: "P", line: "nope" },
        { id: "q", label: "Q", sum: [{ id: "r", sign: 1 }] },
        { id: "r", label: "R", sum: [{ id: "q", sign: 1 }] },
        { id: "s", label: "S", sum: [{ id: "zz", sign: 1 }] },
      ],
    });
    const out = specProblems(bad, lines);
    expect(out).toContain("p: no such line");
    expect(out).toContain("s: sums an unknown row zz");
    expect(out.some((m) => m.includes("refers to itself"))).toBe(true);
  });
});

describe("autoPnl: the P&L from the latest MIS (made-up layout)", () => {
  const q = (a: number, b: number, c: number) => ({ "FY26-Q4": a, "FY27-Q1": b, "FY27-Q2": c });
  const std = (id: string, code: string | null, values: Record<string, number>, kind: StatementLine["kind"] = "FLOW"): StatementLine => ({ ...line(id, values, kind), std: code });
  const row = (label: string, lineId: string | null, depth = 0, bold = false): MisLayoutRow => ({ kind: "line", label, depth, bold, unitText: "", lineId, own: null });
  const head = (label: string): MisLayoutRow => ({ kind: "head", label, depth: 0, bold: true, unitText: "", lineId: null, own: null });
  const layout = (rows: MisLayoutRow[], extra: { name: string; rows: MisLayoutRow[] }[] = []): MisLayout => ({ fileId: "f", fileName: "Made up MIS.xlsx", sheets: [{ name: "KPIs", rows: [row("Orders", "orders")] }, { name: "P&L", rows }, ...extra], matched: 0, unmatched: 0 });
  const ls = [
    std("rev", "REV_OPS", q(10, 12, 14)),
    std("prodA", null, q(6, 7, 8)),
    std("prodB", null, q(4, 5, 6)),
    std("ebitda", "EBITDA", q(1, 2, 3)),
    std("orders", null, q(100, 110, 120)),
    std("bRev", null, q(3, 3, 4)),
    std("bEbitda", null, q(0.5, 0.5, 1)),
    std("grp", null, q(13, 15, 18)),
  ];

  it("takes the sheet that ties revenue and a profit line, with its order and nesting", () => {
    const a = autoPnl(layout([row("Net revenue", "rev", 0, true), row("Product A", "prodA", 1), row("Product B", "prodB", 1), row("Unknown row", null), row("EBITDA", "ebitda", 0, true)]), ls);
    expect(a.sheet).toBe("P&L");
    expect(a.spec?.rows.map((r) => r.label)).toEqual(["Net revenue", "EBITDA"]);
    expect(a.spec?.rows[0]?.children?.map((r) => r.line)).toEqual(["prodA", "prodB"]);
    expect(a.problems).toEqual(["1 of 5 rows tie to no line (left out)"]);
  });

  it("keeps the standard P&L when no sheet ties revenue and a profit line", () => {
    expect(autoPnl(layout([row("Net revenue", "rev")]), ls).spec).toBeNull();
    expect(autoPnl(null, ls).problems).toEqual(["no Excel MIS layout"]);
  });

  it("puts separate business blocks under their total: a sheet's line that ties to the sum, else the sum", () => {
    const blocks = [head("Main"), row("Net revenue", "rev", 0, true), row("EBITDA", "ebitda", 0, true), head("JV"), row("Net revenue", "bRev", 0, true), row("EBITDA", "bEbitda", 0, true)];
    const sum = autoPnl(layout(blocks), ls.filter((l) => l.id !== "grp"));
    expect(sum.blocks).toEqual(["Main", "JV"]);
    expect(sum.spec?.rows[0]).toMatchObject({ label: "Net revenue, Main + JV (MIS)", sum: [{ id: "m1", sign: 1 }, { id: "m4", sign: 1 }] });
    expect(sum.spec?.rows.at(-1)?.label).toBe("EBITDA, Main + JV");
    const rows = specTableRows(sum.spec as PnlSpec, ls, ["FY27-Q2"], new Set());
    expect(rows[0]?.cells[0]?.value).toBe(18);
    expect(rows.at(-1)?.cells[0]?.value).toBe(4);
    // A summary line equal to the blocks' sum is the total.
    const given = autoPnl(layout(blocks), ls);
    expect(given.spec?.rows[0]).toMatchObject({ line: "grp" });
  });

  it("works out TTM from four complete quarters only", () => {
    const yr = std("y", "REV_OPS", { "FY26-Q3": 1, "FY26-Q4": 2, "FY27-Q1": 3, "2026-07": 1, "2026-08": 1, "2026-09": 2 });
    const s = pnlSpecZ.parse({ fileName: "x", setAt: "", rows: [{ id: "r", label: "Revenue", line: "y" }] });
    expect(specTableRows(s, [yr], ["FY27-Q1", "FY27-Q2"], new Set(), true)[0]?.ttm).toBe(10);
    const short = std("y", "REV_OPS", { "FY26-Q3": 1, "FY26-Q4": 2, "FY27-Q1": 3, "2026-07": 1, "2026-08": 1 });
    expect(specTableRows(s, [short], ["FY27-Q1", "FY27-Q2"], new Set(), true)[0]?.ttm).toBeNull();
  });
});
describe("a sum blank for want of a part (2026-12-11)", () => {
  const home = line("home", { "FY27-Q1": 10, "FY27-Q2": 11 });
  const abroad = line("abroad", { "FY27-Q2": 2 });
  const rows = (gapNote?: string) =>
    pnlSpecZ.parse({ fileName: "x.xlsx", setAt: "2026-12-11", rows: [
      { id: "rev", label: "Group revenue", sum: [{ id: "h", sign: 1 }, { id: "a", sign: 1 }], ...(gapNote ? { gapNote } : {}), children: [{ id: "h", label: "Home", line: "home" }, { id: "a", label: "Abroad", line: "abroad" }] },
      { id: "pct", label: "Home share %", ratio: { num: "h", den: "rev" } },
    ] });
  const P = ["FY26-Q4", "FY27-Q1", "FY27-Q2"];
  it("stays blank, says which part is missing, and the part shows", () => {
    const t = specTableRows(rows(), [home, abroad], P, new Set());
    const rev = t.find((r) => r.id === "rev")!; // in the spec above
    expect(rev.cells.map((c) => c.value)).toEqual([null, null, 13]);
    expect(rev.cells[1]!.how).toBe("Needs Abroad for this period"); // three periods above
    expect(rev.cells[0]!.how).toBeNull(); // no part has FY26-Q4: no note
    expect(t.find((r) => r.id === "h")!.cells[1]!.value).toBe(10); // in the spec above
    expect(t.find((r) => r.id === "pct")!.cells[1]!.how).toBe("Needs Abroad for this period"); // in the spec above
  });
  it("uses the row's own note where it has one", () => {
    const t = specTableRows(rows("Group needs Abroad before Jul-26"), [home, abroad], P, new Set());
    expect(t.find((r) => r.id === "rev")!.cells[1]!.how).toBe("Group needs Abroad before Jul-26"); // in the spec above
  });
});
