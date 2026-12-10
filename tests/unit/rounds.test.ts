import { describe, expect, it } from "vitest";
import { checkRound, holdingOf, latestValuation, portfolioSummary, type RoundFigures } from "@/lib/domain/portfolio";
import { checkFillRow, fillFigure, type FillRow, type StoredRound } from "@/lib/domain/roundsFill";
import { applyFilters, emptyFilters, queryToView, viewToQuery } from "@/lib/domain/view";
import type { CompanyRow } from "@/lib/domain/types";

// Made-up figures only (SPEC §15.1, Prompt 18).
const primary = (p: Partial<RoundFigures> = {}): RoundFigures => ({
  type: "PRIMARY",
  amount: 10,
  preMoney: 90,
  roundSize: 10,
  postMoney: null,
  valuation: null,
  stakePct: null,
  ...p,
});
const secondary = (p: Partial<RoundFigures> = {}): RoundFigures => ({
  type: "SECONDARY",
  amount: 5,
  preMoney: null,
  roundSize: null,
  postMoney: null,
  valuation: 250,
  stakePct: null,
  ...p,
});

describe("checkRound: primary", () => {
  it("fills post-money as pre-money + round size", () => {
    const c = checkRound(primary());
    expect(c.autoPostMoney).toBe(100);
    expect(c.postMoney).toBe(100);
    expect(c.impliedStake).toBe(10);
    expect(c.warnings).toEqual([]);
    expect(c.problems).toEqual([]);
  });

  it("lets an entered post-money override, warning past 1%", () => {
    expect(checkRound(primary({ postMoney: 100.9 })).warnings).toEqual([]);
    const c = checkRound(primary({ postMoney: 102 }));
    expect(c.postMoney).toBe(102);
    expect(c.warnings).toHaveLength(1);
    expect(c.warnings[0]).toMatch(/more than 1%/);
    expect(c.problems).toEqual([]);
  });

  it("warns when the stake is more than 0.5 points off the implied one", () => {
    expect(checkRound(primary({ stakePct: 10.4 })).warnings).toEqual([]);
    const c = checkRound(primary({ stakePct: 11 }));
    expect(c.warnings).toEqual([expect.stringMatching(/0\.5 points/)]);
    expect(c.problems).toEqual([]);
  });

  it("refuses a valuation on a primary and negative figures", () => {
    expect(checkRound(primary({ valuation: 100 })).problems).toEqual([expect.stringMatching(/secondaries only/)]);
    expect(checkRound(primary({ roundSize: -1 })).problems[0]).toMatch(/0 or more/);
  });

  it("works without pre-money or round size", () => {
    const c = checkRound(primary({ preMoney: null, roundSize: null }));
    expect(c.postMoney).toBeNull();
    expect(c.impliedStake).toBeNull();
    expect(c.problems).toEqual([]);
  });
});

describe("checkRound: secondary", () => {
  it("implies stake = amount ÷ valuation", () => {
    const c = checkRound(secondary());
    expect(c.impliedStake).toBe(2);
    expect(c.postMoney).toBeNull();
    expect(c.problems).toEqual([]);
  });

  it("needs a valuation and nothing of a primary's", () => {
    expect(checkRound(secondary({ valuation: null })).problems).toEqual([expect.stringMatching(/valuation/)]);
    expect(checkRound(secondary({ preMoney: 100 })).problems[0]).toMatch(/no pre-money/);
    expect(checkRound(secondary({ roundSize: 5 })).problems[0]).toMatch(/no pre-money/);
  });

  it("warns on a stake off the implied one", () => {
    expect(checkRound(secondary({ stakePct: 3 })).warnings).toHaveLength(1);
  });
});

describe("latest valuation", () => {
  it("is the latest primary's post-money, or a newer secondary's valuation", () => {
    const a = { ...primary(), date: "2024-04-01" };
    const b = { ...primary({ preMoney: 190, roundSize: 20 }), date: "2025-04-01" };
    const s = { ...secondary(), date: "2025-01-01" };
    expect(latestValuation([a, b, s])).toEqual({ value: 210, date: "2025-04-01", type: "PRIMARY" });
    const s2 = { ...secondary({ valuation: 400 }), date: "2025-09-01" };
    expect(latestValuation([a, b, s, s2])).toEqual({ value: 400, date: "2025-09-01", type: "SECONDARY" });
  });

  it("skips rounds without the figure", () => {
    expect(latestValuation([{ ...primary({ preMoney: null }), date: "2025-01-01" }])).toBeNull();
  });
});

describe("type split and rounds to confirm", () => {
  const h = holdingOf([
    { date: "2024-01-01", amount: 10, fund: "Hedgehogs", type: "PRIMARY", typeChecked: true },
    { date: "2025-01-01", amount: 4, fund: "Hedgehogs", type: "SECONDARY", typeChecked: true },
    { date: "2025-06-01", amount: 6, fund: "Sambhav" },
  ]);

  it("counts primaries and secondaries alike in the total, and splits them", () => {
    expect(h.invested).toBe(20);
    expect(h.byType).toEqual({ PRIMARY: 16, SECONDARY: 4 });
    expect(h.unconfirmed).toBe(1);
    expect(h.unconfirmedByFund).toMatchObject({ Hedgehogs: 0, Sambhav: 1 });
    expect(portfolioSummary([{ sector: null, holding: h }])).toMatchObject({ invested: 20, byType: { PRIMARY: 16, SECONDARY: 4 }, unconfirmed: 1 });
  });

  const row = (id: string, holding: CompanyRow["holding"]) => ({ id, name: id, status: "INVESTED", holding }) as unknown as CompanyRow;
  const done = holdingOf([{ date: "2024-01-01", amount: 1, fund: "Hedgehogs", typeChecked: true }]);

  it("filters to companies with rounds to confirm, and keeps it in the URL", () => {
    const f = { ...emptyFilters(), toConfirm: true };
    expect(applyFilters([row("a", h), row("b", done)], f).map((c) => c.id)).toEqual(["a"]);
    const q = viewToQuery({ tab: "invested", f, sort: "amount-high" } as Parameters<typeof viewToQuery>[0]);
    expect(q).toContain("confirm=1");
    expect(queryToView(new URLSearchParams(q)).f.toConfirm).toBe(true);
  });

  it("shows a fund's own split and count in the fund view", () => {
    const [c] = applyFilters([row("a", h)], { ...emptyFilters(), fund: "Hedgehogs" });
    expect(c.holding).toMatchObject({ invested: 14, byType: { PRIMARY: 10, SECONDARY: 4 }, unconfirmed: 0 });
  });
});

describe("rounds fill: import checks", () => {
  const stored = new Map<string, StoredRound>([
    ["r1", { id: "r1", amount: 10, preMoney: 90, stakePct: 10, type: "PRIMARY" }],
    ["r2", { id: "r2", amount: 5, preMoney: null, stakePct: null, type: "PRIMARY" }],
    ["r3", { id: "r3", amount: 5, preMoney: 80, stakePct: null, type: "PRIMARY" }],
  ]);
  const fill = (p: Partial<FillRow>): FillRow => ({ roundId: "r1", type: null, postMoney: null, roundSize: null, valuation: null, source: null, ...p });
  const check = (p: Partial<FillRow>) => checkFillRow(fill(p), stored, new Set());

  it("reads figure cells", () => {
    expect(fillFigure(" 1,250.5 ")).toBe(1250.5);
    expect(fillFigure("")).toBeNull();
    expect(fillFigure("abc")).toBe("bad");
    expect(fillFigure(-3)).toBe(-3);
  });

  it("matches by roundId only", () => {
    expect(check({ roundId: null })).toMatchObject({ status: "refused", reasons: [expect.stringMatching(/No roundId/)] });
    expect(check({ roundId: "nope", type: "Primary", source: "SHA" })).toMatchObject({ status: "refused", reasons: ["Unknown roundId."] });
    const seen = new Set<string>();
    checkFillRow(fill({ type: "Primary", source: "SHA" }), stored, seen);
    expect(checkFillRow(fill({ type: "Primary", source: "SHA" }), stored, seen).status).toBe("refused");
  });

  it("skips a blank row", () => {
    expect(check({})).toEqual({ status: "empty", roundId: "r1" });
  });

  it("fills a primary: type confirmed, post-money from pre-money + round size", () => {
    expect(check({ type: "Primary", roundSize: 10, source: "SHA" })).toEqual({
      status: "ok",
      roundId: "r1",
      source: "SHA",
      update: { type: "PRIMARY", typeChecked: true, postMoney: 100, roundSize: 10 },
      warnings: [],
    });
  });

  it("reports a differing stake as a warning, never overwriting it", () => {
    const r = check({ type: "primary", postMoney: 125, source: "cap table" });
    expect(r).toMatchObject({ status: "warning", source: "Cap table", update: { postMoney: 125 } });
    expect(r.status === "warning" && r.update).not.toHaveProperty("stakePct");
  });

  it("fills a secondary with its valuation", () => {
    expect(check({ roundId: "r2", type: "Secondary", valuation: 250, source: "SPA" })).toMatchObject({
      status: "ok",
      update: { type: "SECONDARY", typeChecked: true, valuation: 250 },
    });
  });

  it("refuses a secondary with pre-money or round size", () => {
    expect(check({ roundId: "r3", type: "Secondary", valuation: 200, source: "SPA" }).status).toBe("refused");
    expect(check({ roundId: "r2", type: "Secondary", valuation: 200, roundSize: 5, source: "SPA" }).status).toBe("refused");
  });

  it("refuses a filled row with no Source, a bad Source, a negative or non-numeric figure", () => {
    expect(check({ type: "Primary" })).toMatchObject({ status: "refused", reasons: [expect.stringMatching(/needs a Source/)] });
    expect(check({ type: "Primary", source: "Email" })).toMatchObject({ status: "refused" });
    expect(check({ type: "Primary", roundSize: -5, source: "SHA" })).toMatchObject({ status: "refused", reasons: [expect.stringMatching(/negative/)] });
    expect(check({ type: "Primary", postMoney: "about 100", source: "SHA" })).toMatchObject({ status: "refused", reasons: [expect.stringMatching(/not a number/)] });
    expect(check({ type: "Tertiary", source: "SHA" })).toMatchObject({ status: "refused" });
  });

  it("leaves the type unconfirmed when Type is blank", () => {
    const r = check({ roundSize: 10, source: "Term sheet" });
    expect(r.status === "ok" && r.update).toEqual({ postMoney: 100, roundSize: 10 });
  });
});
