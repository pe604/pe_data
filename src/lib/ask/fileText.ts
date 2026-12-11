import "server-only";
import JSZip from "jszip";
import { officeConvert, pdfPages, pptxText } from "@/lib/ai/deck";
import { docxParagraphs, numberParts, readerOf, sheetParts, splitMarked, textParts, tidy, type FilePart, type FileReader } from "@/lib/domain/fileText";
import { readWorkbook } from "@/lib/mis/excelGrid";
import { storage } from "@/lib/storage";

// A stored file's text for get_file (SPEC §18.2): read through StorageDriver, decrypted in memory, turned into numbered
// parts. The bytes never leave; only the text does. Never logs the text.

export interface FileText {
  reader: FileReader;
  parts: FilePart[];
  /** Why there is no text, or what was left out */
  note: string | null;
}

/** The parts of the last few files read, so paging through a deck doesn't decrypt and parse it again for every page. */
const CACHE_SIZE = 6;
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: FileText }>();

function remember(key: string, value: FileText) {
  cache.delete(key);
  cache.set(key, { at: Date.now(), value });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
}

const NOTES = {
  none: "This kind of file has no text to read (an image or a zip). Open it in the dashboard.",
  scanned: "This PDF has no text layer (it is probably scanned). Open it in the dashboard.",
  damaged: "This file could not be read: it may be damaged or password-protected.",
  noOffice: "This is an old Office format that needs LibreOffice, which this server does not have. Ask for it as PDF, PPTX, DOCX or XLSX.",
  empty: "This file has no text.",
} as const;

async function fromPdf(data: Buffer, reader: FileReader): Promise<FileText> {
  const pages = await pdfPages(data);
  if (!pages) return { reader, parts: [], note: NOTES.damaged };
  const list = pages.map((t, i) => ({ label: `Page ${i + 1}`, text: tidy(t) }));
  if (!list.some((p) => p.text)) return { reader, parts: [], note: NOTES.scanned };
  return { reader, parts: numberParts(list), note: null };
}

async function fromXlsx(data: Buffer): Promise<FileText> {
  const sheets = await readWorkbook(data);
  const list = sheetParts(
    sheets.map((s) => ({
      name: s.name,
      rows: [...s.rows].map(([r, cells]) => ({
        r,
        cells: [...cells].map(([col, g]) => ({
          col,
          text: g.text,
          ...(g.formula ? { formula: g.formula } : {}),
        })),
      })),
    })),
  );
  return {
    reader: "xlsx",
    parts: numberParts(list),
    note: list.length ? "Visible sheets only, as R<row>: <column>=<value> (=<formula>)." : NOTES.empty,
  };
}

async function read(name: string, data: Buffer): Promise<FileText> {
  const reader = readerOf(name);
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  switch (reader) {
    case "pdf":
      return fromPdf(data, reader);
    case "pptx": {
      // Slide text from the file itself: quick, and the same text the summary falls back to.
      const list = splitMarked(await pptxText(data), "Slide");
      return list.length ? { reader, parts: numberParts(list), note: null } : { reader, parts: [], note: NOTES.empty };
    }
    case "xlsx":
      return fromXlsx(data);
    case "docx": {
      const zip = await JSZip.loadAsync(data);
      const doc = zip.file("word/document.xml");
      if (!doc) return { reader, parts: [], note: NOTES.damaged };
      const parts = textParts(docxParagraphs(await doc.async("string")));
      return { reader, parts, note: parts.length ? null : NOTES.empty };
    }
    case "text": {
      const parts = textParts(data.toString("utf8"));
      return { reader, parts, note: parts.length ? null : NOTES.empty };
    }
    case "office": {
      if (ext === "xls") {
        const xlsx = await officeConvert(data, ext, "xlsx", 60_000);
        return xlsx ? fromXlsx(xlsx) : { reader, parts: [], note: NOTES.noOffice };
      }
      const pdf = await officeConvert(data, ext, "pdf", 60_000);
      return pdf ? fromPdf(pdf, reader) : { reader, parts: [], note: NOTES.noOffice };
    }
    default:
      return { reader, parts: [], note: NOTES.none };
  }
}

/** One stored file as numbered text parts. A file that cannot be parsed gives a note, never a crash. */
export async function fileText(file: { id: string; storageKey: string; originalName: string }): Promise<FileText> {
  const key = `${file.id}:${file.storageKey}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (readerOf(file.originalName) === "none") return { reader: "none", parts: [], note: NOTES.none };
  const data = await storage().read(file.storageKey);
  let value: FileText;
  try {
    value = await read(file.originalName, data);
  } catch {
    value = {
      reader: readerOf(file.originalName),
      parts: [],
      note: NOTES.damaged,
    };
  }
  remember(key, value);
  return value;
}
