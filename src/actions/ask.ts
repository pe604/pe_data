"use server";

// Ask's threads (SPEC §18.5): the signed-in person's own threads only. Asking goes through POST /api/ask (a stream).
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { asLookedAt, THREADS_SHOWN, type AskThreadItem, type AskTurnItem } from "@/lib/domain/ask";
import { runRead, UserError } from "@/lib/server/action";

const id = z.string().min(1).max(40);

/** The person's last 20 threads, newest first. */
export async function listAskThreads() {
  return runRead<AskThreadItem[]>(async () => {
    const me = await requireRole();
    const rows = await db.askThread.findMany({
      where: { userId: me.id, logs: { some: { ok: true } } },
      orderBy: { updatedAt: "desc" },
      take: THREADS_SHOWN,
      select: { id: true, title: true, updatedAt: true },
    });
    return rows.map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt.toISOString() }));
  });
}

/** One of the person's threads: its answered questions, oldest first. */
export async function getAskThread(threadId: string) {
  return runRead<{ thread: AskThreadItem; turns: AskTurnItem[] }>(async () => {
    const me = await requireRole();
    const t = await db.askThread.findFirst({ where: { id: id.parse(threadId), userId: me.id }, select: { id: true, title: true, updatedAt: true } });
    if (!t) throw new UserError("That chat no longer exists.");
    const logs = await db.askLog.findMany({
      where: { threadId: t.id, userId: me.id, ok: true },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { id: true, question: true, answer: true, lookedAt: true, createdAt: true },
    });
    return {
      thread: { id: t.id, title: t.title, updatedAt: t.updatedAt.toISOString() },
      turns: logs.map((l) => ({ id: l.id, question: l.question, answer: l.answer, lookedAt: asLookedAt(l.lookedAt), createdAt: l.createdAt.toISOString() })),
    };
  });
}
