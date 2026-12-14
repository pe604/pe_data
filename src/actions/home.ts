"use server";

// The founder view on the phone's Today screen (SPEC §15.26): when each pipeline deal reached its stage, and the stage
// moves of the last 7 days, from the change log. Read only.
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { addDays, isoToDate, todayISO } from "@/lib/domain/dates";
import type { StageMoves } from "@/lib/domain/today";
import { runRead } from "@/lib/server/action";

export async function todayMoves() {
  return runRead<StageMoves>(async () => {
    // Admins and Editors see every company; Research logins don't get the founder view (SPEC §3.2, §15.26).
    await requireRole();
    const today = todayISO();
    const weekAgo = isoToDate(addDays(today, -7)) ?? new Date(0);
    const [latest, recent] = await Promise.all([
      db.auditLog.findMany({
        where: { field: "stage", company: { status: "PIPELINE" } },
        orderBy: { at: "desc" },
        distinct: ["companyId"],
        select: { companyId: true, at: true },
      }),
      db.auditLog.findMany({
        where: { field: "stage", at: { gte: weekAgo }, company: { status: "PIPELINE" } },
        orderBy: { at: "desc" },
        select: { companyId: true, toValue: true, at: true },
        take: 50,
      }),
    ]);
    const stageSince: Record<string, string> = {};
    for (const l of latest) if (l.companyId) stageSince[l.companyId] = todayISO(l.at);
    return {
      stageSince,
      moved: recent.flatMap((r) => (r.companyId && r.toValue ? [{ companyId: r.companyId, to: r.toValue, at: todayISO(r.at) }] : [])),
    };
  });
}
