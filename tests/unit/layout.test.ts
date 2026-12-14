import { describe, expect, it } from "vitest";
import { layoutFor } from "@/components/phone/useLayout";

// Mobile Phase 0: the layout from width and pointer only (never the user agent).
const at = (w: number, coarse: boolean, h = 900) =>
  layoutFor({ w640: w >= 640, w761: w >= 761, w840: w >= 840, w1200: w >= 1200, coarse, short: h <= 479 });

describe("layoutFor", () => {
  it("phones and foldable cover screens are compact", () => {
    for (const w of [360, 382, 385, 390, 594]) expect(at(w, true)).toBe("compact");
  });
  it("a mouse up to 760px is compact, from 761px the desktop", () => {
    expect(at(700, false)).toBe("compact");
    expect(at(760, false)).toBe("compact");
    expect(at(761, false)).toBe("desk");
    expect(at(900, false)).toBe("desk");
    expect(at(1280, false)).toBe("desk");
  });
  it("touch: 640–839 medium, 840–1199 expanded, 1200+ the desktop", () => {
    expect(at(639, true)).toBe("compact");
    expect(at(640, true)).toBe("medium");
    expect(at(669, true)).toBe("medium");
    expect(at(839, true)).toBe("medium");
    expect(at(840, true)).toBe("expanded");
    expect(at(951, true)).toBe("expanded");
    expect(at(984, true)).toBe("expanded");
    expect(at(1199, true)).toBe("expanded");
    expect(at(1200, true)).toBe("desk");
    expect(at(1376, true)).toBe("desk");
  });
});
