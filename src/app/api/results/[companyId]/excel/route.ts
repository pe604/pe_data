import { z } from "zod";
import { requireCompany } from "@/lib/server/access";
import { quarterLabel } from "@/lib/domain/quarters";
import { parseQuarter } from "@/lib/domain/resultCalc";
import { buildResult, resultFormatV2Z, resultFormatZ } from "@/lib/domain/resultFormat";
import { buildSheet } from "@/lib/domain/resultSheet";
import { sheetToBuilt } from "@/lib/domain/resultSheetExcel";
import { db } from "@/lib/db";
import { makerData } from "@/lib/server/resultDefaults";
import { buildResultWorkbook } from "@/lib/results/excel";
import { errorResponse } from "@/lib/server/http";
import { investedCompany, loadResultLines } from "@/lib/server/results";
import { contentDisposition } from "@/lib/server/upload";

export const runtime = "nodejs";

// POST the format shown in the maker and the quarter; returns the result as an .xlsx (SPEC §15.12 phase C; a v2 format
// gives the v2 rows and compare columns, SPEC §15.24). Figures come only from the figures history.
// Saves nothing: "Save as result note" uploads the file through /api/files.
const body = z.object({
  base: z.string().refine((q) => parseQuarter(q) !== null, "Invalid quarter"),
  format: z.union([resultFormatV2Z, resultFormatZ]),
});

export async function POST(req: Request, ctx: { params: Promise<{ companyId: string }> }) {
  try {
    const companyId = z.string().min(1).max(40).parse((await ctx.params).companyId);
    await requireCompany(companyId); // Research logins: their own companies only (SPEC §3.2)
    const { base, format } = body.parse(await req.json().catch(() => null));
    const c = await investedCompany(companyId);
    let built;
    if ("version" in format && format.version === 2) {
      const [d, co] = await Promise.all([makerData(companyId, c.name, base), db.company.findUnique({ where: { id: companyId }, select: { subSector: true } })]);
      const sheet = buildSheet({ format, company: c.name, business: co?.subSector ?? null, lines: d.lines, links: d.links, base, issueKeys: new Set(d.issueKeys), basis: d.basis });
      built = sheetToBuilt(sheet);
    } else built = buildResult(format, await loadResultLines(companyId), base);
    const buf = await buildResultWorkbook(built, quarterLabel(base));
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": contentDisposition("attachment", `${c.name} result ${quarterLabel(base)}.xlsx`),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
