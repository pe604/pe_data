import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { ASK_MAX_CHARS, ASK_MESSAGES } from "@/lib/domain/ask";
import { askQuestion, type AskEvent } from "@/lib/ask/answer";
import { askDeps } from "@/lib/ask/store";
import { UserError } from "@/lib/server/action";
import { errorResponse, sameOrigin } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({
  question: z.string().trim().min(1).max(ASK_MAX_CHARS),
  threadId: z.string().trim().min(1).max(40).nullable().optional(),
});

/**
 * Ask (SPEC §18.5): one question, answered as server-sent events: `tool` lines while tools run, `text` pieces of the
 * answer, then `done` (the checked answer, what it looked at, the cost) or `error` (one of the fixed messages). Never
 * logs the question or the answer.
 */
export async function POST(req: Request) {
  try {
    const me = await requireRole();
    if (!sameOrigin(req)) return Response.json({ error: "Ask only works from the dashboard itself." }, { status: 403 });
    const len = Number(req.headers.get("content-length"));
    if (Number.isFinite(len) && len > 64 * 1024) return Response.json({ error: ASK_MESSAGES.tooLong }, { status: 413 });
    const raw: unknown = await req.json().catch(() => null);
    const q = (raw as { question?: unknown } | null)?.question;
    if (typeof q === "string" && q.trim().length > ASK_MAX_CHARS) return Response.json({ error: ASK_MESSAGES.tooLong }, { status: 400 });
    const input = body.parse(raw);
    const deps = askDeps();
    // A thread that isn't this person's is refused before anything streams.
    if (input.threadId) await deps.history(me.id, input.threadId);

    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true;
        const send = (e: AskEvent) => {
          if (!open) return;
          try {
            controller.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
          } catch {
            open = false; // the browser went away; the answer still finishes and is logged
          }
        };
        try {
          await askQuestion({ question: input.question, threadId: input.threadId ?? null, userId: me.id }, deps, send);
        } catch (e) {
          if (e instanceof UserError) send({ type: "error", message: e.message });
          else {
            console.error("[ask] route failed", (e as { code?: string })?.code ?? (e as Error)?.name);
            send({ type: "error", message: ASK_MESSAGES.failed });
          }
        } finally {
          if (open) controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
