import { describe, expect, it } from "vitest";
import { breakdown, fmtTokens, fmtUsd, lastMonths, monthLabel, monthTotals, purposeLabel, unlogged, type CostRow } from "@/lib/domain/costs";

const row = (month: string, purpose: string, model: string, costUsd: number, calls = 1): CostRow => ({ month, purpose, model, calls, tokensIn: 100, tokensOut: 10, cachedTokens: 0, costUsd });

describe("running costs (SPEC §15.21)", () => {
  it("lists the last months newest first, across a year end", () => {
    expect(lastMonths("2027-02", 4)).toEqual(["2027-02", "2027-01", "2026-12", "2026-11"]);
    expect(monthLabel("2026-12")).toBe("Dec 2026");
  });

  it("totals each month and shows an empty month as 0", () => {
    const rows = [row("2026-12", "ask", "m1", 1.5, 3), row("2026-12", "news", "m2", 0.5), row("2026-10", "ask", "m1", 2)];
    expect(monthTotals(rows, ["2026-12", "2026-11", "2026-10"])).toEqual([
      { month: "2026-12", calls: 4, costUsd: 2 },
      { month: "2026-11", calls: 0, costUsd: 0 },
      { month: "2026-10", calls: 1, costUsd: 2 },
    ]);
  });

  it("splits one month by feature or model, largest first", () => {
    const rows = [row("2026-12", "ask", "m1", 1), row("2026-12", "ask", "m2", 2), row("2026-12", "news", "m1", 0.5), row("2026-11", "news", "m1", 9)];
    const byPurpose = breakdown(rows, "2026-12", "purpose");
    expect(byPurpose.map((l) => [l.label, l.costUsd, l.calls])).toEqual([
      ["Ask", 3, 2],
      ["Portfolio news", 0.5, 1],
    ]);
    expect(breakdown(rows, "2026-12", "model").map((l) => l.key)).toEqual(["m2", "m1"]);
  });

  it("drills a feature into its models and a model into its features, shares against the month's whole cost", () => {
    const rows = [row("2026-12", "numbers", "opus", 6, 2), row("2026-12", "numbers", "flash", 1), row("2026-12", "news", "flash", 3)];
    const [top, next] = breakdown(rows, "2026-12", "purpose");
    expect(top?.key).toBe("numbers");
    expect(top?.share).toBeCloseTo(0.7);
    expect(top?.parts.map((p) => [p.key, p.costUsd, p.calls])).toEqual([
      ["opus", 6, 2],
      ["flash", 1, 1],
    ]);
    expect(top?.parts[0]?.share).toBeCloseTo(0.6);
    expect(next?.parts.map((p) => p.key)).toEqual(["flash"]);
    const flash = breakdown(rows, "2026-12", "model").find((l) => l.key === "flash");
    expect(flash?.parts.map((p) => p.label)).toEqual(["Portfolio news", "Company numbers (format, business map, page plan)"]);
    expect(flash?.tokensIn).toBe(200);
  });

  it("formats token counts", () => {
    expect([fmtTokens(950), fmtTokens(1234), fmtTokens(5000), fmtTokens(34_000), fmtTokens(1_250_000), fmtTokens(12_000_000)]).toEqual(["950", "1.2k", "5k", "34k", "1.3M", "12M"]);
  });

  it("keeps an unknown stored purpose under its own name", () => {
    expect(purposeLabel("old_job")).toBe("old_job");
  });

  it("never shows a negative unlogged amount", () => {
    expect(unlogged(45.1, 40)).toBe(5.1);
    expect(unlogged(1, 1.2)).toBe(0);
  });

  it("formats dollars, keeping small amounts visible", () => {
    expect(fmtUsd(0)).toBe("US$0.00");
    expect(fmtUsd(0.004)).toBe("US$0.004");
    expect(fmtUsd(0.45)).toBe("US$0.45");
    expect(fmtUsd(1234.5)).toBe("US$1,234.50");
  });
});
