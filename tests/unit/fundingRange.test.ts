import { describe, expect, it } from "vitest";
import {
  customKey,
  customProblem,
  fundingPeriodZ,
  isRangeKey,
  periodFromQuery,
  prevRangeLabel,
  prevRangeOf,
  rangeLabel,
  rangeOf,
  windowsBefore,
} from "@/lib/domain/fundingRange";

const today = "2026-12-10";

describe("funding ranges (SPEC §15.16.2)", () => {
  it("quick ranges end today and count calendar days", () => {
    expect(rangeOf("L30", today)).toEqual(["2026-11-11", "2026-12-11"]);
    expect(rangeOf("L90", today)).toEqual(["2026-09-12", "2026-12-11"]);
    expect(rangeOf("L180", today)).toEqual(["2026-06-12", "2026-12-11"]);
    expect(rangeOf("YTD", today)).toEqual(["2026-01-01", "2026-12-11"]);
    expect(rangeOf("YTD", "2027-01-01")).toEqual(["2027-01-01", "2027-01-02"]);
  });

  it("custom ranges include both days and refuse bad pairs", () => {
    expect(rangeOf(customKey("2026-09-01", "2026-09-30"), today)).toEqual(["2026-09-01", "2026-10-01"]);
    expect(rangeOf(customKey("2026-10-01", "2026-09-30"), today)).toBeNull();
    expect(rangeOf(customKey("2026-12-01", "2026-12-11"), today)).toBeNull();
    expect(rangeOf(customKey("2026-02-30", "2026-03-01"), today)).toBeNull();
    expect(rangeOf("2026-11", today)).toBeNull();
    expect(customProblem("2026-10-01", "2026-09-30", today)).toBe("Pick a from date on or before the to date.");
    expect(customProblem("2026-12-01", "2026-12-11", today)).toBe("Pick a to date no later than today.");
    expect(customProblem("2024-12-10", today, today)).toBe("Pick a range of at most two years.");
    expect(customProblem("", today, today)).toBe("Pick both dates.");
    expect(customProblem("2024-12-11", today, today)).toBeNull();
  });

  it("compares with the same number of days before, or last year for year to date", () => {
    expect(prevRangeOf("L30", ["2026-11-11", "2026-12-11"])).toEqual(["2026-10-12", "2026-11-11"]);
    expect(prevRangeOf("YTD", ["2026-01-01", "2026-12-11"])).toEqual(["2025-01-01", "2025-12-11"]);
    expect(prevRangeLabel("L90", ["2026-09-12", "2026-12-11"])).toBe("the 3 months before");
    expect(prevRangeLabel(customKey("2026-09-01", "2026-10-15"), ["2026-09-01", "2026-10-16"])).toBe("the 45 days before");
  });

  it("gives the radar windows of the same length, newest first", () => {
    expect(windowsBefore(["2026-11-11", "2026-12-11"], 2)).toEqual([
      ["2026-10-12", "2026-11-11"],
      ["2026-09-12", "2026-10-12"],
    ]);
  });

  it("labels ranges in sentence case with an en dash", () => {
    expect(rangeLabel("L90")).toBe("Last 3 months");
    expect(rangeLabel(customKey("2026-09-01", "2026-12-10"))).toBe("1 Sep – 10 Dec 2026");
    expect(rangeLabel(customKey("2025-12-20", "2026-01-05"))).toBe("20 Dec 2025 – 5 Jan 2026");
  });

  it("accepts only known period keys", () => {
    for (const ok of ["2026-11", "2026-W48", "L30", "L90", "L180", "YTD", "2026-09-01..2026-12-10"]) expect(fundingPeriodZ.safeParse(ok).success).toBe(true);
    for (const bad of ["", "L60", "2026-1", "ytd", "2026-09-01..", "x".repeat(40)]) expect(fundingPeriodZ.safeParse(bad).success).toBe(false);
    expect(isRangeKey("L90")).toBe(true);
    expect(isRangeKey("2026-11")).toBe(false);
    expect(periodFromQuery("?view=funding&period=L180")).toBe("L180");
    expect(periodFromQuery("?view=funding&period=javascript:x")).toBeNull();
    expect(periodFromQuery("?view=funding")).toBeNull();
  });
});
