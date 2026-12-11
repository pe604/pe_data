import "server-only";
import { db } from "@/lib/db";
import type { AiPurpose } from "@/lib/domain/costs";

/**
 * Writes one paid AI call to AiCall (SPEC §15.21). Numbers and the model name only, never content. A failed write is
 * logged by its error code and dropped: a cost row must never stop a summary or a job.
 */
export async function logAiCall(row: { purpose: AiPurpose; model: string; tokensIn: number; tokensOut: number; costUsd: number; ok: boolean }): Promise<void> {
  try {
    await db.aiCall.create({ data: row });
  } catch (e) {
    console.warn("[ai] cost row not written", (e as { code?: string }).code ?? "unknown");
  }
}
