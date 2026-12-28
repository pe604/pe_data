import "server-only";

// The v3 letter's PDF, its file name and its WhatsApp caption (SPEC §15.16.3), for the app.
import type { LetterV3 } from "@/lib/domain/fundingV3View";
import { cachedLogos } from "./logos";
import { letterDomains, renderLetterV3 as draw } from "./letterV3PdfDoc";

export { letterV3Caption, letterV3FileName } from "./letterV3PdfDoc";
/** The PDF with logos from the cache. */
export const renderLetterV3 = async (d: LetterV3) => draw(d, await cachedLogos(letterDomains(d)));
