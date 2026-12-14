"use server";

import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { runRead } from "@/lib/server/action";
import { loadCostPanel, type CostPanel } from "@/lib/server/costs";

/** The Costs panel (SPEC §15.21) for a month ("YYYY-MM"; the current month when omitted), all calls or only those the dashboard logged itself. */
export async function getCostPanel(month?: string, liveOnly?: boolean) {
  return runRead<CostPanel>(async () => {
    await requireRole();
    const m = z.string().regex(/^\d{4}-\d{2}$/).optional().parse(month);
    return loadCostPanel(m, z.boolean().optional().parse(liveOnly) ?? false);
  });
}
