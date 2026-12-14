import { describe, expect, it } from "vitest";
import { buildCashFlow, cashFlowColumns, cashFlowEntity, cashFlowNote, classifyCfLine, ebitdaForCashFlow, firstMonthOf, hasCashFlow } from "@/lib/domain/cashFlow";
import { periodsFor, type StatementLine } from "@/lib/domain/statements";

const cf = (label: string, values: Record<string, number>, o: Partial<StatementLine> = {}): StatementLine => ({
  id: label,
  section: "Cash flow",
  label,
  unit: "INR_CR",
  unitLabel: null,
  kind: "FLOW",
  std: null,
  entity: "",
  sortOrder: 0,
  values,
  ...o,
});

describe("classifyCfLine (SPEC §15.17, cash flow)", () => {
  it("takes the standard codes first", () => {
    expect(classifyCfLine("Anything", "CFO")).toMatchObject({ role: "total", activity: "op" });
    expect(classifyCfLine("Anything", "CAPEX")).toMatchObject({ activity: "inv", group: "Fixed assets purchased" });
  });
  it("finds totals, net change, opening and closing cash by label", () => {
    expect(classifyCfLine("Net cash generated from operating activities", null).role).toBe("total");
    expect(classifyCfLine("Net cash used in investing activities", null)).toMatchObject({ role: "total", activity: "inv" });
    expect(classifyCfLine("Net cash from / (used in) financing activities", null)).toMatchObject({ role: "total", activity: "fin" });
    expect(classifyCfLine("Net increase / (decrease) in cash and cash equivalents", null).role).toBe("net");
    expect(classifyCfLine("Cash and cash equivalents at the beginning of the year", null).role).toBe("opening");
    expect(classifyCfLine("Cash and cash equivalents at the end of the year", null).role).toBe("closing");
    expect(classifyCfLine("Cash generated from operations", null).role).toBe("subtotal");
  });
  it("groups operating lines", () => {
    const g = (l: string) => classifyCfLine(l, null, "Cash flow from operating activities").group;
    expect(g("Profit before tax")).toBe("Profit before tax");
    expect(g("Depreciation and amortisation")).toBe("Depreciation & amortisation");
    expect(g("Finance costs")).toBe("Interest");
    expect(g("Interest income")).toBe("Other adjustments");
    expect(g("Share based payment expense")).toBe("Other adjustments");
    expect(g("(Increase) in trade receivables")).toBe("Receivables");
    expect(g("Decrease in inventories")).toBe("Inventory");
    expect(g("Increase in trade payables")).toBe("Payables");
    expect(g("Change in other current liabilities")).toBe("Other working capital");
    expect(g("Income taxes paid (net)")).toBe("Direct taxes paid");
  });
  it("groups investing and financing lines, by section or by label", () => {
    expect(classifyCfLine("Purchase of property, plant and equipment", null)).toMatchObject({ activity: "inv", group: "Fixed assets purchased" });
    expect(classifyCfLine("Proceeds from sale of fixed assets", null)).toMatchObject({ activity: "inv", group: "Fixed assets sold" });
    expect(classifyCfLine("Purchase of investments", null)).toMatchObject({ activity: "inv", group: "Investments purchased / sold" });
    expect(classifyCfLine("Interest received", null, "Investing activities")).toMatchObject({ activity: "inv", group: "Interest & dividend received" });
    expect(classifyCfLine("Acquisition of subsidiary", null, "Investing activities").group).toBe("Acquisitions");
    expect(classifyCfLine("Proceeds from issue of equity shares", null)).toMatchObject({ activity: "fin", group: "Proceeds from shares" });
    expect(classifyCfLine("Proceeds from borrowings", null)).toMatchObject({ activity: "fin", group: "Proceeds from borrowings" });
    expect(classifyCfLine("Repayment of borrowings", null)).toMatchObject({ activity: "fin", group: "Repayment of borrowings" });
    expect(classifyCfLine("Interest paid", null, "Financing activities").group).toBe("Interest paid");
    expect(classifyCfLine("Payment of lease liabilities", null).group).toBe("Lease payments");
    expect(classifyCfLine("Dividend paid", null).group).toBe("Dividends paid");
    expect(classifyCfLine("Finance cost", null, "Operating activities").activity).toBe("op"); // an add-back, not interest paid
  });
});

describe("cash flow table", () => {
  const lines = [
    cf("Profit before tax", { FY25: 10, FY26: 12 }, { section: "Cash flow – Operating activities" }),
    cf("Depreciation", { FY25: 2, FY26: 3 }, { section: "Cash flow – Operating activities" }),
    cf("Increase in trade receivables", { FY25: -1, FY26: -2 }, { section: "Cash flow – Operating activities" }),
    cf("Increase in inventories", { FY25: -1, FY26: -1 }, { section: "Cash flow – Operating activities" }),
    cf("Net cash from operating activities", { FY25: 10, FY26: 12, "YTD-2026-10": 6 }, { std: "CFO" }),
    cf("Purchase of fixed assets", { FY25: -4, FY26: -5, "YTD-2026-10": -2 }, { std: "CAPEX" }),
    cf("Net cash used in investing activities", { FY25: -4, FY26: -5, "YTD-2026-10": -2 }),
    cf("Net cash from financing activities", { FY25: 1, FY26: -3, "YTD-2026-10": 0 }),
    cf("Net increase in cash and cash equivalents", { FY25: 7, FY26: 4, "YTD-2026-10": 4 }),
    cf("Cash and cash equivalents at the beginning of the year", { FY25: 3, FY26: 10, "YTD-2026-10": 14 }),
    cf("Cash and cash equivalents at the end of the year", { FY25: 10, FY26: 14, "YTD-2026-10": 18 }),
  ];
  const ebitda: StatementLine = { ...cf("EBITDA", { FY25: 20, FY26: 25, "YTD-2026-10": 12 }), section: "P&L", std: "EBITDA" };
  const t = buildCashFlow(lines, ebitda);

  it("has annual columns oldest first, then one YTD column", () => {
    expect(t?.columns.map((c) => c.key)).toEqual(["FY25", "FY26", "YTD-2026-10"]);
    expect(t?.columns[2]?.ytd).toBe(true);
    // a YTD to March is the year, not a column of its own
    expect(cashFlowColumns([cf("x", { FY26: 1, "YTD-2026-03": 1 })]).map((c) => c.key)).toEqual(["FY26"]);
    // a YTD that ends inside a year already shown is not current
    expect(cashFlowColumns([cf("x", { FY26: 1, "YTD-2025-10": 1 })]).map((c) => c.key)).toEqual(["FY26"]);
  });
  it("has the six rows, in order", () => {
    const top = t?.rows.filter((r) => r.depth === 0).map((r) => r.label);
    expect(top).toEqual(["Cash from operating activity", "Cash from investing activity", "Cash from financing activity", "Net cash flow", "Free cash flow", "CFO / EBITDA"]);
  });
  it("opens each activity to its groups, and net cash flow to opening and closing cash", () => {
    const op = t?.rows.find((r) => r.id === "cf:op");
    expect(op?.children.length).toBeGreaterThan(0);
    const kids = t?.rows.filter((r) => r.parent === "cf:op").map((r) => r.label);
    expect(kids).toEqual(["Profit before tax", "Depreciation & amortisation", "Receivables", "Inventory"]);
    expect(t?.rows.filter((r) => r.parent === "cf:net").map((r) => r.label)).toEqual(["Cash at the beginning of the period", "Cash at the end of the period"]);
  });
  it("works out free cash flow and CFO over EBITDA", () => {
    const fcf = t?.rows.find((r) => r.id === "cf:fcf");
    expect(fcf?.cells.map((c) => c.value)).toEqual([6, 7, 4]);
    const pct = t?.rows.find((r) => r.id === "cf:cfo-ebitda");
    expect(pct?.cells.map((c) => c.value)).toEqual([50, 48, 50]);
    expect(pct?.unit).toBe("PCT");
  });
  it("ties: the activities add up to net cash flow, and opening plus net is closing", () => {
    expect(t?.flags).toEqual([]);
  });
  it("flags a period that does not tie and does not force it", () => {
    const bad = lines.map((l) => (l.label.startsWith("Net increase") ? { ...l, values: { ...l.values, FY26: 5 } } : l));
    const b = buildCashFlow(bad, ebitda);
    expect(b?.flags.map((f) => `${f.key}:${f.proof}`)).toEqual(["FY26:sum", "FY26:cash"]);
    expect(b?.rows.find((r) => r.id === "cf:net")?.cells[1]?.value).toBe(5);
    expect(b?.rows.find((r) => r.id === "cf:net")?.cells[1]?.how).toMatch(/does not tie/i);
  });
  it("leaves CFO / EBITDA blank where EBITDA is not above zero, and never derives a missing figure", () => {
    const neg = buildCashFlow(lines, { ...ebitda, values: { FY25: -5, FY26: 25 } });
    expect(neg?.rows.find((r) => r.id === "cf:cfo-ebitda")?.cells.map((c) => c.value)).toEqual([null, 48, null]);
    const noNet = buildCashFlow(lines.filter((l) => !/Net increase/.test(l.label)), ebitda);
    expect(noNet?.rows.find((r) => r.id === "cf:net")?.cells.every((c) => c.value === null)).toBe(true);
  });
  it("is null when the files hold no cash flow statement", () => {
    expect(buildCashFlow([{ ...ebitda }], ebitda)).toBeNull();
    expect(hasCashFlow([{ ...ebitda }])).toBe(false);
    expect(hasCashFlow(lines)).toBe(true);
  });
  it("reads the EBITDA the P&L tile uses: the headline line, else the standard one", () => {
    expect(ebitdaForCashFlow(null, [ebitda])).toBe(ebitda);
    const head = { ...ebitda, id: "spec:x" };
    expect(ebitdaForCashFlow(head, [ebitda])).toBe(head);
    expect(ebitdaForCashFlow(undefined, [])).toBeNull();
  });
  it("sets another entity's cash flow only against that entity's own EBITDA", () => {
    const head = { ...ebitda, id: "spec:x" };
    const own = { ...ebitda, id: "c:ebitda", entity: "Consolidated (statutory)" };
    expect(ebitdaForCashFlow(head, [ebitda], "Consolidated (statutory)")).toBeNull();
    expect(ebitdaForCashFlow(head, [ebitda, own], "Consolidated (statutory)")).toBe(own);
  });
});

describe("annual figures never make a quarter column (B2, 2026-12-10)", () => {
  const stock = (values: Record<string, number>): StatementLine => ({ ...cf("Net worth", values), section: "Balance sheet", kind: "STOCK", unit: "NUM" });
  it("a year-end balance from the annual statement does not create a Q4 column", () => {
    const annual = stock({ FY22: 10, FY23: 12 });
    expect(periodsFor("Q", [annual])).toEqual([]);
    expect(periodsFor("M", [annual])).toEqual([]);
    expect(periodsFor("Y", [annual])).toEqual(["FY22", "FY23"]);
  });
  it("a quarter with figures of its own still shows, with the year's balance in it", () => {
    const q = periodsFor("Q", [stock({ FY23: 12 }), { ...cf("Revenue", { "FY24-Q1": 1, "FY24-Q2": 2 }), section: "P&L" }]);
    expect(q).toEqual(["FY24-Q1", "FY24-Q2"]);
  });
  it("a Q4 worked out from the year and its own quarters is a quarter", () => {
    const rev = { ...cf("Revenue", { FY24: 10, "FY24-Q1": 1, "FY24-Q2": 2, "FY24-Q3": 3 }), section: "P&L" };
    expect(periodsFor("Q", [rev])).toContain("FY24-Q4");
  });
});

describe("a cash flow given month by month (2026-12-11)", () => {
  // A made-up MIS cash flow: Apr 2024 to Sep 2025, every month the same.
  const months: string[] = [];
  for (let i = 0; i < 18; i++) {
    const y = 2024 + Math.floor((3 + i) / 12);
    months.push(`${y}-${String(((3 + i) % 12) + 1).padStart(2, "0")}`);
  }
  const each = (v: number) => Object.fromEntries(months.map((m) => [m, v]));
  const opening = Object.fromEntries(months.map((m, i) => [m, 100 + i]));
  const closing = Object.fromEntries(months.map((m, i) => [m, 101 + i]));
  const lines = [
    cf("Cash from operations", each(2), { std: "CFO" }),
    cf("Net cash provided by investing activities", each(-0.5)),
    cf("Net cash provided by financing activities", each(-0.5)),
    cf("Net cash flow increase / (decrease)", each(1)),
    cf("Opening cash balance", opening, { kind: "STOCK" }),
    cf("Closing cash balance", closing, { kind: "STOCK" }),
  ];
  it("adds the months up to each full year, then the months after it to date", () => {
    expect(cashFlowColumns(lines, "2026-12").map((c) => c.key)).toEqual(["FY25", "YTD-2025-09"]);
    // Nothing after the current month (a projection).
    expect(cashFlowColumns(lines, "2025-06").map((c) => c.key)).toEqual(["FY25", "YTD-2025-06"]);
  });
  it("takes opening cash from the first month of a column it adds up, and ties", () => {
    const t = buildCashFlow(lines, null, new Set(), { upTo: "2026-12" });
    const row = (id: string) => t?.rows.find((r) => r.id === id)?.cells.map((c) => c.value);
    expect(row("cf:op")).toEqual([24, 12]);
    expect(row("cf:open")).toEqual([100, 112]);
    expect(row("cf:close")).toEqual([112, 118]);
    expect(t?.flags).toEqual([]);
    expect(firstMonthOf("FY25")).toBe("2024-04");
    expect(firstMonthOf("YTD-2025-09")).toBe("2025-04");
  });
  it("reads the group's entity where the balance sheet setting names one with a statement, else the main one", () => {
    const cons = lines.map((l) => ({ ...l, id: `c:${l.id}`, entity: "Consolidated (statutory)" }));
    expect(cashFlowEntity([...cons], "Consolidated (statutory)")).toBe("Consolidated (statutory)");
    expect(cashFlowEntity(lines, "Consolidated (statutory)")).toBe("");
    expect(cashFlowEntity(lines, "")).toBe("");
    expect(buildCashFlow(cons, null, new Set(), { entity: "Consolidated (statutory)", upTo: "2026-12" })?.columns.map((c) => c.key)).toEqual(["FY25", "YTD-2025-09"]);
  });
  it("never says there is no cash flow statement when the files give cash flow lines", () => {
    expect(cashFlowNote([])).toBe("No cash flow statement in the files yet");
    expect(cashFlowNote([cf("Capex", { FY26: -3 }, { std: "CAPEX" })])).toBe("Not a full cash flow statement: the files give only Capex");
    expect(cashFlowNote([cf("Cash from operations", { "2026-05": 2 }, { std: "CFO" })])).toBe("The files' cash flow figures make no full year or year to date yet");
  });
});

describe("the effect of exchange rates on cash (2026-12-11)", () => {
  it("is part of the move from opening to closing cash, shown under net cash flow", () => {
    expect(classifyCfLine("Exchange differences on cash and cash equivalents", null).role).toBe("fx");
    expect(classifyCfLine("Effect of exchange rate changes on cash and cash equivalents", null).role).toBe("fx");
    const t = buildCashFlow(
      [
        cf("Net cash from operating activities", { FY26: 5 }),
        cf("Net cash from investing activities", { FY26: -2 }),
        cf("Net cash from financing activities", { FY26: -1 }),
        cf("Net increase / (decrease) in cash and cash equivalents", { FY26: 2 }),
        cf("Cash and cash equivalents at the beginning of the year", { FY26: 10 }, { kind: "STOCK" }),
        cf("Exchange differences on cash and cash equivalents", { FY26: 0.5 }),
        cf("Cash and cash equivalents at the end of the year", { FY26: 12.5 }, { kind: "STOCK" }),
      ],
      null,
    );
    expect(t?.flags).toEqual([]);
    expect(t?.rows.find((r) => r.id === "cf:net")?.children).toEqual(["cf:open", "cf:fx", "cf:close"]);
  });
});
