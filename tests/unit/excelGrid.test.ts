import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { cellNumber, colLetter, colNumber, gridText, readWorkbook } from "@/lib/mis/excelGrid";

async function sample(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("P&L");
  ws.getCell("A1").value = "Particulars";
  ws.getCell("B1").value = new Date(Date.UTC(2026, 6, 1));
  ws.getCell("C1").value = "%";
  ws.getCell("A2").value = "Revenue";
  ws.getCell("B2").value = 123456789.4567;
  ws.getCell("C2").value = 1;
  ws.getCell("C2").numFmt = "0.0%";
  ws.getCell("A3").value = "EBITDA";
  ws.getCell("B3").value = { formula: "B2*0.012", result: 1481481.47 };
  ws.getCell("C3").value = 0.012;
  ws.getCell("C3").numFmt = "0.0%";
  const hidden = wb.addWorksheet("Workings");
  hidden.state = "hidden";
  hidden.getCell("A1").value = "secret";
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("Excel grid (SPEC §15.11)", () => {
  it("skips a date cell holding an impossible date instead of failing the whole read", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("P&L");
    ws.getCell("A1").value = "Revenue";
    ws.getCell("B1").value = 1e12;
    ws.getCell("B1").numFmt = "dd-mm-yy";
    ws.getCell("C1").value = 120;
    const text = gridText(await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer())));
    expect(text).toContain("Revenue");
    expect(text).toContain("120");
  });

  it("letters columns", () => {
    expect([1, 26, 27, 52, 53].map(colLetter)).toEqual(["A", "Z", "AA", "AZ", "BA"]);
  });

  it("reads visible sheets, formula results and percentages at full precision", async () => {
    const sheets = await readWorkbook(await sample());
    expect(sheets.map((s) => s.name)).toEqual(["P&L"]);
    expect(cellNumber(sheets, "P&L", 2, "B")).toBe(123456789.4567);
    expect(cellNumber(sheets, "P&L", 3, "B")).toBe(1481481.47);
    expect(cellNumber(sheets, "P&L", 3, "C")).toBeCloseTo(1.2, 9);
    expect(cellNumber(sheets, "P&L", 2, "A")).toBeNull();
    expect(cellNumber(sheets, "Nope", 2, "B")).toBeNull();
    const text = gridText(sheets);
    expect(text).toContain("[Sheet: P&L]");
    expect(text).toContain("R1: A=Particulars | B=2026-07-01 | C=%");
    expect(text).toContain("R3: A=EBITDA | B=1481481.47 | C=1.2%");
    expect(text).not.toContain("secret");
  });
});

describe("long sheets (2026-12-09)", () => {
  it("reads rows past 400", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Channels");
    for (let r = 1; r <= 1200; r++) ws.getCell(`A${r}`).value = r;
    const sheets = await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(cellNumber(sheets, "Channels", 1200, "A")).toBe(1200);
  });
  it("shares the model's text between sheets, so a long sheet first doesn't push a later one out", () => {
    const long = new Map(Array.from({ length: 2000 }, (_, i) => [i + 1, new Map([["A", { text: `row ${i + 1} filler`, num: null, pct: false }]])] as const));
    const pl = new Map([[1, new Map([["A", { text: "Revenue", num: null, pct: false }], ["B", { text: "42", num: 42, pct: false }]])]]);
    const text = gridText([{ name: "Long", rows: long }, { name: "P&L", rows: pl }], 5_000);
    expect(text).toContain("R1: A=Revenue | B=42");
    expect(text).toContain("[…truncated]");
    expect(text.length).toBeLessThanOrEqual(5_000 + 200);
  });
});

describe("columns past the model's view (2026-12-09)", () => {
  it("keeps every column in the grid but shows the model only the first ones", () => {
    const rows = new Map([[1, new Map([["A", { text: "Revenue", num: null, pct: false }], ["BH", { text: "5", num: 5, pct: false }], ["CS", { text: "7", num: 7, pct: false }]])]]);
    const text = gridText([{ name: "S", rows }]);
    expect(text).toContain("BH=5");
    expect(text).not.toContain("CS=7");
    expect(colNumber("CS")).toBe(97);
    expect(gridText([{ name: "S", rows }], 220_000, 120)).toContain("CS=7");
  });
});