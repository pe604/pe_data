// The auto stage rule (SPEC §7.5, PE only since 2026-12-16). Pure, used by every place that sets people on a deal.
import type { CompanyStatus } from "./access";
import type { Stage } from "./constants";

/**
 * Whether a deal moves from Not Assigned to Call Pending. Only a PE assignee moves it: a deal with Research people
 * and nobody in PE stays Not Assigned. Nothing ever moves it back.
 */
export function movesToCallPending(c: { status: CompanyStatus; stage: Stage | null }, peAfter: readonly string[]): boolean {
  return c.status === "PIPELINE" && c.stage === "NOT_ASSIGNED" && peAfter.length > 0;
}

/** The stage a new Pipeline company starts at: Call Pending when someone from PE is assigned, else Not Assigned. */
export function startingStage(pe: readonly string[]): Stage {
  return pe.length > 0 ? "CALL_PENDING" : "NOT_ASSIGNED";
}
