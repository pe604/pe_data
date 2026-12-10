import { describe, expect, it } from "vitest";
import { blockLabel, blockLine, completeSheet, offTheirLine, sheetEntities, type BlockCell } from "@/lib/domain/excelBlocks";
import { sameNameTwin, type LineRef } from "@/lib/domain/figures";

// The layout of a two-block Financials sheet (smallcase's Oct 2026 MIS: CASE, then AMC, with the same names in both).
// Labels only from the file; every figure is made up.
const LAYOUT: [number, string, boolean][] = [
  [5, "unit", false],
  [7, "CASE", false],
  [9, "Gross Revenues", true],
  [10, "Net Revenues", true],
  [11, "Investment Products", true],
  [12, "-- Indian Equities", true],
  [19, "Direct Costs", true],
  [20, "Payment & Handling Fees", true],
  [21, "Referral Commissions", true],
  [23, "CM1", true],
  [24, "CM1 %", true],
  [26, "Sales & Marketing Costs", true],
  [27, "Performance", true],
  [28, "Brand & Others", true],
  [34, "Fixed Costs", true],
  [35, "People", true],
  [39, "EBITDA", true],
  [40, "EBITDA %", true],
  [42, "AMC", false],
  [44, "Gross Revenues (TER)", true],
  [45, "Net Revenues", true],
  [47, "Variable Costs", true],
  [49, "Fixed Costs", true],
  [50, "People", true],
  [55, "EBITDA", true],
  [56, "EBITDA %", true],
];
const grid = new Map<number, Map<string, BlockCell>>(
  LAYOUT.map(([r, label, figures]) => {
    const cells = new Map<string, BlockCell>([["B", { text: label, num: null, pct: false }]]);
    if (figures) {
      const pct = label.endsWith("%");
      cells.set("D", { text: "", num: pct ? 0.4 : r * 1.5, pct });
      cells.set("E", { text: "", num: pct ? 0.5 : r * 2, pct });
    }
    return [r, cells];
  }),
);

type Row = { row: number; label: string; unit: "money" | "percent"; kind: "FLOW" | "RATIO" };
const money = (row: number, label: string): Row => ({ row, label, unit: "money", kind: "FLOW" });
// The model's map as it came back: everything but Payment & Handling Fees (r20) and Performance (r27).
const mapped: Row[] = LAYOUT.filter(([r, , f]) => f && r !== 20 && r !== 27).map(([r, l]) => (l.endsWith("%") ? { row: r, label: l, unit: "percent", kind: "RATIO" } : money(r, l.replace(/^-- /, ""))));
const fill = (t: Row, row: number, label: string, pct: boolean): Row => (pct ? { row, label, unit: "percent", kind: "RATIO" } : { ...t, row, label });

describe("Excel tables: every row of every block", () => {
  const AMC = 42;
  const one = (rows: Row[]) => completeSheet(grid, [{ cols: ["D", "E"], section: "CASE", rows }], fill)[0] ?? [];

  it("one table for the sheet: reads rows the map left out, keys AMC's repeated names by block", () => {
    const out = one(mapped);
    const at = (r: number) => out.find((x) => x.row === r);
    expect(at(20)).toMatchObject({ label: "Payment & Handling Fees", unit: "money", block: null });
    expect(at(27)).toMatchObject({ label: "Performance", unit: "money", block: null });
    expect(out).toHaveLength(mapped.length + 2);
    expect(at(10)?.block).toBeNull();
    expect(at(39)?.block).toBeNull();
    for (const r of [45, 49, 50, 55, 56]) expect(at(r)?.block).toBe("AMC");
    // Names met once read as before, in either block.
    for (const r of [44, 47]) expect(at(r)?.block).toBeNull();
  });

  it("CASE and AMC as two tables, People and Performance left out of both: the same rows and blocks", () => {
    const left = mapped.filter((m) => m.label !== "People");
    const [caseRows = [], amcRows = []] = completeSheet(
      grid,
      [
        { cols: ["D", "E"], section: "CASE", rows: left.filter((m) => m.row < AMC && m.row < 39) },
        { cols: ["D", "E"], section: "AMC", rows: left.filter((m) => m.row > AMC && m.row < 56) },
      ],
      fill,
    );
    const all = [...caseRows, ...amcRows];
    const at = (r: number) => all.find((x) => x.row === r);
    // Between the tables (People, EBITDA, EBITDA %) and after the last one (EBITDA %) nothing is lost.
    for (const r of [20, 27, 35, 39, 40, 50, 56]) expect(at(r)).toBeDefined();
    expect(at(40)).toMatchObject({ unit: "percent", kind: "RATIO" });
    expect(at(35)?.block).toBeNull();
    for (const r of [45, 49, 50, 55, 56]) expect(at(r)?.block).toBe("AMC");
  });

  it("leaves a sheet without repeated names alone", () => {
    const out = completeSheet(grid, [{ cols: ["D", "E"], section: "CASE", rows: mapped.filter((m) => m.row < AMC) }], fill)[0] ?? [];
    expect(out.every((x) => x.block === null)).toBe(true);
    // The last table runs on only to the next heading: the AMC block is not swallowed.
    expect(out.some((x) => x.row > AMC)).toBe(false);
  });

  it("never reads a row twice: a row another table listed stays with it", () => {
    const [a = [], b = []] = completeSheet(
      grid,
      [
        { cols: ["D", "E"], section: "CASE", rows: mapped.filter((m) => m.row < 30) },
        { cols: ["D", "E"], section: "CASE", rows: [money(27, "Performance"), ...mapped.filter((m) => m.row > 30 && m.row < AMC)] },
      ],
      fill,
    );
    expect(a.some((x) => x.row === 27)).toBe(false);
    expect(b.filter((x) => x.row === 27)).toHaveLength(1);
  });
});
describe("Excel tables: a later block's line", () => {
  const line = (id: string, section: string, label: string, values: Record<string, number>, std: string | null = null): LineRef => ({
    id,
    entity: "",
    section,
    label,
    aliases: [],
    std,
    unit: "INR_CR",
    kind: "FLOW",
    values,
  });
  const lines = [
    line("rev", "P&L", "Revenue from operations", { "FY27-Q1": 25, "FY27-Q2": 34 }, "REV_OPS"),
    line("amc-nr", "Metrics", "Net Revenues (AMC)", { "FY27-Q1": 7 }),
    line("case-people", "Fixed Costs", "People", { "FY27-Q1": 26 }),
    line("amc-people", "CASE", "People", { "FY27-Q1": 4 }),
  ];
  const none = () => false;
  const row = (label: string, values: Record<string, number>) => ({ entity: "", label, block: "AMC", unit: "INR_CR", kind: "FLOW", values: Object.entries(values).map(([period, value]) => ({ period, value })) });

  it("finds the line named for the block, never the first block's standard line", () => {
    expect(blockLine(row("Net Revenues", { "FY27-Q1": 7, "FY27-Q2": 8 }), lines, none)?.id).toBe("amc-nr");
  });

  it("takes a line sharing the name only when its figures agree", () => {
    expect(blockLine(row("People", { "FY27-Q1": 4 }), lines, none)?.id).toBe("amc-people");
    expect(blockLine(row("People", { "FY27-Q1": 9 }), lines, none)).toBeNull();
  });

  it("skips a line an earlier row of the file wrote other figures to", () => {
    expect(blockLine(row("People", { "FY27-Q1": 4 }), lines, (id) => id === "amc-people")).toBeNull();
  });
});

describe("Excel tables: two rows of one file on one line", () => {
  const v = (q1: number, q2: number) => [
    { period: "FY27-Q1", value: q1 },
    { period: "FY27-Q2", value: q2 },
  ];
  // Made-up: the revenue line's history (other files) is the main business; a summary sheet gives the group total.
  const history = () => ({ "FY27-Q1": 20, "FY26-Q4": 18 });

  it("keeps the row the other files agree with, whichever the model listed first", () => {
    const group = { ref: "T0R1", section: "Financials", target: "rev", unit: "INR_CR", values: v(26, 31) };
    const main = { ref: "T1R1", section: "CASE", target: "rev", unit: "INR_CR", values: v(20, 24) };
    expect(offTheirLine([group, main], history)).toEqual(new Map([["T0R1", "Financials"]]));
    expect(offTheirLine([main, group], history)).toEqual(new Map([["T0R1", "Financials"]]));
  });

  it("leaves rows alone that agree, or share a section", () => {
    const a = { ref: "a", section: "Summary", target: "rev", unit: "INR_CR", values: v(20, 24) };
    expect(offTheirLine([a, { ...a, ref: "b", section: "CASE" }], history).size).toBe(0);
    expect(offTheirLine([a, { ...a, ref: "b", values: v(26, 31) }], history).size).toBe(0);
  });

  it("names a block's new line for the block when its section has the name for another measure", () => {
    const lines = [{ id: "o", entity: "", section: "Financials", label: "Others", aliases: [], std: null, unit: "INR_CR" as const, kind: "FLOW" as const, values: { "FY27-Q1": 1.5 } }];
    expect(blockLabel({ entity: "", label: "Others", block: "Financials" }, lines)).toBe("Others (Financials)");
    expect(blockLabel({ entity: "", label: "Others", block: "AMC" }, lines)).toBe("Others");
    expect(blockLine({ entity: "", label: "Others", block: "Financials", unit: "INR_CR", kind: "FLOW", values: [{ period: "FY27-Q1", value: 5 }] }, lines, () => false)).toBeNull();
  });
});
describe("Excel tables: entities", () => {
  const file = "CASE Platforms - MIS & Metrics (till Oct 2026).xlsx";
  it("the company the file is named for is the main one, and a business beside it is a block", () => {
    expect(sheetEntities([{ sheet: "Financials", entity: "CASE" }, { sheet: "Financials", entity: "AMC" }], file, "smallcase")).toEqual([
      { entity: "", block: null },
      { entity: "", block: "AMC" },
    ]);
  });
  it("keeps a standalone table, a country, and a sheet with no main table as entities", () => {
    expect(sheetEntities([{ sheet: "P&L", entity: "" }, { sheet: "P&L", entity: "Standalone" }, { sheet: "P&L", entity: "Singapore" }], "Acme MIS.xlsx", "Acme")).toEqual([
      { entity: "", block: null },
      { entity: "Standalone", block: null },
      { entity: "Singapore", block: null },
    ]);
    expect(sheetEntities([{ sheet: "Sub", entity: "AMC" }], "Acme MIS.xlsx", "Acme")).toEqual([{ entity: "AMC", block: null }]);
  });
});
describe("Excel tables: rows above the first one listed", () => {
  it("reads a row between the block heading and the table's first listed row", () => {
    const fromTen = mapped.filter((m) => m.row >= 10 && m.row < 42);
    const out = completeSheet(grid, [{ cols: ["D", "E"], section: "CASE", rows: fromTen }], fill)[0] ?? [];
    expect(out.find((x) => x.row === 9)).toMatchObject({ label: "Gross Revenues", unit: "money" });
    // Not past the heading above it.
    expect(out.some((x) => x.row < 9)).toBe(false);
  });
});
describe("lines one file gives other figures are never joined", () => {
  it("keeps a block's gross revenues and the group total apart though under 25% apart", () => {
    const ln = (id: string, values: Record<string, number>) => ({ id, label: "Gross Revenues", unit: "INR_CR", kind: "FLOW", entity: "", std: null, values });
    const caseGross = ln("case", { "FY27-Q1": 52, "FY27-Q2": 63 });
    const group = ln("group", { "FY27-Q1": 62, "FY27-Q2": 74 });
    expect(sameNameTwin([caseGross, group])?.map((x) => x.id)).toEqual(["case", "group"]);
    expect(sameNameTwin([caseGross, group], () => false)).toBeNull();
  });
});