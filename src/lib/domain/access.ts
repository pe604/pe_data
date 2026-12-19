// Who sees what (SPEC §3.2). Pure: no React, no Prisma, so the rule is unit-tested on its own.
// Admins and Editors see everything. A Research login sees only its own companies, plus Events and Funding.

export type AppRole = "ADMIN" | "EDITOR" | "RESEARCH";

/** The Research-list person behind a Research login, and their sub-team (SPEC §15.9). */
export interface Viewer {
  role: AppRole;
  /** The linked TeamMember; null = a login for Events and Funding only (sees no companies, now or later). */
  memberId: string | null;
  /** "SCUTTLEBUTT" or null. */
  team: string | null;
  teamHead: boolean;
  /** For a team head: the ids of the other members of the team (their Pipeline deals are the head's too). */
  teamMemberIds: readonly string[];
}

/** What the page shows a login. Every flag is enforced on the server too; this only decides what is drawn. */
export interface Access {
  /** False for a Research login: no field changes, no reject/invest/restore/delete, no summary edits. */
  edit: boolean;
  /** Any company list at all. False for a login with no company to see: Events and Funding only. */
  companies: boolean;
  invested: boolean;
  rejected: boolean;
  thesis: boolean;
  bankers: boolean;
  /** Export to Excel, Costs, PE team Manage, WhatsApp panel, connector access, Ask. */
  admin: boolean;
  /** Add comments and upload files to a company they can see. */
  comment: boolean;
}

export const FULL_ACCESS: Access = { edit: true, companies: true, invested: true, rejected: true, thesis: true, bankers: true, admin: true, comment: true };

export const isResearch = (v: Pick<Viewer, "role">) => v.role === "RESEARCH";

/** A Scuttlebutt member who is not the head gets no Invested tab (SPEC §3.2). */
const membersOnlyPipeline = (v: Viewer) => v.team !== null && !v.teamHead;

/** `hasCompanies`: whether the login can see any company now. With none, it is Events and Funding only until it can. */
export function accessOf(v: Viewer, hasCompanies: boolean): Access {
  if (!isResearch(v)) return FULL_ACCESS;
  const companies = v.memberId !== null && hasCompanies;
  return {
    edit: false,
    companies,
    invested: companies && !membersOnlyPipeline(v),
    rejected: false,
    thesis: false,
    bankers: false,
    admin: false,
    comment: companies,
  };
}

export type CompanyStatus = "PIPELINE" | "REJECTED" | "INVESTED" | "LISTED";

/** Whether `v` may see a company with this status and these Assigned Research people (TeamMember ids). */
export function seesCompany(v: Viewer, c: { status: CompanyStatus; researchIds: readonly string[] }): boolean {
  if (!isResearch(v)) return true;
  if (!v.memberId) return false;
  const own = c.researchIds.includes(v.memberId);
  switch (c.status) {
    case "PIPELINE":
      // The head of a team also sees the deals his members are on.
      return own || (v.teamHead && c.researchIds.some((id) => v.teamMemberIds.includes(id)));
    case "INVESTED":
    case "LISTED":
      // Only portfolio companies the person is on themselves; none for a team member who is not the head.
      return own && !membersOnlyPipeline(v);
    case "REJECTED":
      return false;
  }
}
