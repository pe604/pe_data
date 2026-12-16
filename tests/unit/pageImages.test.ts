import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// get_page_images (SPEC §18.2): which pages may be asked for, how pdftoppm is called, and what comes back. The PDFs are
// made up here. pdftoppm is a stand-in script, so the suite runs anywhere; one test draws for real where it is installed.

const store = vi.hoisted(() => ({ bytes: new Map<string, Buffer>(), reads: 0 }));
const deck = vi.hoisted(() => ({ convert: vi.fn(async (): Promise<Buffer | null> => null) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/action", () => ({ UserError: class UserError extends Error {} }));
vi.mock("@/lib/ai/deck", () => ({ officeConvert: deck.convert }));
vi.mock("@/lib/storage", async () => ({
  storage: () => ({
    read: async (key: string) => {
      store.reads++;
      return store.bytes.get(key);
    },
  }),
  withTempDir: (await import("@/lib/storage/tmp")).withTempDir,
}));

import { pageImages } from "@/lib/ask/pageImages";

/** A PDF of blank pages with the given sizes in points. */
function pdf(sizes: [number, number][]): Buffer {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Count ${sizes.length}/Kids[${sizes.map((_, i) => `${i + 3} 0 R`).join(" ")}]>>`,
    ...sizes.map(([w, h]) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]>>`),
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${out}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
}

let n = 0;
const stored = (name: string, data: Buffer) => {
  const key = `key-${++n}`;
  store.bytes.set(key, data);
  return { id: `f${n}`, storageKey: key, originalName: name };
};

const realPath = process.env.PATH ?? "";
const hasPdftoppm = !spawnSync("pdftoppm", ["-v"]).error;
const work = mkdtempSync(path.join(tmpdir(), "page-images-test-"));
const log = path.join(work, "calls.txt");
const standIn = path.join(work, "bin");
const empty = path.join(work, "empty");
mkdirSync(standIn);
mkdirSync(empty);
// Writes "<page> <output root>" as the JPEG (the last argument is the output root) and keeps the arguments.
writeFileSync(path.join(standIn, "pdftoppm"), `#!/bin/sh\necho "$@" >> "${log}"\nfor a; do last="$a"; done\nprintf 'jpeg of %s' "\${last##*/}" > "$last.jpg"\n`);
chmodSync(path.join(standIn, "pdftoppm"), 0o755);

beforeEach(() => {
  process.env.PATH = `${standIn}${path.delimiter}${realPath}`;
  writeFileSync(log, "");
  store.reads = 0;
  deck.convert.mockReset().mockResolvedValue(null);
});
afterAll(() => {
  process.env.PATH = realPath;
  rmSync(work, { recursive: true, force: true });
});
const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean);

describe("pageImages", () => {
  it("draws only the asked pages, once each and in order, and leaves nothing behind", async () => {
    const r = await pageImages(stored("deck.pdf", pdf([[720, 405], [720, 405], [720, 405]])), [3, 1, 3]);
    expect(r.totalPages).toBe(3);
    expect(r.images.map((i) => [i.page, i.data.toString()])).toEqual([[1, "jpeg of page-1"], [3, "jpeg of page-3"]]);
    expect(calls()).toHaveLength(2);
    expect(calls()[0]).toMatch(/^-jpeg -jpegopt quality=80 -cropbox -r 100 -f 1 -l 1 -singlefile /);
    const dir = path.dirname(calls()[0]?.split(" ").at(-1) ?? "");
    expect(readdirSync(path.dirname(dir))).not.toContain(path.basename(dir));
  });

  it("uses the dpi given, but keeps a huge slide to 2,000 pixels", async () => {
    await pageImages(stored("deck.pdf", pdf([[720, 405], [1920, 1080]])), [1, 2], 150);
    expect(calls()[0]).toContain("-r 150");
    expect(calls()[1]).toContain("-scale-to 2000");
  });

  it("says so when a page does not exist, before drawing anything", async () => {
    await expect(pageImages(stored("deck.pdf", pdf([[720, 405], [720, 405]])), [1, 3])).rejects.toThrow("This file has 2 pages; there is no page 3.");
    expect(calls()).toEqual([]);
  });

  it("refuses other kinds of file without reading them, and explains a damaged PDF", async () => {
    await expect(pageImages(stored("model.xlsx", Buffer.from("x")), [1])).rejects.toThrow(/Only PDF, PowerPoint and Word/);
    expect(store.reads).toBe(0);
    await expect(pageImages(stored("deck.pdf", Buffer.from("not a pdf")), [1])).rejects.toThrow(/damaged or password-protected/);
  });

  it("converts an Office file once, then reads it from memory; a failed conversion is an error", async () => {
    deck.convert.mockResolvedValue(pdf([[720, 405], [720, 405]]));
    const f = stored("deck.pptx", Buffer.from("pptx"));
    await pageImages(f, [1]);
    expect((await pageImages(f, [2])).images[0]?.page).toBe(2);
    expect(deck.convert).toHaveBeenCalledTimes(1);
    expect(store.reads).toBe(1);
    deck.convert.mockResolvedValue(null);
    await expect(pageImages(stored("old.ppt", Buffer.from("ppt")), [1])).rejects.toThrow(/could not be turned into pages/);
  });

  it("says the renderer is missing when pdftoppm is not installed", async () => {
    process.env.PATH = empty;
    await expect(pageImages(stored("deck.pdf", pdf([[720, 405]])), [1])).rejects.toThrow(/pdftoppm \(poppler-utils\) is not installed/);
  });

  it.skipIf(!hasPdftoppm)("draws a real JPEG with poppler", async () => {
    process.env.PATH = realPath;
    const r = await pageImages(stored("deck.pdf", pdf([[720, 405]])), [1]);
    expect(r.images[0]?.data.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });
});
