import { describe, expect, it } from "vitest";
import { dealPeople, homeViewOf, isMe, meMatcher, parseHomeViews } from "@/lib/domain/home";
import { founderSections, personalSections, todaySections } from "@/lib/domain/today";
import type { CompanyRow } from "@/lib/domain/types";

// SPEC §15.26: each login's Today view and the team name it stands for. Made-up names only.
const row = (id: string, o: Partial<CompanyRow>): CompanyRow =>
  ({ id, name: id, status: "PIPELINE", stage: "CALL_PENDING", priority: null, dateReceived: null, exitAt: null, pe: [], research: [], via: [], ...o }) as CompanyRow;

describe("isMe (the guess for a login with no link)", () => {
  it("matches the full name or the first name, any case", () => {
    expect(isMe("Asha", "Asha Testwala")).toBe(true);
    expect(isMe("asha testwala", "Asha Testwala")).toBe(true);
    expect(isMe("Ashan", "Asha Testwala")).toBe(false);
    expect(isMe("", "Asha")).toBe(false);
  });
});

describe("parseHomeViews / homeViewOf", () => {
  it("reads the stored map; anything else is no map", () => {
    expect(parseHomeViews('{"u1":"founder","u2":"shared"}')).toEqual({ u1: "founder", u2: "shared" });
    expect(parseHomeViews(null)).toEqual({});
    expect(parseHomeViews("not json")).toEqual({});
    expect(parseHomeViews('{"u1":"boss"}')).toEqual({});
    expect(parseHomeViews('["founder"]')).toEqual({});
  });
  it("personal unless listed", () => {
    const v = parseHomeViews('{"u1":"founder"}');
    expect(homeViewOf(v, "u1")).toBe("founder");
    expect(homeViewOf(v, "u9")).toBe("personal");
  });
});

describe("meMatcher", () => {
  it("a linked login matches its team name exactly, not a namesake's first name", () => {
    const m = meMatcher({ view: "personal", person: "Asha Testwala" }, "Asha Q");
    expect(m("asha  testwala")).toBe(true);
    expect(m("Asha")).toBe(false);
    expect(m("Asha Other")).toBe(false);
  });
  it("a linked login matches a team name unlike its login name (Founder Sir)", () => {
    const m = meMatcher({ view: "founder", person: "Ravi Sir" }, "Ravi Founderwala");
    expect(m("Ravi Sir")).toBe(true);
  });
  it("an unlinked login falls back to the first-name guess", () => {
    const m = meMatcher({ view: "personal", person: null }, "Asha Testwala");
    expect(m("Asha")).toBe(true);
    expect(m("Bina")).toBe(false);
  });
});

describe("whose deals count", () => {
  const c = row("x", { pe: ["Asha"], research: ["Bina"], via: ["Ravi Sir"] });
  it("PE and Research for a person; Via too for a founder", () => {
    expect(dealPeople(c, "personal")).toEqual(["Asha", "Bina"]);
    expect(dealPeople(c, "founder")).toEqual(["Asha", "Bina", "Ravi Sir"]);
  });
  it("Today: a founder's Via deals are theirs; the shared login has none", () => {
    const list = [c, row("y", { pe: ["Asha"] })];
    const today = "2026-12-14";
    expect(todaySections(list, { view: "founder", person: "Ravi Sir" }, "Ravi Founderwala", today).mine.map((r) => r.c.id)).toEqual(["x"]);
    expect(todaySections(list, { view: "personal", person: "Ravi Sir" }, "Ravi Founderwala", today).mine).toEqual([]);
    expect(todaySections(list, { view: "personal", person: "Asha" }, "Asha Testwala", today).mine.map((r) => r.c.id).sort()).toEqual(["x", "y"]);
    expect(todaySections(list, { view: "shared", person: null }, "Asha Testwala", today).mine).toEqual([]);
  });
});

describe("personalSections", () => {
  const today = "2026-12-14";
  const list = [
    row("p1", { stage: "CALL_PENDING", dateReceived: "2026-12-10", pe: ["Asha"] }),
    row("p2", { stage: "DUE_DILIGENCE", dateReceived: "2026-10-01", research: ["Asha"], latestComment: { text: "x", author: "y", at: "2026-12-12T05:00:00Z" } }),
    row("p3", { stage: "CALL_PENDING", dateReceived: "2026-11-01", pe: ["Asha"] }),
    row("p4", { stage: "CALL_PENDING", dateReceived: "2026-11-01", pe: ["Bina"] }),
    row("i1", { status: "INVESTED", name: "Zed", pe: ["Asha"], latestUpdate: { text: "u", date: "2026-12-01", author: "y" } }),
    row("i2", { status: "INVESTED", name: "Alp", research: ["Asha"] }),
    row("i3", { status: "INVESTED", name: "Mid", via: ["Asha"] }),
  ];
  const p = personalSections(list, { view: "personal", person: "Asha" }, "Asha Testwala", today);
  it("groups your pipeline by stage, furthest first, longest waiting first", () => {
    expect(p.pipeline.map((g) => g.stage)).toEqual(["DUE_DILIGENCE", "CALL_PENDING"]);
    expect(p.pipeline[1].rows.map((r) => r.c.id)).toEqual(["p3", "p1"]);
  });
  it("idle: no comment for 14+ days, counted from the date received when there is none", () => {
    const idle = Object.fromEntries(p.pipeline.flatMap((g) => g.rows).map((r) => [r.c.id, r.idle]));
    expect(idle).toEqual({ p1: false, p2: false, p3: true });
  });
  it("your portfolio: PE or Research (not Via), by name, with the last update", () => {
    expect(p.portfolio.map((r) => r.c.id)).toEqual(["i2", "i1"]);
    expect(p.portfolio[1].lastUpdate).toBe("2026-12-01");
  });
});

describe("founderSections", () => {
  const today = "2026-12-14";
  const list = [
    row("a", { stage: "ALLOCATION", dateReceived: "2026-09-01" }),
    row("b", { stage: "DUE_DILIGENCE", dateReceived: "2026-08-01" }),
    row("c", { stage: "CALL_PENDING", priority: 1, dateReceived: "2026-12-01", via: ["Ravi Sir"] }),
    row("d", { stage: "CALL_PENDING", dateReceived: "2026-12-12" }),
    row("r", { status: "REJECTED", dateReceived: "2026-11-01", exitAt: "2026-12-11" }),
    row("old", { status: "REJECTED", dateReceived: "2026-10-01", exitAt: "2026-11-01" }),
  ];
  const moves = { stageSince: { a: "2026-12-04", b: "2026-11-14" }, moved: [{ companyId: "a", to: "Allocation", at: "2026-12-04" }, { companyId: "gone", to: "X", at: "2026-12-10" }] };
  const f = founderSections(list, { view: "founder", person: "Ravi Sir" }, "Ravi Founderwala", today, moves);
  it("decisions due: P1 and Allocation/Due Diligence, furthest stage first, with days at the stage", () => {
    expect(f.decisions.map((d) => [d.c.id, d.inStage])).toEqual([["b", 30], ["a", 10], ["c", 13]]);
  });
  it("this week: new in, moves (rows still there), rejections", () => {
    expect(f.fresh.map((r) => r.c.id)).toEqual(["d"]);
    expect(f.moved.map((m) => m.c.id)).toEqual(["a"]);
    expect(f.rejected.map((r) => r.c.id)).toEqual(["r"]);
  });
  it("your deals include Via; without the change log, days at the stage count from the date received", () => {
    expect(f.mine.map((r) => r.c.id)).toEqual(["c"]);
    const g = founderSections(list, { view: "founder", person: "Ravi Sir" }, "x", today, null);
    expect(g.decisions.find((d) => d.c.id === "a")?.inStage).toBe(104);
  });
});
