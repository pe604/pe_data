import { NextResponse, type NextRequest } from "next/server";
import { parseInbound } from "@/lib/domain/waCloud";
import { fundingOnly, waCloudConfigured } from "@/lib/env";
import { kickWaCloud, storeInbound } from "@/lib/wacloud/flow";
import { handshake, signedByMeta } from "@/lib/wacloud/verify";

// WhatsApp Cloud API webhook (SPEC §15.25). This is the one route without requireRole(): Meta calls it, not a
// signed-in person. It is authenticated instead by the X-Hub-Signature-256 HMAC of the raw body with WA_APP_SECRET
// (constant-time compare), and the GET handshake by WA_VERIFY_TOKEN. The payload is checked with zod (parseInbound).
// It only stores each message once and answers 200 at once; the worker does the rest. Nothing from the body is logged.

export const dynamic = "force-dynamic";
const MAX_BYTES = 256 * 1024;

export function GET(req: NextRequest) {
  if (!waCloudConfigured || fundingOnly) return new NextResponse(null, { status: 404 });
  const challenge = handshake(req.nextUrl.searchParams);
  return challenge ? new NextResponse(challenge, { status: 200, headers: { "content-type": "text/plain" } }) : new NextResponse(null, { status: 403 });
}

export async function POST(req: NextRequest) {
  if (!waCloudConfigured || fundingOnly) return new NextResponse(null, { status: 404 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) return new NextResponse(null, { status: 413 });
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > MAX_BYTES) return new NextResponse(null, { status: 413 });
  if (!signedByMeta(raw, req.headers.get("x-hub-signature-256"))) return new NextResponse(null, { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  try {
    if (await storeInbound(parseInbound(body))) kickWaCloud();
  } catch (e) {
    // A 500 makes Meta retry later; stored messages are deduplicated by their WhatsApp id.
    console.error("[wa-cloud] webhook store failed", (e as { code?: string })?.code ?? (e as Error)?.name);
    return new NextResponse(null, { status: 500 });
  }
  return new NextResponse(null, { status: 200 });
}
