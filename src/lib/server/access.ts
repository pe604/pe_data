import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { AuthError, requireRole } from "@/lib/auth/session";
import { accessOf, isResearch, seesCompany, type Access, type Viewer } from "@/lib/domain/access";
import type { Me } from "@/lib/domain/types";

// Research logins (SPEC §3.2): the server side of the rule in src/lib/domain/access.ts. Every read that a Research
// login may make goes through requireCompany() or visibleCompanyIds(); everything else stays requireRole() (Editors).

const NOT_FOUND = "That company was not found.";

/** The Research-list person behind a login, and their team (once per request). */
export const viewerOf = cache(async (me: Pick<Me, "id" | "role">): Promise<Viewer> => {
  if (me.role !== "RESEARCH") return { role: me.role, memberId: null, team: null, teamHead: false, teamMemberIds: [] };
  const u = await db.user.findUnique({
    where: { id: me.id },
    select: { teamMember: { select: { id: true, team: true, teamHead: true } } },
  });
  const m = u?.teamMember ?? null;
  const mates =
    m?.team && m.teamHead
      ? (await db.teamMember.findMany({ where: { team: m.team, id: { not: m.id } }, select: { id: true } })).map((t) => t.id)
      : [];
  return { role: "RESEARCH", memberId: m?.id ?? null, team: m?.team ?? null, teamHead: m?.teamHead ?? false, teamMemberIds: mates };
});

/** `visible` when the caller already has visibleCompanyIds(me). */
export async function accessFor(me: Me, visible?: Set<string> | null): Promise<Access> {
  const ids = visible === undefined ? await visibleCompanyIds(me) : visible;
  return accessOf(await viewerOf(me), ids === null || ids.size > 0);
}

/** The companies a login may see: null = all of them (Admin, Editor); otherwise the ids of their own companies. */
export async function visibleCompanyIds(me: Me): Promise<Set<string> | null> {
  const v = await viewerOf(me);
  if (!isResearch(v)) return null;
  if (!v.memberId) return new Set();
  const people = [v.memberId, ...(v.teamHead ? v.teamMemberIds : [])];
  const candidates = await db.company.findMany({
    where: { people: { some: { role: "RESEARCH", teamMemberId: { in: people } } } },
    select: { id: true, status: true, people: { where: { role: "RESEARCH" }, select: { teamMemberId: true } } },
  });
  return new Set(
    candidates.filter((c) => seesCompany(v, { status: c.status, researchIds: c.people.map((p) => p.teamMemberId) })).map((c) => c.id),
  );
}

/**
 * For a read (or a comment, or an upload) on one company: any signed-in login, but a Research login only on its own
 * companies. A company it can't see answers "not found", exactly as one that doesn't exist, so a guessed id reveals
 * nothing.
 */
export async function requireCompany(companyId: string): Promise<Me> {
  const me = await requireRole("RESEARCH");
  if (me.role !== "RESEARCH") return me;
  if (!(await canSee(me, companyId))) throw new AuthError(404, NOT_FOUND);
  return me;
}

export async function canSee(me: Me, companyId: string): Promise<boolean> {
  const v = await viewerOf(me);
  if (!isResearch(v)) return true;
  const c = await db.company.findUnique({
    where: { id: companyId },
    select: { status: true, people: { where: { role: "RESEARCH" }, select: { teamMemberId: true } } },
  });
  return !!c && seesCompany(v, { status: c.status, researchIds: c.people.map((p) => p.teamMemberId) });
}

/** A whole-tab read (Events, Funding, the Invested views): any signed-in login. `invested` also needs the Invested tab. */
export async function requireViewer(opts: { invested?: boolean } = {}): Promise<Me> {
  const me = await requireRole("RESEARCH");
  if (opts.invested && !(await accessFor(me)).invested) throw new AuthError(403, "Your login can't open that.");
  return me;
}
