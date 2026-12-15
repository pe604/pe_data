import { describe, expect, it } from "vitest";
import { buildFlow, comparePeriod, flowGraph, flowHeadline, insights, makeResolver, companyFlows, splitChoiceName, splitChoices, standardSplits, tieText, tieTolerance, workedTolerance } from "@/lib/domain/moneyFlow";
import { flowMapFor, normName, parseFlowMap, STANDARD_MAP, type FlowMap } from "@/lib/domain/moneyFlowMaps";
import type { StatementLine } from "@/lib/domain/statements";
import type { PnlSpec } from "@/lib/domain/pnlSpec";

// Made-up company and figures (never a real one).
let n = 0;
const pl = (label: string, values: Record<string, number>, o: Partial<StatementLine> = {}): StatementLine => ({
  id: `l${++n}`,
  section: "P&L",
  label,
  unit: "INR_CR",
  unitLabel: null,
  kind: "FLOW",
  std: null,
  entity: "",
  sortOrder: n,
  values,
  ...o,
});

const MAP: FlowMap = {
  model: "manufacturer",
  revenue: ["Net sales"],
  splits: [{ kind: "line", label: "Revenue by line", parts: [{ name: "Widgets", lines: ["Widgets"] }], rest: "Others" }],
  steps: [
    { block: "Materials", after: "Gross profit", role: "variable", parts: [{ name: "Materials", lines: ["Materials used"] }] },
    {
      block: "Overheads",
      after: "EBITDA",
      role: "fixed",
      parts: [
        { name: "People", lines: ["Staff"] },
        { name: "Staff and other, not split", lines: ["Total opex"], onlyWithout: ["Staff"] },
        { name: "Other, worked out", restOf: "Overheads total" },
      ],
    },
  ],
  ebitda: "EBITDA",
  ebitdaLabel: "EBITDA (MIS)",
  below: ["Other income"],
};

const company = () => [
  pl("Net sales", { "FY27-Q1": 100, "FY27-Q2": 120 }),
  pl("Widgets", { "FY27-Q1": 70, "FY27-Q2": 80 }),
  pl("Materials used", { "FY27-Q1": 60, "FY27-Q2": 66 }),
  pl("Staff", { "FY27-Q2": 20 }),
  pl("Total opex", { "FY27-Q1": 30 }),
  pl("Overheads total", { "FY27-Q1": 30, "FY27-Q2": 34 }),
  pl("EBITDA", { "FY27-Q1": 10, "FY27-Q2": 20 }, { std: "EBITDA" }),
  pl("Other income", { "FY27-Q1": 5, "FY27-Q2": 5 }, { std: "OTHER_INC" }),
  pl("Widgets", { "FY27-Q1": 99 }, { section: "Key metrics", unit: "NUM" }),
];

describe("money flow", () => {
  it("names match without case, spaces or punctuation", () => {
    expect(normName("Other expenses (direct  indirect, quarterly)")).toBe(normName("Other expenses (direct + indirect, quarterly)"));
    expect(normName("A/ B parts")).toBe(normName("A/B parts"));
    expect(flowMapFor(null).map).toBe(STANDARD_MAP);
    const own: FlowMap = { ...STANDARD_MAP, ebitdaLabel: "EBITDA (MIS)" };
    expect(flowMapFor(own)).toEqual({ map: own, standard: false });
  });

  it("reads a stored map: none, one that reads, and one that doesn't", () => {
    expect(parseFlowMap(null)).toBeNull();
    const own: FlowMap = { ...STANDARD_MAP, steps: [{ block: "Costs", after: "EBITDA", role: "fixed", parts: [{ name: "Other, worked out", gap: true, orElse: { name: "Other", lines: ["Other costs"] } }] }] };
    expect(parseFlowMap(JSON.stringify(own))).toEqual(own);
    expect(parseFlowMap("{not json")).toBe("unreadable");
    expect(parseFlowMap(JSON.stringify({ ...own, steps: [] }))).toBe("unreadable");
  });

  it("rebuilds EBITDA from the lines and ties it; other income stays out", () => {
    const get = makeResolver(company(), null);
    const f = buildFlow(MAP, get, "FY27-Q2");
    expect(f).not.toBeNull();
    if (!f) return;
    expect(f.revenue).toBe(120);
    expect(f.steps.map((s) => s.total)).toEqual([66, 34]);
    expect(f.steps[1]?.parts.map((p) => [p.name, p.value])).toEqual([
      ["People", 20],
      ["Other, worked out", 14],
    ]);
    expect(f.ebitda).toBe(20);
    expect(f.tie.status).toBe("ok");
    expect(f.split?.parts).toEqual([
      { name: "Widgets", value: 80 },
      { name: "Others", value: 40 },
    ]);
  });

  it("uses the unsplit line only where the split is missing, and prefers the P&L money line", () => {
    const f = buildFlow(MAP, makeResolver(company(), null), "FY27-Q1");
    expect(f?.steps[1]?.parts.map((p) => p.name)).toEqual(["Staff and other, not split", "Other, worked out"]);
    expect(f?.split?.parts[0]).toEqual({ name: "Widgets", value: 70 });
    expect(f?.tie.status).toBe("ok");
  });

  it("shows a data issue, still drawing the flow, when the lines miss EBITDA", () => {
    const lines = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { ...l.values, "FY27-Q2": 25 } } : l));
    const f = buildFlow(MAP, makeResolver(lines, null), "FY27-Q2");
    expect(f?.tie.status).toBe("issue");
    expect(f?.tie.miss).toBeCloseTo(-5);
    expect(f?.issues.some((x) => x.includes("misses EBITDA (MIS)"))).toBe(true);
    expect(f?.steps).toHaveLength(2);
  });

  it("a worked-out gap draws the flow to EBITDA but earns no tick beyond the tolerance", () => {
    const map: FlowMap = { ...MAP, steps: [MAP.steps[0]!, { ...MAP.steps[1]!, parts: [...MAP.steps[1]!.parts, { name: "Stock change, worked out", gap: true }] }] };
    const lines = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { ...l.values, "FY27-Q2": 25 } } : l));
    const f = buildFlow(map, makeResolver(lines, null), "FY27-Q2");
    expect(f?.ebitda).toBeCloseTo(25);
    expect(f?.tie.worked).toBeCloseTo(-5);
    expect(f?.tie.status).toBe("issue");
    const small = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { ...l.values, "FY27-Q2": 20.05 } } : l));
    expect(buildFlow(map, makeResolver(small, null), "FY27-Q2")?.tie.status).toBe("ok");
  });

  it("tolerance is ₹0.06 Cr or 0.2% of revenue, whichever is more", () => {
    expect(tieTolerance(10)).toBe(0.06);
    expect(tieTolerance(300)).toBeCloseTo(0.6);
  });

  it("falls back to the standard lines by code", () => {
    const lines = [
      pl("Revenue from operations", { "FY27-Q1": 50 }, { std: "REV_OPS" }),
      pl("Cost of materials consumed", { "FY27-Q1": 30 }, { std: "COGS" }),
      pl("Employee benefit expense", { "FY27-Q1": 10 }, { std: "EMPLOYEE" }),
      pl("Other expenses", { "FY27-Q1": 15 }, { std: "OTHER_EXP" }),
      pl("EBITDA", { "FY27-Q1": -5 }, { std: "EBITDA" }),
    ];
    const rev = lines[0];
    const ebitda = lines[4];
    const f = buildFlow(STANDARD_MAP, makeResolver(lines, null, rev && ebitda ? { revenue: rev, ebitda } : null), "FY27-Q1");
    expect(f?.ebitda).toBe(-5);
    expect(f?.tie.status).toBe("ok");
    expect(flowHeadline(f!, "Q1 FY27")).toBe("Q1 FY27: ₹50.0 Cr in, ₹5.0 Cr of it lost");
    // The loss node feeds the costs revenue couldn't cover.
    const g = flowGraph(f!, new Set());
    const loss = g.nodes.find((x) => x.kind === "loss");
    expect(loss?.value).toBeCloseTo(5);
    expect(g.links.filter((l) => l.source === loss?.name).reduce((a, l) => a + l.value, 0)).toBeCloseTo(5);
  });

  describe("standard map: stock change, purchases and direct expenses netted into Materials", () => {
    const base = (extra: StatementLine[], ebitda: number, o: Partial<StatementLine> = {}) => {
      const rev = pl("Revenue from operations", { "FY27-Q1": 60 }, { std: "REV_OPS", ...o });
      const e = pl("EBITDA", { "FY27-Q1": ebitda }, { std: "EBITDA", ...o });
      const lines = [rev, pl("Cost of materials consumed", { "FY27-Q1": 30 }, { std: "COGS", ...o }), ...extra, pl("Employee benefit expense", { "FY27-Q1": 10 }, { std: "EMPLOYEE", ...o }), pl("Other expenses", { "FY27-Q1": 5 }, { std: "OTHER_EXP", ...o }), e];
      return (period = "FY27-Q1") => buildFlow(STANDARD_MAP, makeResolver(lines, null, { revenue: rev, ebitda: e }), period);
    };
    const materials = (f: ReturnType<ReturnType<typeof base>>) => f?.steps[0]?.parts ?? [];

    it("a positive stock change (stock drawn down) and purchases add to Materials, one part, renamed", () => {
      const f = base([pl("Purchases of stock-in-trade", { "FY27-Q1": 3 }), pl("Changes in inventories of finished goods, work-in-progress and stock-in-trade", { "FY27-Q1": 2 })], 10)();
      expect(materials(f)).toEqual([{ name: "Materials, net of stock change", value: 35, worked: false }]);
      expect(f?.tie.status).toBe("ok");
      expect(f?.issues).toEqual([]);
    });

    it("a negative stock change (stock built) lowers Materials and is never a node of its own", () => {
      const f = base([pl("Change in Inventory of FG & WIP (Opening-Closing)", { "FY27-Q1": -4 })], 19)();
      expect(materials(f)).toEqual([{ name: "Materials, net of stock change", value: 26, worked: false }]);
      expect(f?.tie.status).toBe("ok");
      expect(flowGraph(f!, new Set(["Materials"])).nodes.some((x) => /inventor/i.test(x.name))).toBe(false);
    });

    it("no stock change or purchases line: Materials as before, and no issue for the lines it lacks", () => {
      const f = base([], 15)();
      expect(materials(f)).toEqual([{ name: "Materials", value: 30, worked: false }]);
      expect(f?.tie.status).toBe("ok");
      expect(f?.issues).toEqual([]);
      // purchases read as the COGS line itself are that line, never added twice
      const g = base([pl("Purchases of stock-in-trade", { "FY27-Q1": 30 }, { std: "COGS" })], 15)();
      expect(materials(g)[0]?.value).toBe(30);
    });

    it("only a saved figure from the same kind of source is netted: not one worked out, not one from another source", () => {
      const statement = { sources: { "FY27-Q1": "STATEMENT", "FY27-Q2": "STATEMENT", "FY27-H1": "STATEMENT" } };
      // other source: materials from a result note, the stock change from the statement
      const other = base([pl("Changes in inventories of finished goods, work-in-progress and stock-in-trade", { "FY27-Q1": 2 }, statement)], 15, { sources: { "FY27-Q1": "RESULT" } })();
      expect(materials(other)).toEqual([{ name: "Materials", value: 30, worked: false }]);
      expect(other?.tie.status).toBe("ok");
      // worked out: Q2 is the half year less Q1, not a figure of its own
      const rev = pl("Revenue from operations", { "FY27-Q2": 60 }, { std: "REV_OPS", ...statement });
      const e = pl("EBITDA", { "FY27-Q2": 15 }, { std: "EBITDA", ...statement });
      const stock = pl("Changes in inventories of finished goods, work-in-progress and stock-in-trade", { "FY27-Q1": 1, "FY27-H1": 3 }, statement);
      const lines = [rev, pl("Cost of materials consumed", { "FY27-Q2": 30 }, { std: "COGS", ...statement }), stock, pl("Employee benefit expense", { "FY27-Q2": 10 }, { std: "EMPLOYEE", ...statement }), pl("Other expenses", { "FY27-Q2": 5 }, { std: "OTHER_EXP", ...statement }), e];
      const get = makeResolver(lines, null, { revenue: rev, ebitda: e });
      expect(get("ind:STOCK_CHANGE")?.("FY27-Q2")).toBe(2); // PE Desk works it out…
      const f = buildFlow(STANDARD_MAP, get, "FY27-Q2");
      expect(materials(f)).toEqual([{ name: "Materials", value: 30, worked: false }]); // …but the flow doesn't net it
      expect(f?.tie.status).toBe("ok");
    });

    it("a map naming its materials line plainly nets lines by the same rule as one naming it std:", () => {
      const src = (s: string) => ({ sources: { "FY27-Q1": s } });
      const own: FlowMap = {
        ...STANDARD_MAP,
        revenue: ["Revenue from operations"],
        ebitda: "EBITDA",
        steps: [{ block: "Materials", after: "EBITDA", role: "variable", parts: [{ name: "Materials", lines: ["Cost of materials consumed"], netOf: [{ line: "ind:STOCK_CHANGE", name: "Materials, net of stock change" }] }] }],
        splits: [],
      };
      const flow = (stockSource: string) => {
        const rev = pl("Revenue from operations", { "FY27-Q1": 50 }, { std: "REV_OPS", ...src("STATEMENT") });
        const e = pl("EBITDA", { "FY27-Q1": 24 }, { std: "EBITDA", ...src("STATEMENT") });
        const ls = [rev, pl("Cost of materials consumed", { "FY27-Q1": 30 }, { std: "COGS", ...src("STATEMENT") }), pl("Changes in inventories of finished goods", { "FY27-Q1": -4 }, src(stockSource)), e];
        return buildFlow(own, makeResolver(ls, null, { revenue: rev, ebitda: e }), "FY27-Q1");
      };
      expect(materials(flow("STATEMENT"))).toEqual([{ name: "Materials, net of stock change", value: 26, worked: false }]);
      expect(flow("STATEMENT")?.tie.status).toBe("ok");
      expect(materials(flow("RESULT"))).toEqual([{ name: "Materials", value: 30, worked: false }]);
    });

    it("other wordings of the stock change are netted the same way, the expense-side sign only", () => {
      for (const label of [
        "Change in Finished Goods",
        "Change in stock",
        "Changes in stock-in-trade",
        "(Increase)/decrease in inventories",
        "(Increase)/ decrease in inventories of finished goods, work-in-progress and traded goods",
        "Decrease/(increase) in inventories",
      ]) {
        const f = base([pl(label, { "FY27-Q1": -3 })], 18)();
        expect(materials(f), label).toEqual([{ name: "Materials, net of stock change", value: 27, worked: false }]);
        expect(f?.tie.status, label).toBe("ok");
      }
    });

    it("purchases: also the misspelt wording and a line called just Purchases, the same way", () => {
      for (const label of ["Purchsae of Stock in Trade", "Purchases", "Purchase"]) {
        const f = base([pl(label, { "FY27-Q1": 3 })], 12)();
        expect(materials(f)[0]?.value, label).toBe(33);
        expect(f?.tie.status, label).toBe("ok");
      }
      for (const label of ["Purchases of raw materials", "Purchase of property, plant and equipment"]) {
        expect(materials(base([pl(label, { "FY27-Q1": 3 })], 15)())[0]?.value, label).toBe(30);
      }
      // another kind of source than materials: not netted
      const f = base([pl("Purchases", { "FY27-Q1": 3 }, { sources: { "FY27-Q1": "MIS" } })], 15, { sources: { "FY27-Q1": "RESULT" } })();
      expect(materials(f)[0]?.value).toBe(30);
    });

    it("lines that only look like a stock change are left alone", () => {
      for (const extra of [
        pl("Increase/(decrease) in stock", { "FY27-Q1": -3 }), // the income-side sign
        pl("(Increase) / Decrease in Inventories", { "FY27-Q1": -3 }, { section: "Cash flow" }),
        pl("Closing stock", { "FY27-Q1": -3 }),
        pl("Inventory written off", { "FY27-Q1": -3 }),
      ]) {
        const f = base([extra], 15)();
        expect(materials(f), extra.label).toEqual([{ name: "Materials", value: 30, worked: false }]);
      }
    });

    it("direct expenses are netted into Materials, renamed, and the close wordings with them", () => {
      const f = base([pl("Direct expenses", { "FY27-Q1": 4 })], 11)();
      expect(materials(f)).toEqual([{ name: "Materials and direct expenses", value: 34, worked: false }]);
      expect(f?.tie.status).toBe("ok");
      expect(f?.issues).toEqual([]);
      for (const label of ["Direct Expenses", "Direct expense", "Direct costs", "Direct Cost", "Less: Direct Expenses", "Other direct expenses"]) {
        expect(materials(base([pl(label, { "FY27-Q1": 4 })], 11)())[0]?.value, label).toBe(34);
      }
      for (const label of ["Total Direct Expenses", "Direct employee expenses", "Project direct costs", "Indirect expenses", "COGS (incl. Direct Expenses)"]) {
        expect(materials(base([pl(label, { "FY27-Q1": 4 })], 15)())[0], label).toEqual({ name: "Materials", value: 30, worked: false });
      }
    });

    it("direct expenses from another kind of source than materials are not netted", () => {
      const f = base([pl("Direct expenses", { "FY27-Q1": 4 }, { sources: { "FY27-Q1": "MIS" } })], 15, { sources: { "FY27-Q1": "STATEMENT" } })();
      expect(materials(f)).toEqual([{ name: "Materials", value: 30, worked: false }]);
      expect(f?.tie.status).toBe("ok");
    });

    it("direct expenses and a stock change together: one part, both in its name", () => {
      const f = base([pl("Direct expenses", { "FY27-Q1": 4 }), pl("Change in stock", { "FY27-Q1": -2 })], 13)();
      expect(materials(f)).toEqual([{ name: "Materials and direct expenses, net of stock change", value: 32, worked: false }]);
      expect(f?.tie.status).toBe("ok");
      // a rest worked out after it takes the renamed part away
      const map: FlowMap = {
        ...STANDARD_MAP,
        steps: [{ ...STANDARD_MAP.steps[0]!, parts: [...STANDARD_MAP.steps[0]!.parts, { name: "Other costs, worked out", restOf: "Cost of goods" }] }, ...STANDARD_MAP.steps.slice(1)], // ! : the standard map has a Materials block
      };
      const rev = pl("Revenue from operations", { "FY27-Q1": 60 }, { std: "REV_OPS" });
      const e = pl("EBITDA", { "FY27-Q1": 10 }, { std: "EBITDA" });
      const lines = [rev, pl("Cost of materials consumed", { "FY27-Q1": 30 }, { std: "COGS" }), pl("Direct expenses", { "FY27-Q1": 4 }), pl("Change in stock", { "FY27-Q1": -2 }), pl("Cost of goods", { "FY27-Q1": 35 }), pl("Employee benefit expense", { "FY27-Q1": 10 }, { std: "EMPLOYEE" }), pl("Other expenses", { "FY27-Q1": 5 }, { std: "OTHER_EXP" }), e];
      const g = buildFlow(map, makeResolver(lines, null, { revenue: rev, ebitda: e }), "FY27-Q1");
      expect(g?.steps[0]?.parts).toEqual([
        { name: "Materials and direct expenses, net of stock change", value: 32, worked: false },
        { name: "Other costs, worked out", value: 3, worked: true },
      ]);
    });
  });

  describe("a data issue says why the flow misses, where the lines show it", () => {
    // Not whole crores, so no "rounded" note; the lines rebuild EBITDA at 14.5 against 9.5 reported, a miss of 5.
    const flow = (src: { costs: string; ebitda: string; other?: string }, extra: StatementLine[] = [], ebitda = 9.5) => {
      const at = (k: string) => ({ sources: { "FY27-Q1": k } });
      const rev = pl("Revenue from operations", { "FY27-Q1": 60 }, { std: "REV_OPS", ...at(src.costs) });
      const e = pl("EBITDA", { "FY27-Q1": ebitda }, { std: "EBITDA", ...at(src.ebitda) });
      const lines = [rev, pl("Cost of materials consumed", { "FY27-Q1": 30.5 }, { std: "COGS", ...at(src.costs) }), pl("Employee benefit expense", { "FY27-Q1": 10 }, { std: "EMPLOYEE", ...at(src.costs) }), pl("Other expenses", { "FY27-Q1": 5 }, { std: "OTHER_EXP", ...at(src.other ?? src.costs) }), ...extra, e];
      return buildFlow(STANDARD_MAP, makeResolver(lines, null, { revenue: rev, ebitda: e }), "FY27-Q1");
    };

    it("costs and EBITDA from different kinds of source: says so, and still gives the miss", () => {
      const f = flow({ costs: "STATEMENT", ebitda: "MIS" });
      expect(f?.tie.status).toBe("issue");
      expect(f?.issues).toEqual(["Costs from the financial statements, EBITDA from the MIS: different bases. The flow misses EBITDA by ₹5.00 Cr"]);
    });

    it("costs from more than one kind of source are named together", () => {
      const f = flow({ costs: "MIS", ebitda: "RESULT", other: "STATEMENT" });
      expect(f?.issues).toEqual(["Costs from the MIS and the financial statements, EBITDA from a result note: different bases. The flow misses EBITDA by ₹5.00 Cr"]);
      const one = flow({ costs: "MIS", ebitda: "RESULT" });
      expect(one?.issues).toEqual(["Costs from the MIS, EBITDA from a result note: different bases. The flow misses EBITDA by ₹5.00 Cr"]);
    });

    it("a single line the flow doesn't use, the size of the miss, is named", () => {
      const f = flow({ costs: "STATEMENT", ebitda: "STATEMENT" }, [pl("Freight and handling", { "FY27-Q1": 5 }, { sources: { "FY27-Q1": "STATEMENT" } })]);
      expect(f?.issues).toEqual(['The flow misses EBITDA by ₹5.00 Cr, the size of "Freight and handling", which the flow doesn\'t use']);
    });

    it("both at once; and nothing extra when the sources agree and no line fits, or EBITDA was worked out", () => {
      const both = flow({ costs: "STATEMENT", ebitda: "MIS" }, [pl("Freight and handling", { "FY27-Q1": 5 })]);
      expect(both?.issues).toEqual(['Costs from the financial statements, EBITDA from the MIS: different bases. The flow misses EBITDA by ₹5.00 Cr, the size of "Freight and handling", which the flow doesn\'t use']);
      // two lines of that size: no guess
      const two = flow({ costs: "MIS", ebitda: "MIS" }, [pl("Freight", { "FY27-Q1": 5 }), pl("Royalty", { "FY27-Q1": 5 })]);
      expect(two?.issues).toEqual(["The flow misses EBITDA by ₹5.00 Cr"]);
      // a below-EBITDA line or a total is never the line left out
      const below = flow({ costs: "MIS", ebitda: "MIS" }, [pl("Finance cost", { "FY27-Q1": 5 }, { std: "FIN_COST" }), pl("Total other costs", { "FY27-Q1": 5 })]);
      expect(below?.issues).toEqual(["The flow misses EBITDA by ₹5.00 Cr"]);
      const derived = flow({ costs: "STATEMENT", ebitda: "DERIVED" });
      expect(derived?.issues).toEqual(["The flow misses EBITDA by ₹5.00 Cr"]);
    });
  });

  it("revenue that opens more than one way: every way that works is offered, by category first", () => {
    const two: FlowMap = {
      ...MAP,
      splits: [
        { kind: "mix", label: "Revenue by channel", parts: [{ name: "Online", lines: ["Online"] }, { name: "Stores", lines: ["Stores"] }] },
        { kind: "category", label: "Revenue by category", parts: [{ name: "Widgets", lines: ["Widgets"] }], rest: "Others" },
      ],
    };
    const lines = [...company(), pl("Online", { "FY27-Q1": 40, "FY27-Q2": 50 }), pl("Stores", { "FY27-Q1": 60 })];
    const get = makeResolver(lines, null);
    const q1 = buildFlow(two, get, "FY27-Q1");
    expect(q1?.splits.map((x) => x.label)).toEqual(["Revenue by channel", "Revenue by category"]);
    expect(q1?.split?.label).toBe("Revenue by channel"); // the flow's own stays the map's first
    expect(splitChoices(q1!).map((x) => x.label)).toEqual(["Revenue by category", "Revenue by channel"]); // ! : Q1 draws
    expect(splitChoices(q1!)[0]?.parts).toEqual([{ name: "Widgets", value: 70 }, { name: "Others", value: 30 }]); // ! : as above
    // Q2 has no stores figure, so the channel way doesn't add up: only by category is offered
    const q2 = buildFlow(two, get, "FY27-Q2");
    expect(q2?.splits.map((x) => x.label)).toEqual(["Revenue by category"]);
    // no category way: the map's first
    expect(splitChoices({ splits: [q1!.splits[0]!] }).map((x) => x.label)).toEqual(["Revenue by channel"]); // ! : Q1 has both
    expect(splitChoices({ splits: [] })).toEqual([]);
    expect(splitChoiceName("Revenue by channel")).toBe("By channel");
    expect(splitChoiceName("Channel mix")).toBe("Channel mix");
  });

  describe("the standard map opens revenue the ways a company's own lines allow", () => {
    const y = (v: number) => ({ FY26: v });
    const st = { sources: { FY26: "STATEMENT" } };
    const lines = (extra: StatementLine[]) => [
      pl("Revenue from operations", y(100), { std: "REV_OPS", ...st }),
      pl("Cost of materials consumed", y(60), { std: "COGS", ...st }),
      pl("EBITDA", y(40), { std: "EBITDA", ...st }),
      ...extra,
    ];
    const names = (ls: StatementLine[]) => standardSplits(ls).map((x) => `${x.label} [${x.kind}]: ${x.parts.map((p) => p.name).join(", ")}`);

    it("finds a section of revenue parts and names it by what it is; totals and costs are never parts", () => {
      const sec = (section: string, labels: [string, number][]) => labels.map(([l, v]) => pl(l, y(v), { section, ...st }));
      expect(names(lines(sec("Revenue from operations", [["Works income (Gujarat)", 60], ["Works income (Kerala)", 40], ["Total", 100]])))).toEqual(["Revenue by state [mix]: Gujarat, Kerala"]);
      expect(names(lines(sec("Revenue from operations", [["Widgets - Domestic", 70], ["Widgets - Exports", 25], ["Other operating revenue", 5]])))).toEqual(["Revenue by market [mix]: Domestic, Exports, Other operating revenue"]);
      expect(names(lines(sec("Revenue from operations", [["SALE OF PRODUCTS - ALPHA POWER LIMITED", 50], ["SALE OF PRODUCTS - BETA GRID LIMITED", 50]])))).toEqual(["Revenue by customer [line]: Alpha Power Limited, Beta Grid Limited"]);
      expect(names(lines(sec("Segment summary", [["Pipes", 70], ["Pumps", 30]])))).toEqual(["Revenue by segment [line]: Pipes, Pumps"]);
      expect(names(lines(sec("Revenue from operations", [["Sale of goods", 90], ["Sale of services", 10], ["Gross margin", 40]])))).toEqual(["Revenue by stream [line]: Sale of goods, Sale of services"]);
      // a section that isn't about revenue, and a single line, open nothing
      expect(names(lines(sec("Key metrics", [["Orders", 70], ["Bids", 30]])))).toEqual([]);
      expect(names(lines(sec("Revenue from operations", [["Sale of goods", 100]])))).toEqual([]);
    });

    it("finds P&L lines sharing a Revenue from start", () => {
      expect(names(lines([pl("Revenue from: Products", y(80), st), pl("Revenue from: Services", y(20), st)]))).toEqual(["Revenue by stream [line]: Products, Services"]);
      expect(names(lines([pl("Revenue from Operations – Trading", y(80), st), pl("Revenue from Operations – Projects", y(20), st)]))).toEqual(["Revenue by stream [line]: Trading, Projects"]);
    });

    it("two ways with the same name are told apart by where their lines are", () => {
      const ls = lines([pl("Sale of goods", y(90), { section: "Revenue splits", ...st }), pl("Sale of services", y(10), { section: "Revenue splits", ...st }), pl("Revenue from: Goods", y(90), st), pl("Revenue from: Services", y(10), st)]);
      expect(standardSplits(ls).map((x) => x.label)).toEqual(["Revenue by stream (Revenue splits)", "Revenue by stream (P&L)"]);
    });

    it("a company on the standard map gets the way where it adds up to revenue, and not where it doesn't; the tie is the same", () => {
      const fits = lines([pl("Sale of goods", y(90), { section: "Revenue from operations", ...st }), pl("Sale of services", y(10), { section: "Revenue from operations", ...st })]);
      const short = lines([pl("Sale of goods", y(80), { section: "Revenue from operations", ...st }), pl("Sale of services", y(10), { section: "Revenue from operations", ...st })]);
      const head = (ls: StatementLine[]) => ({ revenue: ls[0]!, ebitda: ls[2]! }); // ! : lines() puts them first and third
      const a = companyFlows(null, fits, null, head(fits), "Y", "2026-12");
      const b = companyFlows(null, short, null, head(short), "Y", "2026-12");
      expect(a.standard).toBe(true);
      expect(a.flows[0]?.splits.map((x) => x.label)).toEqual(["Revenue by stream"]);
      expect(b.flows[0]?.splits).toEqual([]);
      expect(a.flows[0]?.tie).toEqual(b.flows[0]?.tie);
      // a company's own map is used as it is, without ways it doesn't name
      const own = companyFlows({ ...STANDARD_MAP, splits: [] }, fits, null, head(fits), "Y", "2026-12");
      expect(own.standard).toBe(false);
      expect(own.flows[0]?.splits).toEqual([]);
    });
  });

  it("resolves P&L rows the team set before lines, sums included", () => {
    const a = pl("Product A", { "FY27-Q1": 30 });
    const b = pl("Product B", { "FY27-Q1": 20 });
    const spec: PnlSpec = { fileName: "x.xlsx", setAt: "2026-12-01", rows: [{ id: "rev", label: "Total revenue", sum: [{ id: "a", sign: 1 }, { id: "b", sign: 1 }], children: [{ id: "a", label: "A", line: a.id }, { id: "b", label: "B", line: b.id }] }] };
    expect(makeResolver([a, b], spec)("Total revenue")?.("FY27-Q1")).toBe(50);
  });

  it("opens a block into its parts, nets a part below zero, and compares seasonal quarters with last year", () => {
    const f = buildFlow(MAP, makeResolver(company(), null), "FY27-Q2")!;
    const g = flowGraph(f, new Set(["s1", "rev"]));
    expect(g.nodes.filter((x) => x.kind === "part").map((x) => x.name)).toEqual(["People", "Other, worked out"]);
    expect(g.nodes.filter((x) => x.kind === "split")).toHaveLength(2);
    expect(comparePeriod(["FY26-Q2", "FY27-Q1", "FY27-Q2"], "FY27-Q2", "d2c_brand")).toBe("FY26-Q2");
    expect(comparePeriod(["FY26-Q2", "FY27-Q1", "FY27-Q2"], "FY27-Q2", "manufacturer")).toBe("FY27-Q1");
  });

  it("reads what moved, at most five, EBITDA reminder included", () => {
    const get = makeResolver(company(), null);
    const a = buildFlow(MAP, get, "FY27-Q1")!;
    const b = buildFlow(MAP, get, "FY27-Q2")!;
    const r = insights(a, b, { a: "Q1 FY27", b: "Q2 FY27" }, "Acme");
    expect(r.length).toBeLessThanOrEqual(5);
    expect(r.map((x) => x.c)).toContain("variable");
    expect(r.find((x) => x.c === "margin_pct")?.t).toMatch(/^Net effect: EBITDA margin improved 6.7 pts/);
    expect(r[r.length - 1]?.c).toBe("ebitda");
  });

  it("a worked-out line closing a small gap is amber; whole-crore sources say so", () => {
    const map: FlowMap = { ...MAP, steps: [MAP.steps[0]!, { ...MAP.steps[1]!, parts: [{ name: "People", lines: ["Staff"] }, { name: "Stock change, worked out", gap: true }] }] };
    // Q2: 120 − 66 − 20 = 34 against an EBITDA of 33: a ₹1 Cr gap on whole-crore figures, within ₹1.2 Cr (1% of revenue)
    const lines = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { ...l.values, "FY27-Q2": 33 } } : l));
    const f = buildFlow(map, makeResolver(lines, null), "FY27-Q2")!;
    expect(f.tie.status).toBe("worked");
    expect(f.tie.rounded).toBe(true);
    expect(tieText(f.tie, "EBITDA (MIS)")).toBe("Ties to EBITDA (MIS), ₹33.00 Cr, with a ₹1.00 Cr worked-out line; source figures rounded to whole crores.");
    expect(f.issues).toEqual([]);
    expect(workedTolerance(10)).toBe(0.5);
    // Beyond the amber band: coral, the amount stated
    const far = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { ...l.values, "FY27-Q2": 30 } } : l));
    const g = buildFlow(map, makeResolver(far, null), "FY27-Q2")!;
    expect(g.tie.status).toBe("issue");
    expect(g.issues.join()).toContain(
      "miss EBITDA (MIS) by ₹4.00 Cr, carried as \"Stock change, worked out\". That is more than the ₹1.20 Cr a worked-out line may close (the larger of ₹0.50 Cr or 1% of revenue), so it stays a data issue; source figures rounded to whole crores",
    );
  });

  it("a year is the sum of its four quarters for every line, else the year's own figures with a note", () => {
    const q = (a: number[]) => Object.fromEntries(a.map((v, i) => [`FY26-Q${i + 1}`, v]));
    const lines = [
      pl("Net sales", { ...q([10, 10, 10, 10]), FY26: 50 }),
      pl("Materials used", { ...q([6, 6, 6, 6]), FY26: 25 }),
      pl("Staff", { ...q([2, 2, 2, 2]), FY26: 8 }),
      pl("Overheads total", { ...q([2, 2, 2, 2]), FY26: 8 }),
      pl("EBITDA", { ...q([2, 2, 2, 2]), FY26: 17 }, { std: "EBITDA" }),
    ];
    const f = buildFlow(MAP, makeResolver(lines, null), "FY26")!;
    expect(f.basis).toBe("quarters");
    expect(f.revenue).toBe(40);
    expect(f.tie.status).toBe("ok");
    const own = lines.map((l) => (l.label === "Net sales" ? { ...l, values: { "FY26-Q1": 10, FY26: 50 } } : l));
    const g = buildFlow(MAP, makeResolver(own, null), "FY26")!;
    expect(g.basis).toBe("year");
    expect(g.notes[0]).toBe("FY26 isn't four quarters in PE Desk, so it uses the year's own figures");
    expect(f.notes[0]).toBe("FY26 is the sum of its four quarters");
  });

  it("names: line: skips the P&L rows, Parent › Label picks a row under a parent or a line in a section, same-label lines fill each other", () => {
    const india = pl("Performance Marketing", { "FY27-Q1": 9 });
    const old = pl("Performance Marketing", { "FY25-Q1": 5 }, { section: "Financials" });
    const cat = pl("Skincare", { "FY27-Q1": 45 }, { section: "Revenue by category" });
    const mix = pl("Skincare", { "FY27-Q1": 13 }, { section: "Category Mix" });
    const a = pl("Platform people", { "FY27-Q1": 26 });
    const b = pl("AMC people", { "FY27-Q1": 4 });
    const spec: PnlSpec = {
      fileName: "x.xlsx",
      setAt: "2026-12-01",
      rows: [
        { id: "pm", label: "Performance marketing", sum: [{ id: "pmi", sign: 1 }, { id: "pmu", sign: 1 }], children: [{ id: "pmi", label: "India", line: india.id }, { id: "pmu", label: "UAE", line: india.id }] },
        { id: "plat", label: "Platform EBITDA", children: [{ id: "cp", label: "People", line: a.id }] },
        { id: "amc", label: "AMC EBITDA", children: [{ id: "ap", label: "People", line: b.id }] },
      ],
    };
    const get = makeResolver([india, old, cat, mix, a, b], spec);
    expect(get("Performance marketing")?.("FY27-Q1")).toBe(18);
    expect(get("line:Performance Marketing")?.("FY27-Q1")).toBe(9);
    expect(get("line:Performance Marketing")?.("FY25-Q1")).toBe(5);
    expect(get("Revenue by category › Skincare")?.("FY27-Q1")).toBe(45);
    expect(get("AMC EBITDA › People")?.("FY27-Q1")).toBe(4);
    expect(get("Platform EBITDA › People")?.("FY27-Q1")).toBe(26);
  });

  it("a part falls back to another way of working it out, and a difference is worked out", () => {
    const map: FlowMap = {
      ...MAP,
      steps: [
        { block: "Owner share", after: "Gross margin", role: "revenue_share", parts: [{ name: "Owner share, worked out", diff: ["Net sales", "GM"] }] },
        { block: "Brand", after: "EBITDA", role: "acquisition", parts: [{ name: "Brand content", lines: ["Content"], orElse: { name: "Brand, not split", lines: ["Brand Expenses"] } }] },
      ],
    };
    const lines = [pl("Net sales", { "FY27-Q1": 100 }), pl("GM", { "FY27-Q1": 30 }), pl("Brand Expenses", { "FY27-Q1": 5 }), pl("Content", {}), pl("EBITDA", { "FY27-Q1": 25 }, { std: "EBITDA" })];
    const f = buildFlow(map, makeResolver(lines, null), "FY27-Q1")!;
    expect(f.steps.map((s) => s.parts.map((p) => [p.name, p.value, p.worked]))).toEqual([[["Owner share, worked out", 70, true]], [["Brand, not split", 5, false]]]);
    expect(f.tie.status).toBe("ok");
  });

  it("a period the map says has no EBITDA line is unchecked, not an issue; a revenue of 0 draws nothing", () => {
    const lines = company().map((l) => (l.label === "EBITDA" ? { ...l, values: {} } : l));
    const f = buildFlow({ ...MAP, noEbitdaLine: "No EBITDA line before Apr 2026" }, makeResolver(lines, null), "FY27-Q2")!;
    expect(f.tie.status).toBe("unchecked");
    expect(f.issues).toEqual([]);
    expect(tieText(f.tie, "EBITDA")).toBe("Not checked: no reported EBITDA for this period. No EBITDA line before Apr 2026.");
    expect(flowHeadline(f, "Q2 FY27")).toBe("Q2 FY27: ₹120.0 Cr in, ₹20.0 Cr EBITDA");
    const zero = company().map((l) => (l.label === "Net sales" ? { ...l, values: { "FY27-Q1": 0 } } : l));
    expect(buildFlow(MAP, makeResolver(zero, null), "FY27-Q1")).toBeNull();
  });

  it("no reported EBITDA for a period is not checked, grey, and the flow still draws; a map naming a line PE Desk lacks is an issue", () => {
    const lines = company().map((l) => (l.label === "EBITDA" ? { ...l, values: { "FY27-Q1": 10 } } : l));
    const f = buildFlow(MAP, makeResolver(lines, null), "FY27-Q2")!;
    expect(f.tie.status).toBe("unchecked");
    expect(f.issues).toEqual([]);
    expect(f.steps.length).toBe(2);
    expect(tieText(f.tie, "EBITDA (MIS)")).toBe("Not checked: no reported EBITDA for this period.");
    expect(flowHeadline(f, "Q2 FY27")).toBe("Q2 FY27: ₹120.0 Cr in");
    const none = company().filter((l) => l.label !== "EBITDA");
    const g = buildFlow(MAP, makeResolver(none, null), "FY27-Q2")!;
    expect(g.tie.status).toBe("issue");
    expect(g.issues.join()).toContain('No line called "EBITDA"');
  });

  it("a part only on quarters falls back on a year's own figures; a result note's rounded quarter gives way to the months where the map says so", () => {
    const map: FlowMap = {
      ...MAP,
      splits: [],
      steps: [
        {
          block: "Materials",
          after: "EBITDA",
          role: "variable",
          parts: [
            { name: "Materials", onlyIn: "quarters", diff: ["Net sales", "GP"], orElse: { name: "Materials", lines: ["Materials used"] } },
            { name: "Stock change", onlyIn: "years", lines: ["Stock"] },
          ],
        },
      ],
    };
    const lines = [
      pl("Net sales", { "FY27-Q1": 100, FY26: 300 }),
      pl("GP", { "FY27-Q1": 20, FY26: 99 }),
      pl("Materials used", { "FY27-Q1": 77, FY26: 250 }),
      pl("Stock", { FY26: 5 }),
      pl("EBITDA", { "FY27-Q1": 20, FY26: 45 }, { std: "EBITDA" }),
    ];
    const q = buildFlow(map, makeResolver(lines, null), "FY27-Q1")!;
    expect(q.steps[0]!.parts.map((p) => [p.name, p.value])).toEqual([["Materials", 80]]);
    const y = buildFlow({ ...map, yearsFromQuarters: false }, makeResolver(lines, null), "FY26")!;
    expect(y.steps[0]!.parts.map((p) => [p.name, p.value])).toEqual([["Materials", 250], ["Stock change", 5]]);
    expect(y.tie.status).toBe("ok");

    const src = (o: Record<string, string>) => ({ sources: o });
    const months = [
      pl("Net sales", { "2026-04": 10.01, "2026-05": 10.02, "2026-06": 10.03, "FY27-Q1": 30.1 }, src({ "FY27-Q1": "RESULT", "2026-04": "MIS", "2026-05": "MIS", "2026-06": "MIS" })),
      pl("Materials used", { "2026-04": 6, "2026-05": 6, "2026-06": 6, "FY27-Q1": 18 }, src({ "FY27-Q1": "RESULT" })),
      pl("EBITDA", { "2026-04": 4.01, "2026-05": 4.02, "2026-06": 4.03, "FY27-Q1": 12.1 }, { std: "EBITDA", ...src({ "FY27-Q1": "RESULT" }) }),
    ];
    const simple: FlowMap = { ...MAP, splits: [], steps: [MAP.steps[0]!] };
    const off = buildFlow(simple, makeResolver(months, null), "FY27-Q1")!;
    expect(off.revenue).toBeCloseTo(30.1);
    const on = buildFlow({ ...simple, monthsOverResults: true }, makeResolver(months, null, null, { monthsOverResults: true }), "FY27-Q1")!;
    expect(on.revenue).toBeCloseTo(30.06);
    expect(on.tie.reported).toBeCloseTo(12.06);
    expect(on.tie.status).toBe("ok");
    expect(on.notes.join()).toContain("Q1 FY27 adds up the MIS months");
  });
});

describe("a year Numbers reads from one file", () => {
  const qs = (v: number) => ({ "FY26-Q1": v, "FY26-Q2": v, "FY26-Q3": v, "FY26-Q4": v });
  const lines = () => [
    pl("Net sales", { ...qs(25), FY26: 108 }, { id: "rev", std: "REV_OPS" }),
    pl("Materials used", { ...qs(15), FY26: 61 }, { id: "mat" }),
    pl("Staff", { ...qs(5), FY26: 21 }, { id: "staff" }),
    pl("Overheads total", { ...qs(5), FY26: 21 }, { id: "oh" }),
    pl("EBITDA", { ...qs(5), FY26: 26 }, { id: "e", std: "EBITDA" }),
  ];
  const row = (v: number) => ({ v, s: "STATEMENT" });
  const plan = { FY26: { fileId: "f1", file: "Audit report", rows: { rev: row(110), mat: row(66), staff: row(20), oh: row(24), e: null }, notes: [] } };
  const flowsAt = (op: number | null) => {
    const ls = lines();
    return companyFlows(MAP, ls, null, { revenue: ls[0], ebitda: ls[4] }, "Y", "2026-12", { plan, op: { FY26: op } }).flows;
  };

  it("builds the year from that file's lines alone, not its quarters, and ties it to Numbers' Operating profit", () => {
    const f = flowsAt(20).find((x) => x.period === "FY26");
    expect(f?.basis).toBe("year");
    expect(f?.revenue).toBe(110);
    expect(f?.ebitda).toBeCloseTo(20);
    expect(f?.tie.status).toBe("ok");
    expect(f?.tie.against).toBe("Operating profit (Numbers)");
    expect(tieText(f!.tie, f!.tie.against)).toContain("Ties to Operating profit (Numbers)"); // found above
  });

  it("is a data issue, named against Numbers, when the file's lines miss its Operating profit", () => {
    const f = flowsAt(25).find((x) => x.period === "FY26");
    expect(f?.tie.status).toBe("issue");
    expect(f?.issues.join(" ")).toContain("misses Operating profit (Numbers)");
  });

  it("without a plan, the year is still its four quarters checked against the EBITDA line", () => {
    const ls = lines();
    const f = companyFlows(MAP, ls, null, { revenue: ls[0], ebitda: ls[4] }, "Y", "2026-12").flows.find((x) => x.period === "FY26");
    expect(f?.basis).toBe("quarters");
    expect(f?.tie.against).toBe("EBITDA (MIS)");
  });
});

describe("a quarter Numbers reads from one file", () => {
  const qs = (v: number) => ({ "FY26-Q1": v, "FY26-Q2": v, "FY26-Q3": v, "FY26-Q4": v });
  const lines = () => [
    pl("Net sales", { ...qs(25) }, { id: "rev", std: "REV_OPS" }),
    pl("Materials used", { ...qs(15) }, { id: "mat" }),
    pl("Staff", { ...qs(5) }, { id: "staff" }),
    pl("Overheads total", { ...qs(5) }, { id: "oh" }),
    pl("EBITDA", { ...qs(5) }, { id: "e", std: "EBITDA" }),
  ];
  const row = (v: number) => ({ v, s: "RESULT" });
  const plan = { "FY26-Q1": { fileId: "f1", file: "Results", rows: { rev: row(30), mat: row(17), staff: row(5), oh: row(6), e: null }, notes: [] } };
  const run = (op: number | null) => {
    const ls = lines();
    return companyFlows(MAP, ls, null, { revenue: ls[0], ebitda: ls[4] }, "Q", "2026-12", { plan, op: { "FY26-Q1": op } }).flows;
  };

  it("builds the quarter from that file and ties it to Numbers' Operating profit; other quarters as before", () => {
    const fs = run(7);
    const q1 = fs.find((x) => x.period === "FY26-Q1");
    expect(q1?.revenue).toBe(30);
    expect(q1?.tie.status).toBe("ok");
    expect(q1?.tie.against).toBe("Operating profit (Numbers)");
    const q2 = fs.find((x) => x.period === "FY26-Q2");
    expect(q2?.revenue).toBe(25);
    expect(q2?.tie.against).toBe("EBITDA (MIS)");
  });

  it("a year built from its quarters adds up the quarters Numbers shows", () => {
    const ls = lines();
    const y = companyFlows(MAP, ls, null, { revenue: ls[0], ebitda: ls[4] }, "Y", "2026-12", { plan: { ...plan, "FY26-Q1": { ...plan["FY26-Q1"], rows: { ...plan["FY26-Q1"].rows, e: row(7) } } }, op: { "FY26-Q1": 7 } }).flows.find((x) => x.period === "FY26");
    expect(y?.basis).toBe("quarters");
    expect(y?.revenue).toBe(105);
  });
});

describe("netted lines that are the part's own breakdown", () => {
  it("purchases and direct expenses that add up to the cost of goods are not added on top", () => {
    const src = { sources: { "FY27-Q1": "RESULT" } };
    const rev = pl("Revenue from operations", { "FY27-Q1": 70 }, { std: "REV_OPS", ...src });
    const e = pl("EBITDA", { "FY27-Q1": 13.5 }, { std: "EBITDA", ...src });
    const mk = (purchases: number) => [rev, pl("Cost of materials consumed", { "FY27-Q1": 56.2 }, { std: "COGS", ...src }), pl("Purchases", { "FY27-Q1": purchases }, src), pl("Direct expenses", { "FY27-Q1": 1.3 }, src), e];
    const parts0 = (f: ReturnType<typeof buildFlow>) => f?.steps[0]?.parts ?? [];
    const at = (ls: StatementLine[]) => buildFlow(STANDARD_MAP, makeResolver(ls, null, { revenue: rev, ebitda: e }), "FY27-Q1");
    expect(parts0(at(mk(55.1)))).toEqual([{ name: "Materials", value: 56.2, worked: false }]);
    // purchases on top of the materials consumed (not their breakdown) are still netted
    expect(parts0(at(mk(10)))[0]?.value).toBeCloseTo(67.5);
  });
});

describe("EBITDA on to PAT", () => {
  const base = (extra: StatementLine[]) => {
    const lines = [
      pl("Revenue from operations", { "FY27-Q1": 100 }, { std: "REV_OPS" }),
      pl("Cost of materials consumed", { "FY27-Q1": 60 }, { std: "COGS" }),
      pl("Employee benefit expense", { "FY27-Q1": 10 }, { std: "EMPLOYEE" }),
      pl("Other expenses", { "FY27-Q1": 10 }, { std: "OTHER_EXP" }),
      pl("EBITDA", { "FY27-Q1": 20 }, { std: "EBITDA" }),
      ...extra,
    ];
    const rev = lines[0];
    const ebitda = lines[4];
    return buildFlow(STANDARD_MAP, makeResolver(lines, null, rev && ebitda ? { revenue: rev, ebitda } : null), "FY27-Q1")!;
  };

  it("other income in; depreciation, finance cost and tax out; PAT what is left; the EBITDA tie unchanged", () => {
    const f = base([
      pl("Other income", { "FY27-Q1": 2 }, { std: "OTHER_INC" }),
      pl("Depreciation and amortisation", { "FY27-Q1": 4 }, { std: "DEP" }),
      pl("Finance cost", { "FY27-Q1": 3 }, { std: "FIN_COST" }),
      pl("Tax expense", { "FY27-Q1": 5 }, { std: "TAX" }),
      pl("Profit after tax", { "FY27-Q1": 10 }, { std: "PAT" }),
    ]);
    expect(f.tie.status).toBe("ok");
    expect(f.below?.income).toEqual([{ name: "Other income", value: 2, worked: false }]);
    expect(f.below?.costs.map((c) => [c.name, c.value])).toEqual([["Depreciation", 4], ["Finance cost", 3], ["Tax", 5]]);
    expect(f.below?.pat).toBe(10);
    expect(flowHeadline(f, "Q1 FY27")).toBe("Q1 FY27: ₹100.0 Cr in, ₹20.0 Cr EBITDA, PAT ₹10.0 Cr");
    // Closed: one box for the costs below EBITDA, and PAT; open: each cost.
    const g = flowGraph(f, new Set());
    expect(g.nodes.filter((x) => x.kind === "below").map((x) => [x.name, x.value])).toEqual([["Depreciation, interest and tax", 12]]);
    expect(g.nodes.find((x) => x.kind === "pat")?.value).toBeCloseTo(10);
    expect(g.nodes.find((x) => x.kind === "income")?.name).toBe("Other income");
    const into = (n: string) => g.links.filter((l) => l.target === n).reduce((a, l) => a + l.value, 0);
    expect(into("PAT") + into("Depreciation, interest and tax")).toBeCloseTo(22);
    expect(flowGraph(f, new Set(["pat"])).nodes.filter((x) => x.kind === "below").map((x) => x.name)).toEqual(["Depreciation", "Finance cost", "Tax"]);
  });

  it("what the lines leave before the PAT line is one worked-out item, with a note; a loss after tax comes from the loss node", () => {
    const f = base([
      pl("Depreciation and amortisation", { "FY27-Q1": 6 }, { std: "DEP" }),
      pl("Finance cost", { "FY27-Q1": 9 }, { std: "FIN_COST" }),
      pl("Exceptional items", { "FY27-Q1": 10 }, { std: "EXCEPTIONAL" }),
      pl("Tax expense", { "FY27-Q1": -1 }, { std: "TAX" }),
      pl("Profit after tax", { "FY27-Q1": -4 }, { std: "PAT" }),
    ]);
    expect(f.below?.costs.map((c) => [c.name, c.value, c.worked])).toEqual([["Depreciation", 6, false], ["Finance cost", 9, false], ["Exceptional and other items", 10, true]]);
    expect(f.below?.income).toEqual([{ name: "Tax credit", value: 1, worked: false }]);
    expect(f.notes.some((x) => x.includes("Exceptional and other items"))).toBe(true);
    const g = flowGraph(f, new Set());
    expect(g.nodes.find((x) => x.kind === "pat")).toBeUndefined();
    expect(g.nodes.find((x) => x.kind === "loss")?.value).toBeCloseTo(4);
  });

  it("an EBITDA line that holds other income leaves it out; no PAT line, or nothing between, no PAT part", () => {
    const f = base([
      pl("Other income", { "FY27-Q1": 3 }, { std: "OTHER_INC" }),
      pl("Depreciation and amortisation", { "FY27-Q1": 5 }, { std: "DEP" }),
      pl("Profit after tax", { "FY27-Q1": 15 }, { std: "PAT" }),
    ]);
    expect(f.below?.income).toEqual([]);
    expect(f.below?.costs.map((c) => c.name)).toEqual(["Depreciation"]);
    expect(f.notes).toEqual([]);
    expect(base([pl("Depreciation and amortisation", { "FY27-Q1": 5 }, { std: "DEP" })]).below).toBeNull();
    expect(base([pl("Profit after tax", { "FY27-Q1": 15 }, { std: "PAT" })]).below).toBeNull();
  });
});
