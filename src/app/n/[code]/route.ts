import { AuthError, requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { isShortCode } from "@/lib/domain/news";
import { errorResponse } from "@/lib/server/http";

export const runtime = "nodejs";

/**
 * Short link from a WhatsApp news message (SPEC §15.10): redirects to the article or post. Signed out (a phone opening
 * the link from WhatsApp): to the sign-in page, which comes back here after the code.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!isShortCode(code)) return new Response("Not found.", { status: 404 });
  try {
    await requireRole();
    const item = await db.newsItem.findUnique({ where: { code }, select: { url: true } });
    // Only ever redirect to http(s) (never javascript: or data:), checked again here.
    if (!item || !/^https?:\/\//i.test(item.url)) return new Response("Not found.", { status: 404 });
    return new Response(null, { status: 302, headers: { Location: item.url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (e) {
    if (e instanceof AuthError && e.status === 401) {
      return new Response(null, { status: 302, headers: { Location: `/login?next=${encodeURIComponent(`/n/${code}`)}`, "Cache-Control": "private, no-store" } });
    }
    return errorResponse(e);
  }
}
