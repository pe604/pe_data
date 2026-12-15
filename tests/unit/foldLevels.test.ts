import { describe, expect, it } from "vitest";
import { foldLevels } from "@/lib/domain/numbersView";
import { visibleRows, type TableRow } from "@/lib/domain/statements";

// Made-up rows only.
const cell = (v: number | null) => ({ value: v, how: null, issue: false });
const row = (id: string, label: string, o: Partial<TableRow> = {}): TableRow => ({
  id, label, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "", cells: [cell(1), cell(2)], ttm: null, ...o,
});
const rows: TableRow[] = [
  row("rev", "Revenue", { key: true, children: ["rev:a"] }),
  row("rev:a", "Part A", { depth: 1, parent: "rev" }),
  row("cogs", "Cost of goods", { children: ["cogs:x"] }),
  row("cogs:x", "Material", { depth: 1, parent: "cogs" }),
  row("gm:unrec", "Unreconciled (Revenue less costs vs Gross margin)", { cells: [cell(0.2), cell(null)] }),
  row("gm", "Gross margin", { key: true, children: ["gm:a"] }),
  row("gm:pct", "Gross margin %", { kind: "MARGIN", unit: "PCT", owner: "gm" }),
  row("gm:a", "Region A", { depth: 1, parent: "gm" }),
  row("cm1:unrec", "Unreconciled (Gross margin less costs vs CM1)", { cells: [cell(null), cell(0)] }),
  row("direct", "Direct cost"),
  row("cm1", "CM1", { key: true }),
  row("ebitda", "EBITDA", { key: true }),
  row("oi", "Other income"),
  row("pbt:unrec", "Unreconciled (Operating profit to PBT)", { cells: [cell(0.5), cell(null)] }),
  row("dep", "Depreciation"),
  row("pbt", "Profit before tax", { key: true }),
  row("oci", "Other comprehensive income", { cells: [cell(null), cell(null)] }),
];

describe("Company view folds under its levels", () => {
  const f = foldLevels(rows);
  const shut = visibleRows(f, new Set()).map((r) => r.id);

  it("shows only the levels, their % rows and what sits below EBITDA", () => {
    expect(shut).toEqual(["rev", "gm", "gm:pct", "cm1", "ebitda", "oi", "dep", "pbt"]);
  });

  it("opens a level's costs and gap with its +, the % row staying beside the level", () => {
    const open = visibleRows(f, new Set(["gm"])).map((r) => r.id);
    expect(open).toEqual(["rev", "gm", "gm:pct", "cogs", "gm:unrec", "gm:a", "cm1", "ebitda", "oi", "dep", "pbt"]);
    expect(f.find((r) => r.id === "cogs")).toMatchObject({ depth: 1, parent: "gm" });
    expect(f.find((r) => r.id === "cogs:x")).toMatchObject({ depth: 2, parent: "cogs" });
    expect(f.find((r) => r.id === "gm")?.children).toEqual(["cogs", "gm:unrec", "gm:a"]);
  });

  it("leaves out a row with no figure", () => {
    expect(f.some((r) => r.id === "oci")).toBe(false);
  });

  it("drops a gap row with no figure, and folds a gap below EBITDA under the next level", () => {
    expect(f.some((r) => r.id === "cm1:unrec")).toBe(false);
    expect(f.find((r) => r.id === "pbt:unrec")).toMatchObject({ parent: "pbt", depth: 1 });
    expect(f.find((r) => r.id === "direct")).toMatchObject({ parent: "cm1" });
  });
});
