// The Today screen (mobile Phase 6): what needs a look today, from the rows the dashboard already holds. Pure, so it
// can be unit-tested; no React or Prisma here.
import { daysBetween, daysFor } from "./dates";
import type { CompanyRow } from "./types";

export interface TodayRow {
  c: CompanyRow;
  days: number | null;
}

export interface TodaySections {
  /** Pipeline deals with this person in PE or Research, most days waiting first */
  mine: TodayRow[];
  /** Priority 1 deals, most days waiting first */
  p1: TodayRow[];
  /** Waiting more than 30 days, longest first (at most five) */
  waiting: TodayRow[];
  /** Received in the last 7 days, newest first */
  fresh: TodayRow[];
}

const byDays = (a: TodayRow, b: TodayRow) => (b.days ?? -1) - (a.days ?? -1);

/** True when `person` (a name on a deal) is this login: the same name, or the same first name. */
export function isMe(person: string, me: string): boolean {
  const p = person.trim().toLowerCase();
  const m = me.trim().toLowerCase();
  if (!p || !m) return false;
  return p === m || p === m.split(/\s+/)[0];
}

export function todaySections(companies: CompanyRow[], me: string, today: string): TodaySections {
  const rows = companies.filter((c) => c.status === "PIPELINE").map((c) => ({ c, days: daysFor(c, today) }));
  return {
    mine: rows.filter((r) => [...r.c.pe, ...r.c.research].some((p) => isMe(p, me))).sort(byDays),
    p1: rows.filter((r) => r.c.priority === 1).sort(byDays),
    waiting: rows
      .filter((r) => (r.days ?? 0) > 30)
      .sort(byDays)
      .slice(0, 5),
    fresh: rows
      .filter((r) => r.c.dateReceived && daysBetween(r.c.dateReceived, today) <= 7)
      .sort((a, b) => (a.days ?? 0) - (b.days ?? 0)),
  };
}
