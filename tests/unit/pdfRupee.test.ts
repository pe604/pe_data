import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { extractText, getDocumentProxy } from "unpdf";
import { PDF_FONT_FILES, PDF_FONT_STACK, registerFonts } from "@/lib/funding/letterV3PdfDoc";

// The ₹ sign printed as "¹" in the first v3 note (Prompt 19.1): Plex's Latin set has no U+20B9.
describe("the letter PDF prints ₹", () => {
  it("puts the extended set after Plex at every weight", () => {
    expect(PDF_FONT_STACK).toEqual(["Plex", "PlexExt"]);
    expect(PDF_FONT_FILES.PlexExt).toHaveLength(4);
  });
  it("renders ₹30 Cr as text", async () => {
    const { Font, Document, Page, Text, renderToBuffer } = await import("@react-pdf/renderer");
    registerFonts(Font);
    const doc = h(Document, null, h(Page, { size: "A4", style: { fontFamily: PDF_FONT_STACK } }, h(Text, null, "March: ₹30 Cr")));
    const buf = await renderToBuffer(doc);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: true });
    expect(text).toContain("₹30 Cr");
  }, 30_000);
});

// Prompt 19.1: no page of the first v3 notes had a footer. With the page's lineHeight, react-pdf 4.9 drops a fixed
// footer placed by `bottom`; the letter's footer is placed from the top.
describe("the letter PDF footer", () => {
  it("prints on every page", async () => {
    const { Font, Document, Page, Text, View, renderToBuffer } = await import("@react-pdf/renderer");
    const { PAGE_STYLES } = await import("@/lib/funding/letterV3PdfDoc");
    registerFonts(Font);
    const foot = h(View, { fixed: true, style: PAGE_STYLES.foot }, h(Text, null, "Made-up note"), h(Text, { render: ({ pageNumber }: { pageNumber: number }) => `Confidential | ${pageNumber}` }));
    const doc = h(Document, null, h(Page, { size: "A4", wrap: true, style: PAGE_STYLES.page }, foot, h(Text, null, "Body text. ".repeat(2500))));
    const buf = await renderToBuffer(doc);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false });
    expect(text.length).toBeGreaterThan(1);
    text.forEach((t, i) => expect(t).toContain(`Confidential | ${i + 1}`));
  }, 60_000);
});
