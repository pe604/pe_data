import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "@/lib/db";
import type { AiPurpose } from "@/lib/domain/costs";

// Running costs (SPEC §15.21). Which company the AI calls inside `fn` are for, so the Costs panel can say what a
// deck summary, an MIS read or a numbers run cost per company without every AI function taking a company id.
const context = new AsyncLocalStorage<{ companyId: string | null }>();

export function forCompany<T>(companyId: string | null, fn: () => Promise<T>): Promise<T> {
  return context.run({ companyId }, fn);
}

/**
 * Writes one paid AI call to AiCall. Numbers, the model name and the company id only, never content. A failed write
 * is logged by its error code and dropped: a cost row must never stop a summary or a job.
 */
export async function logAiCall(row: {
  purpose: AiPurpose;
  model: string;
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
  costUsd: number;
  ok: boolean;
}): Promise<void> {
  try {
    await db.aiCall.create({ data: { ...row, companyId: context.getStore()?.companyId ?? null } });
  } catch (e) {
    console.warn("[ai] cost row not written", (e as { code?: string }).code ?? "unknown");
  }
}
