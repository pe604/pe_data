import { describe, expect, it } from "vitest";
import { pnlSpecZ, specProblems, specTableRows, type PnlSpec } from "@/lib/domain/pnlSpec";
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
