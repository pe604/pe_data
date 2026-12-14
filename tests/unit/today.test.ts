import { describe, expect, it } from "vitest";
import { isMe, todaySections } from "@/lib/domain/today";
import type { CompanyRow } from "@/lib/domain/types";

// Mobile Phase 6: the Today screen's lists. Made-up companies only.
const row = (id: string, o: Partial<CompanyRow>): CompanyRow =>
  ({ id, name: id, status: "PIPELINE", stage: "CALL_PENDING", priority: null, dateReceived: null, exitAt: null, pe: [], research: [], via: [], ...o }) as CompanyRow;

describe("isMe", () => {
  it("matches the full name or the first name, any case", () => {
    expect(isMe("Asha", "Asha Testwala")).toBe(true);
    expect(isMe("asha testwala", "Asha Testwala")).toBe(true);
    expect(isMe("Ashan", "Asha Testwala")).toBe(false);
    expect(isMe("", "Asha")).toBe(false);
  });
});

describe("todaySections", () => {
  const today = "2026-12-14";
  const list = [
    row("a", { priority: 1, dateReceived: "2026-10-01", pe: ["Asha"] }),
    row("b", { priority: 1, dateReceived: "2026-12-10" }),
    row("c", { dateReceived: "2026-11-01" }),
    row("d", { dateReceived: "2026-12-13", research: ["Asha Testwala"] }),
    row("e", { status: "REJECTED", priority: 1, dateReceived: "2026-01-01", exitAt: "2026-02-01" }),
  ];
  const s = todaySections(list, "Asha Testwala", today);
  it("only pipeline deals", () => {
    for (const k of ["mine", "p1", "waiting", "fresh"] as const) expect(s[k].map((r) => r.c.id)).not.toContain("e");
  });
  it("mine, P1 and waiting are longest first; new is newest first", () => {
    expect(s.mine.map((r) => r.c.id)).toEqual(["a", "d"]);
    expect(s.p1.map((r) => r.c.id)).toEqual(["a", "b"]);
    expect(s.waiting.map((r) => r.c.id)).toEqual(["a", "c"]);
    expect(s.fresh.map((r) => r.c.id)).toEqual(["d", "b"]);
  });
});
