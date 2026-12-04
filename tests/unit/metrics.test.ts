import { describe, expect, it } from "vitest";
import { findSums, type SumLine } from "@/lib/domain/businessMap";
import { driverTag, type LinkGroup, type LinkItem } from "@/lib/domain/lineLinks";
import { compareSeries, compareUnitKey, metricCatalog, ratioSeries } from "@/lib/domain/metrics";
import type { StatementLine } from "@/lib/domain/statements";

// Links by the figures, the driver tag, the metric list and Compare (SPEC §15.18, 2026-12-04). Made-up figures.
const P = ["FY26-Q1", "FY26-Q2", "FY26-Q3", "FY26-Q4"];
const s = (id: string, vs: number[], p: Partial<SumLine> = {}): SumLine => ({ id, section: "BU", unit: "INR_CR", kind: "FLOW", scale: 1, values: Object.fromEntries(vs.map((v, i) => [P[i] ?? "", v])), ...p });

describe("findSums", () => {
  it("finds the segments that add up to revenue in every period", () => {
    const { found, ambiguous } = findSums([s("rev", [100, 110, 120, 130]), s("a", [60, 65, 70, 75]), s("b", [40, 45, 50, 55]), s("x", [7, 9, 3, 12])]);
    expect(ambiguous).toEqual([]);
    expect(found.find((f) => f.parentId === "rev")).toMatchObject({ children: ["a", "b"], ties: 4, shared: 4 });
  });

  it("keeps the coarsest breakup when a finer one also adds up, and a separate one beside it", () => {
    const lines = [
      s("rev", [100, 110, 120, 130]),
      s("a", [60, 65, 70, 75]),
      s("b", [40, 45, 50, 55]),
      s("a1", [20, 25, 30, 35]),
      s("a2", [40, 40, 40, 40]),
    ];
    const rev = findSums(lines).found.filter((f) => f.parentId === "rev");
    expect(rev[0]?.children).toEqual(["a", "b"]);
    expect(findSums(lines).found.find((f) => f.parentId === "a")?.children).toEqual(["a1", "a2"]);
  });

  it("makes no link when two different sets of the same size tie equally", () => {
    const { found, ambiguous } = findSums([s("rev", [100, 120, 140]), s("a", [60, 70, 80]), s("b", [40, 50, 60]), s("c", [40.5, 50.3, 60.4])]);
    expect(found.some((f) => f.parentId === "rev")).toBe(false);
    expect(ambiguous).toContain("rev");
  });

  it("needs four ties for lines from another section", () => {
    const three = [s("rev", [100, 110, 120]), s("a", [60, 65, 70], { section: "Other" }), s("b", [40, 45, 50], { section: "Other" })];
    expect(findSums(three).found.some((f) => f.parentId === "rev")).toBe(false);
    const four = [s("rev", [100, 110, 120, 130]), s("a", [60, 65, 70, 75], { section: "Other" }), s("b", [40, 45, 50, 55], { section: "Other" })];
    expect(findSums(four).found.some((f) => f.parentId === "rev")).toBe(true);
  });

  it("compares counts in one unit (lakhs and thousands), and never mixes units", () => {
    const users = s("users", [10, 12, 14], { unit: "NUM", scale: 1e5 }); // 10 lakh
    const app = s("app", [600, 700, 800], { unit: "NUM", scale: 1e3 }); // 6 lakh in thousands
    const web = s("web", [4, 5, 6], { unit: "NUM", scale: 1e5 });
    expect(findSums([users, app, web]).found[0]).toMatchObject({ parentId: "users", children: ["app", "web"] });
    const money = s("web", [4, 5, 6]); // ₹ Cr: not a count
    expect(findSums([users, app, money]).found).toEqual([]);
  });

  it("never links months as rows, assets to a liability, or the same line from another table", () => {
    const months = [s("aug", [30, 33, 36], { label: "Aug" }), s("apr", [10, 11, 12], { label: "Apr" }), s("oct", [20, 22, 24], { label: "Oct" })];
    expect(findSums(months).found).toEqual([]);
    const bs = [s("l", [100, 110, 120], { label: "Total liabilities", kind: "STOCK" }), s("fa", [60, 65, 70], { label: "Fixed assets", kind: "STOCK" }), s("ca", [40, 45, 50], { label: "Current assets", kind: "STOCK" })];
    expect(findSums(bs).found).toEqual([]);
    const twin = [s("p", [100, 110, 120], { label: "1 Phase meters (4G)" }), s("q", [80, 85, 90], { label: "1 Phase meters (RF)" }), s("r", [20, 25, 30], { label: "HT meters" })];
    expect(findSums(twin).found).toEqual([]);
  });

  it("never mixes gross and net, or parts from two other tables, and wants a tie more for each part more", () => {
    const gross = [s("g", [100, 110, 120], { label: "Gross revenues" }), s("n1", [60, 65, 70], { label: "Net revenues – A" }), s("n2", [40, 45, 50], { label: "B" })];
    expect(findSums(gross).found).toEqual([]);
    const mixed = [s("t", [100, 110, 120, 130, 140]), s("a", [60, 65, 70, 75, 80], { section: "X" }), s("b", [40, 45, 50, 55, 60], { section: "Y" })];
    expect(findSums(mixed).found).toEqual([]);
    const oneTable = [s("t", [100, 110, 120, 130, 140]), s("a", [60, 65, 70, 75, 80], { section: "X" }), s("b", [40, 45, 50, 55, 60], { section: "X" })];
    expect(findSums(oneTable).found[0]?.children).toEqual(["a", "b"]);
    // Three parts in three periods: not enough (four ties needed).
    const three = [s("t", [100, 110, 120]), s("a", [50, 56, 61]), s("b", [30, 34, 39]), s("c", [20, 20, 20])];
    expect(findSums(three).found).toEqual([]);
  });

  it("never takes a profit line as a part (revenue = costs + EBITDA is not a breakup)", () => {
    const lines = [s("rev", [100, 110, 120]), s("cost", [70, 75, 80], { label: "Total costs" }), s("e", [30, 35, 40], { label: "EBITDA" })];
    expect(findSums(lines).found).toEqual([]);
  });
});

describe("driverTag", () => {
  const g = (id: string, kind: string): LinkGroup => ({ groupId: id, parentId: "R", op: "DRIVER", source: "AI", driverKind: kind, verified: 0, children: [{ id, sign: 1 }] });
  const byId = new Map([
    ["o", { label: "Orders (# lakhs)" }],
    ["p", { label: "AOV" }],
    ["u", { label: "Active users" }],
  ]);
  it("reads volume × price as an equation, else names the drivers", () => {
    expect(driverTag([g("o", "VOLUME"), g("p", "PRICE")], byId)).toBe("= Orders × AOV");
    expect(driverTag([g("u", "BASE"), g("o", "VOLUME")], byId)).toBe("Driven by Active users, Orders");
    expect(driverTag([], byId)).toBeNull();
  });
});

let order = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: p.label ?? "x", section: "P&L", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: order++, values: {}, ...p });
const link = (p: Partial<LinkItem> & Pick<LinkItem, "groupId" | "parentId" | "childId">): LinkItem => ({ op: "SUM", sign: 1, source: "FIGURES", driverKind: null, verified: 4, ...p });

describe("metricCatalog", () => {
  it("says what each line is, its unit, its type and its parent", () => {
    const lines = [
      line({ id: "R", label: "Revenue from operations", std: "REV_OPS" }),
      line({ id: "A", label: "Marketplace" }),
      line({ id: "M", label: "Marketing spend" }),
      line({ id: "E", label: "EBITDA", std: "EBITDA" }),
      line({ id: "O", label: "Orders", unit: "NUM", unitLabel: "# lakhs", section: "KPIs" }),
      line({ id: "B", label: "Loan book", kind: "STOCK" }),
      line({ id: "P", label: "EBITDA margin", unit: "PCT", kind: "RATIO" }),
    ];
    const links = [link({ groupId: "s", parentId: "R", childId: "A" }), link({ groupId: "d", parentId: "R", childId: "O", op: "DRIVER", source: "AI", driverKind: "VOLUME" })];
    const by = new Map(metricCatalog(lines, links).map((m) => [m.id, m]));
    expect(by.get("R")).toMatchObject({ what: "Revenue", unitText: "₹ Cr", type: "Flow", parent: null });
    expect(by.get("A")).toMatchObject({ what: "Segment revenue", parent: "Revenue from operations", parentId: "R" });
    expect(by.get("M")?.what).toBe("Marketing");
    expect(by.get("E")?.what).toBe("EBITDA");
    expect(by.get("O")).toMatchObject({ what: "Volume", unitText: "# lakhs" });
    expect(by.get("B")).toMatchObject({ what: "Balance", type: "Balance" });
    expect(by.get("P")).toMatchObject({ what: "Ratio", unitText: "%", type: "Ratio" });
    expect(metricCatalog(lines, links)[0]?.what).toBe("Revenue");
  });
});

describe("Compare", () => {
  it("keeps one unit as it is, and indexes to 100 at the first common period when units differ", () => {
    const same = compareSeries([
      { label: "Revenue", unitKey: "INR_CR", values: [10, 12] },
      { label: "EBITDA", unitKey: "INR_CR", values: [2, 3] },
    ]);
    expect(same.indexed).toBe(false);
    expect(same.series[1]?.values).toEqual([2, 3]);
    const mixed = compareSeries([
      { label: "Revenue", unitKey: "INR_CR", values: [null, 10, 15] },
      { label: "Orders", unitKey: "NUM:100000", values: [4, 5, 5] },
    ]);
    expect(mixed).toMatchObject({ indexed: true, base: 1 });
    expect(mixed.series[0]?.values).toEqual([null, 100, 150]);
    expect(mixed.series[1]?.values).toEqual([80, 100, 100]);
  });

  it("works out marketing as % of revenue, and revenue per order on orders kept in lakhs", () => {
    const pct = ratioSeries({ label: "Marketing", unit: "INR_CR", values: [2, null, 3] }, { label: "Revenue", unit: "INR_CR", values: [20, 25, 0] });
    expect(pct).toEqual({ label: "Marketing as % of Revenue", unit: "PCT", values: [10, null, null] });
    const per = ratioSeries({ label: "Revenue", unit: "INR_CR", values: [3] }, { label: "Orders (# lakhs)", unit: "NUM", values: [8] });
    expect(per.unit).toBe("INR");
    expect(per.label).toBe("Revenue per orders");
    expect(per.values[0]).toBeCloseTo(37.5, 6); // ₹3 Cr over 8 lakh orders
    expect(compareUnitKey({ unit: "NUM", unitLabel: "# (000s)", label: "Users" })).toBe("NUM:1000");
  });
});
