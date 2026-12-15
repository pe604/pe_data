import { describe, expect, it } from "vitest";
import { DRAWER_TABS, normaliseTab, phoneTab } from "@/components/store";

// Mobile Phase 2: the phone company sheet has four tabs; every older tab name lands on the one that now holds it.
describe("phoneTab", () => {
  it("pipeline: comments and history are Activity, files are Files, the rest Overview", () => {
    expect(phoneTab("comments", false)).toBe("activity");
    expect(phoneTab("history", false)).toBe("activity");
    expect(phoneTab("files", false)).toBe("materials");
    expect(phoneTab("read", false)).toBe("read");
    expect(phoneTab("summary", false)).toBe("summary");
    for (const t of ["overview", "numbers", "analyse", "mis", "updates", "meetings"] as const) expect(phoneTab(t, false)).toBe("summary");
  });
  it("invested: Overview, Numbers, Updates, Files", () => {
    for (const t of ["comments", "history", "activity", "materials"] as const) expect(phoneTab(t, true)).toBe("files");
    expect(phoneTab("summary", true)).toBe("overview");
    expect(normaliseTab("summary", true)).toBe("overview");
    expect(phoneTab("analyse", true)).toBe("numbers");
    expect(phoneTab("mis", true)).toBe("numbers");
    expect(phoneTab("meetings", true)).toBe("updates");
    expect(phoneTab("read", true)).toBe("overview");
  });
  it("every tab maps to one of the four", () => {
    for (const t of DRAWER_TABS) {
      expect(["summary", "read", "activity", "materials"]).toContain(phoneTab(t, false));
      expect(["overview", "numbers", "updates", "files"]).toContain(phoneTab(t, true));
    }
  });
  it("the desktop sends Activity to Comments (pipeline) and Files (invested)", () => {
    expect(normaliseTab("activity", false)).toBe("comments");
    expect(normaliseTab("activity", true)).toBe("files");
  });
});
