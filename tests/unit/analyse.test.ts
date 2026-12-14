import { describe, expect, it } from "vitest";
import { alluvialView, also, analyseCo, cohortMonth, cohortNewer, cohortPeaks, cohortView, monthWords, pctile, engineView, analyseFileZ, family, headline, model, ok, ownSeries, registry, sliceCo, story, tileAnswer, type AnalyseFile } from "@/lib/domain/analyse";
import type { Flow } from "@/lib/domain/moneyFlow";

// Made-up company and figures (never a real one).
const flow = (period: string, revenue: number, cogs: number, people: number, status: Flow["tie"]["status"] = "ok"): Flow => ({
  period,
  basis: "period",
  revenue,
  split: null,
  splits: [],
  steps: [
    { block: "Materials", after: "Gross profit", role: "variable", parts: [{ name: "Materials", value: cogs, worked: false }], total: cogs, sub: revenue - cogs },
    { block: "Overheads", after: "EBITDA", role: "fixed", parts: [{ name: "People", value: people, worked: false }], total: people, sub: revenue - cogs - people },
  ],
  ebitda: revenue - cogs - people,
  tie: { status, reported: revenue - cogs - people, miss: 0, tolerance: 0.06, worked: 0, workedName: null, rounded: false, byDesign: false, note: null, against: "EBITDA" },
  issues: [],
  notes: [],
});
const label = (p: string) => p.replace(/^FY(\d\d)-Q(\d)$/, "Q$2 FY$1");

const FILE: AnalyseFile = analyseFileZ.parse({
  v: 1,
  model: "manufacturer",
  quarters: ["Q2 FY26", "Q3 FY26", "Q4 FY26"],
  kpis: [["Widgets sold", "Volume", "n", [100, 120, 150], true, "volume"], ["Price per widget (₹)", "Price", "inr", [500, 480, 470], true, "price"]],
  paths: [{ story: "Widgets vs price", x: "Widgets sold", y: "Price per widget (₹)" }],
  twin: { title: "The plant", q: "How full is the plant?", months: ["Q2 FY26", "Q3 FY26", "Q4 FY26", "Q1 FY27"], top: ["Units made", [10, 12, 14, 16], "n"], bottom: ["Plant utilisation", [50, 60, 70, 80], "pct"] },
  plan: { years: ["FY25", "FY26"], actual: [100, 150], plan: [120, 300], planLabel: "Note's plan" },
  notes: { src: "Niveshaay Widget note", thesis: { t: "Makes widgets.", p: 2, k: "stated" }, facts: { plan: [{ t: "The note planned ₹300 Cr.", p: 4, k: "stated" }] }, flags: [{ t: "Two figures for FY25.", on: "plan", two: true }], asks: ["Monthly orders."] },
  story: [
    { k: "plan", role: "Is it growing as the plan said" },
    { k: "path1", role: "More widgets, or dearer widgets" },
    { k: "twin", role: "How full is the plant" },
    { k: "cohort", role: "Do customers come back" },
    { k: "path0", role: "Where profit is heading" },
  ],
});

const flows = [flow("FY26-Q1", 50, 30, 30, "issue"), flow("FY26-Q2", 100, 60, 30), flow("FY26-Q3", 110, 64, 30), flow("FY26-Q4", 130, 74, 32)];
const co = analyseCo("c1", "Widget Co", FILE, flows, label, "EBITDA (MIS)");

describe("analyse", () => {
  it("takes the money flow's quarters after the last one that doesn't tie, and matches the stored figures by label", () => {
    expect(co.quarters).toEqual(["Q2 FY26", "Q3 FY26", "Q4 FY26"]);
    // Q1 FY26 is before the file's first quarter, so nothing is left out of the analysis
    expect(co.basisNotes).toEqual([]);
    const from1 = analyseCo("c1", "Widget Co", { ...FILE, quarters: ["Q1 FY26", "Q2 FY26", "Q3 FY26", "Q4 FY26"], kpis: [] }, flows, label, "EBITDA");
    expect(from1.quarters).toEqual(["Q2 FY26", "Q3 FY26", "Q4 FY26"]);
    expect(from1.basisNotes[0]).toContain("Q1 FY26 is left out");
    expect(model(co).E).toEqual([10, 16, 24]);
    expect(co.check.values).toEqual([10, 16, 24]);
    expect(co.kpis[0]?.[3]).toEqual([100, 120, 150]);
    // a quarter the stored file doesn't cover is null, never 0
    const gap = analyseCo("c1", "Widget Co", { ...FILE, quarters: ["Q2 FY26", "Q4 FY26"], kpis: [["Widgets sold", "Volume", "n", [100, 150]]] }, flows, label, "EBITDA");
    expect(gap.kpis[0]?.[3]).toEqual([100, null, 150]);
    // the analysis starts where the stored file does
    const later = analyseCo("c1", "Widget Co", { ...FILE, quarters: ["Q3 FY26", "Q4 FY26"], kpis: [["Widgets sold", "Volume", "n", [120, 150]]] }, flows, label, "EBITDA");
    expect(later.quarters).toEqual(["Q3 FY26", "Q4 FY26"]);
    expect(later.basisNotes).toEqual([]);
  });

  it("tells the story in the file's order, skipping a chart without data, and offers the rest under Also", () => {
    const st = story(co);
    expect(st.steps.map((s) => s.k)).toEqual(["plan", "path1", "twin", "path0"]);
    expect(ok(co, "cohort")).toBe(false);
    expect(st.asks).toEqual(["Monthly orders."]);
    const more = also(co, st);
    // margin is covered by path0, growth by path1: neither standard question repeats it
    expect(more.standard).toEqual(["eat", "moved"]);
    expect(more.charts).toEqual([]);
    expect(family(co, "twin")).toBe("plant");
  });

  it("computes each headline from the numbers", () => {
    expect(headline(co, "plan")).toBe("FY26 revenue was ₹150.0 Cr, 50% of the ₹300 Cr the note planned");
    expect(headline(co, "path0")).toBe("Revenue ₹100.0 Cr to ₹130.0 Cr, EBITDA margin 10.0% to 18.5%: bigger and more profitable");
    expect(headline(co, "path1")).toBe("Q2 FY26 to Q4 FY26: Widgets sold 100 to 150 (+50%); Price per widget (₹) ₹500 to ₹470");
    expect(headline(co, "twin")).toBe("Units made 11 → 15; plant utilisation 55.0% → 75.0% (average of Q2 FY26–Q3 FY26 against Q4 FY26–Q1 FY27)");
    expect(tileAnswer(co, "twin")).toBe("Units made 11 → 15; plant utilisation 55.0% → 75.0%");
    // every cost fell as a share of revenue: no cost "rose most"
    expect(headline(co, "slope")).toBe("No cost rose as a share of revenue; people fell most (30.0% → 24.6%)");
  });

  it("a loss reads with a real minus sign, and a narrowed period recomputes the headline", () => {
    const loss = analyseCo("c2", "Loss Co", FILE, [flow("FY26-Q2", 100, 70, 40), flow("FY26-Q3", 100, 70, 35), flow("FY26-Q4", 100, 70, 28)], label, "EBITDA");
    expect(headline(loss, "path0")).toBe("Revenue ₹100.0 Cr to ₹100.0 Cr, EBITDA margin −10.0% to 2.0%: bigger and more profitable");
    const two = sliceCo(loss, 1, 2);
    expect(headline(two, "path0")).toBe("Revenue ₹100.0 Cr to ₹100.0 Cr, EBITDA margin −5.0% to 2.0%: bigger and more profitable");
  });

  it("build your own: grouped metrics, % of revenue only for money, a ratio of the first two", () => {
    const reg = registry(co);
    expect(reg.map((r) => r.group)).toEqual(["Revenue", "Costs", "Costs", "Margins", "Margins", "Volume", "Price"]);
    const rev = reg.find((r) => r.id === "rev");
    const units = reg.find((r) => r.label === "Widgets sold");
    if (!rev || !units) throw new Error("registry");
    expect(ownSeries(co, [rev, units], "share").mode).toBe("values");
    const ratio = ownSeries(co, [rev, units], "ratio");
    expect(ratio.series[0]?.v[0]).toBeCloseTo(1);
    expect(ownSeries(co, [rev], "index").series[0]?.v.map((x) => Math.round(x ?? 0))).toEqual([100, 110, 130]);
  });

  it("refuses a file of another shape", () => {
    expect(analyseFileZ.safeParse({ v: 2, model: "manufacturer", quarters: [] }).success).toBe(false);
    expect(analyseFileZ.safeParse({ v: 1, model: "manufacturer", quarters: [], kpis: [["x", "g", "furlongs", [1]]] }).success).toBe(false);
  });

  it("without a story of its own, picks the strongest chart per chapter of its business model, and the views it needs", () => {
    const villa = (period: string, stay: number, fnb: number): Flow => ({
      ...flow(period, stay + fnb, (stay + fnb) * 0.6, 10),
      split: { kind: "line", label: "Revenue by line", parts: [{ name: "Stays", value: stay }, { name: "Food", value: fnb }] },
    });
    const vf = [villa("FY26-Q1", 80, 20), villa("FY26-Q2", 90, 30), villa("FY26-Q3", 100, 40)];
    const V = analyseCo(
      "v1",
      "Villa Co",
      analyseFileZ.parse({
        v: 1,
        model: "villa_operator",
        quarters: ["Q1 FY26", "Q2 FY26", "Q3 FY26"],
        kpis: [
          ["Homes added", "Supply", "n", [20, 30, 25]],
          ["Homes lost", "Supply", "n", [5, 10, 15]],
          ["Closing homes", "Supply", "n", [115, 135, 150]],
          ["Occupancy", "Demand", "pct", [40, 45, 50]],
          ["Rate per night", "Price", "inr", [10000, 10500, 9000]],
          ["Fee-based assets", "Base", "cr", [100, 150, 200]],
          ["Fee revenue", "Rev", "cr", [10, 12, 14]],
        ],
        paths: [{ story: "Fuller, or dearer?", x: "Occupancy", y: "Rate per night" }],
        supply: { opening: [100, 115, 135], added: "Homes added", churned: "Homes lost", closing: "Closing homes", unit: "homes" },
        engines: [{ n: "Fees", mid: "fees", base: ["Fee-based assets"], revK: "Fee revenue", yld: true, how: "Made up." }],
        cohort: { rows: [["Jan-24", 100, [5, 1, 2]], ["Feb-24", 50, [4, 3, null]]], rev: [[5, 1, 2], [4, 3, null]], m12: [["Jan-24", 10]], split: [], src: "Made-up file" },
      }),
      vf,
      label,
      "EBITDA",
    );
    // revenue by line comes from the money flow's own split
    expect(V.revenue.map((r) => r[0])).toEqual(["Stays", "Food"]);
    const st = story(V);
    expect(st.steps[0]).toEqual({ k: "alluvial", role: "Supply" });
    expect(st.steps.map((x) => x.k)).toContain("path1");
    expect(st.steps.length).toBeLessThanOrEqual(5);
    expect(alluvialView(V)?.head).toBe("75 homes added and 30 lost since Q1 FY26; churn ran at 11% of the base in Q3 FY26 against 5% in Q1 FY26");
    // the reported counts don't chain: 100 + 75 − 30 = 145 against 150 closing
    expect(alluvialView(V)?.flag).toContain("That leaves 5 homes unexplained");
    expect(engineView(V)?.head).toBe("10% of revenue comes from fees; fees grew fastest, +100% since Q1 FY26");
    // two short cohorts: no full year and no month 3, so no peak months and no newer-against-older sentence
    expect(cohortView(V, "c")?.head).toBe("2 cohorts of customers, by the month they first bought");
    expect(cohortView(V, "c")?.says).toEqual(["Not enough history yet to say whether newer cohorts are better."]);
    expect(cohortView(V, "c")?.split).toEqual([]);
  });
});

// Made-up cohorts (no real figures): 13 monthly cohorts with a full year each, every one coming back most in Dec
describe("cohorts", () => {
  type Row = [string, number, (number | null)[]];
  const lab = (n: number) =>
    `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[n % 12]}-${24 + Math.floor(n / 12)}`;
  // cohort i joins in month i (Jan-24 = 0); month 3 is 2% for the older half and `newer` for the newer half
  const make = (n: number, newer: number, len = 13): Row[] =>
    [...Array(n)].map((_, i) => [
      lab(i),
      1000,
      [...Array(len)].map((_, k) => {
        if (k === 0) return 10;
        if (k === 3) return i < Math.floor(n / 2) ? 2 : newer;
        return (i + k) % 12 === 11 ? 9 : 1; // December
      }),
    ]);

  it("reads month labels and words calendar months", () => {
    expect(cohortMonth("Jan-24")).toBe(2024 * 12);
    expect(cohortMonth("Mar 2025")).toBe(2025 * 12 + 2);
    expect(cohortMonth("FY24")).toBeNull();
    expect(monthWords([11])).toBe("Dec");
    expect(monthWords([10, 11])).toBe("Nov and Dec");
    expect(monthWords([0, 10, 11])).toBe("Nov–Jan");
    expect(monthWords([2, 6, 10])).toBe("Mar, Jul and Nov");
    expect(
      pctile(
        [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
          100,
        ],
        0.95,
      ),
    ).toBe(19);
  });

  it("finds the peak months from the data", () => {
    const p = cohortPeaks(make(13, 2));
    expect(p?.words).toBe("Dec");
    expect(p?.got).toBe(13); // Sep-24's December is its month 3 (2%), still its highest month
    expect(p?.of).toBe(13);
  });

  it("finds no peak without six cohorts that have a full year", () => {
    expect(cohortPeaks(make(13, 2, 7))).toBeNull();
    expect(cohortPeaks(make(5, 2))).toBeNull();
  });

  // newer against older is like for like: each cohort against the one from the same month a year earlier
  it("pairs each cohort with the same month a year earlier", () => {
    // 24 cohorts: Jan-24..Dec-24 at 2% in month 3, Jan-25..Dec-25 at 5%: 12 pairs, all higher by 3 pts
    const up = cohortNewer(make(24, 5));
    expect(up.ok && up.line).toBe("Month 3, same month a year earlier: newer cohorts higher in 12 of 12 pairs, by +3.0 pts on average (weighted)");
    expect(up.say).toBe("Newer cohorts repeat 3.0 pts more in month 3 than the cohort from the same month a year earlier (weighted, 12 pairs).");
    // the chart's dotted reference: a year-earlier value only where the pair exists
    expect(up.prior.slice(0, 12).every((v) => v == null)).toBe(true);
    expect(up.prior.slice(12)).toEqual(Array(12).fill(2));
    const less = cohortNewer(make(24, 2).map((r, i) => (i >= 12 ? [r[0], r[1], r[2].map((v, k) => (k === 3 ? 0 : v))] : r)) as Row[]);
    expect(less.ok && less.line).toBe("Month 3, same month a year earlier: newer cohorts higher in 0 of 12 pairs, by −2.0 pts on average (weighted)");
    // exactly 2 pts is not past the line
    expect(less.say).toBe("Newer cohorts repeat about as much in month 3 as the cohort from the same month a year earlier: −2.0 pts on average (weighted, 12 pairs).");
    const flat = cohortNewer(make(24, 3.5));
    expect(flat.say).toBe("Newer cohorts repeat about as much in month 3 as the cohort from the same month a year earlier: +1.5 pts on average (weighted, 12 pairs).");
  });

  it("weights each pair by the newer cohort's size", () => {
    // 6 pairs: one big newer cohort (9,000) up 4 pts, five small ones (200 each) down 1 pt
    const rows = make(18, 2).map((r, i) => {
      if (i < 12) return r;
      const up = i === 12;
      return [r[0], up ? 9000 : 200, r[2].map((v, k) => (k === 3 ? (up ? 6 : 1) : v))];
    }) as Row[];
    const n = cohortNewer(rows);
    // (9000 × 4 + 5 × 200 × −1) / 10000 = 3.5; a simple average would be −0.2
    expect(n.ok && n.gap).toBe(3.5);
    expect(n.ok && n.higher).toBe(1);
    expect(n.say).toBe("Newer cohorts repeat 3.5 pts more in month 3 than the cohort from the same month a year earlier (weighted, 6 pairs).");
  });

  it("says there isn't enough history with fewer than six pairs", () => {
    // 17 cohorts: only Jan-25..May-25 have a year-earlier cohort: 5 pairs
    const n = cohortNewer(make(17, 9));
    expect(n.ok).toBe(false);
    expect(n.n).toBe(5);
    expect(n.say).toBe("Not enough history yet to say whether newer cohorts are better.");
    // many cohorts but none a year apart: no pairs at all
    expect(cohortNewer(make(12, 9)).say).toBe("Not enough history yet to say whether newer cohorts are better.");
  });
});
