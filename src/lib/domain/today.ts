// The Today screen (mobile Phase 6): what needs a look today, from the rows the dashboard already holds. Pure, so it
// can be unit-tested; no React or Prisma here.
import { STAGES, type Stage } from "./constants";
import { daysBetween, daysFor, todayISO } from "./dates";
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

// ── SPEC §15.26: the personal and founder views ──

/** A pipeline deal is idle when nothing has been written on it (comment) for this many days since it came in. */
export const IDLE_DAYS = 14;

export interface MineRow extends TodayRow {
  /** No comment for IDLE_DAYS (counted from the date received when it has none) */
  idle: boolean;
}

export interface StageGroup {
  stage: Stage;
  rows: MineRow[];
}

export interface PortfolioRow {
  c: CompanyRow;
  /** Date of the newest company update, or null */
  lastUpdate: string | null;
}

export interface PersonalSections {
  /** Your pipeline deals, by stage (furthest stage first), most days waiting first within a stage */
  pipeline: StageGroup[];
  /** Invested companies where you are in Assigned PE or Assigned Research, by name */
  portfolio: PortfolioRow[];
}

/** The calendar date (India) of a timestamp. */
const dayOf = (ts: string) => todayISO(new Date(ts));

export function personalSections(companies: CompanyRow[], home: HomeInfo, loginName: string, today: string): PersonalSections {
  const mine = meMatcher(home, loginName);
  const isMine = (c: CompanyRow) => dealPeople(c, home.view).some(mine);
  const pipeline = companies
    .filter((c) => c.status === "PIPELINE" && isMine(c))
    .map((c): MineRow => {
      const last = c.latestComment ? dayOf(c.latestComment.at) : c.dateReceived;
      return { c, days: daysFor(c, today), idle: !!last && daysBetween(last, today) > IDLE_DAYS };
    });
  const groups = [...STAGES]
    .reverse()
    .map((stage) => ({ stage, rows: pipeline.filter((r) => r.c.stage === stage).sort(byDays) }))
    .filter((g) => g.rows.length);
  const portfolio = companies
    .filter((c) => c.status === "INVESTED" && [...c.pe, ...c.research].some(mine))
    .map((c) => ({ c, lastUpdate: c.latestUpdate?.date ?? null }))
    .sort((a, b) => a.c.name.localeCompare(b.c.name));
  return { pipeline: groups, portfolio };
}

/** Stage history the founder view needs, from the change log (the `todayMoves` action). */
export interface StageMoves {
  /** Pipeline company id → the date (India) it reached its current stage */
  stageSince: Record<string, string>;
  /** Stage changes in the last 7 days, newest first */
  moved: { companyId: string; to: string; at: string }[];
}

export interface DecisionRow {
  c: CompanyRow;
  /** Days at the current stage (from the change log; from the date received when the log has none) */
  inStage: number | null;
}

export interface FounderSections {
  /** P1 deals, and deals at Allocation or Due Diligence: furthest stage first, longest at that stage first */
  decisions: DecisionRow[];
  /** Received in the last 7 days, newest first */
  fresh: TodayRow[];
  /** Stage moves in the last 7 days (pipeline deals still in the rows), newest first */
  moved: { c: CompanyRow; to: string; at: string }[];
  /** Rejected in the last 7 days, newest first */
  rejected: TodayRow[];
  /** The founder's own pipeline deals (PE, Research or Via) */
  mine: TodayRow[];
}

const DECISION_STAGES: readonly Stage[] = ["ALLOCATION", "DUE_DILIGENCE"];

export function founderSections(companies: CompanyRow[], home: HomeInfo, loginName: string, today: string, moves: StageMoves | null): FounderSections {
  const pipe = companies.filter((c) => c.status === "PIPELINE");
  const rank = (s: Stage) => STAGES.indexOf(s);
  const decisions = pipe
    .filter((c) => c.priority === 1 || DECISION_STAGES.includes(c.stage))
    .map((c) => {
      const since = moves?.stageSince[c.id] ?? c.dateReceived;
      return { c, inStage: since ? daysBetween(since, today) : null };
    })
    .sort((a, b) => rank(b.c.stage) - rank(a.c.stage) || (b.inStage ?? -1) - (a.inStage ?? -1));
  const byId = new Map(companies.map((c) => [c.id, c]));
  const moved = (moves?.moved ?? []).flatMap((m) => {
    const c = byId.get(m.companyId);
    return c ? [{ c, to: m.to, at: m.at }] : [];
  });
  const rejected = companies
    .filter((c) => c.status === "REJECTED" && c.exitAt && daysBetween(c.exitAt, today) <= 7)
    .map((c) => ({ c, days: daysFor(c, today) }))
    .sort((a, b) => ((a.c.exitAt ?? "") < (b.c.exitAt ?? "") ? 1 : -1));
  const t = todaySections(companies, home, loginName, today);
  return { decisions, fresh: t.fresh, moved, rejected, mine: t.mine };
}
