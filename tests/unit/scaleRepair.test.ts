import { describe, expect, it } from "vitest";
import { farPeriods, otherBasis, sameValue, type Asked, scaleRepairs, tenFactor, twinPairs, type RepairLine, type ScaleLine } from "@/lib/domain/scaleRepair";

// Power-of-ten slips and lines kept twice (SPEC §15.18, review of 2026-12-03). Made-up figures, never a company's.
const sl = (p: Partial<ScaleLine> & Pick<ScaleLine, "id" | "values">): ScaleLine => ({ label: p.id, unit: "INR_CR", unitLabel: null, kind: "STOCK", std: null, entity: "", ...p });
const rl = (p: Partial<RepairLine> & Pick<RepairLine, "id" | "values">): RepairLine => {
  const base = sl(p);
  const fileOf = p.fileOf ?? Object.fromEntries(Object.keys(p.values).map((k) => [k, "new"]));
  const readings = p.readings ?? Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k, [{ value: v, fileId: fileOf[k] ?? "new" }]]));
  return { ...base, fileOf, readings };
};
const Q = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4"];
const series = (xs: number[]) => Object.fromEntries(xs.map((v, i) => [Q[i] as string, v]));

describe("power-of-ten factors", () => {
  it("finds 10, 100 and 1000 either way, within 2%", () => {
    expect(tenFactor(9977, 998)).toBe(10);
    expect(tenFactor(26.2, 2615)).toBe(0.01);
    expect(tenFactor(100, 50)).toBeNull();
    expect(tenFactor(-10, 1)).toBeNull();
  });
  it("tells a different basis by name", () => {
    expect(otherBasis("Gross Revenues – AMC", "Net Revenues – AMC")).toBe(true);
    expect(otherBasis("Tickertape revenue (cash flow)", "Tickertape revenue")).toBe(true);
    expect(otherBasis("Transaction", "Net Revenues – Transaction-based")).toBe(false);
  });
});

describe("lines kept twice", () => {
  it("joins lines with the same figures whatever their names, counts compared in their own units", () => {
    const pairs = twinPairs([
      sl({ id: "investors (000s)", unit: "NUM", unitLabel: "# (000s)", values: series([1900, 2000, 2100, 2200]) }),
      sl({ id: "investors (lakhs)", unit: "NUM", unitLabel: "# lakhs", values: series([19, 20, 21, 22]) }),
      sl({ id: "orders", unit: "NUM", values: series([19, 20, 21, 22]) }),
    ]);
    expect(pairs.map((p) => [p.a, p.b])).toEqual([["investors (000s)", "investors (lakhs)"]]);
  });
  it("joins a line a reader cut by ten in three periods or more, never on two", () => {
    expect(twinPairs([sl({ id: "a", values: series([200, 210, 220, 230]) }), sl({ id: "b", values: series([20, 21, 22, 23]) })])).toHaveLength(1);
    expect(twinPairs([sl({ id: "a", values: { FY26: 32_340, "FY26-Q4": 32_340 } }), sl({ id: "b", values: { FY26: 32.5, "FY26-Q4": 32.5 } })])).toHaveLength(0);
  });
  it("keeps apart a different basis, one equation's members, lines far apart in a period, and flows from balances", () => {
    const a = sl({ id: "Gross revenue", kind: "FLOW", values: series([10, 11, 12, 13]) });
    expect(twinPairs([a, sl({ id: "Net revenue", kind: "FLOW", values: series([10, 11, 12, 13]) })])).toHaveLength(0);
    expect(twinPairs([a, sl({ id: "Gross b", kind: "FLOW", values: series([10, 11, 12, 13]) })], () => true)).toHaveLength(0);
    expect(twinPairs([a, sl({ id: "Gross c", kind: "FLOW", values: series([10, 11, 12, 30]) })])).toHaveLength(0);
    expect(twinPairs([a, sl({ id: "Gross d", values: series([10, 11, 12, 13]) })])).toHaveLength(0);
  });
  it("needs three in four periods to agree within each grain (months alike can hide quarters that differ)", () => {
    const months = { "2025-04": 3, "2025-05": 3.1, "2025-06": 3.2, "2025-07": 3.3 };
    const a = sl({ id: "Gross revenue", kind: "FLOW", values: { ...months, ...series([46, 51, 54, 53]) } });
    const b = sl({ id: "Gross platform", kind: "FLOW", values: { ...months, ...series([39.5, 42.9, 54, 53]) } });
    expect(twinPairs([a, b])).toHaveLength(0);
  });
  it("never joins with one period more than 25% apart (57k vs 206k subscriptions), and forgives a file that rounds", () => {
    const subs = sl({ id: "subs", values: { "FY25-Q4": 206, ...series([194.3, 187.9, 186.7, 195.8]) } });
    const other = sl({ id: "subs b", values: { "FY25-Q4": 57, ...series([194, 188, 187, 196]) } });
    expect(twinPairs([subs, other])).toHaveLength(0);
    expect(twinPairs([subs, other], undefined, { oneFar: true })).toHaveLength(1); // the old rule, for the dry run's list
    expect(farPeriods(subs, other)).toEqual(["FY25-Q4"]);
    expect(twinPairs([subs, sl({ id: "subs c", values: { "FY25-Q4": 206, ...series([194, 188, 187, 196]) } })])).toHaveLength(1);
    // Up to 25% apart is the same line restated (Direct Costs 0.50 and 0.46)
    expect(farPeriods(sl({ id: "dc", kind: "FLOW", values: series([0.5, 1, 1.9]) }), sl({ id: "dc b", kind: "FLOW", values: series([0.46, 0.93, 1.85]) }))).toEqual([]);
    expect(twinPairs([sl({ id: "credit", kind: "FLOW", values: series([0.85, 1.08, 1.18, 1.27]) }), sl({ id: "credit total", kind: "FLOW", values: series([0.9, 1.1, 1.2, 1.3]) })])).toHaveLength(1);
    const months = (xs: number[]) => Object.fromEntries(xs.map((v, i) => [`2026-0${i + 7}`, v]));
    expect(twinPairs([sl({ id: "m", kind: "FLOW", values: months([0.52, 0.5629, 0.62]) }), sl({ id: "m rounded", kind: "FLOW", values: months([0.5, 0.6, 0.6]) })])).toHaveLength(1);
    expect(sameValue(0.52, 0.6, "INR_CR")).toBe(false);
    expect(sameValue(52, 50, "NUM")).toBe(false); // whole numbers: no rounding allowance
  });
  it("gives a line twin to a total and to its part to the total", () => {
    const total = sl({ id: "book", values: series([264, 336, 363, 421]) });
    const part = sl({ id: "book sourced", values: series([264, 336, 363, 420]) });
    const assets = sl({ id: "credit assets", values: series([26.4, 33.6, 36.3, 42.1]) });
    const pairs = twinPairs([total, part, assets], (x, y) => [x, y].sort().join() === "book,book sourced");
    expect(pairs.map((p) => [p.a, p.b].sort())).toEqual([["book", "credit assets"]]);
  });
});

describe("power-of-ten slips", () => {
  it("shows the reading that ties with its sum, whatever file the source rules prefer", () => {
    const parts = rl({ id: "P", values: { "FY26-Q1": 100 } });
    const lines = [
      rl({ id: "T", values: { "FY26-Q1": 300 } }),
      parts,
      rl({ id: "X", values: { "FY26-Q1": 20 }, readings: { "FY26-Q1": [{ value: 20, fileId: "new" }, { value: 200, fileId: "old" }] } }),
    ];
    const r = scaleRepairs(lines, [{ parentId: "T", children: [{ id: "P", sign: 1 }, { id: "X", sign: 1 }] }]);
    expect(r).toEqual([{ lineId: "X", period: "FY26-Q1", from: 20, value: 200, fileId: "old", reading: true, why: "EQUATION" }]);
  });
  it("trusts no equation whose other figures are also in doubt: a total and its parts cut together show the larger, then the sum decides the last", () => {
    const two = (small: number, big: number) => ({ "FY26-Q1": [{ value: small, fileId: "new" }, { value: big, fileId: "old" }] });
    const lines = [
      rl({ id: "T", values: { "FY26-Q1": 3381 }, readings: two(3381, 33809) }),
      rl({ id: "F", values: { "FY26-Q1": 998 }, readings: two(998, 9977) }),
      rl({ id: "N", values: { "FY26-Q1": 2383 }, readings: two(2383, 23832) }),
    ];
    const r = scaleRepairs(lines, [{ parentId: "T", children: [{ id: "F", sign: 1 }, { id: "N", sign: 1 }] }]);
    expect(Object.fromEntries(r.map((x) => [x.lineId, [x.value, x.why]]))).toEqual({ T: [33809, "LARGER"], F: [9977, "LARGER"], N: [23832, "EQUATION"] });
    // Every company but smallcase (2026-12-03): no larger-reading rule; all three are left to a person.
    const asked: Asked[] = [];
    expect(scaleRepairs(lines, [{ parentId: "T", children: [{ id: "F", sign: 1 }, { id: "N", sign: 1 }] }], { larger: false, asked })).toEqual([]);
    expect(asked.map((a) => [a.lineId, a.period, a.values])).toEqual([
      ["T", "FY26-Q1", [3381, 33809]],
      ["F", "FY26-Q1", [998, 9977]],
      ["N", "FY26-Q1", [2383, 23832]],
    ]);
  });
  it("converts a figure with no other reading when only that ties, and the rest of the same file's row", () => {
    const lines = [
      // The equation ties as the older files give it (FY26), so it can prove a conversion.
      rl({ id: "T", values: { "FY27-Q2": 40_000, "FY26-Q3": 35_000, "FY26-Q4": 37_000 } }),
      rl({ id: "N", values: { "FY27-Q2": 28_500, "FY26-Q3": 25_000, "FY26-Q4": 26_000 } }),
      rl({
        id: "F",
        values: { "FY27-Q2": 1_150, "2026-09": 1_150, "2026-08": 1_140, "FY26-Q3": 10_000, "FY26-Q4": 11_000 },
        fileOf: { "FY27-Q2": "new", "2026-09": "new", "2026-08": "new", "FY26-Q3": "old", "FY26-Q4": "old" },
      }),
    ];
    const r = scaleRepairs(lines, [{ parentId: "T", children: [{ id: "F", sign: 1 }, { id: "N", sign: 1 }] }]);
    const f = Object.fromEntries(r.map((x) => [x.period, [Math.round(x.value), x.why, x.reading]]));
    expect(f).toEqual({ "FY27-Q2": [11_500, "EQUATION", false], "2026-09": [11_500, "ROW", false], "2026-08": [11_400, "ROW", false] });
  });
  it("leaves a count's odd reading to its own other periods", () => {
    const l = rl({
      id: "investors",
      unit: "NUM",
      unitLabel: "# (000s)",
      values: { ...series([2210, 2335, 2480, 2615]), "FY27-Q1": 2750 },
      readings: { "FY26-Q4": [{ value: 2615, fileId: "new" }, { value: 26.2, fileId: "old" }] },
    });
    expect(scaleRepairs([l], [])).toEqual([]); // 2,615 fits; 26.2 is the slip, kept in the history only (made-up figures)
    const odd = rl({ ...l, values: { ...l.values, "FY26-Q4": 26.2 }, fileOf: { "FY26-Q4": "old" } });
    expect(scaleRepairs([odd], []).map((x) => [x.value, x.why])).toEqual([[2615, "SERIES"]]);
  });
  it("trusts other files' figures over an equation, never the converted file's own", () => {
    const months = (xs: number[]) => Object.fromEntries(xs.map((v, i) => [`2025-0${i + 1}`, v]));
    const eq = [{ parentId: "T", children: [{ id: "A", sign: 1 }, { id: "B", sign: 1 }] }];
    // B's other months (another file) are near 0.7: 7.4 in March is no slip, whatever the equation says.
    const off = [
      rl({ id: "T", values: { "2025-01": 1.3, "2025-02": 1.32, "2025-03": 8 } }),
      rl({ id: "A", values: { "2025-01": 0.6, "2025-02": 0.6, "2025-03": 0.6 } }),
      rl({ id: "B", values: months([0.7, 0.72, 0.74, 0.71]), fileOf: { "2025-01": "old", "2025-02": "old", "2025-03": "new", "2025-04": "old" } }),
    ];
    expect(scaleRepairs(off, eq)).toEqual([]);
    // A file that cut its whole row: its own months agree with each other and say nothing; another file's do.
    const cut = [
      rl({ id: "T", values: { "2025-01": 119, "2025-02": 121, "2025-04": 120 } }),
      rl({ id: "A", values: { "2025-01": 9, "2025-02": 9, "2025-04": 9 } }),
      rl({
        id: "B",
        values: { ...months([110, 112, 11.2, 11.1]) },
        fileOf: { "2025-01": "old", "2025-02": "old", "2025-03": "new", "2025-04": "new" },
      }),
    ];
    expect(scaleRepairs(cut, eq).map((x) => [x.period, Math.round(x.value), x.why])).toEqual([
      ["2025-04", 111, "EQUATION"],
      ["2025-03", 112, "ROW"],
    ]);
  });
  it("takes no proof from an equation that fails as the files give it more often than it ties (a formula on the wrong row)", () => {
    const lines = [
      rl({ id: "T", values: { "FY26-Q1": 300, "FY26-Q2": 50, "FY26-Q3": 70 } }),
      rl({ id: "A", values: { "FY26-Q1": 100, "FY26-Q2": 1, "FY26-Q3": 2 } }),
      rl({ id: "B", values: { "FY26-Q1": 20, "FY26-Q2": 2, "FY26-Q3": 3 } }),
    ];
    expect(scaleRepairs(lines, [{ parentId: "T", children: [{ id: "A", sign: 1 }, { id: "B", sign: 1 }] }])).toEqual([]);
  });
  it("never converts a figure the equation takes away", () => {
    const lines = [
      rl({ id: "CM", values: { "FY26-Q1": 9, "FY26-Q2": 9, "2026-01": 1 } }),
      rl({ id: "R", values: { "FY26-Q1": 10, "FY26-Q2": 10, "2026-01": 10 } }),
      rl({ id: "C", values: { "FY26-Q1": 1, "FY26-Q2": 1, "2026-01": 0.9 } }),
    ];
    expect(scaleRepairs(lines, [{ parentId: "CM", children: [{ id: "R", sign: 1 }, { id: "C", sign: -1 }] }])).toEqual([]);
  });
  it("never converts a part too small to matter (under 5% of its total)", () => {
    const lines = [
      rl({ id: "T", values: { "FY26-Q1": 10, "FY26-Q2": 10, "FY26-Q3": 10 } }),
      rl({ id: "A", values: { "FY26-Q1": 9.5, "FY26-Q2": 9.9, "FY26-Q3": 9.9 } }),
      rl({ id: "tiny", values: { "FY26-Q1": 0.05, "FY26-Q2": 0.1, "FY26-Q3": 0.1 } }),
    ];
    expect(scaleRepairs(lines, [{ parentId: "T", children: [{ id: "A", sign: 1 }, { id: "tiny", sign: 1 }] }])).toEqual([]);
  });
  it("never moves a figure that ties as it is", () => {
    const lines = [rl({ id: "T", values: { "FY26-Q1": 30 } }), rl({ id: "A", values: { "FY26-Q1": 10 } }), rl({ id: "B", values: { "FY26-Q1": 20 } })];
    expect(scaleRepairs(lines, [{ parentId: "T", children: [{ id: "A", sign: 1 }, { id: "B", sign: 1 }] }])).toEqual([]);
  });
});
