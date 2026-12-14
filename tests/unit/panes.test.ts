import { describe, expect, it } from "vitest";
import { stepId, twoPanes } from "@/components/phone/panes";

// Mobile Phase 3: two panes on unfolded foldables and tablets; arrow keys step through the list.
describe("twoPanes", () => {
  it("medium and expanded show two panes; phones, sideways phones and the desktop do not", () => {
    expect(twoPanes("medium", false)).toBe(true);
    expect(twoPanes("expanded", false)).toBe(true);
    expect(twoPanes("expanded", true)).toBe(false);
    expect(twoPanes("compact", false)).toBe(false);
    expect(twoPanes("desk", false)).toBe(false);
  });
});

describe("stepId", () => {
  const ids = ["a", "b", "c"];
  it("steps down and up, and stops at the ends", () => {
    expect(stepId(ids, "a", 1)).toBe("b");
    expect(stepId(ids, "b", -1)).toBe("a");
    expect(stepId(ids, "c", 1)).toBeNull();
    expect(stepId(ids, "a", -1)).toBeNull();
  });
  it("nothing open, or the open one not in the list: no step", () => {
    expect(stepId(ids, null, 1)).toBeNull();
    expect(stepId(ids, "z", 1)).toBeNull();
  });
});
