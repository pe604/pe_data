// Which Pipeline decks still need a summary (SPEC §9.8). Pure: unit-tested in tests/unit/loadSummary.test.ts.

export interface WaitInput {
  /** The company's newest PDF or PowerPoint deck */
  deck: { id: string; uploadedAt: Date } | null;
  summaries: { sourceFileId: string | null; edited: boolean; editedAt: Date | null; createdAt: Date; byHand: boolean }[];
  /** The company's latest summary job */
  job: { status: "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELLED"; createdAt: Date; heartbeatAt: Date | null; error: string | null } | null;
}

export type SummaryWait = { why: "NONE" | "NEW_DECK" | "FAILED"; error: string | null };

export const SUMMARY_WAIT_LABELS: Record<SummaryWait["why"], string> = {
  NONE: "No summary yet",
  NEW_DECK: "Newer deck than the summary",
  FAILED: "The last summary could not be written",
};

/** A running job whose heartbeat stopped this long ago is taken as dead (as the worker does). */
export const JOB_STALE_MS = 5 * 60_000;

/** A worker is on this summary right now. */
export const beingWritten = (job: WaitInput["job"], now: Date): boolean =>
  job?.status === "RUNNING" && !!job.heartbeatAt && now.getTime() - job.heartbeatAt.getTime() < JOB_STALE_MS;

/** The failure still standing: the latest job failed and no summary was written or edited after it. */
export function failedSince(job: WaitInput["job"], summaries: readonly Pick<WaitInput["summaries"][number], "createdAt" | "editedAt">[]): boolean {
  if (job?.status !== "FAILED") return false;
  const at = job.createdAt.getTime();
  return !summaries.some((s) => Math.max(s.createdAt.getTime(), s.editedAt?.getTime() ?? 0) >= at);
}

/** Why this company waits for a summary, or null. One being written now does not wait. */
export function summaryWait({ deck, summaries, job }: WaitInput, now: Date): SummaryWait | null {
  if (!deck || beingWritten(job, now)) return null;
  if (failedSince(job, summaries)) return { why: "FAILED", error: job?.error ?? null };
  // Written from this deck, or by a person after it arrived.
  const done = summaries.some(
    (s) => s.sourceFileId === deck.id || ((s.edited || s.byHand) && (s.editedAt ?? s.createdAt).getTime() >= deck.uploadedAt.getTime()),
  );
  if (done) return null;
  return { why: summaries.length ? "NEW_DECK" : "NONE", error: null };
}
