import { describe, expect, it } from "vitest";
import { choose, isOwner, isWriteTool, noChange, parseOwners, pick, READ_ONLY_MESSAGE, shortText } from "@/lib/domain/mcpWrite";

// The connector's owner-only write tools (SPEC 18.4.2): the owner list and the words the tools answer with.

describe("parseOwners and isOwner", () => {
  it("reads a comma-separated list, trimmed and lower-cased, dropping blanks and non-emails", () => {
    expect([...parseOwners(" A.Person@Made-Up.invalid, ,b@made-up.invalid,not-an-email")]).toEqual(["a.person@made-up.invalid", "b@made-up.invalid"]);
    expect(parseOwners("").size).toBe(0);
    expect(parseOwners(undefined).size).toBe(0);
  });

  it("is an owner only on the sign-in list and on the owner list, case ignored", () => {
    const owners = parseOwners("a.person@made-up.invalid");
    expect(isOwner(owners, { email: "A.Person@made-up.invalid", canLogin: true })).toBe(true);
    expect(isOwner(owners, { email: "a.person@made-up.invalid", canLogin: false })).toBe(false);
    expect(isOwner(owners, { email: "other@made-up.invalid", canLogin: true })).toBe(false);
    expect(isOwner(owners, null)).toBe(false);
    expect(isOwner(new Set(), { email: "a.person@made-up.invalid", canLogin: true })).toBe(false);
  });
});

describe("messages and matching", () => {
  it("says read only plainly", () => {
    expect(READ_ONLY_MESSAGE).toBe("Read only: only the dashboard owner can make changes from Claude.");
  });

  it("knows the write tools by name", () => {
    expect(isWriteTool("set_priority")).toBe(true);
    expect(isWriteTool("add_update")).toBe(true);
    expect(isWriteTool("list_companies")).toBe(false);
    expect(isWriteTool(undefined)).toBe(false);
  });

  it("matches an option with case and spacing ignored, never partly", () => {
    const opts = [{ code: "T06", name: "Grid storage" }];
    expect(pick(opts, " grid  STORAGE ", (o) => [o.code, o.name])).toBe(opts[0]);
    expect(pick(opts, "t06", (o) => [o.code, o.name])).toBe(opts[0]);
    expect(pick(opts, "grid", (o) => [o.code, o.name])).toBeNull();
  });

  it("lists the valid values in an error, cut when long", () => {
    expect(choose("sector", "Spaceships", ["Consumer", "Fintech"])).toBe("Unknown sector: Spaceships. Choose from: Consumer, Fintech.");
    expect(choose("sector", "X", ["A", "B", "C"], 2)).toBe("Unknown sector: X. Choose from: A, B and 1 more.");
    expect(choose("sub-sector in Consumer", "X", [])).toBe("Unknown sub-sector in Consumer: X. There are none to choose from.");
  });

  it("says no change and cuts long text", () => {
    expect(noChange("Priority", "P2")).toBe("No change: Priority is already P2.");
    expect(noChange("Theme", null)).toBe("No change: Theme is already empty.");
    expect(shortText("abc", 80)).toBe("abc");
    expect(shortText("abcdef", 4)).toBe("abc…");
  });
});
