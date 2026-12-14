// The Today screen (mobile Phase 6): what needs a look today, from the rows the dashboard already holds. Pure, so it
// can be unit-tested; no React or Prisma here.
import { daysBetween, daysFor } from "./dates";
import { dealPeople, meMatcher, type HomeInfo } from "./home";
import type { CompanyRow } from "./types";

export interface TodayRow {
  c: CompanyRow;
  days: number | null;
}

export interface TodaySections {
  /** Pipeline deals with this person in PE or Research (founders: Via too), most days waiting first; none for the shared login */
  mine: TodayRow[];
  /** Priority 1 deals, most days waiting first */
  p1: TodayRow[];
  /** Waiting more than 30 days, longest first (at most five) */
  waiting: TodayRow[];
  /** Received in the last 7 days, newest first */
  fresh: TodayRow[];
}

const byDays = (a: TodayRow, b: TodayRow) => (b.days ?? -1) - (a.days ?? -1);

export function todaySections(companies: CompanyRow[], home: HomeInfo, loginName: string, today: string): TodaySections {
  const rows = companies.filter((c) => c.status === "PIPELINE").map((c) => ({ c, days: daysFor(c, today) }));
  const mine = meMatcher(home, loginName);
  return {
    // The shared login stands for no one (SPEC §15.26).
    mine: home.view === "shared" ? [] : rows.filter((r) => dealPeople(r.c, home.view).some(mine)).sort(byDays),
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
