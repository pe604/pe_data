import { readFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cutText, docxParagraphs, numberParts, readerOf, sheetParts, splitMarked, textParts, tidy } from "@/lib/domain/fileText";

// get_file (SPEC §18.2): a stored file as numbered text parts. The pure cutting rules, then every reader on made-up
// files built here (and the non-confidential sample deck), through a faked StorageDriver.

const store = vi.hoisted(() => ({
  bytes: new Map<string, Buffer>(),
  reads: 0,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { SOFFICE_PATH: "" } }));
vi.mock("@/lib/storage", () => ({
  storage: () => ({
    read: async (key: string) => {
      store.reads++;
      const b = store.bytes.get(key);
      if (!b) throw new Error("missing");
      return b;
    },
  }),
  withTempDir: async () => {
    throw new Error("no temp dir in unit tests");
  },
}));

import { fileText } from "@/lib/ask/fileText";

let n = 0;
async function stored(name: string, data: Buffer) {
  const key = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  store.bytes.set(key, data);
  return fileText({ id: `f${n}`, storageKey: key, originalName: name });
}

async function pptx(slides: string[]): Promise<Buffer> {
  const zip = new JSZip();
  slides.forEach((t, i) => zip.file(`ppt/slides/slide${i + 1}.xml`, `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`));
  return zip.generateAsync({ type: "nodebuffer" });
}

beforeEach(() => {
  store.reads = 0;
});

describe("cutting text into parts", () => {
  it("knows each reader by extension", () => {
    expect(["a.PDF", "b.pptx", "c.xlsm", "d.xlsx", "e.docx", "f.csv", "g.ppt", "h.png", "i.zip"].map(readerOf)).toEqual([
      "pdf",
      "pptx",
      "xlsx",
      "xlsx",
      "docx",
      "text",
      "office",
      "none",
      "none",
    ]);
  });

  it("tidies spaces and blank lines, keeps line breaks", () => {
    expect(tidy("  Revenue \t  ₹50 Cr \r\n\n\n\nEBITDA ")).toBe("Revenue ₹50 Cr\n\nEBITDA");
  });

  it("cuts a long text at line breaks and numbers the pieces", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Line ${i} ${"x".repeat(40)}`).join("\n");
    const pieces = cutText("Page 4", text, 500);
    expect(pieces.length).toBeGreaterThan(3);
    expect(pieces[0]?.label).toBe(`Page 4 (1 of ${pieces.length})`);
    expect(pieces.every((p) => p.text.length <= 500)).toBe(true);
    expect(pieces.map((p) => p.text).join("\n")).toBe(text);
    expect(cutText("Page 1", "short")).toEqual([{ label: "Page 1", text: "short" }]);
  });

  it("numbers parts across pages in order", () => {
    const parts = numberParts(
      [
        { label: "Page 1", text: "a" },
        { label: "Page 2", text: "b".repeat(30) },
        { label: "Page 3", text: "c" },
      ],
      20,
    );
    expect(parts.map((p) => [p.n, p.label])).toEqual([
      [1, "Page 1"],
      [2, "Page 2 (1 of 2)"],
      [3, "Page 2 (2 of 2)"],
      [4, "Page 3"],
    ]);
  });

  it("splits [Slide N] blocks", () => {
    expect(splitMarked("[Slide 1]\nHello\n\n[Slide 3]\nMarket  size\nTAM", "Slide")).toEqual([
      { label: "Slide 1", text: "Hello" },
      { label: "Slide 3", text: "Market size\nTAM" },
    ]);
  });

  it("writes sheet rows with addresses and formulas, in blocks of rows", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      r: i + 1,
      cells: [
        { col: "A", text: `Line ${i + 1}` },
        {
          col: "C",
          text: String(i * 10),
          ...(i === 2 ? { formula: "C1+C2" } : {}),
        },
      ],
    }));
    const blocks = sheetParts([{ name: "P&L", rows }], 200);
    expect(blocks[0]?.label).toMatch(/^Sheet P&L, rows 1–\d+$/);
    expect(blocks[0]?.text.split("\n")[2]).toBe("R3: A=Line 3 | C=20 (=C1+C2)");
    expect(blocks.at(-1)?.label).toMatch(/rows \d+–30$/);
    expect(blocks.every((b) => b.text.length <= 200)).toBe(true);
  });

  it("reads Word paragraphs and plain text", () => {
    expect(
      docxParagraphs('<w:p><w:r><w:t xml:space="preserve">Revenue &amp; margin</w:t></w:r></w:p><w:p><w:r><w:t>FY26</w:t><w:tab/><w:t>50</w:t></w:r></w:p>'),
    ).toBe("Revenue & margin\nFY26 50");
    expect(textParts("a,b\n1,2")).toEqual([{ n: 1, label: "Part 1 of 1", text: "a,b\n1,2" }]);
    expect(textParts("   ")).toEqual([]);
  });
});

describe("reading stored files", () => {
  it("PDF: one part a page, from the text layer", async () => {
    const r = await stored("Sample deck.pdf", readFileSync(path.join(__dirname, "../fixtures/sample-deck.pdf")));
    expect(r).toMatchObject({ reader: "pdf", note: null });
    expect(r.parts).toEqual([
      {
        n: 1,
        label: "Page 1",
        text: "Sample Co pitch deck\nTest fixture. Not a real company.",
      },
    ]);
  });

  it("PPTX: one part a slide", async () => {
    const r = await stored("Made up.pptx", await pptx(["Made Up Co", "Revenue FY26: 12.5 Cr"]));
    expect(r.parts.map((p) => [p.label, p.text])).toEqual([
      ["Slide 1", "Made Up Co"],
      ["Slide 2", "Revenue FY26: 12.5 Cr"],
    ]);
  });

  it("Excel: visible sheets as addressed rows with formulas, hidden sheets left out", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("P&L");
    ws.getCell("A1").value = "Revenue";
    ws.getCell("B1").value = 40;
    ws.getCell("C1").value = 60;
    ws.getCell("D1").value = { formula: "B1+C1", result: 100 };
    wb.addWorksheet("Workings", { state: "hidden" }).getCell("A1").value = "Hidden note";
    const r = await stored("Made up model.xlsx", Buffer.from(await wb.xlsx.writeBuffer()));
    expect(r.reader).toBe("xlsx");
    expect(r.parts).toEqual([
      {
        n: 1,
        label: "Sheet P&L, rows 1–1",
        text: "R1: A=Revenue | B=40 | C=60 | D=100 (=B1+C1)",
      },
    ]);
    expect(JSON.stringify(r)).not.toContain("Hidden note");
  });

  it("Word and CSV", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Term sheet draft</w:t></w:r></w:p></w:body></w:document>");
    expect((await stored("Made up.docx", await zip.generateAsync({ type: "nodebuffer" }))).parts[0]?.text).toBe("Term sheet draft");
    expect((await stored("model.csv", readFileSync(path.join(__dirname, "../fixtures/model.csv")))).parts.length).toBeGreaterThan(0);
  });

  it("images and zips have no text and are never read from storage", async () => {
    const r = await stored("chart.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(r).toMatchObject({ reader: "none", parts: [] });
    expect(r.note).toMatch(/no text/);
    expect(store.reads).toBe(0);
  });

  it("a damaged file gives a note, never a crash; a legacy file without LibreOffice says so", async () => {
    expect((await stored("broken.pdf", Buffer.from("not a pdf"))).note).toMatch(/could not be read/);
    expect((await stored("broken.xlsx", Buffer.from("not a zip"))).note).toMatch(/could not be read/);
    expect((await stored("old.ppt", Buffer.from("x"))).note).toMatch(/LibreOffice/);
  });

  it("paging through a file reads it from storage once", async () => {
    const data = await pptx(["One", "Two"]);
    const key = "00000000-0000-4000-8000-999999999999";
    store.bytes.set(key, data);
    const file = {
      id: "f-cache",
      storageKey: key,
      originalName: "Cached.pptx",
    };
    await fileText(file);
    await fileText(file);
    expect(store.reads).toBe(1);
  });
});
