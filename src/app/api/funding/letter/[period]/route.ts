import { z } from "zod";
import { requireFundingViewer } from "@/lib/auth/session";
import { letterFileName, renderLetter } from "@/lib/funding/letter";
import { loadLetter } from "@/lib/funding/letterData";
import { loadV3 } from "@/lib/funding/letterV3";
import { letterV3FileName, renderLetterV3 } from "@/lib/funding/letterV3Pdf";
import { errorResponse } from "@/lib/server/http";
import { contentDisposition } from "@/lib/server/upload";

export const runtime = "nodejs";

// The funding letter for a month ("2026-10") or week ("2026-W44") as a PDF (SPEC §15.16).
export async function GET(_req: Request, { params }: { params: Promise<{ period: string }> }) {
  try {
    const { shareable } = await requireFundingViewer();
    const period = z.string().regex(/^\d{4}-(\d{2}|W\d{2})$/).parse((await params).period);
    // Notes written from v3 on (SPEC §15.16.3) carry their own page; older notes render as before.
    const v3 = await loadV3(period, shareable);
    if (v3) {
      const pdf = await renderLetterV3(v3);
      return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("inline", letterV3FileName(v3)), "Cache-Control": "private, no-store" } });
    }
    const letter = await loadLetter(period, { shareable });
    if (!letter) return Response.json({ error: "No letter has been written for that period yet." }, { status: 404 });
    const pdf = await renderLetter(letter);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition("inline", letterFileName(letter)),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
