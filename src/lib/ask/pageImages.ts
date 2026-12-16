import "server-only";
import { execFile } from "node:child_process";
import { officeConvert } from "@/lib/ai/deck";
import { UserError } from "@/lib/server/action";
import { storage, withTempDir } from "@/lib/storage";

// A deck's pages as JPEG images for get_page_images (SPEC §18.2): charts, scans and slides saved as pictures have no
// text for get_file to give. The file is read through StorageDriver and decrypted in memory, an Office file becomes a
// PDF through LibreOffice, and poppler's pdftoppm draws only the pages asked for, in a temp folder that is always
// deleted. Never stored, never logged.

export const MAX_PAGES_PER_CALL = 4;
export const DEFAULT_DPI = 100;
export const MAX_DPI = 150;
/** The longest side of an image: slides can be huge on paper, and Claude reads nothing more above this. */
const MAX_SIDE_PX = 2000;
const RENDER_MS = 30_000;

/** The last PDFs drawn from, so going through a deck four pages at a time doesn't decrypt or convert it every time. */
const CACHE_SIZE = 2;
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; pdf: Buffer }>();

export interface PageImages {
  totalPages: number;
  images: { page: number; data: Buffer }[];
}

async function pdfOf(file: { id: string; storageKey: string; originalName: string }): Promise<Buffer> {
  const ext = /\.([a-z0-9]+)$/i.exec(file.originalName)?.[1]?.toLowerCase() ?? "";
  if (!["pdf", "pptx", "ppt", "docx", "doc"].includes(ext)) throw new UserError("Only PDF, PowerPoint and Word files have pages to show. Use get_file for this one.");
  const key = `${file.id}:${file.storageKey}`;
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
  const hit = cache.get(key);
  if (hit) return hit.pdf;
  const data = await storage().read(file.storageKey);
  const pdf = ext === "pdf" ? data : await officeConvert(data, ext, "pdf", 120_000);
  if (!pdf) throw new UserError("This file could not be turned into pages: LibreOffice is missing on this server, or the file is damaged.");
  cache.set(key, { at: now, pdf });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return pdf;
}

/** The page count, and the longest side in points of each page asked for. */
async function measure(pdf: Buffer, pages: readonly number[]): Promise<{ total: number; longest: Map<number, number> }> {
  const { getDocumentProxy } = await import("unpdf");
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(pdf));
  } catch {
    throw new UserError("This file could not be read: it may be damaged or password-protected.");
  }
  try {
    const total = doc.numPages;
    const outside = pages.filter((p) => p > total);
    if (outside.length) throw new UserError(`This file has ${total} ${total === 1 ? "page" : "pages"}; there is no page ${outside.join(", ")}.`);
    const longest = new Map<number, number>();
    for (const p of pages) {
      const v = (await doc.getPage(p)).getViewport({ scale: 1 });
      longest.set(p, Math.max(v.width, v.height));
    }
    return { total, longest };
  } finally {
    await doc.loadingTask.destroy();
  }
}

function pdftoppm(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("pdftoppm", args, { timeout: RENDER_MS, windowsHide: true }, (err) => {
      if (!err) return resolve();
      // The error carries paths and the tool's own output: neither goes further.
      reject(new UserError(err.code === "ENOENT" ? "This server cannot draw pages: pdftoppm (poppler-utils) is not installed." : "A page could not be drawn. Try it on its own, or with a lower dpi."));
    });
  });
}

/** The asked pages of a stored file as JPEGs, in page order, each page once. Throws UserError with a reason to show. */
export async function pageImages(file: { id: string; storageKey: string; originalName: string }, asked: readonly number[], dpi = DEFAULT_DPI): Promise<PageImages> {
  const pages = [...new Set(asked)].sort((a, b) => a - b);
  const pdf = await pdfOf(file);
  const { total, longest } = await measure(pdf, pages);
  const images = await withTempDir(async (dir, write, readOut) => {
    const input = await write("file.pdf", pdf);
    const out: PageImages["images"] = [];
    for (const page of pages) {
      const tooBig = ((longest.get(page) ?? 0) * dpi) / 72 > MAX_SIDE_PX;
      const size = tooBig ? ["-scale-to", String(MAX_SIDE_PX)] : ["-r", String(dpi)];
      await pdftoppm(["-jpeg", "-jpegopt", "quality=80", "-cropbox", ...size, "-f", String(page), "-l", String(page), "-singlefile", input, `${dir}/page-${page}`]);
      out.push({ page, data: await readOut(`page-${page}.jpg`) });
    }
    return out;
  });
  return { totalPages: total, images };
}
