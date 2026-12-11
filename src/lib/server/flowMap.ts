import "server-only";

// A company's own money flow map (Numbers → Money flow, Analyse), stored as AppSetting "moneyflow:<companyId>" so the
// company's line, segment and brand names stay out of the repo. Callers have already checked the role and the id.
import { db } from "@/lib/db";
import { flowMapKey, parseFlowMap, type FlowMap } from "@/lib/domain/moneyFlowMaps";

/** The stored map; null when there is none, "unreadable" when it is there but doesn't read (the standard lines are used) */
export async function loadFlowMap(companyId: string): Promise<FlowMap | "unreadable" | null> {
  const row = await db.appSetting.findUnique({ where: { key: flowMapKey(companyId) }, select: { value: true } });
  return parseFlowMap(row?.value);
}
