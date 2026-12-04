import { describe, expect, it } from "vitest";
import { decideScale, misreadSmall, oneScale, rescalable, scaleInText, statedScale } from "@/lib/domain/moneyScale";
import { unitFactor } from "@/lib/domain/figures";

// Money scale decided by code (SPEC §15.17, 2026-12-02). Made-up texts and figures only.
describe("the unit a text states", () => {
  it("reads the usual ways an Indian MIS states its unit", () => {
    expect(scaleInText("Rs in Lakhs")).toBe("Lakh");
    expect(scaleInText("(₹ Cr)")).toBe("Cr");
    expect(scaleInText("INR Crores")).toBe("Cr");
    expect(scaleInText("INR mn")).toBe("Mn");
    expect(scaleInText("Sales Value (In Mn)")).toBe("Mn");
    expect(scaleInText("USD Bn")).toBe("Bn");
    expect(scaleInText("Amount in '000")).toBe("Thousand");
    expect(scaleInText("Amount in Rs")).toBe("Rupees");
    expect(scaleInText("(INR)")).toBe("Rupees");
  });
  it("ignores counts and plain labels", () => {
    expect(scaleInText("Customers (in lakhs)")).toBeNull();
    expect(scaleInText("# lakhs")).toBeNull();
    expect(scaleInText("Production volume (lakh units)")).toBeNull();
    expect(scaleInText("Revenue from operations")).toBeNull();
    expect(scaleInText("Lakhs and crores")).toBeNull(); // two families: no answer
  });
  it("one scale across a table's header, or none when they disagree", () => {
    expect(oneScale(["MIS for March", "Rs in Lakhs", "Particulars"])).toBe("Lakh");
    expect(oneScale(["Rs in Lakhs", "INR Cr"])).toBeNull();
  });
  it("a PDF's stated unit, not its narrative", () => {
    expect(statedScale("Statement of profit and loss\n(₹ in Lakhs)\nRevenue 1,234")).toBe("Lakh");
    expect(statedScale("All amounts in INR million unless stated")).toBe("Mn");
    expect(statedScale("We served 2 lakh customers and opened 3 stores")).toBeNull();
    expect(statedScale("Rs. in Crores ... Rs. in Lakhs")).toBeNull();
  });
});

describe("a money row's scale", () => {
  it("the file's words beat the model's tag", () => {
    expect(decideScale({ rowTexts: ["Cash and bank balance", "INR"], model: "Bn" })).toEqual({ scale: "Rupees", by: "row" });
    expect(decideScale({ rowTexts: ["EBITDA"], tableTexts: ["Rs in Lakhs"], model: "Cr" })).toEqual({ scale: "Lakh", by: "table" });
    expect(decideScale({ rowTexts: ["Revenue"], documentScale: "Cr", model: "Lakh" })).toEqual({ scale: "Cr", by: "document" });
  });
  it("Excel with no words: large figures are rupees, whatever the model said (the Theater case)", () => {
    // A month of a small brand in rupees: cash in the crores, EBITDA a loss in the lakhs.
    const raws = [300_100_000, 297_709_538.4, -6_026_112, -5_356_870, 88_370_000];
    expect(decideScale({ rowTexts: ["Cash and bank balance"], tableTexts: ["MIS"], tableRaws: raws, model: "Bn" })).toEqual({ scale: "Rupees", by: "size" });
    expect(decideScale({ rowTexts: ["EBITDA"], tableTexts: ["MIS"], tableRaws: raws, model: "Lakh" })).toEqual({ scale: "Rupees", by: "size" });
  });
  it("a stated unit is never rescaled, however large the figures (a platform's assets and AUM, 2026-12-03)", () => {
    // ₹ Cr stated over the table: 42,500 and 17,200 stay as read (the old ₹10,000 Cr cap cut them by ten).
    const table = [42_500, 17_200, 12_300, 55_000, 3_100];
    expect(decideScale({ rowTexts: ["Assets in smallcases"], tableTexts: ["(₹ Cr)"], tableRaws: table, rowRaws: [42_500], model: "Cr" })).toEqual({ scale: "Cr", by: "table" });
    expect(decideScale({ rowTexts: ["AUM (Exit)"], tableTexts: ["(₹ Cr)"], tableRaws: table, rowRaws: [17_200], model: "Mn" })).toEqual({ scale: "Cr", by: "table" });
    expect(decideScale({ rowTexts: ["AUM (₹ Cr)"], rowRaws: [17_200, 16_140], model: "Mn" })).toEqual({ scale: "Cr", by: "row" });
    expect(decideScale({ rowTexts: ["AUM"], documentScale: "Cr", tableRaws: table, rowRaws: [17_200], model: "Lakh" })).toEqual({ scale: "Cr", by: "document" });
    // A lakh heading over rupee figures is kept as stated too: the store's unit check raises it as a data issue.
    const rupees = [12_400_000, 9_800_000, 15_100_000, 30_000_000];
    expect(decideScale({ rowTexts: ["Cash and bank balances"], tableTexts: ["(₹ in Lakhs)"], tableRaws: rupees, rowRaws: rupees, model: "Lakh" })).toEqual({ scale: "Lakh", by: "table" });
    expect(decideScale({ rowTexts: ["Revenue"], documentScale: "Rupees", tableRaws: [12.4, 9.8, 15.1], rowRaws: [12.4], model: "Cr" })).toEqual({ scale: "Rupees", by: "document" });
  });
  it("with nothing stated, large figures are rupees, even a row with only two of them", () => {
    expect(decideScale({ rowTexts: ["Cash"], rowRaws: [29_770_953, 18_540_000], model: "Bn" })).toEqual({ scale: "Rupees", by: "size" });
    expect(decideScale({ rowTexts: ["Assets"], rowRaws: [42_500], model: "Cr" })).toEqual({ scale: "Cr", by: "model" });
  });
  it("only a row with no stated unit may take its parts' scale", () => {
    expect(rescalable("model", false)).toBe(true);
    expect(rescalable("size", false)).toBe(true);
    expect(rescalable("model", true)).toBe(false); // a unit stated over one of its columns
    expect(rescalable("row", false)).toBe(false);
    expect(rescalable("table", false)).toBe(false);
    expect(rescalable("document", false)).toBe(false);
  });
  it("a row 10,000x smaller than the rest of the document is a misread, not a figure", () => {
    const doc = [12_345_678, 98_765_432, 23_456_789, 3_456_789, 45_678_901, 7_890_123, 999];
    expect(misreadSmall([999], doc)).toBe(true); // a fragment copied in place of a group total
    expect(misreadSmall([3_456_789], doc)).toBe(false);
    expect(misreadSmall([4_500], doc)).toBe(false); // small, but within 10,000x: a real small line
    expect(misreadSmall([999], [999, 1200])).toBe(false); // too few figures to judge
  });
  it("small figures with no words keep the model's tag", () => {
    expect(decideScale({ rowTexts: ["Revenue"], tableRaws: [12.4, 9.8, 15.1], model: "Cr" })).toEqual({ scale: "Cr", by: "model" });
    expect(decideScale({ rowTexts: ["Revenue"], tableRaws: [1240.5, 980.2, 1510.7], model: "Lakh" })).toEqual({ scale: "Lakh", by: "model" });
  });
});

describe("a unit slip between two sources", () => {
  it("recognises every ratio between money scales", () => {
    expect(unitFactor(31_250_000_000, 31.25)).toBe(1_000_000_000); // rupees read as billions
    expect(unitFactor(116_621.9, 1.166219)).toBe(100_000); // rupees read as lakhs
    expect(unitFactor(2.5, 2_500_000)).toBe(1 / 1_000_000);
    expect(unitFactor(10.2, 10.0)).toBeNull();
  });
});
