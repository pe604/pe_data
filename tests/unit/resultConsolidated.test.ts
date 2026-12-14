// A group's result stands on its consolidated lines, never on a sum of entities (SPEC §15.24, 2026-12-14).
// Made-up company and figures.
import { describe, expect, it } from "vitest";
import type { BasisSetting } from "@/lib/domain/basis";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import { addsOntoConsolidated, entityOfBasis, withEntityTotals } from "@/lib/domain/entityTotals";
import type { PnlSpec } from "@/lib/domain/pnlSpec";
import { buildSheet } from "@/lib/domain/resultSheet";
import type { StatementLine } from "@/lib/domain/statements";

const P = ["FY27-Q2", "FY27-Q1", "FY26-Q2"] as const;
let order = 0;
const line = (id: string, label: string, v: (number | null)[], extra: Partial<StatementLine> = {}): StatementLine => ({
  id,
  section: "P&L",
  label,
  unit: "INR_CR",
  kind: "FLOW",
  std: null,
  entity: "",
  unitLabel: null,
  sortOrder: order++,
  values: Object.fromEntries(P.flatMap((p, i) => (v[i] == null ? [] : [[p, v[i] as number]]))),
  ...extra,
});
const sheetOf = (lines: StatementLine[], opts: { pnlSpec?: PnlSpec | null; basis?: BasisSetting | null } = {}) => {
  const all = withEntityTotals(lines);
  const { format, source } = defaultFormat({ company: "Made-up Trunks", lines: all, links: [], plan: null, pnlSpec: opts.pnlSpec ?? null, base: "FY27-Q2" });
  return { source, sheet: buildSheet({ format, company: "Made-up Trunks", business: null, lines: all, links: [], base: "FY27-Q2", basis: opts.basis ?? null }) };
};
const rowOf = (s: ReturnType<typeof sheetOf>["sheet"], label: RegExp) => s.rows.find((r) => label.test(r.label));

// Two entities (home and abroad), their intercompany sales, and the consolidated MIS that already takes them out.
const group = () => [
  line("rev", "Revenue from operations", [100, 80, 60], { std: "REV_OPS" }),
  line("cogs", "Cost of materials consumed", [50, 40, 30], { std: "COGS" }),
  line("ebitda", "EBITDA", [10, 6, 4], { std: "EBITDA" }),
  line("ic", "Intercompany elimination", [-5, -4, null]),
  line("rev-h", "Revenue from operations", [90, 72, 60], { std: "REV_OPS", entity: "Home" }),
  line("rev-a", "Revenue from operations", [15, 12, null], { std: "REV_OPS", entity: "Abroad" }),
  line("cogs-h", "Cost of materials consumed", [45, 36, 30], { std: "COGS", entity: "Home" }),
  line("cogs-a", "Cost of materials consumed", [8, 6, null], { std: "COGS", entity: "Abroad" }),
];

describe("a group's result: the consolidated line, never a sum of entities", () => {
  it("uses the consolidated figure where the consolidated MIS has the row (not home + abroad, not less the elimination)", () => {
    const { sheet } = sheetOf(group());
    const rev = rowOf(sheet, /^Revenue/);
    expect(rev?.cur.value).toBe(100);
    expect(rev?.compares.map((c) => c.figure.value)).toEqual([80, 60]);
    expect(rev?.compares[1]?.change.text).toBe("+66.7%");
    expect(sheet.footnote).not.toMatch(/Home \+ Abroad/);
  });

  it("the MIS's own layout over consolidated lines gives the consolidated figure", () => {
    const auto: PnlSpec = { fileName: "made-up.xlsx", setAt: "2026-12-12", rows: [{ id: "m0", label: "Revenue", line: "rev" }, { id: "m1", label: "COGS", line: "cogs" }, { id: "m2", label: "EBITDA", line: "ebitda", key: true }] };
    const { sheet, source } = sheetOf(group(), { pnlSpec: auto });
    expect(source).toBe("mis");
    expect(rowOf(sheet, /^Revenue/)?.cur.value).toBe(100);
    expect(rowOf(sheet, /^Revenue/)?.compares[1]?.figure.value).toBe(60);
  });

  it("only where the consolidated lines lack a row: the entities' sum less the elimination, marked derived", () => {
    const lines = group().filter((l) => l.id !== "rev");
    const { sheet } = sheetOf(lines);
    const rev = rowOf(sheet, /^Revenue/);
    expect(rev?.cur.value).toBe(100); // 90 + 15 − 5
    expect(rev?.compares[0]?.figure.value).toBe(80); // 72 + 12 − 4
    expect(sheet.footnote).toContain("Revenue from operations = Abroad + Home − intercompany elimination (derived).");
  });
});

describe("a compared period on fewer entities", () => {
  it("shows its figures and says the change is not like for like (from the entities' cover)", () => {
    const lines = group().filter((l) => l.id !== "rev");
    const { sheet } = sheetOf(lines);
    const rev = rowOf(sheet, /^Revenue/);
    expect(rev?.compares[1]?.figure.value).toBe(60); // Q2 FY26: home only, shown
    expect(rev?.compares[1]?.change.text).toBe("+66.7%");
    expect(sheet.footnote).toContain("Q2 FY26 covers Home only, so YoY is not fully like for like.");
    expect(sheet.footnote).not.toContain("Q1 FY27 covers");
  });

  it("shows its figures and says so from the company's basis setting", () => {
    const basis: BasisSetting = {
      rules: [
        { to: "2025-12", label: "Home entity (Abroad not in files)", grains: ["M", "Q", "H"] },
        { from: "2026-01", label: "Group (Home + Abroad)", grains: ["M", "Q", "H"] },
      ],
    };
    const { sheet } = sheetOf(group(), { basis });
    expect(rowOf(sheet, /^Revenue/)?.compares[1]?.figure.value).toBe(60);
    expect(sheet.footnote).toContain("Q2 FY26 covers Home only, so YoY is not fully like for like.");
    expect(sheet.footnote).not.toContain("Q1 FY27 covers");
  });

  it("names the entity from a basis label; another basis is named as it is", () => {
    expect(entityOfBasis("Home entity (Abroad not in files)")).toBe("Home");
    expect(entityOfBasis("IGAAP standalone")).toBeNull();
    const { sheet } = sheetOf(group(), { basis: { rules: [{ to: "2025-12", label: "IGAAP standalone" }, { from: "2026-01", label: "Ind AS consolidated" }] } });
    expect(sheet.footnote).toContain("Q2 FY26 is on another basis (IGAAP standalone), so YoY is not fully like for like.");
  });
});

describe("the MIS's own layout as a result", () => {
  // A D2C layout: CM rows tied to their % lines, every cost at one level, a direct-cost subtotal among them.
  const d2c = () => [
    line("rev", "Net revenue", [200, 150, 120], { std: "REV_OPS" }),
    line("cogs", "COGS", [90, 70, 50], { std: "COGS" }),
    line("gp", "Gross profit", [110, 80, 70], { std: "GROSS_PROFIT" }),
    line("log", "Logistics", [10, 8, 6]),
    line("store", "Store cost", [20, 15, 10]),
    line("rent", "Store rent", [12, 9, 6]),
    line("direct", "Direct cost", [30, 23, 16]),
    line("cm1", "Contribution Margin 1", [80, 57, 54]),
    line("cm1p", "CM1 %", [40, 38, 45], { unit: "PCT", kind: "RATIO" }),
    line("perf", "Performance marketing", [30, 25, 24]),
    line("cm2", "Contribution Margin 2", [50, 32, 30]),
    line("cm2p", "CM2 %", [25, null, null], { unit: "PCT", kind: "RATIO" }),
    line("bc", "Brand marketing - content", [3, 2, 2]),
    line("bd", "Brand marketing - digital", [5, 4, 3]),
    line("cm3", "Contribution Margin 3 (CM3)", [42, 26, 25]),
    line("cm3p", "CM 3 %", [null, null, null], { unit: "PCT", kind: "RATIO" }),
    line("ebitda", "EBITDA", [20, 10, 9], { std: "EBITDA" }),
  ];
  const spec: PnlSpec = {
    fileName: "made-up.xlsx",
    setAt: "2026-12-14",
    rows: [
      { id: "m0", label: "Net revenue", line: "rev" },
      { id: "m1", label: "COGS", line: "cogs" },
      { id: "m2", label: "Gross profit", line: "gp", key: true },
      { id: "m3", label: "Logistics", line: "log" },
      { id: "m4", label: "Store cost", line: "store" },
      { id: "m5", label: "Store rent", line: "rent" },
      { id: "m6", label: "Direct cost", line: "direct" },
      { id: "m7", label: "CM 1", line: "cm1p", key: true },
      { id: "m8", label: "Performance marketing", line: "perf" },
      { id: "m9", label: "CM 2", line: "cm2p", key: true },
      { id: "m10", label: "Brand marketing - content", line: "bc" },
      { id: "m11", label: "Brand marketing - digital", line: "bd" },
      { id: "m12", label: "CM 3", line: "cm3p", key: true },
      { id: "m13", label: "EBITDA", line: "ebitda", key: true },
    ],
  };
  it("a CM row on its % line shows the ₹ figure with its margin; a cost run keeps its subtotal or becomes one derived row", () => {
    const { sheet, source } = sheetOf(d2c(), { pnlSpec: spec });
    expect(source).toBe("mis");
    const shown = sheet.rows.filter((r) => r.look !== "sub").map((r) => `${r.label}=${r.cur.text}`);
    expect(shown).toEqual(["Net revenue=200.00", "COGS=90.00", "Gross profit=110.00", "Direct cost=30.00", "CM 1=80.00", "Performance marketing=30.00", "CM 2=50.00", "Brand marketing=8.00", "CM 3=42.00", "EBITDA=20.00"]);
    expect(rowOf(sheet, /^CM 2$/)?.compares.map((c) => c.figure.value)).toEqual([32, 30]);
    expect(sheet.rows.some((r) => r.look === "sub" && /^CM 1 margin/.test(r.label) && r.cur.text === "40.0%")).toBe(true);
    expect(sheet.footnote).toMatch(/Brand marketing = Contribution Margin 2 − contribution Margin 3 \(CM3\) \(derived\)\./);
  });
});

describe("which team layout the result may stand on", () => {
  const lines = group();
  const spec = (rows: PnlSpec["rows"]): PnlSpec => ({ fileName: "made-up.xlsx", setAt: "2026-12-12", rows });
  it("a layout adding an entity onto the consolidated line is not used (it counts the entity twice)", () => {
    const adds = spec([
      { id: "r", label: "Group revenue", sum: [{ id: "r-c", sign: 1 }, { id: "r-a", sign: 1 }, { id: "ic", sign: 1 }] },
      { id: "r-c", label: "Home", line: "rev" },
      { id: "r-a", label: "Abroad", line: "rev-a" },
      { id: "ic", label: "Intercompany elimination", line: "ic" },
    ]);
    expect(addsOntoConsolidated(adds, lines)).toBe(true);
  });
  it("a gap worked out from the consolidated line, a row with its own line, or plain lines: used as set", () => {
    const gap = spec([
      { id: "g", label: "Intercompany elimination", sum: [{ id: "r-c", sign: 1 }, { id: "r-h", sign: -1 }, { id: "r-a", sign: -1 }] },
      { id: "r-c", label: "Revenue", line: "rev" },
      { id: "r-h", label: "Home", line: "rev-h" },
      { id: "r-a", label: "Abroad", line: "rev-a" },
    ]);
    const own = spec([{ id: "r", label: "Revenue", line: "rev", sum: [{ id: "r-c", sign: 1 }, { id: "r-a", sign: 1 }] }, { id: "r-c", label: "Revenue", line: "rev" }, { id: "r-a", label: "Abroad", line: "rev-a" }]);
    const plain = spec([{ id: "r", label: "Revenue", line: "rev" }, { id: "c", label: "COGS", line: "cogs" }]);
    expect(addsOntoConsolidated(gap, lines)).toBe(false);
    expect(addsOntoConsolidated(own, lines)).toBe(false);
    expect(addsOntoConsolidated(plain, lines)).toBe(false);
  });
});
