// Short labels on a result (SPEC §15.24, 2026-12-14): every entry of the list by standard code and by name, a person's
// label beats the short one, company-specific names untouched, margin and % rows named from their row's shown label,
// footnotes in shown labels. Made-up lines and figures only.
import { describe, expect, it } from "vitest";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import { resultFormatV2Z, type ResultFormatV2Input } from "@/lib/domain/resultFormat";
import { normLabel, SHORT_LABELS, shortLabel } from "@/lib/domain/resultLabels";
import { buildSheet } from "@/lib/domain/resultSheet";
import type { StatementLine } from "@/lib/domain/statements";

describe("the list", () => {
  const byName: [string, string][] = [
    ["Revenue from operations", "Revenue"],
    ["Net revenue from operations", "Revenue"],
    ["Revenue from Operations (Net)", "Revenue"],
    ["Cost of materials consumed", "Cost of materials"],
    ["Cost of material consumed", "Cost of materials"],
    ["Material cost", "Cost of materials"],
    ["Purchases of stock-in-trade", "Purchases"],
    ["Changes in inventories of finished goods, work-in-progress and stock-in-trade", "Change in inventory"],
    ["Changes in inventories of finished goods ,work -in- progress & Stock - in- trade", "Change in inventory"],
    ["Employee benefit expense", "Employee cost"],
    ["Employee benefits expenses", "Employee cost"],
    ["Employee costs", "Employee cost"],
    ["Finance costs", "Finance cost"],
    ["Interest cost", "Finance cost"],
    ["Depreciation and amortisation", "D&A"],
    ["Depreciation & amortization expense", "D&A"],
    ["Corporate social responsibility expenditure", "CSR"],
    ["Earnings before interest, tax, depreciation and amortisation", "EBITDA"],
    ["Profit before tax", "PBT"],
    ["Profit after tax", "PAT"],
    ["Profit for the year", "PAT"],
    ["Profit for the period", "PAT"],
    ["Net profit", "PAT"],
    ["Profit before exceptional items and tax", "PBT before exceptional items"],
    ["Total comprehensive income", "TCI"],
    ["Other comprehensive income", "OCI"],
    ["Gross merchandise value", "GMV"],
    ["Average order value", "AOV"],
    ["Assets under management", "AUM"],
    ["Annual recurring revenue", "ARR"],
    ["Contribution margin 1", "CM1"],
    ["Contribution Margin 2", "CM2"],
    ["Contribution Margin 3 (CM3)", "CM3"],
    ["CM 1", "CM1"],
    ["CM 2", "CM2"],
  ];
  it.each(byName)("by name: %s → %s", (full, short) => expect(shortLabel(full)).toBe(short));

  it("covers every entry of the list", () => {
    const shorts = new Set(byName.map(([, s]) => s));
    for (const e of SHORT_LABELS) expect(shorts.has(e.short), e.short).toBe(true);
  });

  it("by standard code: the code's entry, for a generic name of it", () => {
    for (const [std, full, short] of [
      ["REV_OPS", "Revenue from operations", "Revenue"],
      ["COGS", "Cost of materials consumed", "Cost of materials"],
      ["EMPLOYEE", "Employee benefit expense", "Employee cost"],
      ["FIN_COST", "Finance costs", "Finance cost"],
      ["DEP", "Depreciation and amortisation", "D&A"],
      ["PBT", "Profit before tax", "PBT"],
      ["PAT", "Profit for the year", "PAT"],
    ] as const)
      expect(shortLabel(full, { std })).toBe(short);
    // A coded line whose name says more keeps it.
    expect(shortLabel("EBITDA incl. other income", { std: "EBITDA" })).toBe("EBITDA incl. other income");
  });

  it("Sales becomes Revenue only on the revenue line", () => {
    expect(shortLabel("Sales", { revenue: true })).toBe("Revenue");
    expect(shortLabel("Sales")).toBe("Sales");
  });

  it("keeps a trailing note, and drops one that is the short form itself", () => {
    expect(shortLabel("Profit after tax (Home only)")).toBe("PAT (Home only)");
    expect(shortLabel("Gross merchandise value (GMV)")).toBe("GMV");
  });

  it("leaves company-specific and unsure names alone", () => {
    for (const n of ["Website", "Quick commerce", "Trunk", "Retail stores – North", "Home revenue", "Interest income", "Other expenses", "Net revenue", "Gross profit", "Adjusted EBITDA", "Total income"]) expect(shortLabel(n)).toBe(n);
  });

  it("ignores case and punctuation", () => {
    expect(normLabel("Depreciation & Amortisation.")).toBe("depreciation and amortisation");
    expect(shortLabel("PROFIT BEFORE TAX")).toBe("PBT");
  });
});

let order = 0;
const mk = (id: string, label: string, v: [number, number, number], extra: Partial<StatementLine> = {}): StatementLine => ({
  id,
  section: "P&L",
  label,
  unit: "INR_CR",
  kind: "FLOW",
  std: null,
  entity: "",
  unitLabel: null,
  sortOrder: order++,
  values: { "FY27-Q2": v[0], "FY27-Q1": v[1], "FY26-Q2": v[2] },
  ...extra,
});
const lines = [
  mk("rev", "Revenue from operations", [100, 90, 80], { std: "REV_OPS" }),
  mk("emp", "Employee benefit expense", [10, 9, 8], { std: "EMPLOYEE" }),
  mk("dep", "Depreciation and amortisation", [4, 4, 3], { std: "DEP" }),
  mk("pbt", "Profit before tax", [20, 18, 15], { std: "PBT" }),
  mk("pat", "Profit for the year", [15, 13, 11], { std: "PAT" }),
  mk("ct", "Current tax", [4, 4, 3]),
  mk("dt", "Deferred tax", [1, 1, 1]),
];
const fmt = (x: Partial<ResultFormatV2Input> & { rows: ResultFormatV2Input["rows"] }) => resultFormatV2Z.parse({ version: 2, title: "", compare: ["previousQuarter"], ...x });
const lr = (id: string, lineId: string, label: string, extra: Record<string, unknown> = {}) => ({ id, kind: "line" as const, lineId, label, style: "normal" as const, ...extra });
const sheet = (f: ReturnType<typeof fmt>) => buildSheet({ format: f, company: "Made-up Co", business: null, lines, links: [], base: "FY27-Q2" });

describe("labels on the result", () => {
  it("the default format takes the short labels; the stored line names stay", () => {
    const { format } = defaultFormat({ company: "Made-up Co", lines, links: [], plan: null, pnlSpec: null, base: "FY27-Q2" });
    const labels = format.rows.map((r) => r.label);
    expect(labels).toEqual(expect.arrayContaining(["Revenue", "Employee cost", "PBT", "PAT"]));
    expect(lines.find((l) => l.id === "pat")?.label).toBe("Profit for the year");
  });

  it("a person's label beats the short label", () => {
    const f = fmt({ rows: [lr("r", "rev", "Revenue", { style: "key" }), lr("p", "pbt", "PBT")], marginBase: "r", labels: { "row:p": "Profit before tax, reported" } });
    expect(sheet(f).rows.find((r) => r.id === "p")?.label).toBe("Profit before tax, reported");
  });

  it("margin and % rows are named from the row's label as shown", () => {
    const f = fmt({
      rows: [lr("r", "rev", "Revenue", { style: "key" }), lr("d", "dep", "Depreciation and amortisation", { showMargin: true }), lr("b", "pbt", "Profit before tax", { showMargin: true }), lr("t", "pat", "Profit for the year", { showMargin: true })],
      marginBase: "r",
      labels: { "row:b": "PBT", "row:t": "PAT", "row:d": "D&A" },
    });
    const s = sheet(f);
    expect(s.rows.find((r) => r.id === "b:margin")?.label).toBe("PBT margin");
    expect(s.rows.find((r) => r.id === "t:margin")?.label).toBe("PAT margin");
    expect(s.rows.find((r) => r.id === "d:margin")?.label).toBe("D&A as % of revenue");
    // A margin label a person set still wins.
    expect(sheet({ ...f, labels: { ...f.labels, "margin:b": "Pre-tax margin" } }).rows.find((r) => r.id === "b:margin")?.label).toBe("Pre-tax margin");
  });

  it("footnotes name rows and lines by their shown labels", () => {
    const f = fmt({
      rows: [
        lr("r", "rev", "Revenue", { style: "key" }),
        lr("c", "ct", "Current tax"),
        { id: "tax", kind: "formula", label: "Tax", style: "normal", terms: [{ lineId: "ct", sign: 1 }, { lineId: "dt", sign: 1 }] },
      ],
      marginBase: "r",
      labels: { "row:tax": "Tax charge", "row:c": "Tax now" },
    });
    expect(sheet(f).footnote).toContain("Tax charge = Tax now + deferred tax (derived).");
  });
});
