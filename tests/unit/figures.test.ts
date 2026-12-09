import { describe, expect, it } from "vitest";
import { cleanEntity, differs, entityFromFileName, isAuditedStatement, isRename, isStatementSection, isYearToDate, mostlyAgree, nameLikeness, oddFiles, joinProblem, needsPerson, pickReading, placeRow, quietFlag, sameDetail, sameFigure, sourceOfFile, stdFor, unconfirmedAudits, unitFactor, type LineRef, type RowRef } from "@/lib/domain/figures";

// Made-up lines and figures only.
const line = (p: Partial<LineRef>): LineRef => ({ id: p.label ?? "x", entity: "", section: "P&L", label: "x", aliases: [], std: null, unit: "INR_CR", kind: "FLOW", values: {}, ...p });
const row = (p: Partial<RowRef>): RowRef => ({ entity: "", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", values: [], ...p });

describe("standard lines (SPEC §15.17)", () => {
  it("knows the usual names for the same figure", () => {
    for (const n of ["Revenue from operations", "Total revenue", "Revenue", "Net Sales", "Revenue from Operations (I)"]) expect(stdFor(n, "INR_CR", "FLOW", "P&L")?.code).toBe("REV_OPS");
    for (const n of ["Profit after tax for the year", "Consolidated PAT", "PAT", "Net profit"]) expect(stdFor(n, "INR_CR", "FLOW", "P&L")?.code).toBe("PAT");
    expect(stdFor("Depreciaiton", "INR_CR", "FLOW", "P&L")?.code).toBe("DEP");
    expect(stdFor("Interest (net)", "INR_CR", "FLOW", "P&L")?.code).toBe("FIN_COST");
    expect(stdFor("Total Income", "INR_CR", "FLOW", "P&L")?.code).toBe("TOTAL_INC");
    expect(stdFor("Total group debt", "INR_CR", "STOCK", "Debt")?.code).toBe("DEBT");
    // Ind AS statement wording
    expect(stdFor("Profit / (Loss) for the period before tax", "INR_CR", "FLOW", "P&L")?.code).toBe("PBT");
    expect(stdFor("Profit /( Loss ) for the period after tax", "INR_CR", "FLOW", "P&L")?.code).toBe("PAT");
    expect(stdFor("Total Tax", "INR_CR", "FLOW", "P&L")?.code).toBe("TAX");
    expect(stdFor("EBIDTA Margin %", "PCT", "RATIO", "P&L")?.code).toBe("EBITDA_PCT");
  });
  it("lets the unit decide between a margin amount and a margin %", () => {
    expect(stdFor("Gross margin", "INR_CR", "FLOW", "P&L")?.code).toBe("GROSS_PROFIT");
    expect(stdFor("Gross margin", "PCT", "RATIO", "P&L")?.code).toBe("GROSS_PCT");
    expect(stdFor("EBITDA %", "PCT", "FLOW", "P&L")?.code).toBe("EBITDA_PCT");
  });
  it("never takes a segment's or product's revenue for the company's", () => {
    expect(stdFor("Revenue", "INR_CR", "FLOW", "Amazon.in")).toBeUndefined();
    expect(stdFor("Total revenue (INR mn)", "INR_CR", "FLOW", "Operational MIS – Production")).toBeUndefined();
    expect(isStatementSection("P&L – Revenue from operations")).toBe(true);
    expect(isStatementSection("smallcase Assets")).toBe(false);
  });
  it("needs the right kind: a revenue balance is not revenue", () => {
    expect(stdFor("Revenue", "INR_CR", "STOCK", "P&L")).toBeUndefined();
    expect(stdFor("Revenue", "NUM", "FLOW", "P&L")).toBeUndefined();
  });
});

describe("placing a row on a line", () => {
  const lines = [
    line({ id: "rev", label: "Revenue from operations", std: "REV_OPS", aliases: ["Total revenue"] }),
    line({ id: "wc", section: "Debt", label: "Working capital debt", kind: "STOCK", aliases: [] }),
    line({ id: "sg", entity: "Singapore", label: "Revenue from operations", std: "REV_OPS" }),
    line({ id: "aum", section: "Key metrics", label: "AUM", kind: "STOCK" }),
  ];
  it("joins the standard line whatever the file calls it", () => {
    expect(placeRow(row({ label: "Revenue" }), lines)).toEqual({ lineId: "rev" });
    expect(placeRow(row({ label: "Total revenue" }), lines)).toEqual({ lineId: "rev" });
    expect(placeRow(row({ entity: "Singapore", label: "Net sales" }), lines)).toEqual({ lineId: "sg" });
  });
  it("adopts an un-coded line that is a standard one, or makes a new standard line", () => {
    const old = [line({ id: "pat0", label: "PAT" })];
    expect(placeRow(row({ label: "Profit after tax" }), old)).toMatchObject({ std: { code: "PAT" }, adopt: "pat0" });
    expect(placeRow(row({ label: "EBITDA" }), [])).toMatchObject({ std: { code: "EBITDA" } });
  });
  it("finds the only line with that name in another section, and asks otherwise", () => {
    expect(placeRow(row({ section: "Business metrics", label: "AUM", kind: "STOCK" }), lines)).toEqual({ lineId: "aum" });
    expect(placeRow(row({ section: "Funds, Capex and WC", label: "WC Debt", kind: "STOCK" }), lines)).toBeNull();
  });
  it("accepts a proposed line only when unit, kind and figures agree", () => {
    const wc = line({ id: "wc", section: "Debt", label: "Working capital debt", kind: "STOCK", values: { "2026-09": 41.2 } });
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", values: [{ period: "2026-09", value: 41.21 }] }), wc)).toBeNull();
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", values: [{ period: "2026-09", value: 44 }] }), wc)).toMatch(/figures differ/);
    expect(joinProblem(row({ label: "WC Debt", kind: "FLOW" }), wc)).toMatch(/kind/);
    expect(joinProblem(row({ label: "WC Debt", kind: "STOCK", unit: "NUM" }), wc)).toMatch(/unit/);
    expect(joinProblem(row({ entity: "Singapore", kind: "STOCK" }), wc)).toMatch(/entity/);
  });
});

describe("which figure shows", () => {
  const r = (source: "STATEMENT" | "RESULT" | "MIS", value: number, uploadedAt: string, fileId = source + uploadedAt, asOf?: string) => ({ source, value, uploadedAt, fileId, fileName: fileId, ...(asOf ? { asOf } : {}) });
  it("statements win, then the MIS or result note that runs latest (an MIS on a tie)", () => {
    expect(pickReading([r("MIS", 48.2, "2026-10-05"), r("STATEMENT", 47.9, "2026-06-01"), r("RESULT", 48.0, "2026-11-01")])?.value).toBe(47.9);
    // The latest MIS restates a quarter an older result note gave: the MIS wins.
    expect(pickReading([r("MIS", 7.25, "2026-11-05", "m", "2026-10"), r("RESULT", 7.1, "2025-10-20", "n", "2025-09")])?.value).toBe(7.25);
    // A result note running later than the MIS (a quarter the MIS doesn't reach yet) still wins.
    expect(pickReading([r("MIS", 48.2, "2026-10-05", "m", "2026-09"), r("RESULT", 48.0, "2026-11-01", "n", "2026-12")])?.value).toBe(48.0);
    expect(pickReading([r("MIS", 48.2, "2026-10-05"), r("MIS", 48.4, "2026-11-05")])?.value).toBe(48.4);
    expect(pickReading([])).toBeUndefined();
    // Counts: a rounded result note gives way to the same figure given more exactly; never a statement, never money.
    expect(pickReading([r("MIS", 1742, "2026-10-05", "m", "2026-09"), r("RESULT", 1740, "2026-11-01", "n", "2026-12")], { exact: true })?.value).toBe(1742);
    expect(pickReading([r("MIS", 1742, "2026-10-05", "m", "2026-09"), r("RESULT", 1740, "2026-11-01", "n", "2026-12")])?.value).toBe(1740);
    expect(pickReading([r("MIS", 1705, "2026-10-05", "m", "2026-09"), r("RESULT", 1740, "2026-11-01", "n", "2026-12")], { exact: true })?.value).toBe(1740);
    expect(pickReading([r("MIS", 1742, "2026-10-05"), r("STATEMENT", 1740, "2026-11-01")], { exact: true })?.value).toBe(1740);
  });
  it("counts a difference over 0.5% (and over rounding) as a disagreement", () => {
    expect(differs(100, 100.4)).toBe(false);
    expect(differs(100, 100.6)).toBe(true);
    expect(differs(0.001, 0.004)).toBe(false); // rounding
    expect(differs(-12, -12.1)).toBe(true);
  });
  it("spots a unit read wrongly", () => {
    expect(unitFactor(482, 48.2)).toBe(10);
    expect(unitFactor(0.482, 48.2)).toBe(0.01);
    expect(unitFactor(4820, 48.21)).toBe(100);
    expect(unitFactor(52, 48.2)).toBeNull();
    expect(unitFactor(0, 48.2)).toBeNull();
  });
});

describe("files and entities", () => {
  it("tells statements, results and MIS apart", () => {
    expect(sourceOfFile("Ind AS Financial Statements_Q3FY26.xlsx", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("FY27 Q1 Consolidated Financials.xlsx", "MIS")).toBe("STATEMENT");
    expect(sourceOfFile("Result Snapshot_Q2FY27.jpeg", "RESULT_NOTE")).toBe("RESULT");
    expect(sourceOfFile("MIS_Aug 2026.xlsx", "MIS")).toBe("MIS");
  });
  it("reads a subsidiary or standalone entity from the file name", () => {
    expect(entityFromFileName("Acme Singapore - Provisional Financial Statements_Q3FY26.xlsx")).toBe("Singapore");
    expect(entityFromFileName("Standalone financials FY26.pdf")).toBe("Standalone");
    expect(entityFromFileName("FY27 Q1 Consolidated Financials.xlsx")).toBe("");
    expect(entityFromFileName("MIS_Aug 2026.xlsx")).toBe("");
    expect(entityFromFileName("Business update.pdf")).toBe(""); // "us" inside a word is not the US
  });
  it("treats the main company as consolidated", () => {
    expect(cleanEntity("", "Acme")).toBe("");
    expect(cleanEntity("Consolidated", "Acme")).toBe("");
    expect(cleanEntity("Acme", "Acme")).toBe("");
    expect(cleanEntity(" Singapore ", "Acme")).toBe("Singapore");
  });
});

describe("data issue rules: only what needs a person (SPEC 15.17, 2026-12-01)", () => {
  it("treats rounding as the same figure", () => {
    expect(sameFigure(100, 101.5, "INR_CR")).toBe(true);
    expect(sameFigure(1.2, 1.24, "INR_CR")).toBe(true); // within Rs 0.05 Cr
    expect(sameFigure(100, 104, "INR_CR")).toBe(false);
  });
  it("settles a later MIS restating an earlier one, however far, and asks about two result notes or statements", () => {
    expect(needsPerson({ value: 10, source: "MIS" }, { value: 3, source: "MIS" }, "INR_CR")).toBe(false);
    expect(needsPerson({ value: 0, source: "MIS" }, { value: 3, source: "MIS" }, "INR_CR")).toBe(false);
    expect(needsPerson({ value: 10, source: "RESULT" }, { value: 12, source: "RESULT" }, "INR_CR")).toBe(true);
    expect(needsPerson({ value: 10, source: "RESULT" }, { value: 10.6, source: "RESULT" }, "INR_CR")).toBe(false); // within 10%: the latest wins
    expect(needsPerson({ value: 10, source: "STATEMENT" }, { value: 10.1, source: "STATEMENT" }, "INR_CR")).toBe(false);
  });
  it("asks across kinds only when more than 50% apart (and 5 points for a percentage)", () => {
    expect(needsPerson({ value: 100, source: "STATEMENT" }, { value: 80, source: "MIS" }, "INR_CR")).toBe(false);
    expect(needsPerson({ value: 100, source: "STATEMENT" }, { value: 40, source: "MIS" }, "INR_CR")).toBe(true);
    expect(needsPerson({ value: 4, source: "RESULT" }, { value: 1, source: "MIS" }, "PCT")).toBe(false);
    expect(needsPerson({ value: 20, source: "RESULT" }, { value: 6, source: "MIS" }, "PCT")).toBe(true);
  });
  it("keeps notes on how sure a reading was out of the issues", () => {
    expect(quietFlag("Read once only (the second reading failed): check against the file")).toBe(true);
    expect(quietFlag("Not found in the file's text: Q2 FY27 3.4")).toBe(true);
    expect(quietFlag("Converted: the file's figures were 100x the other files', in another unit.")).toBe(true);
    expect(quietFlag("H1 FY26: months add up to 10.02, file shows 10.05")).toBe(true);
    expect(quietFlag("H1 FY26: months add up to 10.0, file shows 12.5")).toBe(true); // the printed figure is used
    expect(quietFlag("H1 FY26: months add up to 10.0, file shows 25")).toBe(true); // the company's own sheet: never questioned
    expect(quietFlag("A balance unlike its last month")).toBe(false);
  });
});
describe("a year-to-date figure read as a quarter", () => {
  it("is spotted when it equals the quarter plus the year's earlier quarters", () => {
    // Made up: Q1 40, Q2 42, Q3 45 from the MIS; a result note's nine months (127) read as Q3
    expect(isYearToDate(127, 45, [40, 42], "INR_CR")).toBe(true);
    expect(isYearToDate(50, 45, [40, 42], "INR_CR")).toBe(false); // a real (if different) quarter
    expect(isYearToDate(127, 45, [40, null], "INR_CR")).toBe(false); // can't tell without the earlier quarters
    expect(isYearToDate(100, 45, [40, 42], "INR_CR")).toBe(false); // big, but not the year to date
  });
});
describe("a named company's own statements are another entity", () => {
  it("reads the name before '- Financials', and drops the company's own name", () => {
    expect(entityFromFileName("Northwind Leasing - Financials (Dec 2025).xlsx")).toBe("Northwind Leasing");
    expect(entityFromFileName("Consolidated Financials (Dec 2025).xlsx")).toBe("");
    expect(entityFromFileName("Provisional - Financial Statements.pdf")).toBe("");
    expect(cleanEntity("Voltaris", "Voltaris")).toBe("");
    expect(cleanEntity("Voltaris Grid Systems", "Voltaris")).toBe("");
    expect(cleanEntity("Northwind Leasing", "Voltaris")).toBe("Northwind Leasing");
  });
});
describe("one line renamed between files is joined", () => {
  const s = (label: string, values: Record<string, number>, extra: Partial<{ unit: string; std: string | null }> = {}) => ({ label, unit: "NUM", kind: "FLOW", entity: "", std: null, values, ...extra });
  it("joins a line that picks up where the other stops, with figures that run on", () => {
    expect(nameLikeness("Meters produced", "Total meters produced")).toBeGreaterThanOrEqual(0.5);
    const older = s("Meters produced", { "FY26-Q1": 100, "FY26-Q2": 110 });
    const newer = s("Total meters produced", { "FY26-Q3": 120, "FY26-Q4": 125 });
    expect(isRename(older, newer)).toBe(true);
    expect(isRename(newer, older)).toBe(true);
  });
  it("does not join two products, lines that run side by side, a jump in scale, or two standard lines", () => {
    expect(isRename(s("Revenue - meters", { "FY26-Q1": 100 }), s("Revenue - services", { "FY26-Q2": 100 }))).toBe(false);
    expect(isRename(s("Marketing expenses", { "FY26-Q1": 100 }), s("Total expenses", { "FY26-Q2": 120 }))).toBe(false); // a part is not the total
    expect(isRename(s("Retail - Revenue", { "FY26-Q1": 100 }), s("Total Net Revenue", { "FY26-Q2": 120 }))).toBe(false);
    expect(isRename(s("Credit Revenue", { "FY26-Q1": 100 }), s("Credit", { "FY26-Q2": 120 }))).toBe(false);
    expect(isRename(s("Meters produced", { "FY26-Q1": 100, "FY26-Q2": 110 }), s("Total meters produced", { "FY26-Q1": 300, "FY26-Q2": 320, "FY26-Q3": 330 }))).toBe(false);
    expect(isRename(s("Meters produced", { "FY26-Q1": 100 }), s("Meters produced total", { "FY26-Q2": 1000 }))).toBe(false);
    expect(isRename(s("Meters produced", { "FY25-Q1": 100 }), s("Meters produced total", { "FY26-Q2": 110 }))).toBe(false); // a year apart
    expect(isRename(s("EBITDA", { "FY26-Q1": 10 }, { unit: "INR_CR", std: "EBITDA" }), s("EBITDA margin", { "FY26-Q2": 11 }, { unit: "INR_CR", std: "PAT" }))).toBe(false);
  });
  it("accepts a model's duplicate when the shared figures mostly agree, not when they are far apart", () => {
    expect(mostlyAgree({ a: 10, b: 20, c: 30 }, { a: 10, b: 20.1, c: 33 }, "INR_CR")).toBe(true);
    expect(mostlyAgree({ a: 10, b: 20 }, { a: 10, b: 45 }, "INR_CR")).toBe(false);
  });
});
describe("a file that is the odd one out for a period", () => {
  it("is left out when two other files agree with each other and it disagrees on most lines", () => {
    const line = (a: number, b: number, c: number) => [
      { fileId: "mis1", value: a },
      { fileId: "mis2", value: b },
      { fileId: "note", value: c },
    ];
    const odd = oddFiles([line(100, 100.5, 50), line(20, 20, 120), line(5, 5, 30), line(1, 1, 1)], () => "INR_CR");
    expect([...odd]).toEqual(["note"]);
  });
  it("is not, when it disagrees on only a few lines or nobody agrees", () => {
    expect(oddFiles([[{ fileId: "a", value: 1 }, { fileId: "b", value: 1 }, { fileId: "c", value: 2 }], [{ fileId: "a", value: 5 }, { fileId: "b", value: 5 }, { fileId: "c", value: 5 }], [{ fileId: "a", value: 9 }, { fileId: "b", value: 9 }, { fileId: "c", value: 9 }]], () => "INR_CR").size).toBe(0);
    expect(oddFiles([[{ fileId: "a", value: 1 }, { fileId: "b", value: 2 }, { fileId: "c", value: 3 }]], () => "INR_CR").size).toBe(0);
  });
});
describe("an issue's detail compared whatever its key order (2026-12-09)", () => {
  it("is the same detail when Postgres jsonb has reordered the keys", () => {
    const fresh = { row: "Meters", periods: ["2026-09"], text: "steps 10x" };
    const stored = { row: "Meters", text: "steps 10x", periods: ["2026-09"] };
    expect(sameDetail(stored, fresh)).toBe(true);
    expect(sameDetail({ shown: { value: 1, source: "MIS" }, others: [{ value: 2, source: "MIS", fileId: "a" }] }, { others: [{ fileId: "a", value: 2, source: "MIS" }], shown: { source: "MIS", value: 1 } })).toBe(true);
  });
  it("differs when a figure or the order of a list differs", () => {
    expect(sameDetail({ periods: ["2026-08", "2026-09"] }, { periods: ["2026-09", "2026-08"] })).toBe(false);
    expect(sameDetail({ shown: { value: 1 } }, { shown: { value: 2 } })).toBe(false);
  });
});
describe("only an audited statement beats the latest MIS (the team, 2026-12-09)", () => {
  const st = (fileName: string) => isAuditedStatement({ source: "STATEMENT", fileName });
  it("tells audited statements from provisional, unaudited and interim ones by the file name", () => {
    for (const n of ["NWPL CFS FY 25-26.pdf", "Signed Audit Report.pdf", "ACME_Audited Financials 25-26.pdf", "Annual Report-NWL 2026.pdf", "01. Standalone Financial Statement 31.03.2026 (1).xlsx", "Northwind Financials FY26.pdf"]) expect(st(n), n).toBe(true);
    for (const n of ["Ind AS Financial Statements_Q3FY26.xlsx", "Provisional Financial Statements_Feb 2026.xlsx", "Unaudited Financial Results_Q2 & H1FY26.pdf", "Standalone FS - 30.06.2026.xlsx", "Financial Statements_H1FY26 (v2).xlsx", "Ind AS Financial Statements (Draft)_FY26.xlsx", "Quarterly Financials_Q3FY26.xlsx", "MIS Balance Sheet_H1FY26.xlsx", "Provisional Balance Sheet_9MFY25.pdf"]) expect(st(n), n).toBe(false);
    expect(isAuditedStatement({ source: "MIS", fileName: "Audited Financials FY26.pdf" })).toBe(false);
  });
  it("a plainly named statement is audited only if it matches a file that says it is audited; a tax audit never is", () => {
    const s = (fileId: string, fileName: string, key: string, value: number) => ({ fileId, fileName, source: "STATEMENT", key, period: "FY26", value });
    const rs = [
      s("ar", "Annual Report-NWL 2026.pdf", "REV_OPS", 500.5), s("ar", "Annual Report-NWL 2026.pdf", "PAT", 40),
      s("pre", "NWL FY26 Consolidated Financials.xlsx", "REV_OPS", 500.3), s("pre", "NWL FY26 Consolidated Financials.xlsx", "PAT", 40),
      s("same", "NWL FY26 Financials.pdf", "REV_OPS", 500.5),
      s("alone", "NWL FY26 Statements.pdf", "TOTAL_ASSETS", 900),
    ];
    expect([...unconfirmedAudits(rs)]).toEqual(["pre"]);
    expect(isAuditedStatement({ source: "STATEMENT", fileName: "NWL FY26 Consolidated Financials.xlsx", period: "FY26", unconfirmed: true })).toBe(false);
    expect(isAuditedStatement({ source: "STATEMENT", fileName: "Tax Audit Report_NWL_2025-26.pdf", period: "FY26" })).toBe(false);
  });
  it("counts as audited only for a full year to March: a year, or a balance at March", () => {
    const at = (period: string, fileName = "Northwind Financials FY26.pdf") => isAuditedStatement({ source: "STATEMENT", fileName, period });
    expect(["FY26", "2026-03"].map((p) => at(p))).toEqual([true, true]);
    expect(["FY26-Q4", "FY26-H1", "2025-09", "YTD-2025-12"].map((p) => at(p))).toEqual([false, false, false, false]);
    expect(at("FY26", "Provisional Financial Statements_FY26.xlsx")).toBe(false);
    expect(at("FY25", "Ind AS Financial Statements_Q3FY26.xlsx")).toBe(false);
  });
  const r = (fileId: string, source: "STATEMENT" | "MIS" | "RESULT", asOf: string, fileName = fileId) => ({ value: 1, source, fileId, fileName, uploadedAt: "2026-12-01T00:00:00Z", asOf });
  it("an interim statement loses to any MIS; an audited one always wins", () => {
    expect(pickReading([r("q3", "STATEMENT", "2025-12", "Ind AS Financial Statements_Q3FY26.xlsx"), r("feb", "MIS", "2026-02")])?.fileId).toBe("feb");
    expect(pickReading([r("q3", "STATEMENT", "2025-12", "Ind AS Financial Statements_Q3FY26.xlsx"), r("sep", "MIS", "2025-09")])?.fileId).toBe("sep");
    expect(pickReading([r("fy", "STATEMENT", "2026-03", "Northwind Financials FY26.pdf"), r("oct", "MIS", "2026-10")])?.fileId).toBe("fy");
  });
  it("an unaudited statement ranks below any MIS and above result notes", () => {
    expect(pickReading([r("note", "RESULT", "2025-12"), r("q3", "STATEMENT", "2025-12", "Quarterly Financials_Q3FY26.xlsx"), r("mis", "MIS", "2025-12")])?.fileId).toBe("mis");
    expect(pickReading([r("note", "RESULT", "2026-06"), r("q3", "STATEMENT", "2025-12", "Quarterly Financials_Q3FY26.xlsx")])?.fileId).toBe("q3");
    // With an MIS, MIS and result notes go by date as before; the unaudited statement comes after both.
    expect(pickReading([r("note", "RESULT", "2026-06"), r("q3", "STATEMENT", "2025-12", "Quarterly Financials_Q3FY26.xlsx"), r("mis", "MIS", "2026-02")])?.fileId).toBe("note");
  });
});
describe("a part of the company read into the main view (SPEC §15.19)", () => {
  const lines = [
    line({ id: "rev", label: "Revenue", std: "REV_OPS", values: { "2026-01": 10 } }),
    line({ id: "xrev", label: "Northland revenue", aliases: ["Northland Total Revenue"] }),
    line({ id: "cm", label: "CM 1" }),
  ];
  it("goes to its own line by name, never the company's standard or same-named line", () => {
    expect(placeRow(row({ label: "Northland Total Revenue", own: "Northland" }), lines)).toEqual({ lineId: "xrev" });
    expect(placeRow(row({ label: "Northland CM 1", own: "Northland" }), lines)).toBeNull();
    expect(placeRow(row({ label: "Northland Profit after tax", own: "Northland" }), lines)).toBeNull();
  });
  it("can't be joined to a line that isn't its own, even with no figures in common", () => {
    expect(joinProblem(row({ label: "Northland Net sales", own: "Northland", values: [{ period: "2026-02", value: 1 }] }), lines[0] as LineRef)).toBe("not a Northland line");
    expect(joinProblem(row({ label: "Northland Net sales", own: "Northland" }), lines[1] as LineRef)).toBeNull();
  });
});
