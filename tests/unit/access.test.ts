import { describe, expect, it } from "vitest";
import { accessOf, FULL_ACCESS, seesCompany, type Viewer } from "@/lib/domain/access";

// Research login (SPEC §3.2). Ids are made up; no real names.
const editor: Viewer = { role: "EDITOR", memberId: null, team: null, teamHead: false, teamMemberIds: [] };
const admin: Viewer = { ...editor, role: "ADMIN" };
const researcher: Viewer = { role: "RESEARCH", memberId: "r1", team: null, teamHead: false, teamMemberIds: [] };
const unlinked: Viewer = { ...researcher, memberId: null };
const head: Viewer = { role: "RESEARCH", memberId: "h1", team: "SCUTTLEBUTT", teamHead: true, teamMemberIds: ["m1", "m2"] };
const member: Viewer = { role: "RESEARCH", memberId: "m1", team: "SCUTTLEBUTT", teamHead: false, teamMemberIds: [] };

const co = (status: "PIPELINE" | "REJECTED" | "INVESTED" | "LISTED", ...researchIds: string[]) => ({ status, researchIds });

describe("accessOf", () => {
  it("gives Admins and Editors everything", () => {
    expect(accessOf(admin, true)).toEqual(FULL_ACCESS);
    expect(accessOf(editor, true)).toEqual(FULL_ACCESS);
  });

  it("gives a Research login no edits, Thesis, Rejected, Bankers or PE-team tools, but comments", () => {
    const a = accessOf(researcher, true);
    expect(a).toMatchObject({ edit: false, thesis: false, rejected: false, bankers: false, admin: false, comment: true, invested: true });
  });

  it("gives a login linked to no one Events and Funding only: no company list, no comments", () => {
    expect(accessOf(unlinked, true)).toEqual({ edit: false, companies: false, invested: false, rejected: false, thesis: false, bankers: false, admin: false, comment: false });
    // The same for a linked researcher on no deal; a deal brings the lists back. Never for the PE team.
    expect(accessOf(researcher, false)).toEqual(accessOf(unlinked, true));
    expect(accessOf(head, false).invested).toBe(false);
    expect(accessOf(editor, false)).toEqual(FULL_ACCESS);
    expect(accessOf(researcher, true).companies).toBe(true);
    expect(accessOf(member, true).companies).toBe(true);
  });

  it("gives a Scuttlebutt member no Invested tab, and the head one", () => {
    expect(accessOf(member, true).invested).toBe(false);
    expect(accessOf(head, true).invested).toBe(true);
  });
});

describe("seesCompany", () => {
  it("lets Admins and Editors see every company", () => {
    for (const s of ["PIPELINE", "REJECTED", "INVESTED"] as const) {
      expect(seesCompany(editor, co(s))).toBe(true);
      expect(seesCompany(admin, co(s, "x"))).toBe(true);
    }
  });

  it("shows a researcher only the Pipeline deals they are on", () => {
    expect(seesCompany(researcher, co("PIPELINE", "r1"))).toBe(true);
    expect(seesCompany(researcher, co("PIPELINE", "x", "r1"))).toBe(true);
    expect(seesCompany(researcher, co("PIPELINE", "x"))).toBe(false);
    expect(seesCompany(researcher, co("PIPELINE"))).toBe(false);
  });

  it("shows a researcher the portfolio companies they are on", () => {
    expect(seesCompany(researcher, co("INVESTED", "r1"))).toBe(true);
    expect(seesCompany(researcher, co("INVESTED", "x"))).toBe(false);
  });

  it("shows a listed company by the Invested rule", () => {
    expect(seesCompany(researcher, co("LISTED", "r1"))).toBe(true);
    expect(seesCompany(researcher, co("LISTED", "x"))).toBe(false);
    expect(seesCompany(member, co("LISTED", "m1"))).toBe(false);
  });

  it("never shows a Research login a rejected company, even one they were on", () => {
    expect(seesCompany(researcher, co("REJECTED", "r1"))).toBe(false);
    expect(seesCompany(head, co("REJECTED", "h1"))).toBe(false);
  });

  it("shows nothing to a Research login not linked to anyone", () => {
    expect(seesCompany(unlinked, co("PIPELINE", "r1"))).toBe(false);
    expect(seesCompany(unlinked, co("INVESTED", "r1"))).toBe(false);
  });

  it("shows the team head their members' Pipeline deals as well as their own", () => {
    expect(seesCompany(head, co("PIPELINE", "h1"))).toBe(true);
    expect(seesCompany(head, co("PIPELINE", "m2"))).toBe(true);
    expect(seesCompany(head, co("PIPELINE", "x"))).toBe(false);
  });

  it("shows the team head only the portfolio companies they are on themselves", () => {
    expect(seesCompany(head, co("INVESTED", "h1"))).toBe(true);
    expect(seesCompany(head, co("INVESTED", "m1"))).toBe(false);
  });

  it("shows a team member their own Pipeline deals but no portfolio company", () => {
    expect(seesCompany(member, co("PIPELINE", "m1"))).toBe(true);
    expect(seesCompany(member, co("PIPELINE", "m2"))).toBe(false);
    expect(seesCompany(member, co("INVESTED", "m1"))).toBe(false);
  });
});
