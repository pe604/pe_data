import { requireRole } from "@/lib/auth/session";
import { BUILD_ID } from "@/lib/domain/build";
import { errorResponse } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The build the server runs, for an open page to see it is old and ask for a reload (2026-12-22). Signed in only. */
export async function GET() {
  try {
    await requireRole("RESEARCH");
    return Response.json({ build: BUILD_ID }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
