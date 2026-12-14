// Made-up companies for result v2 (SPEC §15.24): shaped like a D2C brand with two mixes and rich metrics, a villa
// business with clusters and unit metrics, and a manufacturer with a standard P&L and a few balance-sheet figures.
// Every name and figure is made up.
import type { DashPlan } from "@/lib/domain/dashPlan";
import type { LinkItem } from "@/lib/domain/lineLinks";
import type { StatementLine } from "@/lib/domain/statements";

export interface ResultFixture {
  name: string;
  business: string;
  base: string;
  lines: StatementLine[];
  links: LinkItem[];
  plan: DashPlan | null;
}

let order = 0;
/** A line with figures for the given periods, in order. */
function mk(periods: readonly string[]) {
  return (id: string, label: string, v: (number | null)[], extra: Partial<StatementLine> = {}): StatementLine => ({
    id,
    section: "P&L",
    label,
    unit: "INR_CR",
    kind: "FLOW",
    std: null,
    entity: "",
    unitLabel: null,
    sortOrder: order++,
    values: Object.fromEntries(periods.flatMap((p, i) => (v[i] == null ? [] : [[p, v[i] as number]]))),
    ...extra,
  });
}
const sum = (group: string, parent: string, children: string[]): LinkItem[] => children.map((c) => ({ groupId: group, parentId: parent, childId: c, op: "SUM", sign: 1, source: "MANUAL", driverKind: null, verified: 4 }));
const m = (id: string, label: string, as: "VALUE" | "PCT" | "PER_UNIT", a: string, b: string | null = null) =>
  ({ id, label, as, line: as === "VALUE" ? a : null, num: as === "VALUE" ? null : a, den: as === "VALUE" ? null : b, why: "" }) as DashPlan["metrics"][number];
const plan = (pnl: [string, boolean][], metrics: DashPlan["metrics"], charts: DashPlan["charts"] = []): DashPlan => ({
  business: "",
  metrics,
  charts,
  segments: [],
  pnl: pnl.map(([line, pct]) => ({ line, parent: null, pct: pct ? `${line}-pct` : null })),
  stdRatios: [],
  ratios: [],
});

// ─── Made-up Threads: D2C innerwear, Q2 FY27 ───
const T = ["FY27-Q2", "FY27-Q1", "FY26-Q2"] as const;
const t = mk(T);
const threadsLines: StatementLine[] = [
  t("rev", "Net revenue", [82.4, 78.1, 72.6], { std: "REV_OPS" }),
  t("gp", "Gross profit", [40.1, 39.0, 34.2], { std: "GROSS_PROFIT" }),
  t("cm1", "CM1", [31.6, 30.9, 26.0]),
  t("perf", "Performance marketing", [21.3, 18.8, 19.9]),
  t("cm2", "CM2", [10.3, 12.1, 6.1]),
  t("brand", "Brand marketing", [2.6, 1.5, 1.4]),
  t("fixed", "Fixed and other costs", [11.2, 11.4, 10.9]),
  t("ebitda", "EBITDA", [-3.5, -0.8, -6.2], { std: "EBITDA" }),
  t("fin", "Finance cost", [0.6, 0.6, 0.5], { std: "FIN_COST" }),
  t("dep", "Depreciation", [0.5, 0.5, 0.4], { std: "DEP" }),
  t("pat", "PAT", [-4.2, -1.9, -6.8], { std: "PAT" }),
  t("web", "Website", [31.9, 29.0, 23.1]),
  t("mkt", "Marketplaces", [16.8, 16.9, 17.1]),
  t("qc", "Quick commerce", [14.3, 12.6, 10.0]),
  t("coco", "Partner brand", [9.0, 9.8, 10.9]),
  t("retail", "Retail", [8.2, 8.0, 9.9]),
  t("rewards", "Rewards app", [1.1, 1.0, 0.9]),
  t("mt", "MT", [0.6, 0.5, 0.4]),
  t("ebo", "EBO", [0.3, 0.2, 0.2]),
  t("kids", "Kids", [0.2, 0.1, 0.1]),
  t("trunk", "Trunk", [49.0, 47.2, 47.5]),
  t("vest", "Vest", [7.8, 6.1, 3.9]),
  t("brief", "Brief", [6.4, 7.0, 8.4]),
  t("tee", "T-shirt", [5.5, 5.0, 4.4]),
  t("boxer", "Boxer", [3.6, 3.1, 2.6]),
  t("prodoth", "Other products", [10.0, 9.6, 5.8]),
  t("units", "Units sold", [3_610_000, 3_480_000, 3_470_000], { unit: "NUM", section: "Operations" }),
  t("returns", "Returns", [9.6, 9.1, 7.1]),
  t("cash", "Cash and bank", [55.2, 61.0, 48.0], { std: "CASH", kind: "STOCK", section: "Balance sheet" }),
  t("debt", "Bank debt", [30.0, 30.0, 25.0], { std: "DEBT", kind: "STOCK", section: "Balance sheet" }),
  t("inv", "Inventory", [43.1, 41.0, 38.2], { std: "INVENTORY", kind: "STOCK", section: "Balance sheet" }),
  t("cogs", "Cost of goods", [42.3, 39.1, 38.4], { std: "COGS" }),
  t("recv", "Receivables", [32.5, 30.1, 27.9], { std: "RECEIVABLES", kind: "STOCK", section: "Balance sheet" }),
];
export const threads: ResultFixture = {
  name: "Made-up Threads",
  business: "Men's innerwear",
  base: "FY27-Q2",
  lines: threadsLines,
  links: [...sum("g-channel", "rev", ["web", "mkt", "qc", "coco", "retail", "rewards", "mt", "ebo", "kids"]), ...sum("g-product", "rev", ["trunk", "vest", "brief", "tee", "boxer", "prodoth"])],
  plan: plan(
    [
      ["gp", true],
      ["cm1", true],
      ["perf", false],
      ["cm2", true],
      ["brand", false],
      ["fixed", false],
      ["ebitda", true],
    ],
    [m("m-units", "Units sold", "VALUE", "units"), m("m-real", "Average realisation", "PER_UNIT", "rev", "units"), m("m-ret", "Returns / revenue", "PCT", "returns", "rev"), m("m-web", "Website share of revenue", "PCT", "web", "rev"), m("m-qc", "Quick commerce share", "PCT", "qc", "rev"), m("m-recv", "Receivables", "VALUE", "recv")],
    [
      { type: "MIX", title: "Revenue by channel", metric: null, total: "rev", parts: ["web", "mkt", "qc", "coco", "retail", "rewards", "mt", "ebo", "kids"], why: "" },
      { type: "MIX", title: "Revenue by product", metric: null, total: "rev", parts: ["trunk", "vest", "brief", "tee", "boxer", "prodoth"], why: "" },
    ],
  ),
};

// ─── Made-up Villas: leisure stays, Q1 FY27 ───
const V = ["FY27-Q1", "FY26-Q4", "FY26-Q1"] as const;
const v = mk(V);
export const villas: ResultFixture = {
  name: "Made-up Villas",
  business: "Leisure hospitality",
  base: "FY27-Q1",
  lines: [
    v("rev", "Revenue", [77.5, 50.2, 58.1], { std: "REV_OPS" }),
    v("stay", "Stay revenue", [68.4, 43.8, 51.0]),
    v("fnb", "F&B and experiences", [9.1, 6.4, 7.1]),
    v("gp", "Gross profit (after owner share)", [27.0, 15.1, 18.4], { std: "GROSS_PROFIT" }),
    v("direct", "Direct costs (OTA, discounts, marketing)", [6.6, 4.0, 4.2]),
    v("prop", "Property contribution", [20.4, 11.1, 14.2]),
    v("cluster", "Cluster costs", [5.3, 5.7, 5.0]),
    v("clc", "Cluster contribution", [15.1, 5.4, 9.2]),
    v("central", "Central costs", [7.9, 7.5, 6.9]),
    v("ebitda", "EBITDA", [7.2, -2.1, 2.3], { std: "EBITDA" }),
    v("c1", "North hills", [17.6, 11.0, 13.2]),
    v("c2", "Lake district", [8.5, 6.1, 9.6]),
    v("c3", "River valley", [8.3, 5.0, 4.8]),
    v("c4", "Coast", [7.4, 4.9, 3.5]),
    v("c5", "Old fort", [7.2, 4.6, 5.3]),
    v("c6", "Tea gardens", [6.0, 4.1, 4.6]),
    v("c7", "Desert camp", [5.9, 3.8, 4.4]),
    v("c8", "Islands", [5.6, 3.9, 4.0]),
    v("c9", "Pine woods", [5.4, 3.6, 4.0]),
    v("c10", "Others", [5.6, 3.2, 4.7]),
    v("villas", "Villas live", [1240, 1210, 1105], { unit: "NUM", kind: "STOCK", section: "Operations" }),
    v("nights", "Nights sold", [28_400, 19_100, 21_300], { unit: "NUM", section: "Operations" }),
    v("avail", "Villa-nights available", [90_200, 88_000, 80_100], { unit: "NUM", section: "Operations" }),
    v("ota", "OTA commission", [4.4, 2.6, 2.6]),
  ],
  links: [...sum("g-stream", "rev", ["stay", "fnb"]), ...sum("g-cluster", "rev", ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"])],
  plan: plan(
    [
      ["gp", true],
      ["direct", false],
      ["prop", true],
      ["cluster", false],
      ["clc", true],
      ["central", false],
      ["ebitda", true],
    ],
    [
      m("m-villas", "Villas live", "VALUE", "villas"),
      m("m-nights", "Nights sold", "VALUE", "nights"),
      m("m-occ", "Occupancy", "PCT", "nights", "avail"),
      m("m-avail", "Villa-nights available", "VALUE", "avail"),
      m("m-rate", "Average rate per night", "PER_UNIT", "stay", "nights"),
      m("m-ota", "OTA commission / stay revenue", "PCT", "ota", "stay"),
    ],
    [
      { type: "MIX", title: "Revenue by cluster", metric: null, total: "rev", parts: ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"], why: "" },
      { type: "MIX", title: "Revenue by stream", metric: null, total: "rev", parts: ["stay", "fnb"], why: "" },
    ],
  ),
};

// ─── Made-up Fasteners: auto components, Q1 FY27, the standard P&L ───
const F = ["FY27-Q1", "FY26-Q4", "FY26-Q1"] as const;
const f = mk(F);
export const fasteners: ResultFixture = {
  name: "Made-up Fasteners",
  business: "Auto components",
  base: "FY27-Q1",
  lines: [
    f("rev", "Net revenue", [134.2, 137.9, 112.5], { std: "REV_OPS" }),
    f("mat", "Cost of materials", [63.1, 60.2, 60.0], { std: "COGS" }),
    f("gp", "Gross profit", [71.1, 77.7, 52.5], { std: "GROSS_PROFIT" }),
    f("emp", "Employee cost", [17.2, null, 12.6], { std: "EMPLOYEE" }),
    f("oth", "Other expenses", [32.8, 56.0, 24.1], { std: "OTHER_EXP" }),
    f("ebitda", "EBITDA", [21.1, 21.7, 15.8], { std: "EBITDA" }),
    f("oi", "Other income", [1.8, 3.9, 0.3], { std: "OTHER_INC" }),
    f("fin", "Interest", [2.3, 3.0, 2.4], { std: "FIN_COST" }),
    f("dep", "Depreciation", [4.0, 3.6, 3.7], { std: "DEP" }),
    f("pbt", "PBT", [16.6, 19.0, 10.0], { std: "PBT" }),
    f("tax", "Tax", [4.2, 4.6, 2.5], { std: "TAX" }),
    f("pat", "PAT", [12.4, 14.4, 7.5], { std: "PAT" }),
    f("debt", "Borrowings", [66.0, 70.2, 58.0], { std: "DEBT", kind: "STOCK", section: "Balance sheet" }),
    f("cash", "Cash and surplus funds", [49.5, 52.0, 40.1], { std: "CASH", kind: "STOCK", section: "Balance sheet" }),
  ],
  links: [],
  plan: null,
};
