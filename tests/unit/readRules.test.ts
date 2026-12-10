import { describe, expect, it } from "vitest";
import { balanceRows, columnHeaders, columnSkip, copyRepeats, fileMonth, keptRows, listMonthSums, missedDatedColumns, pickColumns, prefixedLabel, profileEntityRule, profileUnit, profileUnitOver, readingProfileZ, rowDrop, sheetUse, yearToDate, type HeaderCell } from "@/lib/domain/readRules";
import { adjustedHeadline, autoPnl, collapseSpecRows, moveBelowEbitda, partsProblems, specHeadlines, specTableRows, type PnlSpec, type PnlSpecRow } from "@/lib/domain/pnlSpec";
import { buildMisLayout, type LayoutCell } from "@/lib/domain/misLayout";
import type { StatementLine } from "@/lib/domain/statements";

// Made-up layouts and figures only.
const grid = (rows: Record<number, Record<string, string | number>>) =>
  new Map(
    Object.entries(rows).map(([r, cells]) => [
      Number(r),
      new Map<string, HeaderCell & LayoutCell>(Object.entries(cells).map(([c, v]) => [c, typeof v === "number" ? { text: String(v), num: v, pct: false } : { text: v, num: null, pct: false }])),
    ]),
  );

describe("sheets", () => {
  it("skips projection, plan and assumption sheets; dashboards and summaries are copies, a P&L summary is not", () => {
    expect(sheetUse("3-Year Projection")).toBe("skip");
    expect(sheetUse("Assumptions")).toBe("skip");
    expect(sheetUse("Business Plan")).toBe("skip");
    expect(sheetUse("Dashboard New")).toBe("copy");
    expect(sheetUse("Investor Summary")).toBe("copy");
    expect(sheetUse("PL Summary")).toBe("read");
    expect(sheetUse("Overall PnL")).toBe("read");
  });

  it("follows a profile: only these sheets (any dash), or sheets to skip and copies", () => {
    const only = readingProfileZ.parse({ only: ["Monthly FY 2026-27", "Financials — Actual"] });
    expect(sheetUse("Financials - Actual", only)).toBe("read");
    expect(sheetUse("Investor Summary", only)).toBe("skip");
    const p = readingProfileZ.parse({ skipSheets: ["^Revenue by"], copySheets: ["LODR"] });
    expect(sheetUse("Revenue by Customer", p)).toBe("skip");
    expect(sheetUse("LODR Statement", p)).toBe("copy");
  });

  it("refuses a profile with a broken pattern", () => {
    expect(readingProfileZ.safeParse({ skipSheets: ["("] }).success).toBe(false);
  });
});

describe("columns", () => {
  it("skips budget, plan, projection, YTD, growth, % and total columns", () => {
    for (const h of ["Apr 26 B-Plan", "Budget", "FY28E", "6m actual + 6m projected", "FY27 YTD", "Growth %", "%", "as % of revenue", "Total"]) expect(columnSkip([h]), h).not.toBeNull();
    for (const h of ["Apr-26", "Q1 FY26-27", "INR", "FY 2025-26", "Actual"]) expect(columnSkip([h]), h).toBeNull();
  });

  it("carries a group heading over the months under it", () => {
    const rows = grid({ 5: { B: "Particulars", C: "ACTUAL — H1", F: "PROJECTION — H2" }, 6: { C: "Apr-26", D: "May-26", E: "Jun-26", F: "Jul-26", G: "Aug-26" } });
    const h = columnHeaders(rows, [5, 6], ["C", "D", "E", "F", "G"]);
    expect(h.get("D")?.carried).toEqual(["ACTUAL — H1"]);
    expect(h.get("G")?.carried).toEqual(["PROJECTION — H2"]);
    const cols = ["C", "D", "E", "F", "G"].map((col, i) => ({ col, period: `2026-0${4 + i}` }));
    expect(pickColumns(cols, h, "2026-12").keep.map((c) => c.col)).toEqual(["C", "D", "E"]);
  });

  it("takes a dated month header's month, whatever the model guessed (headers built +30 days)", () => {
    const rows = grid({ 3: { B: "INR mn", C: "2026-01-29", D: "2026-02-01", E: "2026-03-03", F: "2026-04-02" } });
    const h = columnHeaders(rows, [3], ["C", "D", "E", "F"]);
    const guessed = [
      { col: "C", period: "2026-01" },
      { col: "D", period: "2026-01" },
      { col: "E", period: "2026-02" },
      { col: "F", period: "2026-03" },
    ];
    expect(pickColumns(guessed, h, "2026-12").keep.map((c) => c.period)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
  });

  it("reads 'Apr-25' that Excel stored as 25 Apr of the typing year as Apr 2025", () => {
    const rows = grid({ 5: { B: "Particulars", D: "2026-11-25", E: "2026-12-25", F: "2026-01-26", G: "2026-02-26" } });
    const h = columnHeaders(rows, [5], ["D", "E", "F", "G"]);
    const cols = ["D", "E", "F", "G"].map((col) => ({ col, period: "2026-01" }));
    expect(pickColumns(cols, h, "2026-12").keep.map((c) => c.period)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    // Month ends (30th, 31st) are real dates.
    const ends = columnHeaders(grid({ 3: { C: "2026-04-30", D: "2026-05-31", E: "2026-06-30" } }), [3], ["C", "D", "E"]);
    expect(pickColumns(["C", "D", "E"].map((col) => ({ col, period: "2026-01" })), ends, "2026-12").keep.map((c) => c.period)).toEqual(["2026-04", "2026-05", "2026-06"]);
  });
  it("drops prior-year comparatives, totals of the months given, and periods not ended", () => {
    const rows = grid({ 3: { C: "2026-04-30", D: "Apr 26 B-Plan", E: "2025-04-30", F: "2026-05-31", G: "2025-05-31", H: "FY27", I: "2026-12-31" } });
    const h = columnHeaders(rows, [3], ["C", "D", "E", "F", "G", "H", "I"]);
    const cols = [
      { col: "C", period: "2026-04" },
      { col: "D", period: "2026-04" },
      { col: "E", period: "2025-04" },
      { col: "F", period: "2026-05" },
      { col: "G", period: "2025-05" },
      { col: "H", period: "FY27" },
      { col: "I", period: "2026-12" },
    ];
    const { keep, skipped } = pickColumns(cols, h, "2026-12");
    expect(keep.map((c) => c.col)).toEqual(["C", "F"]);
    expect(Object.fromEntries(skipped.map((s) => [s.col, s.why]))).toEqual({ D: "not an actual", E: "prior year", G: "prior year", H: "a total of its months", I: "not ended" });
  });

  it("keeps a quarter's prior-year column out but a year with no quarters of its own in", () => {
    const h = columnHeaders(grid({ 4: { B: "Q1 FY26-27", C: "Q1 FY25-26", D: "FY 25-26" } }), [4], ["B", "C", "D"]);
    const { keep } = pickColumns([{ col: "B", period: "FY27-Q1" }, { col: "C", period: "FY26-Q1" }, { col: "D", period: "FY26" }], h, "2026-12");
    expect(keep.map((c) => c.period)).toEqual(["FY27-Q1", "FY26"]);
  });
});

describe("rows", () => {
  it("drops 'as % of revenue' and check rows, and the profile's list", () => {
    expect(rowDrop("P&L", "COGS as % of Net Revenue", null)).not.toBeNull();
    expect(rowDrop("P&L", "Sumcheck", null)).not.toBeNull();
    expect(rowDrop("P&L", "Gross margin %", null)).toBeNull();
    expect(rowDrop("P&L", "Growth mom %", null)).not.toBeNull();
    expect(rowDrop("P&L", "YoY Growth %", null)).not.toBeNull();
    const p = readingProfileZ.parse({ drop: [{ sheet: "Employee", label: ".", unless: "total" }, { label: "petty cash" }] });
    expect(rowDrop("FY27 Employee Count", "Administration", p)).not.toBeNull();
    expect(rowDrop("FY27 Employee Count", "Total employees", p)).toBeNull();
    expect(rowDrop("Retail Pnl", "Petty cash", p)).not.toBeNull();
    expect(rowDrop("Overall PnL", "Administration", p)).toBeNull();
  });

  it("drops a summary's row that repeats a source row, by name or by figures", () => {
    const out = copyRepeats([
      { copy: false, label: "Total expenses", unit: "INR_CR", values: { "FY27-Q1": 10, "FY26": 40 } },
      { copy: true, label: "Total expenses", unit: "INR_CR", values: { "FY27-Q1": 10 } },
      { copy: true, label: "Opex", unit: "INR_CR", values: { "FY27-Q1": 10, "FY26": 40 } },
      { copy: true, label: "Order book", unit: "INR_CR", values: { "FY27-Q1": 300 } },
    ]);
    expect([...out]).toEqual([1, 2]);
  });
});

describe("the layout follows the same column rules", () => {
  it("never reads a B-Plan or prior-year column as the month", () => {
    const sheet = {
      name: "PL Summary",
      rows: grid({
        3: { B: "Particulars", C: "2026-04-30", D: "Apr 26 B-Plan", E: "2025-04-30", F: "2026-05-31", G: "May 26 B-Plan", H: "2025-05-31", I: "2026-06-30" },
        4: { B: "Net sales", C: 100, D: 999, E: 80, F: 110, G: 999, H: 90, I: 120 },
        5: { B: "Gross profit", C: 40, D: 99, E: 30, F: 44, G: 99, H: 33, I: 48 },
        7: { B: "EBITDA", C: 10, D: 99, E: 8, F: 11, G: 99, H: 9, I: 12 },
        6: { B: "Cost as % of Net Revenue", C: 90, D: 90, E: 90, F: 90, G: 90, H: 90, I: 90 },
      }),
    };
    const cands = [
      { id: "ns", label: "Net sales", unit: "INR_CR", values: [{ "2026-04": 100, "2026-05": 110, "2026-06": 120 }] },
      { id: "g", label: "Gross profit", unit: "INR_CR", values: [{ "2026-04": 40, "2026-05": 44, "2026-06": 48 }] },
      { id: "e", label: "EBITDA", unit: "INR_CR", values: [{ "2026-04": 10, "2026-05": 11, "2026-06": 12 }] },
    ];
    const l = buildMisLayout({ id: "f", name: "Made up.xlsx" }, [sheet, { ...sheet, name: "Dashboard" }], cands, { asOf: "2026-12" });
    expect(l.sheets.map((s) => s.name)).toEqual(["PL Summary"]);
    expect(l.sheets[0]?.rows.map((r) => `${r.label}:${r.lineId}`)).toEqual(["Net sales:ns", "Gross profit:g", "EBITDA:e"]);
  });
});

describe("the P&L: adjusted EBITDA headline, and totals checked", () => {
  const row = (id: string, label: string, line?: string): PnlSpecRow => ({ id, label, ...(line ? { line } : {}) });
  it("puts the one-offs and the reported EBITDA under the adjusted EBITDA", () => {
    const out = adjustedHeadline([row("r", "Revenue"), row("a", "Adjusted EBITDA"), row("o1", "One-time cost"), row("o2", "ESOP liquidation"), row("e", "EBITDA"), row("d", "Depreciation")]);
    expect(out.map((r) => r.id)).toEqual(["r", "a", "d"]);
    expect(out[1]).toMatchObject({ key: true });
    expect(out[1]?.children?.map((r) => r.label)).toEqual(["One-time cost", "ESOP liquidation", "EBITDA (reported)"]);
    expect(adjustedHeadline([row("r", "Revenue"), row("e", "EBITDA")]).map((r) => r.id)).toEqual(["r", "e"]);
  });

  it("says where a total isn't the sum of its parts", () => {
    const l = (id: string, values: Record<string, number>): StatementLine => ({ id, section: "", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std: null, entity: "", sortOrder: 0, values });
    const byId = new Map([l("t", { "FY27-Q1": 10, "FY27-Q2": 12 }), l("a", { "FY27-Q1": 6, "FY27-Q2": 6 }), l("b", { "FY27-Q1": 4, "FY27-Q2": 4 })].map((x) => [x.id, x]));
    const rows: PnlSpecRow[] = [{ id: "t", label: "Revenue", line: "t", children: [row("a", "A", "a"), row("b", "B", "b")] }];
    expect(partsProblems(rows, byId)).toEqual(["Revenue ≠ the sum of its parts in FY27-Q2"]);
  });
});

describe("rows a profile keeps, and list sheets summed by month", () => {
  it("keeps a profile's rows the map left out, in the table above them", () => {
    const rows = grid({ 3: { B: "Particulars", C: "2026-07-31" }, 4: { B: "Net revenue", C: 70 }, 9: { B: "Website", C: 30 }, 10: { B: "Quick commerce", C: 12 }, 11: { B: "Notes" }, 13: { B: "Net revenue (Qty)" }, 14: { B: "Website", C: 900 } });
    const out = keptRows(rows, [{ cols: ["C"], rows: [{ row: 4 }] }], [{ label: "^(website|quick commerce)$", section: "Revenue by channel" }]);
    expect(out.map((x) => `${x.row}:${x.label}:${x.section}`)).toEqual(["9:Website:Revenue by channel", "10:Quick commerce:Revenue by channel"]);
  });

  it("sums a list's amounts by the month of its date, zero for a month with none, months not ended left out", () => {
    const rows = grid({
      1: { A: "Order wins Q1" },
      2: { B: "Customer", E: "PO/LOI Date", H: "Value in Crs" },
      3: { B: "A", E: "2026-04-03", H: 5 },
      4: { B: "B", E: "2026-04-20", H: 2.5 },
      5: { B: "C", E: "2026-06-11", H: 4 },
      7: { B: "Customer", E: "PO/LOI Date", H: "Value in Crs" },
      8: { B: "D", E: "2026-12-02", H: 9 },
    });
    expect(listMonthSums(rows, { date: "date", value: "value", scale: "Cr" }, "2026-09", "2026-12")).toEqual({ "2026-04": 7.5, "2026-05": 0, "2026-06": 4, "2026-07": 0, "2026-08": 0, "2026-09": 0, "2026-10": 0, "2026-11": 0 });
  });
});

describe("the P&L's parts come from the sheet's formulas", () => {
  const l = (id: string, values: Record<string, number>, unit: StatementLine["unit"] = "INR_CR", std: string | null = null): StatementLine => ({ id, section: "", label: id, unit, unitLabel: null, kind: unit === "PCT" ? "RATIO" : "FLOW", std, entity: "", sortOrder: 0, values });
  const q = (a: number, b: number, c: number) => ({ "FY26-Q4": a, "FY27-Q1": b, "FY27-Q2": c });
  const lines = [l("rev", q(100, 110, 120), "INR_CR", "REV_OPS"), l("a", q(60, 70, 80)), l("b", q(40, 40, 40)), l("cogs", q(50, 55, 60)), l("c1", q(30, 35, 40)), l("c2", q(20, 20, 20)), l("ebitda", q(10, 11, 12), "INR_CR", "EBITDA")];
  const row = (label: string, lineId: string, sheetRow: number, depth = 0, parts: { row: number; sign: 1 | -1 }[] | null = null) => ({ kind: "line" as const, label, depth, bold: false, unitText: "", lineId, own: null, row: sheetRow, parts });
  const layout = (rows: ReturnType<typeof row>[]) => ({ fileId: "f", fileName: "Made up.xlsx", sheets: [{ name: "P&L", rows }], matched: 0, unmatched: 0 });

  it("nests a row's formula parts under it, and an indented row under a total only when the formula counts it", () => {
    const a = autoPnl(
      layout([
        row("A", "a", 3),
        row("B", "b", 4),
        row("Revenue", "rev", 5, 0, [{ row: 3, sign: 1 }, { row: 4, sign: 1 }]),
        row("C1", "c1", 6, 1),
        row("C2", "c2", 7, 1),
        row("COGS", "cogs", 8, 1, [{ row: 6, sign: 1 }, { row: 7, sign: 1 }]),
        row("EBITDA", "ebitda", 9),
      ]),
      lines,
    );
    expect(a.spec?.rows.map((r) => `${r.label}[${(r.children ?? []).map((k) => k.label).join(",")}]`)).toEqual(["Revenue[A,B]", "COGS[C1,C2]", "EBITDA[]"]);
    expect(a.problems).toEqual([]);
  });

  it("moves a row the sheet puts above EBITDA below it, and shows the subtotals without it", () => {
    const rows: PnlSpecRow[] = [
      { id: "s", label: "Sales", line: "rev" },
      { id: "oi", label: "Indirect income", line: "b" },
      { id: "gp", label: "Gross profit", line: "a", key: true, children: [{ id: "gpp", label: "GP %", line: "pct" }] },
      { id: "e", label: "EBITDA", line: "ebitda", key: true },
      { id: "pbt", label: "PBT", line: "c2", key: true },
    ];
    const byId = new Map([...lines, l("pct", q(1, 1, 1), "PCT")].map((x) => [x.id, x]));
    const out = moveBelowEbitda(rows, ["indirect income"], byId);
    expect(out.map((r) => r.id)).toEqual(["s", "gp", "e", "oi", "pbt"]);
    const spec: PnlSpec = { fileName: "x", setAt: "", rows: out };
    const t = specTableRows(spec, [...byId.values()], ["FY27-Q2"], new Set());
    const v = (id: string) => t.find((r) => r.id === id)?.cells[0]?.value;
    expect(v("gp")).toBe(40); // 80 − 40
    expect(v("e")).toBe(-28); // 12 − 40
    expect(v("gpp")).toBeCloseTo(33.33, 2); // 40 ÷ 120
    expect(v("pbt")).toBe(20);
  });

  it("leaves a moved row's indented rows where they were", () => {
    const rows: PnlSpecRow[] = [
      { id: "s", label: "Sales", line: "rev" },
      { id: "oi", label: "Indirect income", line: "b", children: [{ id: "cg", label: "COGS", line: "cogs" }] },
      { id: "e", label: "EBITDA", line: "ebitda", key: true },
    ];
    const out = moveBelowEbitda(rows, ["indirect income"], new Map(lines.map((x) => [x.id, x])));
    expect(out.map((r) => `${r.id}[${(r.children ?? []).map((k) => k.id).join(",")}]`)).toEqual(["s[]", "cg[]", "e[]", "oi[]"]);
  });

  it("works out a margin the files give only for some periods, from the pair that gives the file's own figures", () => {
    const m = (id: string, values: Record<string, number>, unit: StatementLine["unit"] = "INR_CR"): StatementLine => ({ id, section: "", label: id, unit, unitLabel: null, kind: unit === "PCT" ? "RATIO" : "FLOW", std: null, entity: "", sortOrder: 0, values });
    const months = (a: number, b: number, c: number) => ({ "2026-07": a, "2026-08": b, "2026-09": c });
    const ls = [m("gross", months(150, 150, 150)), m("net", months(100, 120, 110)), m("gm", months(40, 48, 44)), m("gmp", { ...months(40, 40, 40), FY26: 99 }, "PCT")];
    const spec: PnlSpec = { fileName: "x", setAt: "", rows: [{ id: "g", label: "Gross sales", line: "gross" }, { id: "n", label: "Net revenue", line: "net" }, { id: "m", label: "Gross margin", line: "gm" }, { id: "p", label: "GM %", line: "gmp" }] };
    const t = specTableRows(spec, ls, ["FY27-Q2"], new Set());
    expect(t.find((r) => r.id === "p")?.cells[0]?.value).toBeCloseTo(40, 5); // 132 ÷ 330, not over gross sales
  });

  it("opens a split set out below the P&L under the row it adds up to, and leaves counts out of the P&L", () => {
    const m = (id: string, values: Record<string, number>, unit: StatementLine["unit"] = "INR_CR", std: string | null = null): StatementLine => ({ id, section: "", label: id, unit, unitLabel: null, kind: unit === "INR_CR" ? "FLOW" : "RATIO", std, entity: "", sortOrder: 0, values });
    const ls = [m("rev", q(100, 110, 120), "INR_CR", "REV_OPS"), m("ord", q(5000, 5100, 5200), "NUM"), m("ebitda", q(10, 11, 12), "INR_CR", "EBITDA"), m("web", q(60, 70, 80)), m("qc", q(40, 40, 40))];
    const a = autoPnl(layout([row("Revenue", "rev", 3), row("Orders", "ord", 4), row("EBITDA", "ebitda", 5), row("Website", "web", 7), row("Quick commerce", "qc", 8)]), ls);
    expect(a.spec?.rows.map((r) => `${r.label}[${(r.children ?? []).map((k) => k.label).join(",")}]`)).toEqual(["Revenue[Website,Quick commerce]", "EBITDA[]"]);
  });

  it("shows a row's own line where it has a figure, else its sum; picks the headline rows; folds to subtotals", () => {
    const m = (id: string, values: Record<string, number>, std: string | null = null): StatementLine => ({ id, section: "", label: id, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values });
    const ls = [m("gmv", { "FY27-Q1": 50, "FY27-Q2": 55 }), m("nr", { "FY27-Q1": 30, "FY27-Q2": 33 }, "REV_OPS"), m("cogs", { "FY27-Q1": 10, "FY27-Q2": 11 }), m("gm", { "FY27-Q1": 20, "FY27-Q2": 22 }), m("ce", { "FY27-Q1": -5, "FY27-Q2": -6 }), m("ae", { "FY27-Q1": -1, "FY27-Q2": -1 }), m("ge", { "FY27-Q2": -6.5 }, "EBITDA")];
    const spec: PnlSpec = {
      fileName: "x",
      setAt: "",
      rows: [
        { id: "gmv", label: "Total GMV", line: "gmv" },
        { id: "nr", label: "Net revenue", line: "nr" },
        { id: "cogs", label: "Cost of goods sold", line: "cogs" },
        { id: "gm", label: "Gross margin", line: "gm" },
        { id: "ce", label: "CASE EBITDA", line: "ce" },
        { id: "ae", label: "AMC EBITDA", line: "ae" },
        { id: "g", label: "Group EBITDA", line: "ge", sum: [{ id: "ce", sign: 1 }, { id: "ae", sign: 1 }] },
      ],
    };
    const t = specTableRows(spec, ls, ["FY27-Q1", "FY27-Q2"], new Set());
    expect(t.find((r) => r.id === "g")?.cells.map((c) => c.value)).toEqual([-6, -6.5]); // the sum, then the MIS's own line
    const h = specHeadlines(spec, ls);
    expect([h.revenue?.id, h.ebitda?.id]).toEqual(["nr", "g"]);
    const c = collapseSpecRows(t, "nr");
    expect(c.filter((r) => r.depth === 0).map((r) => r.id)).toEqual(["nr", "gm", "ce", "ae", "g"]);
    expect(c.find((r) => r.id === "nr")?.children).toContain("gmv");
    expect(c.find((r) => r.id === "gm")?.children).toContain("cogs");
  });

  it("on a sheet of typed values, finds a total's parts by their sum, not by indent", () => {
    const a = autoPnl(
      layout([
        row("Revenue", "rev", 3),
        row("COGS", "cogs", 4, 1),
        row("C1", "c1", 5, 2),
        row("C2", "c2", 6, 2),
        row("EBITDA", "ebitda", 7),
      ]),
      lines,
    );
    expect(a.spec?.rows.map((r) => `${r.label}[${(r.children ?? []).map((k) => k.label).join(",")}]`)).toEqual(["Revenue[]", "COGS[C1,C2]", "EBITDA[]"]);
    expect(a.problems).toEqual([]);
  });
});
describe("columns the model left out, and year-to-date columns (2026-12-06)", () => {
  it("adds a dated month column with figures that the map missed, not an empty one", () => {
    const rows = grid({
      3: { B: "Particulars", C: "2026-07-01", D: "2026-08-01", E: "2026-09-01", F: "2026-10-01" },
      5: { B: "Cash and bank", C: 100, D: 200, E: 300 },
      6: { B: "Borrowings", C: 10, D: 20, E: 30 },
    });
    const cols = [{ col: "C", period: "2026-07" }, { col: "D", period: "2026-08" }];
    expect(missedDatedColumns(rows, [5, 6], cols)).toEqual([{ col: "E", period: "2026-09" }]);
    // Never past the month the file is for, and never a column of zeros.
    expect(missedDatedColumns(rows, [5, 6], cols, "2026-08")).toEqual([]);
    const zeros = grid({ 3: { C: "2026-07-01", D: "2026-08-01", E: "2026-09-01" }, 5: { B: "Cash", C: 1, D: 2, E: 0 } });
    expect(missedDatedColumns(zeros, [5], cols)).toEqual([]);
    // One dated mapped column is not enough to trust the row.
    expect(missedDatedColumns(rows, [5, 6], [{ col: "C", period: "2026-07" }])).toEqual([]);
  });
  it("re-dates a year column that sums only the first months, whatever its header says", () => {
    const months = { "2025-04": 10, "2025-05": 12, "2025-06": 11, "2025-07": 9, "2025-08": 14, "2025-09": 13 };
    const six = Object.values(months).reduce((a, b) => a + b, 0);
    const scale = (k: number) => Object.fromEntries(Object.entries(months).map(([m, v]) => [m, v * k]));
    expect(yearToDate("FY26", [{ value: six, months }, { value: six * 2, months: scale(2) }])).toBe("FY26-H1");
    expect(yearToDate("FY26", [{ value: 10, months }, { value: 20, months: scale(2) }])).toBe("2025-04");
    expect(yearToDate("FY26", [{ value: 33, months }, { value: 66, months: scale(2) }])).toBe("FY26-Q1");
    expect(yearToDate("FY26", [{ value: 42, months }, { value: 84, months: scale(2) }])).toBe("YTD-2025-07");
    // A real full year (all twelve months), one row only, or rows that disagree: left as read.
    const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i < 9 ? 2025 : 2026}-${String(((i + 3) % 12) + 1).padStart(2, "0")}`, 5]));
    expect(yearToDate("FY26", [{ value: 60, months: twelve }, { value: 60, months: twelve }])).toBeNull();
    expect(yearToDate("FY26", [{ value: six, months }])).toBeNull();
    expect(yearToDate("FY26", [{ value: six, months }, { value: 999, months }, { value: 998, months }])).toBeNull();
    expect(yearToDate("FY26-Q1", [{ value: 10, months }, { value: 20, months: scale(2) }])).toBeNull();
  });
});
describe("the month a file is for (2026-12-06)", () => {
  it("reads it from the name, or gives none", () => {
    expect(fileMonth("MIS_Sep 2026.xlsx")).toBe("2026-09");
    expect(fileMonth("Kimbal MIS Data_October'26.xlsx")).toBe("2026-10");
    expect(fileMonth("Mokobara MIS Sep26 - Investors (India).xlsx")).toBe("2026-09");
    expect(fileMonth("MIS_Jun 2026 (v6.1).xlsx")).toBe("2026-06");
    expect(fileMonth("MIS P&L_Apr-Oct 2024.xlsx")).toBeNull();
    expect(fileMonth("InSolare_MIS_Q1_FY26-27.xlsx")).toBeNull();
    expect(fileMonth("Book2.xlsx")).toBeNull();
  });
});
describe("a balance sheet's key balances by rule (2026-12-06)", () => {
  it("takes the dated columns and the key rows, nothing else", () => {
    const rows = grid({
      4: { A: "BALANCE SHEET" },
      7: { B: "Particulars", C: "2026-08-01", D: "2026-09-01", E: "2026-10-01" },
      9: { B: "Equity Share Capital", C: 5, D: 5 },
      10: { B: "Advance to vendors", C: 3, D: 4 },
      11: { B: "Cash and Bank ", C: 50, D: 30 },
      12: { B: "Short-term borrowings", C: 10, D: 12 },
    });
    expect(balanceRows(rows)).toEqual({
      columns: [{ col: "C", period: "2026-08" }, { col: "D", period: "2026-09" }, { col: "E", period: "2026-10" }],
      rows: [{ row: 9, label: "Equity Share Capital" }, { row: 11, label: "Cash and Bank" }, { row: 12, label: "Short-term borrowings" }],
    });
    expect(balanceRows(grid({ 1: { B: "Cash", C: 1 } }))).toBeNull();
  });
});

describe("profileUnitOver", () => {
  it("lets a profile unit marked over replace the sheet's printed one", () => {
    const p = readingProfileZ.parse({ units: [{ sheet: "^Balance Sheet$", scale: "Rupees", over: true }, { sheet: "^P&L$", scale: "Lakh" }] });
    expect(profileUnit("Balance Sheet", p)).toBe("Rupees");
    expect(profileUnitOver("Balance Sheet", p)).toBe(true);
    expect(profileUnitOver("P&L", p)).toBe(false);
    expect(profileUnitOver("Cash Flow", p)).toBe(false);
  });
});

describe("profile entity rules by file (SPEC §15.19)", () => {
  const p = readingProfileZ.parse({ entities: [{ sheet: "^overall pnl inr$", file: "\\(northland\\)", entity: "", prefix: "Northland" }, { sheet: "^balance sheet$", file: "\\(northland\\)", entity: "Northland" }] });
  it("applies a rule only to files whose name matches", () => {
    expect(profileEntityRule("Overall PnL INR", "MIS (Northland)_Oct 2026.xlsx", p)).toEqual({ entity: "", prefix: "Northland" });
    expect(profileEntityRule("Balance sheet", "MIS (Northland)_Oct 2026.xlsx", p)).toEqual({ entity: "Northland", prefix: null });
    expect(profileEntityRule("Balance sheet", "MIS (Home)_Oct 2026.xlsx", p)).toBeNull();
    expect(profileEntityRule("Overall PnL INR", "", p)).toBeNull();
  });
  it("prefixes a label once", () => {
    expect(prefixedLabel("Total Revenue", "Northland")).toBe("Northland Total Revenue");
    expect(prefixedLabel("Northland Total Revenue", "Northland")).toBe("Northland Total Revenue");
    expect(prefixedLabel("Total Revenue", null)).toBe("Total Revenue");
  });
});
