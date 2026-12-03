import { db } from "@/lib/db";
import { perfOn } from "@/lib/server/perf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe for the host and Docker healthcheck. Public, reveals nothing but up/down. With PERF_LOG set
 * (performance audit), a Server-Timing header gives the app-to-database round trip: five SELECT 1 in a row, in ms.
 */
export async function GET() {
  try {
    const t0 = performance.now();
    await db.$queryRaw`SELECT 1`;
    const first = performance.now() - t0;
    let timing: string | null = null;
    if (perfOn) {
      const rtts: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        await db.$queryRaw`SELECT 1`;
        rtts.push(performance.now() - t);
      }
      const med = [...rtts].sort((a, b) => a - b)[2] ?? 0;
      timing = `db-first;dur=${first.toFixed(1)}, db-rtt;dur=${med.toFixed(1)};desc="median of 5", uptime;desc="${Math.round(process.uptime())}s"`;
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", ...(timing ? { "Server-Timing": timing } : {}) } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
