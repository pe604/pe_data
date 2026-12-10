import "server-only";
import { db } from "@/lib/db";
import { ASK_HISTORY_TURNS, capMonth, monthStart, threadTitle } from "@/lib/domain/ask";
import { aiConfigured, askModel, askMonthlyCapUsd } from "@/lib/env";
import { aiProvider } from "@/lib/ai/provider";
import type { Prisma } from "@/generated/prisma/client";
import { UserError } from "@/lib/server/action";
import type { AskDeps, AskLogEntry, Turn } from "./answer";

// Ask's stores (SPEC §18.5, §18.7): AskLog and AskThread are private to their person; no tool reads them.

/** The month's Ask costs (Asia/Kolkata calendar month), from AskLog: the in-memory aiUsage total is not used. */
export async function monthCostUsd(now: Date = new Date()): Promise<number> {
  const r = await db.askLog.aggregate({ where: { createdAt: { gte: monthStart(capMonth(now)) } }, _sum: { costUsd: true } });
  return Number(r._sum.costUsd ?? 0);
}

export async function recentCount(userId: string): Promise<number> {
  return db.askLog.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 60_000) } } });
}

/** The thread's last 10 answered turns, oldest first. A thread that is not the person's is refused. */
export async function threadTurns(userId: string, threadId: string): Promise<Turn[]> {
  const t = await db.askThread.findFirst({ where: { id: threadId, userId }, select: { id: true } });
  if (!t) throw new UserError("That chat no longer exists. Start a new chat.");
  const rows = await db.askLog.findMany({ where: { threadId, ok: true }, orderBy: { createdAt: "desc" }, take: ASK_HISTORY_TURNS, select: { question: true, answer: true } });
  return rows.reverse().map((r) => ({ question: r.question, answer: r.answer }));
}

/** Writes the AskLog row; a first question starts its thread. Returns the thread id. */
export async function writeLog(e: AskLogEntry): Promise<string> {
  return db.$transaction(async (tx) => {
    let threadId = e.threadId;
    if (threadId) {
      const t = await tx.askThread.findFirst({ where: { id: threadId, userId: e.userId }, select: { id: true } });
      if (!t) threadId = null;
    }
    if (!threadId) threadId = (await tx.askThread.create({ data: { userId: e.userId, title: threadTitle(e.question) }, select: { id: true } })).id;
    else await tx.askThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } });
    await tx.askLog.create({
      data: {
        userId: e.userId,
        threadId,
        question: e.question,
        answer: e.answer,
        ok: e.ok,
        lookedAt: e.lookedAt as unknown as Prisma.InputJsonValue,
        model: e.model,
        costUsd: e.costUsd.toFixed(6),
      },
    });
    return threadId;
  });
}

/** Ask's real dependencies: OpenRouter, the registry and the database. */
export function askDeps(): AskDeps {
  return {
    aiOn: aiConfigured,
    model: askModel,
    chat: (req) => aiProvider().chat(req),
    capReached: async () => (await monthCostUsd()) >= askMonthlyCapUsd,
    recentCount,
    history: threadTurns,
    log: writeLog,
  };
}
