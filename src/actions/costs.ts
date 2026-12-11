"use server";

import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { run } from "@/lib/server/action";
import { loadCostPanel, type CostPanel } from "@/lib/server/costs";

/** The Costs panel (SPEC §15.21) for a month ("YYYY-MM"); the current month when omitted. */
export async function getCostPanel(month?: string) {
  return run<CostPanel>(async () => {
    await requireRole();
    const m = z.string().regex(/^\d{4}-\d{2}$/).optional().parse(month);
    return loadCostPanel(m);
  });
}
