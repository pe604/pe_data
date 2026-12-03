import { describe, expect, it } from "vitest";
import { partsScale, tiesEverywhere } from "@/lib/domain/businessMap";
import { breakdowns, isContribution, linkedIds, rateCells, rateLabel, unitRevenueLabel, unitRows, type LinkItem } from "@/lib/domain/lineLinks";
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

  // Review of 2026-12-03: counts kept in lakhs or thousands are scaled back before dividing (made-up figures of the
  // sizes the team expects).
  it("gives rupees per order on orders kept in lakhs (₹35–40, not ₹35 lakh)", () => {
    const net = line({ label: "Transaction revenue", values: { "FY27-Q1": 3, "FY27-Q2": 2.8 } });
    const orders = line({ label: "Inflow orders", unit: "NUM", unitLabel: "# lakhs", values: { "FY27-Q1": 8, "FY27-Q2": 7.5 } });
    const [a, b] = rateCells(net, orders, "VOLUME", Q).map((c) => c.value ?? 0);
    expect(a).toBeCloseTo(37.5, 6); // ₹3 Cr over 8 lakh orders
    expect(b).toBeCloseTo(37.33, 2);
    for (const v of [a, b]) expect(v >= 35 && v <= 40).toBe(true);
  });
  it("gives rupees a year per subscription on subscriptions kept in thousands", () => {
    const pro = line({ label: "Pro subscriptions revenue", values: { "FY27-Q1": 0.75, "FY27-Q2": 0.8 } });
    const subs = line({ label: "Active pro subscriptions", unit: "NUM", unitLabel: "# (000s)", kind: "STOCK", values: { "FY27-Q1": 18, "FY27-Q2": 19 } });
    const cells = rateCells(pro, subs, "BASE", Q).map((c) => c.value ?? 0);
    expect(cells[0]).toBeCloseTo(1666.67, 1); // ₹0.75 Cr a quarter × 4 over 18,000
    for (const v of cells) expect(v >= 1500 && v <= 2000).toBe(true);
    expect(rateLabel("BASE", subs)).toBe("₹ a year per active pro subscriptions");
    const gross = line({ label: "Subscription gross revenue", values: { "FY27-Q1": 50, "FY27-Q2": 52 } });
    const active = line({ label: "Active subscriptions", unit: "NUM", unitLabel: "# (000s)", kind: "STOCK", values: { "FY27-Q1": 200, "FY27-Q2": 206 } });
    expect(rateCells(gross, active, "BASE", Q)[0]?.value).toBeCloseTo(10_000, 6); // ≈ ₹10,000 a year each
  });
  it("reads the count's scale from its name when the unit label says nothing", () => {
    const orders = line({ label: "Inflow orders (# lakhs)", unit: "NUM", values: { "FY27-Q1": 8 } });
    expect(rateCells(rev, orders, "VOLUME", Q)[0]?.value).toBeCloseTo(37.5, 6);
  });
  it("shows no rate, with the reason on hover, where a figure has an open issue or the rate is not sane", () => {
    const assets = line({ id: "A", label: "Assets", kind: "STOCK", values: { "FY27-Q1": 600, "FY27-Q2": 8 } });
    const r = line({ id: "R", label: "Fee revenue", values: { "FY27-Q1": 3, "FY27-Q2": 4 } });
    const plain = rateCells(r, assets, "BASE", Q);
    expect(plain[0]?.value).toBe(2);
    expect(plain[1]?.value).toBeNull(); // 4 a quarter on 8 = 200% a year: outside 0–30%
    expect(plain[1]?.how).toMatch(/outside 0–30% a year/);
    const flagged = rateCells(r, assets, "BASE", Q, new Set(["A|FY27-Q1"]));
    expect(flagged[0]?.value).toBeNull();
    expect(flagged[0]?.how).toBe("Not shown: Assets has an open data issue in this period");
    const gross = line({ label: "Gross", values: { "FY27-Q1": 2, "FY27-Q2": 16 } });
    expect(rateCells(r, gross, "GROSS", Q).map((c) => c.value)).toEqual([null, 25]); // a take rate above 100% is not shown
    const transacted = line({ label: "Amount transacted", values: { "FY27-Q1": 300, "FY27-Q2": 2 } });
    expect(rateCells(r, transacted, "VOLUME", Q).map((c) => c.value)).toEqual([1, null]); // 200% of a flow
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

describe("business unit blocks (layout of 2026-12-03)", () => {
  const rev = line({ id: "R", label: "Total Revenues", values: { "FY27-Q1": 3, "FY27-Q2": 4 } });
  const fee = line({ id: "F", label: "Processing fee", values: { "FY27-Q1": 0.5, "FY27-Q2": 0.6 } });
  const book = line({ id: "B", label: "Loan book", kind: "STOCK", values: { "FY27-Q1": 600, "FY27-Q2": 800 } });
  const disb = line({ id: "V", label: "Amount disbursed", values: { "FY27-Q1": 150, "FY27-Q2": 300 } });
  const loans = line({ id: "N", label: "Loans disbursed", unit: "NUM", values: { "FY27-Q1": 2000, "FY27-Q2": 2400 } });
  const cm = line({ id: "C", label: "CM1", values: { "FY27-Q1": 2, "FY27-Q2": 3 } });
  const empty = line({ id: "E", label: "Old revenue", values: { "FY25-Q1": 1 } });
  const links = [
    link({ groupId: "g1", parentId: "R", childId: "B", op: "DRIVER", source: "AI", driverKind: "BASE" }),
    link({ groupId: "g2", parentId: "R", childId: "V", op: "DRIVER", source: "AI", driverKind: "VOLUME" }),
    link({ groupId: "g3", parentId: "F", childId: "N", op: "DRIVER", source: "AI", driverKind: "VOLUME" }),
  ];
  const all = [rev, fee, book, disb, loans, cm, empty];
  const rows = unitRows([{ name: "Secured Credit (LAMF/LAS)", revenue: ["R", "F", "C", "E"] }, { name: "Empty", revenue: ["nothing"] }], all, links, Q, cellsOf);

  it("shows the volume, the base, the revenue named for its unit and one rate; the rest under the unit's +", () => {
    expect(visibleRows(rows, new Set()).map((r) => r.label)).toEqual(["Secured Credit (LAMF/LAS)", "Amount disbursed", "Loan book", "Secured Credit revenue", "Yield, % a year of Loan book"]);
    expect(rows.find((r) => r.id === "unit:0:R:rate")?.cells.map((c) => c.value)).toEqual([2, 2]);
    expect(rows.find((r) => r.label === "Secured Credit revenue")?.key).toBe(true);
    const open = visibleRows(rows, new Set(["unit:0"])).map((r) => r.label);
    expect(open).toEqual([
      "Secured Credit (LAMF/LAS)",
      "Amount disbursed",
      "Loan book",
      "Secured Credit revenue",
      "Yield, % a year of Loan book",
      "% of Amount disbursed",
      "Loans disbursed",
      "Processing fee",
      "₹ per loans disbursed",
    ]);
  });
  it("takes the revenue's largest base, the whole book before the part one channel enabled", () => {
    const part = line({ id: "BE", label: "Loan book – enabled", kind: "STOCK", values: { "FY27-Q1": 1, "FY27-Q2": 51 } });
    const ls = [
      link({ groupId: "p1", parentId: "R", childId: "BE", op: "DRIVER", source: "AI", driverKind: "BASE" }),
      link({ groupId: "p2", parentId: "R", childId: "B", op: "DRIVER", source: "MANUAL", driverKind: "BASE" }),
    ];
    const r = unitRows([{ name: "Credit", revenue: ["R", "F"] }], [rev, fee, book, part], ls, Q, cellsOf);
    expect(visibleRows(r, new Set()).map((x) => x.label)).toEqual(["Credit", "Loan book", "Credit revenue", "Yield, % a year of Loan book"]);
  });
  it("leaves out CM lines, rows with no figure on view and units with none", () => {
    expect(rows.some((r) => r.line === "C" || r.line === "E")).toBe(false);
    expect(rows.some((r) => r.label === "Empty")).toBe(false);
  });
  it("names a generic revenue line for its unit, and leaves a specific one", () => {
    expect(unitRevenueLabel("Tools", "Tickertape (Tools)")).toBe("Tickertape revenue");
    expect(unitRevenueLabel("Total Revenues", "Tickertape (Tools)")).toBe("Tickertape revenue");
    expect(unitRevenueLabel("Interest Income", "Secured Credit (LAMF/LAS)")).toBe("Interest Income");
    expect(unitRevenueLabel("Credit Revenue", "Secured Credit (LAMF/LAS)")).toBe("Credit revenue");
    expect(isContribution("Contribution Margin 2 (CM2)")).toBe(true);
    expect(isContribution("CM1 %")).toBe(true);
    expect(isContribution("Commissions")).toBe(false);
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
