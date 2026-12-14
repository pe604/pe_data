import { describe, expect, it } from "vitest";
import { headlineLines } from "@/lib/domain/headline";
import { applyOneSource, fileClass, mixedColumns, namedFor, planOneSource, quarterMonths, withMonths, type Reading } from "@/lib/domain/oneSource";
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

describe("an audited year wins", () => {
  // The audited statement gives revenue and its costs (whole: total expenses ties); the MIS gives more lines.
  const N = { ar: "Audited statements FY26.pdf", mis: "Monthly MIS FY26.xlsx" };
  const L = (id: string, std: string | null, v: number, src: string, file: string): StatementLine => ({
    id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values: { FY26: v }, sources: { FY26: src }, files: { FY26: file },
  });
  const ls = [
    L("rev", "REV_OPS", 10, "STATEMENT", "ar"), L("emp", "EMPLOYEE", 2, "MIS", "mis"), L("oth", "OTHER_EXP", 1, "MIS", "mis"), L("cogs", "COGS", 5, "MIS", "mis"),
    L("tot", "TOTAL_EXP", 9, "STATEMENT", "ar"), L("oi", "OTHER_INC", 1, "STATEMENT", "ar"), L("tax", "TAX", 0.5, "MIS", "mis"), L("pbt", "PBT", 2, "STATEMENT", "ar"), L("pat", "PAT", 1.5, "STATEMENT", "ar"), L("ebitda", "EBITDA", 3, "MIS", "mis"),
  ];
  const r = (v: number, s = "STATEMENT"): Reading => ({ v, s });
  const rd: Record<string, Record<string, Record<string, Reading>>> = {
    rev: { FY26: { ar: r(10), mis: r(10, "MIS") } }, emp: { FY26: { ar: r(3), mis: r(2, "MIS") } }, oth: { FY26: { ar: r(6), mis: r(1, "MIS") } }, cogs: { FY26: { mis: r(5, "MIS") } },
    tot: { FY26: { ar: r(9) } }, oi: { FY26: { ar: r(1), mis: r(1, "MIS") } }, tax: { FY26: { mis: r(0.5, "MIS") } }, pbt: { FY26: { ar: r(2), mis: r(3, "MIS") } }, pat: { FY26: { ar: r(1.5), mis: r(2.5, "MIS") } }, ebitda: { FY26: { mis: r(3, "MIS") } },
  };
  it("reads the year from the audited statement alone, worked out from its lines; the MIS figures are notes", () => {
    const plan = planOneSource(ls, N, rd);
    expect(plan.FY26?.file).toBe(N.ar);
    expect(plan.FY26?.other?.file).toBe(N.mis);
    const t = buildScreenerPnl({ lines: ls, spec: null, headline: headlineLines(ls, null), periods: ["FY26"], issues: new Set(), oneSource: plan });
    const c = (id: string) => t.rows.find((x) => x.id === id)?.cells[0];
    expect(c("sc:exp")?.value).toBe(9); // audited employee 3 + other 6; never the MIS's cost of materials on top
    expect(c("sc:op")?.value).toBe(1);
    expect(c("sc:pbt")?.value).toBe(2);
    expect(c("sc:op")?.how).not.toContain(N.mis); // worked out from the statement, never the MIS's EBITDA
    expect(c("sc:op:note")?.value).toBe(3);
    expect(c("sc:tax")?.value).toBe(0.5); // PBT − PAT, the statement's own
    expect(c("sc:tax")?.how ?? "").not.toContain("(MIS)");
    expect(c("sc:pbt:note")?.value).toBe(3);
    expect(Object.values(plan.FY26?.rows ?? {}).every((x) => !x || x.s === "STATEMENT")).toBe(true);
  });
});

describe("a one-source column whose cost lines leave a cost out", () => {
  it("works Operating profit out from PBT, and the gap shows as Unreconciled", () => {
    const L = (id: string, std: string, v: number): StatementLine => ({ id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values: { FY26: v }, sources: { FY26: "STATEMENT" }, files: { FY26: "ar" } });
    // Sales 100 − costs 70 = 30, but PBT 12 + interest 5 + depreciation 4 − other income 1 = 20: a 10 cost isn't read.
    const ls = [L("rev", "REV_OPS", 100), L("cogs", "COGS", 50), L("emp", "EMPLOYEE", 10), L("oth", "OTHER_EXP", 10), L("oi", "OTHER_INC", 1), L("int", "FIN_COST", 5), L("dep", "DEP", 4), L("pbt", "PBT", 12), L("pat", "PAT", 9)];
    const base = { lines: ls, spec: null, headline: headlineLines(ls, null), periods: ["FY26"], issues: new Set<string>() };
    const c = (t: ReturnType<typeof buildScreenerPnl>, id: string) => t.rows.find((x) => x.id === id)?.cells[0];
    expect(c(buildScreenerPnl(base), "sc:op")?.value).toBe(30);
    const t = buildScreenerPnl({ ...base, opFromPbt: ["FY26"] });
    expect(c(t, "sc:op")?.value).toBe(20);
    expect(c(t, "sc:op:unrec")?.value).toBeCloseTo(10);
  });
});

describe("notes are files' own figures", () => {
  it("never a worked-out figure", () => {
    const N = { ar: "Annual report FY26.pdf", prov: "Provisional statements FY26.pdf" };
    const L = (id: string, std: string, v: number, src: string, file: string): StatementLine => ({
      id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values: { FY26: v }, sources: { FY26: src }, files: { FY26: file },
    });
    const ls = [L("rev", "REV_OPS", 12, "STATEMENT", "ar"), L("cogs", "COGS", 6, "STATEMENT", "prov"), L("ebitda", "EBITDA", 5, "DERIVED", "ar")];
    const rd: Record<string, Record<string, Record<string, Reading>>> = { rev: { FY26: { ar: { v: 12, s: "STATEMENT" }, prov: { v: 10, s: "STATEMENT" } } }, cogs: { FY26: { prov: { v: 6, s: "STATEMENT" } } } };
    const plan = planOneSource(ls, N, rd);
    expect(plan.FY26?.file).toBe(N.prov);
    expect(plan.FY26?.notes.map((n) => n.row)).toEqual(["sales"]);
  });
});

describe("exceptional, extraordinary and prior-period items", () => {
  const L = (id: string, std: string | null, label: string, v: number): StatementLine => ({ id, section: "P&L", label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values: { FY26: v }, sources: { FY26: "STATEMENT" }, files: { FY26: "f" } });
  const base = [L("rev", "REV_OPS", "Revenue from operations", 100), L("cogs", "COGS", "Cost of materials consumed", 70), L("emp", "EMPLOYEE", "Employee benefits expense", 10), L("oth", "OTHER_EXP", "Other expenses", 5), L("oi", "OTHER_INC", "Other income", 2), L("int", "FIN_COST", "Finance costs", 3), L("dep", "DEP", "Depreciation", 1)];
  const c = (ls: StatementLine[], id: string) => buildScreenerPnl({ lines: ls, spec: null, headline: headlineLines(ls, null), periods: ["FY26"], issues: new Set(), opFromPbt: ["FY26"] }).rows.find((x) => x.id === id)?.cells[0];
  it("is PBT less the statement's profit before them, in a row of its own; OP's PBT side starts above them", () => {
    // OP 15; 15 + 2 − 3 − 1 = 13 before the item; an extraordinary charge of 1 → PBT 12.
    const ls = [...base, L("pbe", null, "Profit before Extraordinary Item & Tax", 13), L("ext", null, "Extraordinary items", 1), L("pbt", "PBT", "Profit before tax", 12)];
    expect(c(ls, "sc:exc")?.value).toBe(-1);
    expect(c(ls, "sc:op")?.value).toBe(15);
    expect(c(ls, "sc:op:unrec")).toBeUndefined();
    expect(c(ls, "sc:pbt:unrec")).toBeUndefined();
  });
  it("from the items' lines where no profit before them is given: an adjustment adds to PBT", () => {
    const ls = [...base, L("adj", null, "Adjust for prior period items", 1.5), L("pbt", "PBT", "Profit before tax", 14.5)];
    expect(c(ls, "sc:exc")?.value).toBe(1.5);
    expect(c(ls, "sc:op")?.value).toBe(15);
    expect(c(ls, "sc:pbt:unrec")).toBeUndefined();
  });
  it("puts the share of a joint venture in a row of its own, in the bridge to PBT (2026-12-14)", () => {
    // OP 15; 15 + 2 − 3 − 1 = 13; a share of loss of a joint venture of 2 → PBT 11.
    const ls = [...base, L("pre", null, "Loss before share of joint venture", 13), L("jv", null, "Share of joint venture, net of tax", -2), L("pbt", "PBT", "Profit before tax", 11)];
    const b = (id: string) => buildScreenerPnl({ lines: ls, spec: null, headline: headlineLines(ls, null), periods: ["FY26"], issues: new Set() }).rows.find((x) => x.id === id)?.cells[0];
    expect(b("sc:jv")?.value).toBe(-2);
    expect(b("sc:prejv")?.value).toBe(13);
    expect(b("sc:pbt:unrec")).toBeUndefined();
  });
  it("never nets them into other income", () => {
    const ls = [...base, L("exc", "EXCEPTIONAL", "Exceptional items", 4), L("pbt", "PBT", "Profit before tax", 9)];
    expect(c(ls, "sc:oi")?.value).toBe(2);
    expect(c(ls, "sc:exc")?.value).toBe(-4);
  });
});

describe("a quarter read from one file", () => {
  const N: Record<string, string> = { rw: "Results Working_Q4FY25.xlsx", fh: "Financial Highlights_Q4FY25.xlsx", qn: "Quarterly Numbers_FY26.xlsx" };
  const L = (id: string, std: string, vals: Record<string, [number, string]>): StatementLine => ({
    id, section: "P&L", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0,
    values: Object.fromEntries(Object.entries(vals).map(([p, [v]]) => [p, v])), sources: Object.fromEntries(Object.keys(vals).map((p) => [p, "MIS"])), files: Object.fromEntries(Object.entries(vals).map(([p, [, f]]) => [p, f])),
  });
  const r = (v: number): Reading => ({ v, s: "MIS" });
  it("is planned wherever its lines come from more than one file, from the file that gives the whole quarter", () => {
    const ls = [L("rev", "REV_OPS", { "FY25-Q4": [150, "fh"] }), L("ebitda", "EBITDA", { "FY25-Q4": [15, "fh"] }), L("pbt", "PBT", { "FY25-Q4": [12, "rw"] })];
    expect(mixedColumns(ls, N)).toEqual(["FY25-Q4"]);
    const rd = { rev: { "FY25-Q4": { fh: r(150), rw: r(170) } }, ebitda: { "FY25-Q4": { fh: r(15), rw: r(16) } }, pbt: { "FY25-Q4": { rw: r(12) } } };
    const plan = planOneSource(ls, N, rd);
    expect(plan["FY25-Q4"]?.file).toBe(N.rw);
    expect(plan["FY25-Q4"]?.notes.find((n) => n.row === "sales")?.value).toBe(150);
  });
  it("stays as it is where no file gives the whole quarter", () => {
    const ls = [L("rev", "REV_OPS", { "FY25-Q4": [150, "fh"] }), L("pbt", "PBT", { "FY25-Q4": [12, "rw"] })];
    const plan = planOneSource(ls, N, { rev: { "FY25-Q4": { fh: r(150) } }, pbt: { "FY25-Q4": { rw: r(12) } } });
    expect(plan["FY25-Q4"]).toBeUndefined();
  });
  it("stays as it is where another quarter of the year is worked out from it", () => {
    const q = (v: number, f: string): Record<string, [number, string]> => ({ "FY25-Q1": [v, f], "FY25-Q3": [v, f], "FY25-Q4": [v, f], FY25: [4 * v, "rw"] });
    const ls = [L("rev", "REV_OPS", { ...q(100, "fh") }), L("ebitda", "EBITDA", { ...q(10, "rw") }), L("pbt", "PBT", { ...q(8, "rw") })];
    const rd = { rev: { "FY25-Q1": { rw: r(100) } }, ebitda: { "FY25-Q1": { rw: r(10) } }, pbt: { "FY25-Q1": { rw: r(8) } } };
    expect(planOneSource(ls, N, rd)["FY25-Q1"]).toBeUndefined();
  });
  it("lets the quarter's own file win a tie, and counts an MIS's three months as its quarter", () => {
    expect(namedFor(N.rw as string, "FY25-Q4")).toBe(true);
    expect(namedFor(N.qn as string, "FY25-Q4")).toBe(false);
    expect(quarterMonths("FY25-Q4")).toEqual(["2025-01", "2025-02", "2025-03"]);
    const ls = [L("rev", "REV_OPS", {})];
    const out = withMonths(ls, { rev: { "2025-01": { m: r(1) }, "2025-02": { m: r(2) }, "2025-03": { m: r(3) } } }, ["FY25-Q4"]);
    expect(out.rev?.["FY25-Q4"]?.m?.v).toBe(6);
  });
});

describe("where an MIS covers a quarter, never a results snapshot (2026-12-14)", () => {
  const N: Record<string, string> = { snap: "Result Snapshot_Q1FY27.jpeg", mis: "Monthly MIS FY26.xlsx", india: "MIS (one entity).xlsx" };
  const L = (id: string, std: string | null, vals: Record<string, [number, string, string]>, label = id): StatementLine => ({
    id, section: "P&L", label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0,
    values: Object.fromEntries(Object.entries(vals).map(([p, [v]]) => [p, v])),
    sources: Object.fromEntries(Object.entries(vals).map(([p, [, s]]) => [p, s])),
    files: Object.fromEntries(Object.entries(vals).map(([p, [, , f]]) => [p, f])),
  });
  const R = (v: number): Reading => ({ v, s: "RESULT" });
  const M = (v: number): Reading => ({ v, s: "MIS" });
  const months = (v: number): Record<string, [number, string, string]> => ({ "2025-10": [v / 3, "MIS", "mis"], "2025-11": [v / 3, "MIS", "mis"], "2025-12": [v / 3, "MIS", "mis"] });
  it("plans a quarter a snapshot shows while the MIS has its three months, and reads it from the MIS", () => {
    const ls = [L("rev", "REV_OPS", { "FY26-Q3": [100, "RESULT", "snap"], ...months(99) }), L("ebitda", "EBITDA", { "FY26-Q3": [10, "RESULT", "snap"] }), L("pbt", "PBT", { "FY26-Q3": [6, "RESULT", "snap"] })];
    expect(mixedColumns(ls, N)).toEqual(["FY26-Q3"]);
    const rd = { rev: { "FY26-Q3": { snap: R(100), mis: M(99.5) } }, ebitda: { "FY26-Q3": { snap: R(10), mis: M(12) } }, pbt: { "FY26-Q3": { snap: R(6) } } };
    const plan = planOneSource(ls, N, rd);
    expect(plan["FY26-Q3"]?.file).toBe(N.mis);
    // The MIS stops at EBITDA: PBT is blank in the column, the snapshot's figure a note
    expect(plan["FY26-Q3"]?.rows.pbt).toBeNull();
    expect(plan["FY26-Q3"]?.notes.find((n) => n.row === "pbt")?.value).toBe(6);
  });
  it("still plans the quarter when another quarter of the year is added up from its months (not worked out from the year)", () => {
    const q3 = { "2025-10": [33, "MIS", "mis"], "2025-11": [33, "MIS", "mis"], "2025-12": [33, "MIS", "mis"] } as Record<string, [number, string, string]>;
    const q4m = { "2026-01": [33, "MIS", "mis"], "2026-02": [33, "MIS", "mis"], "2026-03": [34, "MIS", "mis"] } as Record<string, [number, string, string]>;
    const ls = [
      L("rev", "REV_OPS", { "FY26-Q1": [90, "RESULT", "snap"], "FY26-Q2": [95, "RESULT", "snap"], "FY26-Q4": [100, "RESULT", "snap"], FY26: [384, "MIS", "mis"], ...q3, ...q4m }),
      L("ebitda", "EBITDA", { "FY26-Q4": [10, "RESULT", "snap"] }),
      L("pbt", "PBT", { "FY26-Q4": [6, "RESULT", "snap"] }),
    ];
    const rd = { rev: { "FY26-Q4": { snap: R(100), mis: M(100) } }, ebitda: { "FY26-Q4": { snap: R(10), mis: M(11) } }, pbt: { "FY26-Q4": { snap: R(6) } } };
    expect(planOneSource(ls, N, rd)["FY26-Q4"]?.file).toBe(N.mis);
  });
  it("never for an MIS of another scope (its revenue more than 2% off), nor with the rule off", () => {
    const ls = [L("rev", "REV_OPS", { "FY26-Q3": [100, "RESULT", "snap"], ...months(90) }), L("ebitda", "EBITDA", { "FY26-Q3": [10, "MIS", "india"] }), L("pbt", "PBT", { "FY26-Q3": [6, "RESULT", "snap"] })];
    const rd = { rev: { "FY26-Q3": { snap: R(100), india: M(90) } }, ebitda: { "FY26-Q3": { snap: R(10), india: M(9) } }, pbt: { "FY26-Q3": { snap: R(6) } } };
    expect(planOneSource(ls, N, rd)["FY26-Q3"]?.file).toBe(N.snap);
    const rd2 = { rev: { "FY26-Q3": { snap: R(100), india: M(100) } }, ebitda: { "FY26-Q3": { snap: R(10), india: M(9) } }, pbt: { "FY26-Q3": { snap: R(6) } } };
    expect(planOneSource(ls, N, rd2)["FY26-Q3"]?.file).toBe(N.india);
    expect(planOneSource(ls, N, rd2, { misRule: false })["FY26-Q3"]?.file).toBe(N.snap);
  });
  it("plans a quarter shown from a results working alone, and reads its MIS when the working's year is off the audited year", () => {
    const W: Record<string, string> = { work: "Results Working_Q4FY26.xlsx", dash: "Investor Dashboard_Q3FY26.pdf", ar: "Annual report FY26.pdf" };
    const ls = [L("rev", "REV_OPS", { "FY26-Q1": [52, "RESULT", "work"] }), L("ebitda", "EBITDA", { "FY26-Q1": [6, "RESULT", "work"] }), L("pbt", "PBT", { "FY26-Q1": [4, "RESULT", "work"] }), L("tax", "TAX", { "FY26-Q1": [1, "RESULT", "work"] })];
    expect(mixedColumns(ls, W)).toEqual([]);
    const rd = {
      rev: { "FY26-Q1": { work: R(52), dash: M(50) }, FY26: { work: R(230), ar: { v: 200, s: "STATEMENT" } } },
      ebitda: { "FY26-Q1": { work: R(6), dash: M(7) } }, pbt: { "FY26-Q1": { work: R(4), dash: M(5) } }, tax: { "FY26-Q1": { work: R(1) } },
    };
    const col = planOneSource(ls, W, rd)["FY26-Q1"];
    expect(col?.file).toBe(W.dash);
    expect(col?.rows.tax).toBeNull();
    // A working whose year agrees with the audited one stays a scope reference: the MIS 4% off is another scope, and
    // the quarter is left as it is (from the working)
    const agree = { ...rd, rev: { ...rd.rev, FY26: { work: R(201), ar: { v: 200, s: "STATEMENT" } } } };
    expect(planOneSource(ls, W, agree)["FY26-Q1"]).toBeUndefined();
  });
  it("reads a quarter from its own MIS (named for it) over a later file's restated quarter", () => {
    const W: Record<string, string> = { work: "Results Working_Q4FY26.xlsx", own: "Financial Highlights_Q4FY26.xlsx", later: "Quarterly Numbers_FY27.xlsx" };
    const ls = [L("rev", "REV_OPS", { "FY26-Q4": [60, "MIS", "own"] }), L("ebitda", "EBITDA", { "FY26-Q4": [6, "MIS", "own"] }), L("pbt", "PBT", { "FY26-Q4": [4, "MIS", "own"] }), L("tax", "TAX", { "FY26-Q4": [1, "MIS", "later"] })];
    const rd = {
      rev: { "FY26-Q4": { work: R(61), own: M(60), later: M(60.5) } }, ebitda: { "FY26-Q4": { work: R(6), own: M(6), later: M(6.2) } },
      pbt: { "FY26-Q4": { work: R(4), own: M(4), later: M(4.1) } }, tax: { "FY26-Q4": { work: R(1), later: M(1) } },
    };
    expect(planOneSource(ls, W, rd)["FY26-Q4"]?.file).toBe(W.own);
  });
  it("works the one cost row the MIS lacks out from its own revenue and EBITDA, where its other cost lines are that piece", () => {
    const ls = [
      L("rev", "REV_OPS", { "FY26-Q3": [100, "RESULT", "snap"] }),
      L("cogs", "COGS", { "FY26-Q3": [70, "RESULT", "snap"] }),
      L("emp", "EMPLOYEE", { "FY26-Q3": [8, "MIS", "mis"] }),
      L("oth", "OTHER_EXP", { "FY26-Q3": [12, "MIS", "mis"] }),
      L("ebitda", "EBITDA", { "FY26-Q3": [10, "MIS", "mis"] }),
      L("pur", null, {}, "Purchase cost"),
      L("dir", null, {}, "Direct expenses"),
    ];
    const rd = {
      rev: { "FY26-Q3": { snap: R(100), mis: M(100) } }, cogs: { "FY26-Q3": { snap: R(70) } }, emp: { "FY26-Q3": { snap: R(8), mis: M(8) } },
      oth: { "FY26-Q3": { snap: R(12), mis: M(12) } }, ebitda: { "FY26-Q3": { snap: R(10), mis: M(10) } }, pur: { "FY26-Q3": { mis: M(60) } }, dir: { "FY26-Q3": { mis: M(10) } },
    };
    const col = planOneSource(ls, N, rd)["FY26-Q3"];
    expect(col?.file).toBe(N.mis);
    expect(col?.rows.cogs?.v).toBe(70);
    expect(col?.rows.cogs?.s).toBe("DERIVED");
    // Not where the file's other cost lines are something else (the builder may read them too)
    const rd2 = { ...rd, dir: { "FY26-Q3": { mis: M(25) } } };
    expect(planOneSource(ls, N, rd2)["FY26-Q3"]?.rows.cogs).toBeNull();
  });
});
