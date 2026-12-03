import { describe, expect, it } from "vitest";
import { partsScale, tiesEverywhere } from "@/lib/domain/businessMap";
import { breakdowns, linkedIds, rateCells, rateLabel, unitRows, type LinkItem } from "@/lib/domain/lineLinks";
import { buildTable, figure, visibleRows, type StatementLine } from "@/lib/domain/statements";

// Business map drill-downs (SPEC §15.18). Made-up figures, never a company's.
let order = 0;
const line = (p: Partial<StatementLine>): StatementLine => ({ id: p.label ?? "x", section: "Metrics", label: "x", unit: "INR_CR", kind: "FLOW", std: null, entity: "", unitLabel: null, sortOrder: order++, values: {}, ...p });
const link = (p: Partial<LinkItem> & Pick<LinkItem, "groupId" | "parentId" | "childId">): LinkItem => ({ op: "SUM", sign: 1, source: "FORMULA", driverKind: null, verified: 4, ...p });
const Q = ["FY27-Q1", "FY27-Q2"];
const cellsOf = (l: StatementLine) => Q.map((p) => ({ value: figure(l, p)?.value ?? null, how: null, issue: false }));

describe("breakdowns", () => {
  it("shows the formula's breakdown first, the others under it, and drivers in order", () => {
    const links: LinkItem[] = [
      link({ groupId: "ai", parentId: "T", childId: "a", source: "AI", verified: 9 }),
      link({ groupId: "ai", parentId: "T", childId: "b", source: "AI", verified: 9 }),
      link({ groupId: "f", parentId: "T", childId: "c", verified: 2 }),
      link({ groupId: "f", parentId: "T", childId: "d", verified: 2 }),
      link({ groupId: "l", parentId: "T", childId: "e", source: "LAYOUT" }),
      link({ groupId: "l", parentId: "T", childId: "f", source: "LAYOUT" }),
      link({ groupId: "d1", parentId: "T", childId: "base", op: "DRIVER", source: "AI", driverKind: "BASE" }),
      link({ groupId: "d2", parentId: "T", childId: "vol", op: "DRIVER", source: "AI", driverKind: "VOLUME" }),
      link({ groupId: "u", parentId: "X", childId: "T", op: "UNLINK", source: "MANUAL" }),
    ];
    const b = breakdowns(links).get("T");
    expect(b?.main?.groupId).toBe("f");
    expect(b?.others.map((g) => g.groupId)).toEqual(["l", "ai"]);
    expect(b?.drivers.map((g) => g.driverKind)).toEqual(["VOLUME", "BASE"]);
    expect(breakdowns(links).has("X")).toBe(false); // an unlink marker is not a link
    expect(linkedIds(links).has("X")).toBe(false);
  });

  it("puts the team's own breakdown before the workbook's, and the most tied first within a source", () => {
    const links = [
      link({ groupId: "f1", parentId: "T", childId: "a", verified: 2 }),
      link({ groupId: "f2", parentId: "T", childId: "b", verified: 6 }),
      link({ groupId: "m", parentId: "T", childId: "c", source: "MANUAL", verified: 0 }),
    ];
    const b = breakdowns(links).get("T");
    expect(b?.main?.groupId).toBe("m");
    expect(b?.others.map((g) => g.groupId)).toEqual(["f2", "f1"]);
  });
});

describe("implied rates", () => {
  const rev = line({ label: "Fee revenue", values: { "FY27-Q1": 3, "FY27-Q2": 4 } });
  it("annualises revenue on a stock base as a yield", () => {
    const assets = line({ label: "Assets", kind: "STOCK", values: { "FY27-Q1": 600, "FY27-Q2": 800 } });
    const cells = rateCells(rev, assets, "BASE", Q);
    expect(cells.map((c) => c.value)).toEqual([2, 2]); // 3 a quarter on 600 = 2% a year
    expect(rateLabel("BASE", assets)).toBe("Yield, % a year of Assets");
  });
  it("gives a take rate on a flow of money, and rupees per unit on a count", () => {
    const gross = line({ label: "Gross revenue", values: { "FY27-Q1": 12, "FY27-Q2": 16 } });
    expect(rateCells(rev, gross, "GROSS", Q).map((c) => c.value)).toEqual([25, 25]);
    expect(rateLabel("GROSS", gross)).toBe("Take rate %");
    const orders = line({ label: "Number of orders", unit: "NUM", values: { "FY27-Q1": 300_000, "FY27-Q2": 400_000 } });
    // ₹3 Cr over 3 lakh orders = ₹100 an order
    for (const c of rateCells(rev, orders, "VOLUME", Q)) expect(c.value).toBeCloseTo(100, 6);
    expect(rateLabel("VOLUME", orders)).toBe("₹ per orders");
  });
  it("shows no rate for a price driver", () => {
    const fee = line({ label: "Fee per order", unit: "NUM", values: { "FY27-Q1": 5 } });
    expect(rateCells(rev, fee, "PRICE", Q).every((c) => c.value === null)).toBe(true);
  });
});

describe("drill-down rows", () => {
  const total = line({ id: "T", label: "Total assets", kind: "STOCK", values: { "FY27-Q1": 100, "FY27-Q2": 120 } });
  const a = line({ id: "A", label: "Product A", kind: "STOCK", values: { "FY27-Q1": 60, "FY27-Q2": 70 } });
  const b = line({ id: "B", label: "Product B", kind: "STOCK", values: { "FY27-Q1": 40, "FY27-Q2": 50 } });
  const c = line({ id: "C", label: "Fee assets", kind: "STOCK", values: { "FY27-Q1": 90, "FY27-Q2": 100 } });
  const d = line({ id: "D", label: "Other assets", kind: "STOCK", values: { "FY27-Q1": 10, "FY27-Q2": 20 } });
  const all = [total, a, b, c, d];
  const links = [
    link({ groupId: "f", parentId: "T", childId: "A" }),
    link({ groupId: "f", parentId: "T", childId: "B" }),
    link({ groupId: "l", parentId: "T", childId: "C", source: "LAYOUT" }),
    link({ groupId: "l", parentId: "T", childId: "D", source: "LAYOUT" }),
  ];

  it("opens a parent to its formula's parts, with its other breakdown under Other breakdowns", () => {
    const rows = buildTable(all, "ops", Q, new Set(), false, undefined, [], [], links);
    const top = rows.filter((r) => r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Total assets", "Fee assets", "Other assets"]); // C and D are not the default parts
    const t = rows.find((r) => r.id === "T");
    expect(t?.children).toEqual(["A", "B", "T:other"]);
    const other = rows.find((r) => r.id === "T:other");
    expect(other?.label).toBe("Other breakdowns");
    const head = rows.find((r) => r.id === other?.children[0]);
    expect(head?.label).toBe("2 parts, from the labels");
    expect(head?.children.map((id) => rows.find((r) => r.id === id)?.line)).toEqual(["C", "D"]);
    // Closed: only the top rows show; opened: the parts and the other breakdowns' row.
    expect(visibleRows(rows, new Set()).map((r) => r.id)).toEqual(["T", "C", "D"]);
    expect(visibleRows(rows, new Set(["T"])).map((r) => r.id)).toEqual(["T", "A", "B", "T:other", "C", "D"]);
  });

  it("never loops when two links point at each other, and shows a line once", () => {
    const loop = [...links, link({ groupId: "x", parentId: "A", childId: "T" }), link({ groupId: "x", parentId: "A", childId: "B" })];
    const rows = buildTable(all, "ops", Q, new Set(), false, undefined, [], [], loop);
    const ids = rows.filter((r) => !r.id.includes(":")).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("shows a driver under its revenue with the rate it implies", () => {
    const rev = line({ id: "R", label: "Fee revenue", section: "P&L", values: { "FY27-Q1": 3, "FY27-Q2": 4 } });
    const assets = line({ id: "S", label: "Assets", kind: "STOCK", values: { "FY27-Q1": 600, "FY27-Q2": 800 } });
    const rows = buildTable([rev, assets], "pnl", Q, new Set(), false, undefined, [], [], [link({ groupId: "g", parentId: "R", childId: "S", op: "DRIVER", source: "AI", driverKind: "BASE" })]);
    const r = rows.find((x) => x.id === "R");
    expect(r?.children).toEqual(["R:drv:g"]);
    const rate = rows.find((x) => x.id === "R:rate:g");
    expect(rate?.cells.map((x) => x.value)).toEqual([2, 2]);
    expect(rows.find((x) => x.id === "R:drv:g")?.line).toBe("S");
  });
});

describe("business unit blocks", () => {
  it("lists a unit's drivers (volume before base), then its revenue with the implied rate", () => {
    const rev = line({ id: "R", label: "Credit revenue", values: { "FY27-Q1": 3, "FY27-Q2": 4 } });
    const book = line({ id: "B", label: "Loan book", kind: "STOCK", values: { "FY27-Q1": 600, "FY27-Q2": 800 } });
    const disb = line({ id: "V", label: "Amount disbursed", values: { "FY27-Q1": 150, "FY27-Q2": 300 } });
    const links = [
      link({ groupId: "g1", parentId: "R", childId: "B", op: "DRIVER", source: "AI", driverKind: "BASE" }),
      link({ groupId: "g2", parentId: "R", childId: "V", op: "DRIVER", source: "AI", driverKind: "VOLUME" }),
    ];
    const rows = unitRows([{ name: "Secured credit", revenue: ["R"] }, { name: "Empty", revenue: ["nothing"] }], [rev, book, disb], links, Q, cellsOf);
    expect(rows.map((r) => r.label)).toEqual(["Secured credit", "Amount disbursed", "Loan book", "Credit revenue", "% of Amount disbursed", "Yield, % a year of Loan book"]);
    expect(rows[0]?.children).toEqual(["unit:0:V", "unit:0:B", "unit:0:R"]);
    expect(rows.find((r) => r.label === "Credit revenue")?.key).toBe(true);
  });
});

describe("equal lines and the reader's scale (decisions of 2026-12-03)", () => {
  it("joins lines a formula says are equal only when they tie within 2% in every shared period", () => {
    expect(tiesEverywhere({ a: 100, b: 200 }, { a: 101, b: 199, c: 5 })).toEqual({ shared: 2, ties: true });
    expect(tiesEverywhere({ a: 100, b: 200 }, { a: 100, b: 260 }).ties).toBe(false);
    expect(tiesEverywhere({ a: 100 }, { b: 100 }).ties).toBe(false); // nothing shared
  });

  it("gives a row the scale its parts share when they add up to it in the file", () => {
    const rows = [
      { key: "S|10", scale: "Lakh" as string | null, raws: { q1: 4500, q2: 5000 } }, // read as lakh, parts are crore
      { key: "S|11", scale: "Cr" as string | null, raws: { q1: 4000, q2: 4400 } },
      { key: "S|12", scale: "Cr" as string | null, raws: { q1: 500, q2: 600 } },
      { key: "S|20", scale: "Lakh" as string | null, raws: { q1: 999, q2: 999 } }, // its parts don't add up
      { key: "S|21", scale: "Cr" as string | null, raws: { q1: 10, q2: 10 } },
      { key: "S|30", scale: "Lakh" as string | null, raws: { q1: 30, q2: 30 } }, // parts disagree on the scale
      { key: "S|31", scale: "Cr" as string | null, raws: { q1: 20, q2: 20 } },
      { key: "S|32", scale: "Mn" as string | null, raws: { q1: 10, q2: 10 } },
    ];
    const parts = new Map([
      ["S|10", [{ key: "S|11", sign: 1 }, { key: "S|12", sign: 1 }]],
      ["S|20", [{ key: "S|21", sign: 1 }]],
      ["S|30", [{ key: "S|31", sign: 1 }, { key: "S|32", sign: 1 }]],
    ]);
    expect([...partsScale(rows, parts)]).toEqual([["S|10", "Cr"]]);
  });
});
