import { describe, expect, it } from "vitest";
import { headlineLines } from "@/lib/domain/headline";
import { applyOneSource, fileClass, mixedColumns, planOneSource, type Reading } from "@/lib/domain/oneSource";
import { buildScreenerPnl } from "@/lib/domain/screenerPnl";
import { figure, type StatementLine } from "@/lib/domain/statements";

// One source per column (G17, SPEC §15.20, 2026-12-12). Made-up file names and figures only.
const NAMES = { ar: "Annual report FY26.pdf", prov: "Provisional financial statements FY26.pdf", mis: "Quarterly MIS Q4FY26.pdf" };
const line = (id: string, std: string | null, v: number | undefined, src: string, file: string, q: Record<string, number> = {}): StatementLine => ({
  id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0,
  values: { ...(v === undefined ? {} : { FY26: v }), ...q },
  sources: { ...(v === undefined ? {} : { FY26: src }), ...Object.fromEntries(Object.keys(q).map((p) => [p, "MIS"])) },
  files: { ...(v === undefined ? {} : { FY26: file }), ...Object.fromEntries(Object.keys(q).map((p) => [p, "mis"])) },
});
// Shown: revenue from the annual report, costs from the provisional statements and the MIS (a mix).
const quarters = { "FY26-Q1": 5, "FY26-Q2": 5, "FY26-Q3": 5, "FY26-Q4": 5 };
const lines = [
  line("rev", "REV_OPS", 120, "STATEMENT", "ar"),
  line("cogs", "COGS", 60, "STATEMENT", "prov"),
  line("emp", "EMPLOYEE", 10, "MIS", "mis"),
  line("oth", "OTHER_EXP", 5, "MIS", "mis"),
  line("pbt", "PBT", 30, "STATEMENT", "ar"),
  line("pat", "PAT", 22, "STATEMENT", "ar"),
  // The provisional file has no tax line; the MIS quarters do (they must not fill the year)
  line("tax", "TAX", undefined, "", "", quarters),
];
const R = (v: number, s = "STATEMENT"): Reading => ({ v, s });
const readings: Record<string, Record<string, Record<string, Reading>>> = {
  rev: { FY26: { ar: R(120), prov: R(100), mis: R(100, "MIS") } },
  cogs: { FY26: { prov: R(60) } },
  emp: { FY26: { prov: R(10), mis: R(10, "MIS") } },
  oth: { FY26: { prov: R(6), mis: R(5, "MIS") } },
  pbt: { FY26: { ar: R(30), prov: R(20) } },
  pat: { FY26: { ar: R(22), prov: R(15) } },
};

describe("one source per column", () => {
  it("tells audited from provisional, and consolidated from standalone, by the file", () => {
    expect(fileClass("Annual report FY26.pdf", "STATEMENT", "FY26").audit).toBe("audited");
    expect(fileClass("Provisional financial statements FY26.pdf", "STATEMENT", "FY26").audit).toBe("provisional");
    expect(fileClass("Annual report FY26.pdf", "STATEMENT", "FY26-Q4").audit).toBe("provisional");
    expect(fileClass("Quarterly MIS.pdf", "MIS", "FY26").audit).toBe("provisional");
    expect(fileClass("Standalone results.pdf", "STATEMENT", "FY26").scope).toBe("standalone");
  });
  it("finds a year whose Sales and costs mix audited with provisional", () => {
    expect(mixedColumns(lines, NAMES)).toEqual(["FY26"]);
    expect(mixedColumns(lines.filter((l) => l.id !== "rev" && l.id !== "pbt" && l.id !== "pat"), NAMES)).toEqual([]);
  });
  it("reads the column from the file with the most lines, the others' figures as notes", () => {
    const plan = planOneSource(lines, NAMES, readings);
    expect(plan.FY26?.file).toBe(NAMES.prov);
    expect(plan.FY26?.notes.map((n) => [n.row, n.value])).toEqual([["sales", 120], ["oexp", 5], ["pbt", 30], ["pat", 22]]);
    const after = applyOneSource(lines, plan);
    expect(mixedColumns(after, NAMES)).toEqual([]);
    // A line the file doesn't give has no figure for the year, not even its quarters' sum
    const tax = after.find((l) => l.id === "tax") as StatementLine;
    expect(figure(lines.find((l) => l.id === "tax") as StatementLine, "FY26")?.value).toBe(20);
    expect(figure(tax, "FY26")).toBeNull();
  });
  it("builds the year from that file, with the annual report's revenue as a note under Sales", () => {
    const plan = planOneSource(lines, NAMES, readings);
    const t = buildScreenerPnl({ lines, spec: null, headline: headlineLines(lines, null), periods: ["FY26"], issues: new Set(), oneSource: plan });
    const v = (id: string) => t.rows.find((r) => r.id === id)?.cells[0]?.value ?? null;
    expect(v("sc:sales")).toBe(100);
    expect(v("sc:exp")).toBe(76);
    expect(v("sc:op")).toBe(24);
    expect(v("sc:pbt")).toBe(20);
    expect(v("sc:tax")).toBe(5);
    expect(v("sc:sales:note")).toBe(120);
    expect(t.oneSource?.FY26).toBe(NAMES.prov);
  });
  it("says why a row the one file doesn't give is blank", () => {
    const plan = planOneSource([...lines, line("oi", "OTHER_INC", 2, "STATEMENT", "ar")], NAMES, readings);
    const all = [...lines, line("oi", "OTHER_INC", 2, "STATEMENT", "ar")];
    const t = buildScreenerPnl({ lines: all, spec: null, headline: headlineLines(all, null), periods: ["FY26"], issues: new Set(), oneSource: plan });
    const oi = t.rows.find((r) => r.id === "sc:oi")?.cells[0];
    expect(oi?.value).toBeNull();
    expect(oi?.how).toContain(`Not in ${NAMES.prov}`);
    expect(t.rows.find((r) => r.id === "sc:oi:note")?.cells[0]?.value).toBe(2);
    // Without the plan, the year mixes (the check this rule replaces)
    const mixed = buildScreenerPnl({ lines, spec: null, headline: headlineLines(lines, null), periods: ["FY26"], issues: new Set() });
    expect(mixed.rows.find((r) => r.id === "sc:sales")?.cells[0]?.value).toBe(120);
  });
});
