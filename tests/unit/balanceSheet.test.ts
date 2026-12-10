import { describe, expect, it } from "vitest";
import {
  balanceSheetNote,
  buildBalanceSheet,
  bsSettingZ,
  classifyBsLine,
  compareTiles,
  dropBreakdowns,
  pickOneBasis,
  proposeBsEntity,
  proposeBsSetting,
  withBalanceMemo,
  withReadings,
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
/** Every period of a line from one file and source. */
const from = (file: string, source: string, values: Record<string, number>) => ({
  files: Object.fromEntries(Object.keys(values).map((k) => [k, file])),
  sources: Object.fromEntries(Object.keys(values).map((k) => [k, source])),
});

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
  it("places assets by label, current investments apart from the others", () => {
    expect(code("Gross block")).toBe("gross_block");
    expect(code("Accumulated depreciation")).toBe("acc_dep");
    expect(code("Property, plant and equipment")).toBe("net_block");
    expect(code("Right-of-use assets")).toBe("net_block");
    expect(code("Capital work-in-progress")).toBe("cwip");
    expect(code("Intangible assets under development")).toBe("cwip");
    expect(code("Current investments")).toBe("current_investments");
    expect(code("Total current investments")).toBe("current_investments");
    expect(code("Short-term investments")).toBe("current_investments");
    expect(code("Non-current investments")).toBe("investments");
    expect(code("Investment in joint venture")).toBe("investments");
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
    expect(code("Net current assets (MIS)")).toBe("subtotal");
    expect(code("Trade payables days")).toBe("skip");
    expect(code("Total sanctioned limit")).toBe("skip");
    expect(code("Share capital", { section: "AOC-1" })).toBeNull();
    expect(code("Share capital", { section: "Balance sheet – subsidiaries" })).toBe("skip");
    expect(code("Share capital", { section: "Key metrics" })).toBe("equity_capital:fill");
    expect(code("Order book value", { section: "Key metrics" })).toBeNull();
    expect(code("Revenue", { kind: "FLOW" })).toBeNull();
    expect(code("Customers", { unit: "NUM" })).toBeNull();
  });
  it("reads Schedule III's own wording: payables by dues, equity pending allotment, lettered totals", () => {
    expect(code("Total outstanding dues of micro enterprises and small enterprises")).toBe("payables");
    expect(code("Trade payables – total outstanding dues of creditors other than micro enterprises and small enterprises")).toBe("payables");
    expect(code("Due to micro and small enterprises")).toBe("payables");
    expect(code("MSME")).toBe("payables");
    expect(code("Total outstanding dues other than micro and small enterprises")).toBe("payables");
    expect(code("Total outstanding dues of MSME")).toBe("payables");
    expect(code("Due to others")).toBe("payables");
    expect(code("Employee benefit obligations (non-current)")).toBe("provisions");
    expect(code("Capital Account")).toBe("total_net_worth");
    expect(code("Total Property, plant and equipment")).toBe("subtotal");
    expect(code("Vendor Payment Facility")).toBe("other_borrowings");
    expect(code("Share application money pending allotment")).toBe("reserves");
    expect(code("Instruments entirely equity in nature")).toBe("reserves");
    expect(code("Money received against share warrants")).toBe("reserves");
    expect(code("Total Shareholders Fund")).toBe("total_net_worth");
    expect(code("Total Assets (A+B)")).toBe("total_assets");
    expect(code("Total Current liabilities (C)")).toBe("subtotal");
    expect(code("Secured Borrowings")).toBe("other_borrowings");
    // Outside the balance sheet the word "outstanding" still keeps a line out.
    expect(code("Total outstanding dues of micro enterprises", { section: "Key metrics" })).toBeNull();
  });
  it("puts an unknown balance sheet line on the side its words name, else leaves it out (unsure)", () => {
    expect(classifyBsLine({ label: "Sundry assets", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "other_assets", sure: false });
    expect(classifyBsLine({ label: "Misc liabilities", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "other_liabilities", sure: false });
    expect(classifyBsLine({ label: "Something", std: null, section: "Balance sheet", kind: "STOCK", unit: "INR_CR" })).toEqual({ value: "skip", sure: false });
  });
});

describe("dropBreakdowns and pickOneBasis", () => {
  it("does not add a breakdown again", () => {
    const k = dropBreakdowns([
      { id: "inv", v: 100 },
      { id: "rm", v: 60 },
      { id: "wip", v: 10 },
      { id: "fg", v: 30.01 },
    ]);
    expect([...k]).toEqual(["inv"]);
  });
  it("does not take two small, different figures for one given twice", () => {
    expect([...dropBreakdowns([{ id: "a", v: 0.0412 }, { id: "b", v: 0.0377 }])].sort()).toEqual(["a", "b"]);
  });
  it("keeps a figure given twice once, and parts that are not a breakdown", () => {
    expect([...dropBreakdowns([{ id: "a", v: 5 }, { id: "b", v: 5 }, { id: "c", v: 7 }])]).toEqual(["a", "c"]);
    expect([...dropBreakdowns([{ id: "a", v: 5 }, { id: "b", v: 9 }])]).toEqual(["a", "b"]);
  });
  it("never mixes files: the statement's figures, else the file with the most of them", () => {
    const x = (id: string, basis: string, statement = false) => ({ id, basis, statement });
    expect(pickOneBasis([x("mis", "file:b"), x("mis2", "file:b"), x("ar", "file:a", true)]).map((y) => y.id)).toEqual(["ar"]);
    expect(pickOneBasis([x("one", "file:a"), x("two", "file:b"), x("three", "file:b")]).map((y) => y.id)).toEqual(["two", "three"]);
    expect(pickOneBasis([x("p", "file:a"), x("q", "file:a")]).map((y) => y.id)).toEqual(["p", "q"]);
  });
});

/**
 * A small made-up company: two year-ends from an annual report (file "ar", both totals given and tying), a half-year
 * from an MIS (file "mis", totals tie in the file but its lines do not add up), a June with only the MIS's total debt
 * and cash, and an August month-end whose totals tie (never a column).
 */
function company(): StatementLine[] {
  const ar = (v: Record<string, number>) => from("ar", "STATEMENT", v);
  const both = (y: Record<string, number>, m: Record<string, number>) => {
    const a = ar(y);
    const b = from("mis", "MIS", m);
    return { files: { ...a.files, ...b.files }, sources: { ...a.sources, ...b.sources } };
  };
  return [
    bs("cap", "Share capital", { "2025-03": 10, "2026-03": 10, "2026-09": 10 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 })),
    bs("res", "Reserves and surplus", { "2025-03": 40, "2026-03": 50, "2026-09": 55 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 })),
    bs("nw", "Net worth", { "2025-03": 50, "2026-03": 60, "2026-09": 65 }, { std: "NET_WORTH", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 }) }),
    bs("lt", "Long-term borrowings", { "2025-03": 20, "2026-03": 15, "2026-09": 12 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 })),
    bs("st", "Short-term borrowings", { "2025-03": 5, "2026-03": 10, "2026-09": 13 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 })),
    bs("debt", "Total debt", { "2025-03": 25, "2026-03": 25, "2026-06": 24, "2026-09": 25 }, { std: "DEBT", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-06": 1, "2026-09": 1 }) }),
    bs("pay", "Trade payables", { "2025-03": 15, "2026-03": 20, "2026-09": 22 }, { std: "PAYABLES", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 }) }),
    bs("ppe", "Property, plant and equipment", { "2025-03": 30, "2026-03": 35, "FY27-H1": 34 }, both({ "2025-03": 1, "2026-03": 1 }, { "FY27-H1": 1 })),
    bs("cwip", "Capital work-in-progress", { "2025-03": 5, "2026-03": 0 }, ar({ "2025-03": 1, "2026-03": 1 })),
    bs("ci", "Current investments", { "2026-03": 5 }, ar({ "2026-03": 1 })),
    bs("inv", "Inventories", { "2025-03": 25, "2026-03": 30, "2026-09": 33 }, { std: "INVENTORY", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 }) }),
    bs("rm", "Raw materials", { "2026-09": 20 }, from("mis", "MIS", { "2026-09": 1 })),
    bs("fg", "Finished goods", { "2026-09": 13 }, from("mis", "MIS", { "2026-09": 1 })),
    bs("rec", "Trade receivables", { "2025-03": 20, "2026-03": 25, "2026-09": 28 }, { std: "RECEIVABLES", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-09": 1 }) }),
    bs("cash", "Cash and bank balance", { "2025-03": 10, "2026-03": 10, "2026-06": 9, "2026-09": 10 }, { std: "CASH", ...both({ "2025-03": 1, "2026-03": 1 }, { "2026-06": 1, "2026-09": 1 }) }),
    bs("tl", "Total equity and liabilities", { "2025-03": 90, "2026-03": 105, "2026-08": 110, "2026-09": 112 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-08": 1, "2026-09": 1 })),
    bs("ta", "Total assets", { "2025-03": 90, "2026-03": 105, "2026-08": 110, "2026-09": 112 }, both({ "2025-03": 1, "2026-03": 1 }, { "2026-08": 1, "2026-09": 1 })),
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
    expect(setting.map).toMatchObject({ cap: "equity_capital", nw: "total_net_worth", debt: "total_debt", inv: "inventory", ci: "current_investments", tl: "total_liabilities", ta: "total_assets", days: "skip" });
    expect(setting.map.limit).toBeUndefined();
    expect(setting.entity).toBe("");
    expect(setting.tiles).toEqual({});
    expect(setting.other).toEqual({});
    expect(bsSettingZ.safeParse(setting).success).toBe(true);
  });
  it("has a column only where the file gives a full balance sheet at a year-end or quarter-end, and its lines tie", () => {
    expect(t.columns).toEqual([
      { key: "2025-03", label: "Mar 2025" },
      { key: "2026-03", label: "Mar 2026" },
    ]);
    // June: only total debt and cash, no totals. August: totals that tie, but a month-end.
    expect(t.fullAt("2026-06")).toMatchObject({ full: false, why: "no total liabilities or total assets in the file" });
    expect(t.fullAt("2026-08")).toMatchObject({ full: false, why: "not a year-end or quarter-end" });
    expect(t.fullAt("2026-09")).toMatchObject({ full: true, liabilities: { id: "tl", v: 112 }, assets: { id: "ta", v: 112 } });
  });
  it("is not a full balance sheet where the totals do not tie, or one is missing", () => {
    const ls = [
      bs("cap", "Share capital", { "2026-03": 10, "2026-06": 10 }),
      bs("cash", "Cash and bank balance", { "2026-03": 10, "2026-06": 10 }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 10, "2026-06": 10 }),
      bs("ta", "Total assets", { "2026-03": 10.5 }),
    ];
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.fullAt("2026-03").full).toBe(false);
    expect(t2?.fullAt("2026-06").why).toBe("no total assets in the file");
    // 2026-12-11: still a column where the file states one total and its lines tie to it (June); where its two totals
    // do not tie (March), left out with a note, never silently.
    expect(t2?.columns).toEqual([{ key: "2026-06", label: "Jun 2026" }]);
    expect(t2?.hidden.map((h) => h.note)).toEqual(["Mar 2026 hidden: off by 0.50"]);
    // Its balances still feed the memo, and the tiles, at every date.
    expect(t2?.memoAt("2026-06").cash).toBe(10);
    expect(t2?.dates).toEqual(["2026-03", "2026-06"]);
  });
  it("shows a year-end a file states with one total (the other not read) only where its lines tie to it", () => {
    const ls = [
      bs("cap", "Share capital", { "2025-03": 4, "2026-03": 4 }),
      bs("res", "Reserves and surplus", { "2025-03": 6, "2026-03": 8 }),
      bs("pay", "Trade payables", { "2025-03": 5, "2026-03": 5 }, { std: "PAYABLES" }),
      bs("cash", "Cash and bank balance", { "2025-03": 15, "2026-03": 16 }, { std: "CASH" }),
      bs("ta", "Total assets", { "2025-03": 15, "2026-03": 17 }),
    ];
    const t3 = buildBalanceSheet(ls, settingOf(ls));
    expect(t3?.fullAt("2025-03").full).toBe(false);
    expect(t3?.columns).toEqual([{ key: "2025-03", label: "Mar 2025" }]);
    expect(t3?.hidden).toMatchObject([{ key: "2026-03", note: "Mar 2026 hidden: off by 1.00" }]);
    // No total at all: not a column, and no note (nothing says the file has a balance sheet there).
    const t4 = buildBalanceSheet(ls.slice(0, 4), settingOf(ls.slice(0, 4)));
    expect(t4?.columns).toEqual([]);
    expect(t4?.hidden).toEqual([]);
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
    expect(cells("bs:borrowings")).toEqual([25, 25]);
    expect(cells("bs:other_assets:inventory")).toEqual([25, 30]);
    expect(cells("bs:investments")).toEqual([null, 5]);
    expect(cells("bs:total_liabilities")).toEqual([90, 105]);
    expect(cells("bs:total_assets")).toEqual([90, 105]);
    expect(cells("bs:fixed")).toEqual([30, 35]);
    // At a date that is not a column, raw materials + finished goods are the inventory's breakdown.
    expect(t.memoAt("2026-09").inventory).toBe(33);
  });
  it("opens Borrowings and Other assets to their parts and lines", () => {
    const b = t.rows.find((r) => r.id === "bs:borrowings");
    expect(b?.children).toEqual(["bs:borrowings:lt_borrowings", "bs:borrowings:st_borrowings"]);
  });
  it("leaves out a column whose lines do not tie, with a note, never plugging it", () => {
    expect(t.hidden).toEqual([{ key: "2026-09", label: "Sep 2026", gap: 7, note: "Sep 2026 hidden: off by 7.00" }]);
    expect(t.checks).toEqual([]);
  });
  it("works out the memo block: net debt nets off cash and current investments; NWC = inventories + receivables − payables", () => {
    const memo = Object.fromEntries(t.memo.map((r) => [r.label, r.cells.map((c) => c.value)]));
    expect(memo["Net worth"]).toEqual([50, 60]);
    expect(memo["Total debt"]).toEqual([25, 25]);
    expect(memo["Cash & bank"]).toEqual([10, 10]);
    expect(memo["Current investments"]).toEqual([null, 5]);
    expect(memo["Net debt"]).toEqual([15, 10]);
    expect(memo["Net working capital"]).toEqual([30, 35]);
    expect(t.memoAt("2026-09").nwc).toBe(39);
  });
  it("leaves non-current investments out of net debt", () => {
    const ls = [
      bs("lt", "Long-term borrowings", { "2026-03": 50 }),
      bs("cash", "Cash and bank balance", { "2026-03": 10 }, { std: "CASH" }),
      bs("ci", "Current investments", { "2026-03": 15 }),
      bs("nci", "Non-current investments", { "2026-03": 100 }),
    ];
    expect(buildBalanceSheet(ls, settingOf(ls))?.memoAt("2026-03").netDebt).toBe(25);
  });
  it("feeds the memo at dates that are not columns: the file's total debt is that date's debt", () => {
    expect(t.memoAt("2026-06").debt).toBe(24);
    expect(t.memoAt("2026-06").cash).toBe(9);
    expect(t.basisAt("2026-06", "debt")).toEqual({ lines: [], total: "debt" });
  });
  it("takes a lone share capital as net worth only inside a full balance sheet", () => {
    const ls = [
      bs("cap", "Share capital", { "2026-03": 10, "2026-06": 10 }),
      bs("cash", "Cash and bank balance", { "2026-03": 10, "2026-06": 10 }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 10 }),
      bs("ta", "Total assets", { "2026-03": 10 }),
    ];
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.columns.map((c) => c.key)).toEqual(["2026-03"]);
    expect(t2?.memoAt("2026-03").netWorth).toBe(10);
    expect(t2?.memoAt("2026-06").netWorth).toBeNull();
  });
  it("takes the file's net worth over a share capital line alone", () => {
    const ls = [bs("cap", "Share capital", { "2026-03": 10 }), bs("nw", "Net worth", { "2026-03": 70 }, { std: "NET_WORTH" }), bs("c", "Cash and bank balance", { "2026-03": 70 }, { std: "CASH" })];
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.memoAt("2026-03").netWorth).toBe(70);
  });
  it("is null only where the entity has no mapped line", () => {
    const only = [bs("c", "Cash and bank balance", { "2026-03": 5 }, { std: "CASH" })];
    expect(buildBalanceSheet(only, settingOf(only))?.columns).toEqual([]);
    expect(buildBalanceSheet(only, settingOf(only), { entity: "Elsewhere" })).toBeNull();
  });
  it("leaves out dates after upTo", () => {
    const t2 = buildBalanceSheet(lines, setting, { upTo: "2026-06" });
    expect(t2?.columns.map((c) => c.key)).toEqual(["2025-03", "2026-03"]);
    expect(t2?.dates).toEqual(["2025-03", "2026-03", "2026-06"]);
  });
});

describe("one file per part and date", () => {
  /** A year-end where an annual report gives cash and an MIS gives cash (with its lien-marked and free parts). */
  const lines = [
    bs("cap", "Share capital", { "2026-03": 30, "2026-09": 30 }, from("ar", "STATEMENT", { "2026-03": 1, "2026-09": 1 })),
    bs("ar-cash", "Cash and cash equivalents", { "2026-03": 4 }, from("ar", "STATEMENT", { "2026-03": 1 })),
    bs("other", "Other current assets", { "2026-03": 26 }, from("ar", "STATEMENT", { "2026-03": 1 })),
    bs("mis-cash", "Cash incl. lien-marked", { "2026-03": 12, "2026-09": 14 }, { std: "CASH", ...from("mis", "MIS", { "2026-03": 1, "2026-09": 1 }) }),
    bs("lien", "Cash and bank – Lien-marked", { "2026-03": 8, "2026-09": 9 }, { section: "Funds", ...from("mis", "MIS", { "2026-03": 1, "2026-09": 1 }) }),
    bs("free", "Cash and bank – Free cash", { "2026-03": 4, "2026-09": 5 }, { section: "Funds", ...from("mis", "MIS", { "2026-03": 1, "2026-09": 1 }) }),
    bs("tl", "Total equity and liabilities", { "2026-03": 30 }, from("ar", "STATEMENT", { "2026-03": 1 })),
    bs("ta", "Total assets", { "2026-03": 30 }, from("ar", "STATEMENT", { "2026-03": 1 })),
  ];
  const t = buildBalanceSheet(lines, settingOf(lines));
  if (!t) throw new Error("no balance sheet");
  it("never adds two files' figures in one part: the statement's cash is the table's", () => {
    expect(t.memoAt("2026-03").cash).toBe(4);
    expect(t.basisAt("2026-03", "cash").lines).toEqual(["ar-cash"]);
    expect(t.hidden).toEqual([]);
    const misRow = t.rows.find((r) => r.line === "mis-cash");
    expect(misRow?.cells[0]).toMatchObject({ value: 12, how: "Not counted: from another file than this column's balance sheet" });
  });
  it("reads a column from its statement only: a line the statement lacks is never taken from the MIS", () => {
    // The statement gives no cash at all; the MIS does. The column stays out, the MIS's cash is not borrowed.
    const ls = lines.filter((l) => l.id !== "ar-cash");
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.columns).toEqual([]);
    expect(t2?.hidden).toEqual([{ key: "2026-03", label: "Mar 2026", gap: 4, note: "Mar 2026 hidden: off by 4.00" }]);
    // At a date that is not a shown column the MIS still feeds the memo (and the tiles).
    expect(t2?.memoAt("2026-03").cash).toBe(12);
    expect(t2?.memoAt("2026-09").cash).toBe(14);
  });
  it("reads a column from its file's own figures where a later MIS's figure is the one shown; the tiles keep the shown one", () => {
    const ar = (v: Record<string, number>) => from("ar", "STATEMENT", v);
    const base = [
      bs("cap", "Share capital", { "2026-03": 10 }, ar({ "2026-03": 1 })),
      bs("res", "Reserves and surplus", { "2026-03": 40 }, ar({ "2026-03": 1 })),
      // The receivables shown for March come from a later MIS (45); the statement gave 30.
      bs("rec", "Trade receivables", { "2026-03": 45 }, { std: "RECEIVABLES", ...from("mis", "MIS", { "2026-03": 1 }) }),
      bs("cash", "Cash and bank balance", { "2026-03": 20 }, { std: "CASH", ...ar({ "2026-03": 1 }) }),
      bs("tl", "Total equity and liabilities", { "2026-03": 50 }, ar({ "2026-03": 1 })),
      bs("ta", "Total assets", { "2026-03": 50 }, ar({ "2026-03": 1 })),
    ];
    // Without the statement's own reading the column is short (no borrowing from the MIS): left out.
    expect(buildBalanceSheet(base, settingOf(base))?.hidden[0]?.note).toBe("Mar 2026 hidden: off by 30.00");
    const ls = withReadings(base, [{ lineId: "rec", period: "2026-03", fileId: "ar", value: 30, source: "STATEMENT" }]);
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    expect(t2?.columns.map((c) => c.key)).toEqual(["2026-03"]);
    expect(t2?.rows.find((r) => r.id === "bs:other_assets:receivables")?.cells[0]?.value).toBe(30);
    expect(t2?.rows.find((r) => r.id === "bs:total_assets")?.cells[0]?.value).toBe(50);
    expect(t2?.memoAt("2026-03").receivables).toBe(45);
  });
  it("ties within rounding (0.01) and no further", () => {
    const at = (cash: number) => [
      bs("cap", "Share capital", { "2026-03": 10 }),
      bs("cash", "Cash and bank balance", { "2026-03": cash }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 10 }),
      bs("ta", "Total assets", { "2026-03": 10 }),
    ];
    expect(buildBalanceSheet(at(9.99), settingOf(at(9.99)))?.columns.map((c) => c.key)).toEqual(["2026-03"]);
    const t2 = buildBalanceSheet(at(9.98), settingOf(at(9.98)));
    expect(t2?.columns).toEqual([]);
    expect(t2?.hidden[0]?.note).toBe("Mar 2026 hidden: off by 0.02");
    // Figures that tie once summed (floating point) do tie.
    const ok = [
      bs("cap", "Share capital", { "2026-03": 0.1 }),
      bs("res", "Reserves and surplus", { "2026-03": 0.2 }),
      bs("cash", "Cash and bank balance", { "2026-03": 0.3 }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 0.3 }),
      bs("ta", "Total assets", { "2026-03": 0.3 }),
    ];
    expect(buildBalanceSheet(ok, settingOf(ok))?.columns.map((c) => c.key)).toEqual(["2026-03"]);
  });
  it("needs the file's own totals to tie within 0.01 before a date can be a column", () => {
    const ls = [
      bs("cap", "Share capital", { "2026-03": 10 }),
      bs("cash", "Cash and bank balance", { "2026-03": 10 }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 10 }),
      bs("ta", "Total assets", { "2026-03": 10.02 }),
    ];
    expect(buildBalanceSheet(ls, settingOf(ls))?.fullAt("2026-03").full).toBe(false);
  });
  it("uses the MIS where it is the only file, less its breakdown", () => {
    expect(t.memoAt("2026-09").cash).toBe(14);
    expect(t.basisAt("2026-09", "cash").lines).toEqual(["mis-cash"]);
  });
  it("names an other borrowing by its own label under Borrowings", () => {
    const ls = [
      bs("lt", "Long-term borrowings", { "2026-03": 5 }),
      bs("dir", "Loans from directors", { "2026-03": 3 }, { section: "Key metrics" }),
      bs("cash", "Cash and bank balance", { "2026-03": 8 }, { std: "CASH" }),
      bs("tl", "Total equity and liabilities", { "2026-03": 8 }),
      bs("ta", "Total assets", { "2026-03": 8 }),
    ];
    const t2 = buildBalanceSheet(ls, settingOf(ls));
    const kids = t2?.rows.filter((r) => r.parent === "bs:borrowings").map((r) => r.label);
    expect(kids).toEqual(["Long-term borrowings", "Loans from directors"]);
    expect(t2?.memoAt("2026-03").debt).toBe(8);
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

describe("entity, other breakdowns and tiles", () => {
  const groupLines = () => [
    bs("a", "Cash and bank balance", { "2026-03": 5, "2026-09": 6 }, { std: "CASH", sources: { "2026-03": "MIS", "2026-09": "MIS" } }),
    bs("b", "Cash and bank balance", { "2026-03": 9 }, { std: "CASH", entity: "Consolidated (statutory)", sources: { "2026-03": "STATEMENT" } }),
    bs("c", "Share capital", { "2026-03": 9 }, { entity: "Consolidated (statutory)", sources: { "2026-03": "STATEMENT" } }),
    bs("tl", "Total equity and liabilities", { "2026-03": 9 }, { entity: "Consolidated (statutory)", sources: { "2026-03": "STATEMENT" } }),
    bs("ta", "Total assets", { "2026-03": 9 }, { entity: "Consolidated (statutory)", sources: { "2026-03": "STATEMENT" } }),
  ];
  it("takes a consolidated entity's statements when the main entity has none, its MIS balances under Other breakdowns", () => {
    const lines = groupLines();
    expect(proposeBsEntity(lines)).toBe("Consolidated (statutory)");
    expect(proposeBsEntity(lines.slice(0, 1))).toBe("");
    const s = settingOf(lines);
    expect(s.other).toEqual({ a: "MIS balances" });
    const t = buildBalanceSheet(lines, { ...s, other: { a: "Region only" } });
    const other = t?.rows.filter((r) => r.id.startsWith("bs:breakdowns")).map((r) => [r.label, r.depth, r.cells.map((c) => c.value)]);
    expect(other).toEqual([
      ["Other breakdowns", 0, [null]],
      ["Region only", 1, [null]],
      ["Cash and bank balance", 2, [5]],
    ]);
    // The tiles read the group's memo; after its last balance sheet they show the last figure (marked stale on the page).
    const out = withBalanceMemo(lines, t, { ...s, tiles: { CASH: "memo" } });
    const cash = out.find((l) => l.std === "CASH");
    expect(cash?.id).toBe("bs-memo:CASH");
    expect(cash?.values).toEqual({ "2026-03": 9 });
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
    expect(figure(debt[0] as StatementLine, "FY27-Q1")?.value).toBe(24);
    expect(withBalanceMemo(lines, t, { ...setting, tiles: {} })).toBe(lines);
  });
  it("shows the file's own net working capital beside the memo's, by its own name", () => {
    const lines = [...company(), bs("nca", "Net current assets (MIS)", { "2026-03": 50 }, { std: "NWC" })];
    const t = buildBalanceSheet(lines, settingOf(lines));
    const memo = Object.fromEntries((t?.memo ?? []).map((r) => [r.label, r.cells.map((c) => c.value)]));
    expect(memo["Net working capital"]).toEqual([30, 35]);
    expect(memo["Net current assets (MIS)"]).toEqual([null, 50]);
  });
  it("never shows the file's own net working capital under the memo's name: an MIS line of that name is 'Net current assets (MIS)'", () => {
    const lines = [...company(), bs("nwc-mis", "Net working capital", { "2026-03": 41 }, { std: "NWC", ...from("mis", "MIS", { "2026-03": 1 }) })];
    const t = buildBalanceSheet(lines, settingOf(lines));
    const labels = (t?.memo ?? []).map((r) => r.label);
    expect(labels.filter((l) => l === "Net working capital")).toHaveLength(1);
    expect(t?.memo.find((r) => r.line === "nwc-mis")?.label).toBe("Net current assets (MIS)");
    expect(new Set(labels).size).toBe(labels.length);
  });
  it("lists the non-current investments under the file's own net debt, each by its name, only where the file gives one", () => {
    // The investments come with a liability of the same size, so Mar 2026 still ties (125 a side).
    const base = company().map((l) => (l.id === "tl" || l.id === "ta" ? { ...l, values: { ...l.values, "2026-03": 125 } } : l));
    const extra = [
      bs("prov", "Other non-current liabilities", { "2026-03": 20 }, from("ar", "STATEMENT", { "2026-03": 1 })),
      bs("nd", "Net debt (file)", { "2026-03": -20 }, { std: "NET_DEBT" }),
      bs("assoc", "Investment in associate", { "2026-03": 12 }, from("ar", "STATEMENT", { "2026-03": 1 })),
      bs("mf", "Mutual funds (non-current)", { "2026-03": 8 }, from("ar", "STATEMENT", { "2026-03": 1 })),
    ];
    const lines = [...base, ...extra];
    const s = settingOf(lines);
    const setting = { ...s, map: { ...s.map, nd: "subtotal", assoc: "investments", mf: "investments" } } as BsSetting;
    const t = buildBalanceSheet(lines, setting);
    const memo = Object.fromEntries((t?.memo ?? []).map((r) => [r.label, r.cells.map((c) => c.value)]));
    expect(t?.columns.map((c) => c.key)).toEqual(["2025-03", "2026-03"]);
    expect(memo["Net debt (file)"]).toEqual([null, -20]);
    expect(memo["Non-current investments (not netted off)"]).toEqual([null, 20]);
    expect(memo["Investment in associate"]).toEqual([null, 12]);
    expect(memo["Mutual funds (non-current)"]).toEqual([null, 8]);
    expect(t?.memo.find((r) => r.id === "bs:memo:nci")?.children.length).toBe(2);
    // No file net debt: no such row.
    const t2 = buildBalanceSheet([...base, ...extra.filter((l) => l.id !== "nd")], { ...setting, map: { ...setting.map, nd: "skip" } });
    expect(t2?.memo.some((r) => r.id === "bs:memo:nci")).toBe(false);
  });
  it("statement mode: the statement's figure on its dates, the company's own MIS line on every other date", () => {
    const lines = [
      bs("cap", "Share capital", { "2026-03": 10 }, from("ar", "STATEMENT", { "2026-03": 1 })),
      bs("res", "Reserves", { "2026-03": 52 }, from("ar", "STATEMENT", { "2026-03": 1 })),
      // The MIS's net worth: every quarter, and Mar 2026 too (a different figure from the audited one).
      bs("nw", "Net worth", { "2025-12": 55, "2026-03": 60, "2026-06": 65 }, { std: "NET_WORTH", ...from("mis", "MIS", { "2025-12": 1, "2026-03": 1, "2026-06": 1 }) }),
    ];
    const s = settingOf(lines);
    const t = buildBalanceSheet(lines, s);
    if (!t) throw new Error("no table");
    expect(t.onStatement("2026-03", ["netWorth"])).toBe(true);
    expect(t.onStatement("2026-06", ["netWorth"])).toBe(false);
    const out = withBalanceMemo(lines, t, { ...s, tiles: { NET_WORTH: "statement" } });
    const tile = out.find((l) => l.std === "NET_WORTH");
    expect(tile?.values).toEqual({ "2025-12": 55, "2026-03": 62, "2026-06": 65 });
    expect(tile?.sources?.["2026-03"]).toBe("STATEMENT");
    expect(out.find((l) => l.id === "nw")?.std).toBeNull();
    expect(bsSettingZ.safeParse({ ...s, tiles: { NET_WORTH: "statement" } }).success).toBe(true);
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

describe("balanceSheetNote (2026-12-11)", () => {
  it("says there is no balance sheet only when the files give no balance sheet line", () => {
    expect(balanceSheetNote([])).toBe("No balance sheet in the files yet");
    expect(balanceSheetNote([bs("cash", "Cash and bank balance", { "2026-08": 4 }), bs("inv", "Inventory", { "2026-08": 9 })])).toBe(
      "No full balance sheet in the files yet: they give only Cash and bank balance, Inventory",
    );
    expect(balanceSheetNote([bs("cash", "Cash", { "2026-03": 4 }, { entity: "Other" })])).toBe("No balance sheet in the files yet");
  });
});
