import { describe, expect, it } from "vitest";
import { fills, latestMis, periodEnd, proves, renameFits, ties } from "@/lib/domain/latestFormat";

// Made-up figures only.
describe("latest MIS format (SPEC §15.18)", () => {
  it("knows where a period ends", () => {
    expect(periodEnd("2026-07")).toBe("2026-07");
    expect(periodEnd("FY27-Q2")).toBe("2026-09");
    expect(periodEnd("FY26-Q4")).toBe("2026-03");
    expect(periodEnd("FY27-H1")).toBe("2026-09");
    expect(periodEnd("FY26")).toBe("2026-03");
    expect(periodEnd("YTD-2026-10")).toBe("2026-10");
    expect(periodEnd("junk")).toBeNull();
  });

  it("picks the MIS that reaches furthest, the later upload on a tie, never a statement", () => {
    const f = (fileId: string, source: string, periods: string[], uploadedAt: string) => ({ fileId, source, periods, uploadedAt });
    expect(latestMis([f("a", "MIS", ["2026-08"], "2026-09-01"), f("b", "MIS", ["2026-10", "FY27-Q2"], "2026-11-01"), f("c", "STATEMENT", ["FY27"], "2026-12-01")])).toBe("b");
    expect(latestMis([f("a", "MIS", ["2026-10"], "2026-11-01"), f("b", "MIS", ["FY27-Q2", "2026-10"], "2026-11-05")])).toBe("b");
    expect(latestMis([f("c", "RESULT", ["FY27-Q2"], "2026-11-01")])).toBeNull();
  });

  it("ties within 2% or rounding", () => {
    expect(ties(100, 101.5)).toBe(true);
    expect(ties(100, 103)).toBe(false);
    expect(ties(0.02, 0.06)).toBe(true);
  });

  it("proves a mapping only when every shared period adds up, in at least two", () => {
    const target = { "2025-04": 10, "2025-05": 12, "2025-06": 11 };
    const rf = { "2025-04": 6, "2025-05": 7, "2025-06": 6, "2025-03": 5 };
    const fourG = { "2025-04": 4, "2025-05": 5, "2025-06": 5, "2025-03": 3 };
    expect(proves(target, [rf, fourG])).toEqual({ ok: true, shared: 3, tied: 3 });
    expect(proves(target, [rf]).ok).toBe(false); // one part only: doesn't add up
    expect(proves({ "2025-04": 10 }, [rf, fourG]).ok).toBe(false); // one coincidence is no proof
    expect(proves({ ...target, "2025-07": 20 }, [{ ...rf, "2025-07": 5 }, { ...fourG, "2025-07": 5 }]).ok).toBe(false); // one period off
  });

  it("keeps a rename (no shared period) only when the old figures are the same size", () => {
    const target = { "FY27-Q1": 10, "FY27-Q2": 12, "FY26-Q4": 11 };
    expect(renameFits(target, [{ "FY26-Q1": 9, "FY26-Q2": 10 }])).toEqual({ ok: true, periods: 2 });
    expect(renameFits(target, [{ "FY26-Q1": 90, "FY26-Q2": 100 }]).ok).toBe(false); // 10x: a slip or a total
    expect(renameFits(target, [{ "FY27-Q1": 10, "FY26-Q1": 9 }]).ok).toBe(false); // shares a period: must be proved instead
    expect(renameFits({ "FY27-Q1": 10 }, [{ "FY26-Q1": 9 }]).ok).toBe(false); // one figure is no size
  });

  it("fills only the periods the target has none for, and only where every part has one", () => {
    const target = { "2025-04": 10 };
    const a = { "2025-03": 5, "2025-04": 6, "2025-02": 1 };
    const b = { "2025-03": 3, "2025-04": 4 };
    expect(fills(target, [a, b])).toEqual([{ period: "2025-03", value: 8 }]);
    expect(fills(target, [a, b], (p) => p === "2025-03" || p === "2025-04")).toEqual([]);
  });
});
