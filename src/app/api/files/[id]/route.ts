import { requireRole } from "@/lib/auth/session";
import { canSee } from "@/lib/server/access";
import { db } from "@/lib/db";
import { errorResponse } from "@/lib/server/http";
import { traced } from "@/lib/server/perf";
import { contentDisposition, INLINE_MIME } from "@/lib/server/upload";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

/** View (inline, PDFs and images only) or download a stored file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Performance audit: timed when PERF_LOG is set, with a Server-Timing header (the file itself streams after).
    const { result: [me, f], perf } = await traced(
      "route:GET /api/files/[id]",
      async () => {
        const me = await requireRole("RESEARCH");
        const { id } = await params;
        return [me, await db.file.findUniqueOrThrow({ where: { id: id.slice(0, 40) } })] as const;
      },
      () => undefined,
    );
    // A deck staged in someone's Add company flow is theirs until the company is saved.
    if (!f.companyId && f.uploadedById !== me.id) return Response.json({ error: "Not found." }, { status: 404 });
    // A Research login opens files of its own companies only (SPEC §3.2).
    if (f.companyId && !(await canSee(me, f.companyId))) return Response.json({ error: "Not found." }, { status: 404 });
    const download = new URL(req.url).searchParams.get("download") === "1";
    const inline = !download && INLINE_MIME.has(f.mime);
    return new Response(storage().stream(f.storageKey), {
      headers: {
        "Content-Type": inline ? f.mime : "application/octet-stream",
        "Content-Length": String(f.sizeBytes),
        "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", f.originalName),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        ...(perf ? { "Server-Timing": perf.header } : {}),
        // Browsers' built-in PDF viewers break under a sandbox CSP, so only images get one.
        ...(f.mime.startsWith("image/") ? { "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" } : {}),
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
