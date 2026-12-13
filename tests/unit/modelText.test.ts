import { describe, expect, it } from "vitest";
import { isModelFile, modelScales, modelText } from "@/lib/domain/modelText";
import { readStale } from "@/lib/domain/read";
import { buildMarkdown } from "@/lib/summary/markdown";
import { tableSource, unverifiedAcross } from "@/lib/summary/verify";

// The Excel model in the deck summary (SPEC §9.7). Made-up figures and names only.

const row = (r: number, ...cells: [string, string][]) => ({ r, cells: cells.map(([col, text]) => ({ col, text })) });

describe("modelText", () => {
  const sheets = [
    { name: "Cover", rows: [row(1, ["A", "Made-up Looms model"])] },
    { name: "P&L", rows: [row(2, ["A", "INR Lakhs"], ["B", "FY25"], ["C", "FY26"]), row(3, ["A", "Revenue"], ["B", "3120.4"], ["C", "4823.456"])] },
    { name: "Blank", rows: [row(1, ["A", "  "])] },
  ];

  it("puts financial sheets first, one line per row, and skips empty sheets", () => {
    const { text, cut } = modelText(sheets);
    expect(cut).toBe(false);
    expect(text.split("\n")).toEqual([
      "[Sheet P&L]",
      "R2: A=INR Lakhs | B=FY25 | C=FY26",
      "R3: A=Revenue | B=3120.4 | C=4823.456",
      "[Sheet Cover]",
      "R1: A=Made-up Looms model",
    ]);
  });

  it("stops at the cap and says so", () => {
    const { text, cut } = modelText(sheets, 60);
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(60);
    expect(text.startsWith("[Sheet P&L]")).toBe(true);
  });

  it("knows an Excel workbook by its extension", () => {
    expect(isModelFile("Plan FY27.xlsx")).toBe(true);
    expect(isModelFile("plan.XLSM")).toBe(true);
    expect(isModelFile("old.xls")).toBe(true);
    expect(isModelFile("deck.pdf")).toBe(false);
  });
});

describe("modelScales", () => {
  it("allows the units the model names", () => {
    expect(modelScales("R2: A=INR Lakhs")).toEqual([1, 0.01]);
    expect(modelScales("Amount in Rs Mn")).toEqual([1, 0.1]);
  });
  it("keeps a model in crore at 1, so a misread rescale is still caught", () => {
    expect(modelScales("All figures in INR Crores")).toEqual([1]);
  });
  it("allows whole rupees when the model names no unit", () => {
    expect(modelScales("R3: A=Revenue | B=482345678")).toEqual([1, 1e-7]);
  });
});

// A deck with enough text to check against, and a model in lakhs.
const deck = `[Page 1]\nMade-up Looms. Revenue FY25 31.2 Cr, FY26 48.0 Cr. ${"Filler text about the business. ".repeat(12)}`;
const model = "[Sheet P&L]\nR2: A=INR Lakhs | B=FY25 | C=FY26 | D=FY27\nR3: A=Revenue | B=3120.4 | C=4823.456 | D=7100\nR4: A=EBITDA | B=(210) | C=388.2 | D=900";
const table = (values: string[][]) => ({
  financials: {
    columns: ["FY25", "FY26", "FY27E"],
    rows: [
      { label: "Revenue", values: values[0] },
      { label: "EBITDA", values: values[1] },
    ],
  },
});

describe("unverifiedAcross", () => {
  it("accepts figures found in the model (in lakhs) even where the deck differs", () => {
    expect(unverifiedAcross(table([["31.2", "48.2", "71.0"], ["(2.1)", "3.9", "9.0"]]), deck, model)).toEqual([]);
  });
  it("flags a figure in neither file", () => {
    expect(unverifiedAcross(table([["31.2", "48.2", "75.0"], ["(2.1)", "3.9", "9.0"]]), deck, model)).toEqual(["FY27E Revenue 75.0"]);
  });
  it("without a model, checks the deck alone", () => {
    expect(unverifiedAcross(table([["31.2", "48.0", null as unknown as string], [null as unknown as string, null as unknown as string, null as unknown as string]]), deck, null)).toEqual([]);
  });
});

describe("tableSource", () => {
  it("says model when every figure is in the model", () => {
    expect(tableSource(table([["31.2", "48.2", "71.0"], ["(2.1)", "3.9", "9.0"]]), deck, model)).toBe("model");
  });
  it("says both when some figures are only in the deck", () => {
    expect(tableSource(table([["31.2", "48.0", "71.0"], ["(2.1)", "3.9", "9.0"]]), deck, model)).toBe("both");
  });
  it("is null without a model, or when nothing came from it", () => {
    expect(tableSource(table([["31.2", "48.0", "71.0"], ["1", "1", "1"]]), deck, null)).toBeNull();
    expect(tableSource(table([["11.1", "22.2", "33.3"], ["4.4", "5.5", "6.6"]]), deck, model)).toBeNull();
  });
});

describe("the summary's source line", () => {
  it("shows under the table, before the note", () => {
    const md = buildMarkdown({
      financials: { columns: ["FY26"], rows: [{ label: "Revenue", values: ["48.2"] }], source: "Figures from the model (looms-model.xlsx).", note: "The model is in ₹ Lakh." },
    });
    expect(md).toContain("Figures from the model (looms-model.xlsx).\n\nThe model is in ₹ Lakh.");
  });
});

describe("readStale with a model", () => {
  const read = { readAt: "2026-12-01", loadedAt: "2026-12-01T10:00:00.000Z", thesisVersion: 2 };
  const now = { lastDeckAt: "2026-11-30T00:00:00.000Z", thesisVersion: 2, today: "2026-12-13" };
  it("is out of date after a newer model", () => expect(readStale(read, { ...now, lastModelAt: "2026-12-05T00:00:00.000Z" })).toBe("NEW_MODEL"));
  it("is current when the model is older than the read", () => expect(readStale(read, { ...now, lastModelAt: "2026-11-01T00:00:00.000Z" })).toBeNull());
  it("a newer deck still wins", () =>
    expect(readStale(read, { ...now, lastDeckAt: "2026-12-06T00:00:00.000Z", lastModelAt: "2026-12-05T00:00:00.000Z" })).toBe("NEW_DECK"));
});
