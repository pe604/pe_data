// A stored file as text for the connector's get_file (SPEC §18.2, §18.3). Pure and client-safe: what kind of file it
// is, and how its text is cut into numbered parts (pages, slides, sheet blocks) that page under the 40 KB cap.
// Unit-tested in tests/unit/fileText.test.ts.

/** How get_file reads a file, by its extension (the MIME was sniffed on upload, the name decides the reader). */
export type FileReader = "pdf" | "pptx" | "xlsx" | "docx" | "text" | "office" | "none";

/** One numbered piece of a file's text: a page, a slide, a block of sheet rows or a part of a document. */
export interface FilePart {
  /** 1-based, the number to pass as `from` */
  n: number;
  /** "Page 3", "Slide 12", "Sheet P&L, rows 1–180", "Part 2" */
  label: string;
  text: string;
}

/** The unit a file's parts are counted in, shown with the result. */
export const UNIT_OF: Record<Exclude<FileReader, "none">, string> = {
  pdf: "page",
  pptx: "slide",
  xlsx: "sheet block",
  docx: "part",
  text: "part",
  office: "page",
};

/** One part's text is at most this many characters; a longer page or sheet is cut into several parts. */
export const MAX_PART_CHARS = 12_000;

export function readerOf(name: string): FileReader {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "pptx") return "pptx";
  if (ext === "xlsx" || ext === "xlsm") return "xlsx";
  if (ext === "docx") return "docx";
  if (ext === "csv" || ext === "txt" || ext === "md") return "text";
  // Legacy Office files: LibreOffice turns them into PDF (or .xlsx for .xls) where it is installed.
  if (ext === "ppt" || ext === "doc" || ext === "xls") return "office";
  return "none"; // images, zip
}

/** Squeezes runs of spaces and blank lines, keeps line breaks. */
export const tidy = (s: string): string =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * Cuts one labelled text into pieces of at most `max` characters, at line breaks where it can. One piece keeps the
 * label; several get "(1 of 3)" after it.
 */
export function cutText(label: string, text: string, max = MAX_PART_CHARS): { label: string; text: string }[] {
  if (text.length <= max) return [{ label, text }];
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const at = rest.lastIndexOf("\n", max);
    const cut = at > max / 2 ? at : max;
    pieces.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.trim()) pieces.push(rest);
  return pieces.map((t, i) => ({
    label: `${label} (${i + 1} of ${pieces.length})`,
    text: t,
  }));
}

/** Labelled texts → numbered parts, long ones cut, in order. */
export function numberParts(list: readonly { label: string; text: string }[], max = MAX_PART_CHARS): FilePart[] {
  return list.flatMap((p) => cutText(p.label, p.text, max)).map((p, i) => ({ n: i + 1, ...p }));
}

/** "[Slide 3]\n..." blocks (deck.ts's pptxText) → one labelled text per slide. */
export function splitMarked(text: string, word: string): { label: string; text: string }[] {
  const re = new RegExp(`^\\[${word} (\\d+)\\]\\n?`, "gm");
  const marks = [...text.matchAll(re)];
  return marks.map((m, i) => ({
    label: `${word} ${m[1]}`,
    text: tidy(text.slice((m.index ?? 0) + m[0].length, marks[i + 1]?.index ?? text.length)),
  }));
}

/** Plain text (CSV, TXT, a Word document's paragraphs) → parts of about `max` characters, cut at line breaks. */
export function textParts(text: string, max = MAX_PART_CHARS): FilePart[] {
  const t = tidy(text);
  if (!t) return [];
  return cutText("Part", t, max).map((p, i, all) => ({
    n: i + 1,
    label: all.length > 1 ? `Part ${i + 1} of ${all.length}` : "Part 1 of 1",
    text: p.text,
  }));
}

/** A sheet's rows as lines, "R12: A=Revenue | C=123.5 (=C10+C11)", cut into blocks of rows within `max` characters. */
export function sheetParts(
  sheets: readonly {
    name: string;
    rows: readonly {
      r: number;
      cells: readonly { col: string; text: string; formula?: string }[];
    }[];
  }[],
  max = MAX_PART_CHARS,
): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = [];
  for (const s of sheets) {
    let lines: string[] = [];
    let size = 0;
    let first = 0;
    let last = 0;
    const flush = () => {
      if (lines.length)
        out.push({
          label: `Sheet ${s.name}, rows ${first}–${last}`,
          text: lines.join("\n"),
        });
      lines = [];
      size = 0;
    };
    for (const row of s.rows) {
      const line = `R${row.r}: ` + row.cells.map((c) => `${c.col}=${c.text.slice(0, 200)}${c.formula ? ` (=${c.formula.slice(0, 120)})` : ""}`).join(" | ");
      const clipped = line.length > max ? `${line.slice(0, max - 1)}…` : line;
      if (lines.length && size + clipped.length + 1 > max) flush();
      if (!lines.length) first = row.r;
      lines.push(clipped);
      size += clipped.length + 1;
      last = row.r;
    }
    flush();
  }
  return out;
}

/** Word document XML → its paragraphs as lines (a table comes out one cell per line). */
export function docxParagraphs(xml: string): string {
  const decode = (s: string) =>
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  return xml
    .split(/<\/w:p>/)
    .map((p) => [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>/g)].map((m) => (m[1] !== undefined ? decode(m[1]) : " ")).join(""))
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n");
}
