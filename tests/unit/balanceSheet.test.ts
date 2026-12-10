import { describe, expect, it } from "vitest";
import {
  buildBalanceSheet,
  bsSettingZ,
  classifyBsLine,
  compareTiles,
  dropBreakdowns,
  proposeBsEntity,
  proposeBsSetting,
  withBalanceMemo,
  type BsSetting,
} from "@/lib/domain/balanceSheet";
import { figure, type StatementLine } from "@/lib/domain/statements";

// Made-up company and figures (never a real one).
const bs = (id: string, label: string, values: Record<string, number>, o: Partial<StatementLine> = {}): StatementLine => ({
  id,
  section: "Balance sheet",
  label,
  unit: "INR_CR",
  unitLabel: null,
  kind: "STOCK",
  std: null,
  entity: "",
  sortOrder: 0,
  values,
  ...o,
});
const code = (label: string, o: Partial<StatementLine> = {}) => classifyBsLine({ label, std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR", ...o })?.value ?? null;

describe("classifyBsLine (SPEC §15.17, balance sheet)", () => {
  it("takes the standard codes first", () => {
    expect(code("Anything", { std: "CASH" })).toBe("cash");
    expect(code("Anything", { std: "DEBT" })).toBe("total_debt");
    expect(code("Anything", { std: "NET_WORTH" })).toBe("total_net_worth");
    expect(code("Anything", { std: "NWC" })).toBe("subtotal");
    expect(code("Anything", { std: "PAYABLES" })).toBe("payables");
  });
  it("places equity, borrowings and other liabilities by label", () => {
    expect(code("Share capital")).toBe("equity_capital");
    expect(code("Reserves and surplus")).toBe("reserves");
    expect(code("Securities premium")).toBe("reserves");
    expect(code("Long-term borrowings")).toBe("lt_borrowings");
    expect(code("Non-current liabilities – Borrowings")).toBe("lt_borrowings");
    expect(code("Short-term borrowings")).toBe("st_borrowings");
    expect(code("Borrowings (non-current)")).toBe("lt_borrowings");
    expect(code("Borrowings (current)")).toBe("st_borrowings");
    expect(code("Trade receivables (incl. loans and advances)")).toBe("receivables");
    expect(code("Working Capital Loan")).toBe("st_borrowings");
    expect(code("Lease liability (current)")).toBe("lease");
    expect(code("Non-convertible debentures")).toBe("other_borrowings");
    expect(code("Loan from directors")).toBe("other_borrowings");
    expect(code("Advances from customers")).toBe("advances");
    expect(code("Provisions")).toBe("provisions");
    expect(code("Non-controlling interest")).toBe("nci");
    expect(code("Other current liabilities")).toBe("other_liabilities");
  });
  it("places assets by label", () => {
    expect(code("Gross block")).toBe("gross_block");
    expect(code("Accumulated depreciation")).toBe("acc_dep");
    expect(code("Property, plant and equipment")).toBe("net_block");
    expect(code("Right-of-use assets")).toBe("net_block");
    expect(code("Capital work-in-progress")).toBe("cwip");
    expect(code("Intangible assets under development")).toBe("cwip");
    expect(code("Current investments")).toBe("investments");
    expect(code("Inventories")).toBe("inventory");
    expect(code("Trade receivables")).toBe("receivables");
    expect(code("Other bank balances")).toBe("cash");
    expect(code("Cash and bank – Lien-marked")).toBe("cash");
    expect(code("Short-term loans and advances")).toBe("loans_advances");
    expect(code("Capital advances")).toBe("loans_advances");
    expect(code("Other current assets")).toBe("other_assets");
  });
  it("keeps the file's totals apart, and leaves out what is not a balance sheet figure", () => {
    expect(code("Total assets")).toBe("total_assets");
    expect(code("Total equity and liabilities")).toBe("total_liabilities");
    expect(code("Total current assets")).toBe("subtotal");
    expect(code("Total liabilities")).toBe("subtotal");
    expect(code("Trade payables days")).toBe("skip");
    expect(code("Total sanctioned limit")).toBe("skip");
    expect(code("Share capital", { section: "AOC-1" })).toBeNull();
    expect(code("Share capital", { section: "Balance sheet – subsidiaries" })).toBe("skip");
    expect(code("Share capital", { section: "Key metrics" })).toBe("equity_capital:fill");
    expect(code("Order book value", { section: "Key metrics" })).toBeNull();
    expect(code("Revenue", { kind: "FLOW" })).toBeNull();
    expect(code("Customers", { unit: "NUM" })).toBeNull();
  });
  it("puts an unknown balance sheet line on the side its words name, else leaves it out (unsure)", () => {
    expect(classifyBsLine({ label: "Sundry assets", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "other_assets", sure: false });
    expect(classifyBsLine({ label: "Misc liabilities", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "other_liabilities", sure: false });
    expect(classifyBsLine({ label: "Something", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "skip", sure: false });
  });
});

describe("dropBreakdowns", () => {
  it("does not add a breakdown again", () => {
    const k = dropBreakdowns([
      { id: "inv", v: 100 },
      { id: "rm", v: 60 },
      { id: "wip", v: 10 },
      { id: "fg", v: 30.01 },
    ]);
    expect([...k]).toEqual(["inv"]);
  });
  it("keeps a figure given twice once, and parts that are not a breakdown", () => {
    expect([...dropBreakdowns([{ id: "a", v: 5 }, { id: "b", v: 5 }, { id: "c", v: 7 }])]).toEqual(["a", "c"]);
    expect([...dropBreakdowns([{ id: "a", v: 5 }, { id: "b", v: 9 }])]).toEqual(["a", "b"]);
  });
});

/** A small made-up company: two year-ends from statements and a half-year from an MIS. */
function company(): StatementLine[] {
  const s = { "2025-03": "STATEMENT", "2026-03": "STATEMENT" };
  return [
    bs("cap", "Share capital", { "2025-03": 10, "2026-03": 10, "2026-09": 10 }, { sources: s }),
    bs("res", "Reserves and surplus", { "2025-03": 40, "2026-03": 50, "2026-09": 55 }, { sources: s }),
    bs("nw", "Net worth", { "2025-03": 50, "2026-03": 60, "2026-09": 65 }, { std: "NET_WORTH", sources: s }),
    bs("lt", "Long-term borrowings", { "2025-03": 20, "2026-03": 15, "2026-09": 12 }, { sources: s }),
    bs("st", "Short-term borrowings", { "2025-03": 5, "2026-03": 10, "2026-09": 13 }, { sources: s }),
    bs("debt", "Total debt", { "2025-03": 25, "2026-03": 25, "2026-06": 24, "2026-09": 25 }, { std: "DEBT", sources: s }),
    bs("pay", "Trade payables", { "2025-03": 15, "2026-03": 20, "2026-09": 22 }, { std: "PAYABLES", sources: s }),
    bs("ppe", "Property, plant and equipment", { "2025-03": 30, "2026-03": 35, "FY27-H1": 34 }, { sources: s }),
    bs("cwip", "Capital work-in-progress", { "2025-03": 5, "2026-03": 0 }, { sources: s }),
    bs("inv", "Inventories", { "2025-03": 25, "2026-03": 30, "2026-09": 33 }, { std: "INVENTORY", sources: s }),
    bs("rm", "Raw materials", { "2026-09": 20 }),
    bs("fg", "Finished goods", { "2026-09": 13 }),
    bs("rec", "Trade receivables", { "2025-03": 20, "2026-03": 25, "2026-09": 28 }, { std: "RECEIVABLES", sources: s }),
    bs("cash", "Cash and bank balance", { "2025-03": 10, "2026-03": 15, "2026-06": 9, "2026-09": 10 }, { std: "CASH", sources: s }),
    bs("ta", "Total assets", { "2025-03": 90, "2026-03": 105, "2026-09": 105 }, { sources: s }),
    bs("days", "Inventory days", { "2026-09": 40 }),
    bs("limit", "Total sanctioned limit", { "2026-09": 80 }, { section: "Key metrics" }),
  ];
}
const settingOf = (lines: StatementLine[]): BsSetting => proposeBsSetting(lines).setting;

describe("buildBalanceSheet", () => {
  const lines = company();
  const setting = settingOf(lines);
  const t = buildBalanceSheet(lines, setting, { upTo: "2026-12" });
  if (!t) throw new Error("no balance sheet");
  const cells = (id: string) => t.rows.find((r) => r.id === id)?.cells.map((c) => c.value);

  it("proposes a stored map: lines to buckets, the file's totals and non balance sheet lines apart", () => {
    expect(setting.map).toMatchObject({ cap: "equity_capital", nw: "total_net_worth", debt: "total_debt", inv: "inventory", ta: "total_assets", days: "skip" });
    expect(setting.map.limit).toBeUndefined();
    expect(setting.entity).toBe("");
    expect(setting.tiles).toEqual({});
    expect(bsSettingZ.safeParse(setting).success).toBe(true);
  });
  it("has each March and the latest balance sheet after it, oldest first, no other columns", () => {
    expect(t.columns).toEqual([
      { key: "2025-03", label: "Mar 2025" },
      { key: "2026-03", label: "Mar 2026" },
      { key: "2026-09", label: "Sep 2026" },
    ]);
  });
  it("has the ten rows in Screener's order", () => {
    expect(t.rows.filter((r) => r.depth === 0).map((r) => r.label)).toEqual([
      "Equity capital",
      "Reserves",
      "Borrowings",
      "Other liabilities",
      "Total liabilities",
      "Fixed assets",
      "CWIP",
      "Investments",
      "Other assets",
      "Total assets",
    ]);
  });
  it("adds the lines, not the file's totals or a breakdown", () => {
    expect(cells("bs:borrowings")).toEqual([25, 25, 25]);
    expect(cells("bs:other_assets:inventory")).toEqual([25, 30, 33]); // raw materials + finished goods are its breakdown
    expect(cells("bs:total_liabilities")).toEqual([90, 105, 112]);
    expect(cells("bs:total_assets")).toEqual([90, 105, 105]);
    expect(cells("bs:fixed")).toEqual([30, 35, 34]);
  });
  it("opens Borrowings and Other assets to their parts and lines", () => {
    const b = t.rows.find((r) => r.id === "bs:borrowings");
    expect(b?.children).toEqual(["bs:borrowings:lt_borrowings", "bs:borrowings:st_borrowings"]);
    const inv = t.rows.find((r) => r.id === "bs:other_assets:inventory");
    expect(inv?.children.length).toBe(3);
  });
  it("flags a column that does not tie, without plugging it", () => {
    expect(t.flags).toEqual([{ key: "2026-09", label: "Sep 2026", liabilities: 112, assets: 105, gap: 7 }]);
    expect(t.rows.find((r) => r.id === "bs:total_assets")?.cells[2]?.issue).toBe(true);
  });
  it("cross-checks the file's totals", () => {
    expect(t.checks).toEqual([]);
  });
  it("works out the memo block: net worth, total debt, cash, net debt, net working capital", () => {
    const memo = Object.fromEntries(t.memo.map((r) => [r.label, r.cells.map((c) => c.value)]));
    expect(memo["Net worth"]).toEqual([50, 60, 65]);
    expect(memo["Total debt"]).toEqual([25, 25, 25]);
    expect(memo["Cash & bank"]).toEqual([10, 15, 10]);
    expect(memo["Net debt"]).toEqual([15, 10, 15]);
    expect(memo["Net working capital"]).toEqual([30, 35, 39]);
  });
  it("takes the file's net worth over a share capital line alone", () => {
    const ls = [bs("cap", "Share capital", { "2026-03": 10 }), bs("nw", "Net worth", { "2026-03": 70 }, { std: "NET_WORTH" }), bs("c", "Cash and bank balance", { "2026-03": 70 }, { std: "CASH" })];
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.memoAt("2026-03").netWorth).toBe(70);
    expect(t2?.flags).toEqual([]);
  });
  it("uses the file's total for a row with no lines under it at a date", () => {
    expect(t.memoAt("2026-06").debt).toBe(24);
    expect(t.basisAt("2026-06", "debt")).toEqual({ lines: [], total: "debt" });
  });
  it("is null where no date has figures on both sides", () => {
    const only = [bs("c", "Cash and bank balance", { "2026-03": 5 }, { std: "CASH" })];
    expect(buildBalanceSheet(only, settingOf(only))).toBeNull();
  });
  it("leaves out dates after upTo", () => {
    const t2 = buildBalanceSheet(lines, setting, { upTo: "2026-06" });
    // Jun 2026 (the file's total debt and cash) is then the latest balance sheet after March.
    expect(t2?.columns.map((c) => c.key)).toEqual(["2025-03", "2026-03", "2026-06"]);
  });
});

describe("fill lines", () => {
  it("counts a line outside the balance sheet section only where its part has no other figure", () => {
    const lines = [
      bs("cap", "Share capital", { "2026-03": 10 }),
      bs("inv", "Inventory", { "2026-03": 10, "2025-03": 7 }, { std: "INVENTORY" }),
      bs("sit", "Stock-in-trade", { "2026-03": 11, "2025-03": 8 }, { section: "Key metrics" }),
      bs("cap0", "Share capital", { "2025-03": 10 }),
    ];
    const s = settingOf(lines);
    expect(s.map.sit).toBe("inventory:fill");
    const t = buildBalanceSheet(lines, s);
    expect(t?.memoAt("2026-03").inventory).toBe(10);
  });
});

describe("entity and tiles", () => {
  it("takes a consolidated entity's statements when the main entity has none", () => {
    const lines = [
      bs("a", "Cash and bank balance", { "2026-09": 5 }, { std: "CASH", sources: { "2026-09": "MIS" } }),
      bs("b", "Cash and bank balance", { "2026-03": 9 }, { std: "CASH", entity: "Consolidated (statutory)", sources: { "2026-03": "STATEMENT" } }),
    ];
    expect(proposeBsEntity(lines)).toBe("Consolidated (statutory)");
    expect(proposeBsEntity(lines.slice(0, 1))).toBe("");
  });
  it("switches only the tiles the setting names, the company's own line losing its code", () => {
    const lines = company();
    const setting = { ...settingOf(lines), tiles: { DEBT: "memo" as const } };
    const t = buildBalanceSheet(lines, setting);
    const out = withBalanceMemo(lines, t, setting);
    const debt = out.filter((l) => l.std === "DEBT");
    expect(debt.map((l) => l.id)).toEqual(["bs-memo:DEBT"]);
    expect(out.find((l) => l.id === "debt")?.std).toBeNull();
    expect(out.find((l) => l.std === "CASH")?.id).toBe("cash");
    expect(figure(debt[0] as StatementLine, "FY27-Q2")?.value).toBe(25);
    expect(withBalanceMemo(lines, t, { ...setting, tiles: {} })).toBe(lines);
  });
  it("compares each tile: same basis and no move switches on its own", () => {
    const lines = company();
    const t = buildBalanceSheet(lines, settingOf(lines));
    if (!t) throw new Error("no balance sheet");
    const cmp = Object.fromEntries(compareTiles(lines, t, ["FY26-Q4", "FY27-Q1", "FY27-Q2"]).map((c) => [c.code, c]));
    expect(cmp.CASH).toMatchObject({ sameBasis: true, move: 0, auto: true });
    // Net worth is capital + reserves in the memo, the file's net worth line today: a different basis, even at the same figure.
    expect(cmp.NET_WORTH).toMatchObject({ sameBasis: false, auto: false });
    // Debt at Jun 2026 is the file's total in both; at Mar and Sep the memo adds the borrowings lines.
    expect(cmp.DEBT?.auto).toBe(false);
    expect(cmp.INVENTORY).toMatchObject({ sameBasis: true, auto: true });
  });
});
