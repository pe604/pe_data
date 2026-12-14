// Who is who on the phone's Today screen (SPEC §15.26): each login's view and the team name it stands for. Pure, so it
// can be unit-tested; no React or Prisma here.
import { z } from "zod";
import { nameKey } from "./names";
import type { CompanyRow } from "./types";

/** personal: your deals first (the default). founder: the fund at a glance. shared: the common login, no "your deals". */
export const HOME_VIEWS = ["personal", "founder", "shared"] as const;
export type HomeView = (typeof HOME_VIEWS)[number];

/** AppSetting key holding { userId: view } for every login that isn't on the default (personal) view. */
export const HOME_VIEWS_KEY = "home:views";

const viewsSchema = z.record(z.string().min(1), z.enum(HOME_VIEWS));
export type HomeViews = z.infer<typeof viewsSchema>;

/** The stored map, or {} when there is none or it doesn't read. */
export function parseHomeViews(value: string | null | undefined): HomeViews {
  if (!value) return {};
  try {
    const r = viewsSchema.safeParse(JSON.parse(value));
    return r.success ? r.data : {};
  } catch {
    return {};
  }
}

export function homeViewOf(views: HomeViews, userId: string): HomeView {
  return views[userId] ?? "personal";
}

/** What the Today screen knows about this login. Serialisable; sent from server to client. */
export interface HomeInfo {
  view: HomeView;
  /** The team name this login is linked to (PE, Research or Via list), or null when it isn't linked */
  person: string | null;
}

/** True when `person` (a name on a deal) is this login: the same name, or the same first name. The guess used for a
 *  login with no link. */
export function isMe(person: string, me: string): boolean {
  const p = person.trim().toLowerCase();
  const m = me.trim().toLowerCase();
  if (!p || !m) return false;
  return p === m || p === m.split(/\s+/)[0];
}

/** Matches a name on a deal against this login: the linked team name exactly, else the first-name guess. */
export function meMatcher(home: HomeInfo, loginName: string): (person: string) => boolean {
  if (home.person) {
    const key = nameKey(home.person);
    return (p) => nameKey(p) === key;
  }
  return (p) => isMe(p, loginName);
}

/** The people on a deal that count as "yours": PE and Research, plus Via for founders (who bring deals in). */
export function dealPeople(c: CompanyRow, view: HomeView): string[] {
  return view === "founder" ? [...c.pe, ...c.research, ...c.via] : [...c.pe, ...c.research];
}
