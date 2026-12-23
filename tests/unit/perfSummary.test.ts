import { describe, expect, it } from "vitest";
import { percentile, summarise, type PerfLine } from "@/lib/domain/perfSummary";

const line = (name: string, totalMs: number, o: Partial<PerfLine> = {}): PerfLine => ({ name, totalMs, dbMs: totalMs / 2, queries: 4, chain: 2, slowest: "company.findMany", failed: false, ...o });

describe("timing summary (SPEC §15.27)", () => {
  it("takes percentiles by nearest rank", () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([5], 90)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
  });
  it("groups by name, heaviest first, with failures and the usual slowest query", () => {
    const g = summarise([
      line("page /", 800),
      line("page /", 1200, { slowest: "fundingDeal.findMany" }),
      line("page /", 1000),
      line("updateFundingDeal", 300, { failed: true }),
    ]);
    expect(g.map((x) => x.name)).toEqual(["page /", "updateFundingDeal"]);
    expect(g[0]).toMatchObject({ count: 3, p50: 1000, p90: 1200, max: 1200, topSlowest: "company.findMany (2×)" });
    expect(g[1]).toMatchObject({ count: 1, failed: 1 });
  });
});
