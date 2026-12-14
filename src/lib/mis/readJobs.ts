import "server-only";
import { forCompany } from "@/lib/ai/costLog";
import { db } from "@/lib/db";
import { runsJobs } from "@/lib/env";
import { readMisHistory, type MisReadDraft } from "@/lib/ai/misRead";
import { AiError, aiUsage } from "@/lib/ai/provider";
import { storage } from "@/lib/storage";
import { refreshBusinessMap } from "@/lib/numbers/businessMap";
import { applyLatestFormat } from "@/lib/numbers/latestFormat";
import { refreshMisLayout } from "@/lib/numbers/misLayout";
import { loadReadingProfile } from "@/lib/numbers/readingProfile";
import { saveRead, tidyLines, type SaveSummary } from "./store";
import type { Prisma } from "@/generated/prisma/client";

// Background MIS reads (SPEC §15.11). A large MIS takes minutes, longer than a request can wait, so Read figures
// queues a job; the company file polls it and opens the review when it's done. DB-backed: survives a restart.
// Never log file contents or model output: ids and error codes only.

const STALE_MS = 10 * 60_000;
const MAX_PARALLEL = 2;

/** What a finished job kept before version 2: the draft to review (figures only), with where it came from. */
export interface StoredRead extends MisReadDraft {
  fileName: string;
  source: "MIS" | "RESULT";
}

/** What a finished job keeps since version 2 (SPEC §15.17): what was saved. */
export interface SavedRead {
  fileName: string;
  saved: SaveSummary;
}

export async function queueRead(companyId: string, fileId: string, userId: string) {
  // One open read per file: reuse a queued or running one.
  const open = await db.misReadJob.findFirst({ where: { fileId, status: { in: ["QUEUED", "RUNNING"] } } });
  if (open) return open;
  const job = await db.misReadJob.create({ data: { companyId, fileId, createdById: userId } });
  kick();
  return job;
}

function friendly(e: unknown): string {
  if (e instanceof AiError) return e.message;
  return "The file could not be read. Try again, or enter the figures by hand.";
}

async function runJob(jobId: string) {
  const beat = setInterval(() => {
    db.misReadJob.update({ where: { id: jobId }, data: { heartbeatAt: new Date() } }).catch(() => undefined);
  }, 5000);
  try {
    const job = await db.misReadJob.findUniqueOrThrow({ where: { id: jobId }, include: { file: true, company: { select: { name: true } } } });
    if (!job.file) throw new AiError("failed", "That file no longer exists. Upload it again.");
    const before = aiUsage.costUsd;
    // The company's reading profile (SPEC §15.19), where the rules for every company can't decide.
    const profile = await loadReadingProfile(job.companyId);
    const bytes = await storage().read(job.file.storageKey);
    const fileName = job.file.originalName;
    const draft = await forCompany(job.companyId, () => readMisHistory(bytes, fileName, job.company.name, { profile }));
    if (!draft.rows.length) throw new AiError("failed", "No P&L or business figures found in this file.");
    // No review (SPEC §15.17): saved straight away; anything doubtful becomes a data issue.
    const saved = await saveRead(job.companyId, job.file.id, draft, job.createdById);
    // A line this file renamed joins the line it continues (no AI); a failure here never loses the read.
    await tidyLines(job.companyId, job.createdById).catch((e) => console.error("[mis-read-job] tidy failed", jobId, (e as { code?: string })?.code ?? (e as Error)?.name));
    // A new workbook's formulas rebuild the business map's links (SPEC §15.18, no AI); never loses the read.
    if (/\.(xlsx|xlsm)$/i.test(job.file.originalName))
      await refreshBusinessMap(job.companyId, job.createdById).catch((e) => console.error("[mis-read-job] business map failed", jobId, (e as { code?: string })?.code ?? (e as Error)?.name));
    // The latest MIS's rows carried back to older quarters (SPEC §15.18): proved matches fill empty periods only.
    await applyLatestFormat(job.companyId, job.createdById, { write: true }).catch((e) => console.error("[mis-read-job] latest format failed", jobId, (e as { code?: string })?.code ?? (e as Error)?.name));
    // "As in the MIS" (SPEC §15.18): the newest Excel MIS's layout, tied to the lines after the figures above settle.
    await refreshMisLayout(job.companyId).catch((e) => console.error("[mis-read-job] mis layout failed", jobId, (e as { code?: string })?.code ?? (e as Error)?.name));
    console.log("[mis-read-job] saved", jobId, saved.figures, "figures", saved.issues, "issues", `$${(aiUsage.costUsd - before).toFixed(4)}`);
    const result: SavedRead = { fileName: job.file.originalName, saved };
    await db.misReadJob.updateMany({
      where: { id: jobId, status: "RUNNING" },
      data: { status: "DONE", result: result as unknown as Prisma.InputJsonValue, finishedAt: new Date(), error: null },
    });
  } catch (e) {
    console.error("[mis-read-job] failed", jobId, (e as AiError)?.code ?? (e as Error)?.name);
    await db.misReadJob.updateMany({ where: { id: jobId, status: "RUNNING" }, data: { status: "FAILED", error: friendly(e), finishedAt: new Date() } });
  } finally {
    clearInterval(beat);
  }
}

// ─── Worker ──────────────────────────────────────────────────────────────────

const g = globalThis as unknown as { __misReadWorker?: { running: number; timer?: NodeJS.Timeout } };

async function claim(): Promise<string | null> {
  // Times come from the app (as the heartbeats do), never the database clock: the columns have no time zone, so
  // mixing the two makes a running job look stale when the database isn't on UTC.
  // Prisma stores these columns as UTC wall-clock time; pass the same, as text cast to timestamp.
  const utc = (d: Date) => d.toISOString().replace("Z", "");
  const now = utc(new Date());
  const stale = utc(new Date(Date.now() - STALE_MS));
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "MisReadJob" SET status = 'RUNNING', "startedAt" = ${now}::timestamp, "heartbeatAt" = ${now}::timestamp, attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "MisReadJob"
      WHERE status = 'QUEUED'
         OR (status = 'RUNNING' AND "heartbeatAt" < ${stale}::timestamp AND attempts < 2)
      ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
  return rows[0]?.id ?? null;
}

async function tick() {
  const w = g.__misReadWorker;
  if (!w) return;
  try {
    // A job stuck after its retry: give up with a message.
    await db.misReadJob.updateMany({
      where: { status: "RUNNING", attempts: { gte: 2 }, heartbeatAt: { lt: new Date(Date.now() - STALE_MS) } },
      data: { status: "FAILED", error: "Reading took too long. Try again.", finishedAt: new Date() },
    });
    while (w.running < MAX_PARALLEL) {
      const id = await claim();
      if (!id) break;
      w.running++;
      void runJob(id).finally(() => {
        w.running--;
        kick();
      });
    }
  } catch (e) {
    console.error("[mis-read-job] worker tick failed", (e as { code?: string })?.code);
  }
}

export function startMisReadWorker() {
  if (g.__misReadWorker) return;
  g.__misReadWorker = { running: 0 };
  g.__misReadWorker.timer = setInterval(tick, 5000);
  void tick();
}

/** A read was queued: run it now. With jobs off here (web service) it waits in the database for the worker service. */
function kick() {
  if (!runsJobs()) return;
  if (!g.__misReadWorker) startMisReadWorker();
  else void tick();
}
