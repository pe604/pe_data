import { describe, expect, it } from "vitest";
import { isNewerBuild } from "@/lib/domain/build";

describe("isNewerBuild: an open page sees it is old", () => {
  it("only a different, real build id counts", () => {
    expect(isNewerBuild("b2", "b1")).toBe(true);
    expect(isNewerBuild("b1", "b1")).toBe(false);
    for (const x of [undefined, null, "", 3, {}]) expect(isNewerBuild(x, "b1")).toBe(false);
  });
});
