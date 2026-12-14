// Result v2 (SPEC §15.24): changes, mixes, the default format, the v1 upgrade, the sheet and how many images.
// Made-up figures and names only.
import { describe, expect, it } from "vitest";
import type { DashPlan } from "@/lib/domain/dashPlan";
import type { LinkItem } from "@/lib/domain/lineLinks";
import type { StatementLine } from "@/lib/domain/statements";
import { changeText, shortChange } from "@/lib/domain/resultChange";
import { mixFor } from "@/lib/domain/resultMix";
import { parseFormat, recommendedFormat, resultFormatV2Z, upgradeV1, type ResultFormatV2 } from "@/lib/domain/resultFormat";
import { defaultFormat, isHalfYearly } from "@/lib/domain/defaultResultFormat";
import { buildSheet, countText, imageNames, marginLabel, monthSpan } from "@/lib/domain/resultSheet";
import { autoHeadline } from "@/lib/domain/resultHeadline";

let order = 0;
const Q = ["FY27-Q2", "FY27-Q1", "FY26-Q2"] as const;
/** A line with quarter figures for Q2 FY27, Q1 FY27 and Q2 FY26 (null = none). */
const line = (id: string, label: string, v: (number | null)[], extra: Partial<StatementLine> = {}): StatementLine => ({
  id,
  section: "P&L",
  label,
  unit: "INR_CR",
  kind: "FLOW",
  std: null,
  entity: "",
  unitLabel: null,
  sortOrder: order++,
  values: Object.fromEntries(Q.flatMap((p, i) => (v[i] == null ? [] : [[p, v[i] as number]]))),
  ...extra,
});

// Made-up Threads, a D2C brand.
const lines: StatementLine[] = [
  line("rev", "Net revenue", [80, 75, 70], { std: "REV_OPS" }),
  line("gp", "Gross profit", [40, 38, 33], { std: "GROSS_PROFIT" }),
  line("cm1", "CM1", [30, 29, 25]),
  line("perf", "Performance marketing", [20, 18, 19]),
  line("cm2", "CM2", [10, 11, 6]),
  line("ebitda", "EBITDA", [-3, -1, -5], { std: "EBITDA" }),
  line("fin", "Finance cost", [0.5, 0.4, 0.3], { std: "FIN_COST" }),
  line("dep", "Depreciation", [0.4, 0.4, 0.3], { std: "DEP" }),
  line("pat", "PAT", [-3.5, -2, -5.5], { std: "PAT" }),
  line("cash", "Cash and bank", [50, 45, 40], { std: "CASH", kind: "STOCK", section: "Balance sheet" }),
  line("web", "Website", [30, 27, 22]),
  line("mkt", "Marketplaces", [20, 20, 20]),
  line("qc", "Quick commerce", [15, 13, 10]),
  line("ret", "Retail", [8, 8, 10]),
  line("oth", "Wholesale", [3, 3, 3]),
  line("rewards", "Rewards app", [2, 2, 2]),
  line("mt", "MT", [1.5, 1.5, 2]),
  line("kids", "Kids", [0.5, 0.5, 1]),
  line("units", "Units sold", [3_400_000, 3_300_000, 3_000_000], { unit: "NUM", section: "Operations" }),
  line("orders", "Orders", [900_000, 850_000, 800_000], { unit: "NUM", section: "Operations" }),
  line("cust", "Customers", [500_000, 480_000, 400_000], { unit: "NUM", section: "Operations" }),
  line("returns", "Returns", [8, 7, 6]),
];
const parts = ["web", "mkt", "qc", "ret", "oth", "rewards", "mt", "kids"];
const links: LinkItem[] = parts.map((c) => ({ groupId: "g-channel", parentId: "rev", childId: c, op: "SUM", sign: 1, source: "MANUAL", driverKind: null, verified: 3 }));
const metric = (id: string, label: string, as: "VALUE" | "PCT" | "PER_UNIT", a: string, b: string | null = null) =>
  ({ id, label, as, line: as === "VALUE" ? a : null, num: as === "VALUE" ? null : a, den: as === "VALUE" ? null : b, why: "" }) as DashPlan["metrics"][number];
const plan: DashPlan = {
  business: "",
  metrics: [
    metric("m-units", "Units sold", "VALUE", "units"),
    metric("m-orders", "Orders", "VALUE", "orders"),
    metric("m-cust", "Customers", "VALUE", "cust"),
    metric("m-asp", "Average realisation", "PER_UNIT", "rev", "units"),
    metric("m-web", "Website share", "PCT", "web", "rev"),
    metric("m-ret", "Returns / revenue", "PCT", "returns", "rev"),
    metric("m-rev", "Revenue", "VALUE", "rev"),
  ],
  charts: [],
  segments: [],
  pnl: [
    { line: "gp", parent: null, pct: "x" },
    { line: "cm1", parent: null, pct: "x" },
    { line: "perf", parent: null, pct: null },
    { line: "cm2", parent: null, pct: "x" },
    { line: "ebitda", parent: null, pct: "x" },
  ],
  stdRatios: [],
  ratios: [],
};
const base = "FY27-Q2";
const def = () => defaultFormat({ company: "Made-up Threads", lines, links, plan, pnlSpec: null, base }).format;
const sheetOf = (format: ResultFormatV2, issueKeys = new Set<string>()) => buildSheet({ format, company: "Made-up Threads", business: "Innerwear", lines, links, base, issueKeys });

describe("changeText (SPEC §15.24)", () => {
  it("money: % when both periods are positive, one decimal", () => {
    expect(changeText("money", 80, 76, "abs").text).toBe("+5.3%");
    expect(changeText("money", 80, 70, "abs")).toEqual({ text: "+14.3%", tone: "good" });
  });
  it("a loss in either period: signed ₹ Cr, never NM unless asked", () => {
    expect(changeText("money", -3.1, -1, "abs")).toEqual({ text: "−2.10 Cr", tone: "bad" });
    expect(changeText("money", -3.1, -5.6, "abs")).toEqual({ text: "+2.50 Cr", tone: "good" });
    expect(changeText("money", 0.75, 0, "abs").text).toBe("+0.75 Cr");
    expect(changeText("money", -3.1, -5.6, "nm").text).toBe("NM");
    expect(changeText("money", -2, -4, "calc").text).toBe("+50.0%");
  });
  it("margins move in basis points, with thousands separators; never a % of a ratio", () => {
    expect(changeText("pct", 12.71, 15.42, "abs").text).toBe("−271 bps");
    expect(changeText("pct", 12.5, 9.5, "abs")).toEqual({ text: "+300 bps", tone: "good" });
    expect(changeText("pct", -28, 5, "abs").text).toBe("−3,300 bps");
    expect(changeText("pct", 5, 5, "abs")).toEqual({ text: "0 bps", tone: "neutral" });
  });
  it("tone says good or bad for the business: a cost going up is bad", () => {
    expect(changeText("money", 20, 18, "abs", "down")).toEqual({ text: "+11.1%", tone: "bad" });
    expect(changeText("money", 10.4, 10.8, "abs", "down").tone).toBe("good");
    expect(changeText("money", 50, 40, "abs", "none").tone).toBe("neutral");
  });
  it("a change of 500% or more shows in ₹ Cr in the table; mix legends keep the %", () => {
    expect(changeText("money", 180, 25, "abs").text).toBe("+155.00 Cr");
    expect(changeText("money", 180, 25, "abs", "up", { cap: false, pctDecimals: 0 }).text).toBe("+620%");
    expect(changeText("money", 0.6, 0.1, "abs").text).toBe("+0.50 Cr");
    expect(changeText("money", 0.58, 0.1, "abs").text).toBe("+480.0%");
  });
  it("no figure on either side: n.a.", () => {
    expect(changeText("money", 5, null, "abs")).toEqual({ text: "n.a.", tone: "neutral" });
  });
  it("tile changes: one decimal under 10%, whole above, pts for percentages", () => {
    expect(shortChange("count", 3.4, 3.29).text).toBe("+3.3%");
    expect(shortChange("money", 29, 21).text).toBe("+38%");
    expect(shortChange("pct", 61, 55).text).toBe("+6.0 pts");
  });
});

describe("mixFor", () => {
  const ins = parts.map((id) => {
    const l = lines.find((x) => x.id === id) as StatementLine;
    return { id, label: l.label, cur: l.values["FY27-Q2"] ?? null, base: l.values["FY26-Q2"] ?? null };
  });
  it("top 5 plus Others, named when 2–4 small parts; parts under 1% go to Others", () => {
    const m = mixFor(ins, { cur: 80, base: 70 }, "Q2 FY27", "Q2 FY26");
    expect(m.ties).toBe(true);
    expect(m.parts.map((p) => p.label)).toEqual(["Website", "Marketplaces", "Quick commerce", "Retail", "Wholesale", "Rewards app, MT, Kids"]);
    expect(Math.round(m.parts[0]?.share ?? 0)).toBe(38);
    expect(m.parts[0]?.change.text).toBe("+36%");
    expect(m.shift).toMatch(/^Website share up 6\.1\u00a0pts to 38%/);
  });
  it("a mix whose parts don't tie to the total within 2% is not offered, with the reason", () => {
    const m = mixFor(ins, { cur: 90, base: 70 }, "Q2 FY27", "Q2 FY26");
    expect(m.ties).toBe(false);
    // The reason names the period and what is wrong (2026-12-14): parts missing, total missing, or off by how much.
    expect(m.why).toBe("the parts are 11% under the total in Q2 FY27");
    expect(mixFor(ins, { cur: 80, base: 60 }, "Q2 FY27", "Q2 FY26").why).toBe("the parts are 17% over the total in Q2 FY26");
    expect(mixFor(ins, { cur: null, base: 70 }, "Q2 FY27", "Q2 FY26").why).toBe("no total for Q2 FY27");
    expect(mixFor(ins.map((p) => ({ ...p, cur: null })), { cur: 80, base: 70 }, "Q2 FY27", "Q2 FY26").why).toBe("no figures for the parts in Q2 FY27");
  });
});

describe("format v2 and the v1 upgrade", () => {
  it("a saved v1 format loads as v2: rows and labels kept, change columns as the compare, no mix or metrics", () => {
    const v1 = recommendedFormat("Made-up Threads", lines, base);
    const v1withNote = { ...v1, footnote: "Our own note." };
    const v2 = upgradeV1(v1withNote);
    expect(v2.version).toBe(2);
    expect(v2.compare).toEqual(["previousQuarter", "sameQuarterLastYear"]);
    expect(v2.rows.map((r) => r.label)).toEqual(v1.tables[0]?.rows.map((r) => r.label));
    expect(v2.footnote).toBe("Our own note.");
    expect(v2.lossChange).toBe("nm");
    expect(v2.mix).toEqual([]);
    expect(v2.metrics).toEqual([]);
    expect(parseFormat(v1withNote)?.version).toBe(2);
    expect(parseFormat({ version: 3 })).toBeNull();
    // An upgraded format makes one image.
    expect(sheetOf(v2).layout.images).toBe(1);
  });
});

describe("defaultFormat", () => {
  it("the plan's P&L in order, revenue on top, key rows and margins; interest and depreciation present but off", () => {
    const f = def();
    expect(f.rows.filter((r) => !r.hidden).map((r) => r.label)).toEqual(["Net revenue", "Gross profit", "CM1", "Performance marketing", "CM2", "EBITDA", "PAT"]);
    expect(f.rows.filter((r) => r.hidden).map((r) => r.label)).toEqual(["Finance cost", "Depreciation"]);
    const by = (l: string) => f.rows.find((r) => r.label === l);
    expect(by("Gross profit")?.showMargin).toBe(true);
    expect(by("Performance marketing")?.showMargin).toBe(true);
    expect(by("Net revenue")?.style).toBe("key");
    expect(by("Performance marketing")?.style).toBe("normal");
    expect(f.compare).toEqual(["previousQuarter", "sameQuarterLastYear"]);
    expect(f.images).toBe("auto");
    expect(f.lossChange).toBe("abs");
  });
  it("Image 2: the business map's breakup as the mix; the plan's metrics (never a P&L line on Image 1) plus cash", () => {
    const f = def();
    expect(f.mix).toEqual([{ id: "mix-1", title: "Revenue mix", total: "rev", group: "g-channel", parts }]);
    expect(f.metrics.map((m) => m.id)).toEqual(["m-units", "m-orders", "m-cust", "m-asp", "m-web", "m-ret", "cash"]);
    expect(f.metrics.find((m) => m.id === "cash")?.group).toBe("Balance sheet");
  });
  it("a half-yearly company compares halves", () => {
    const halfLines = lines.map((l) => (l.id === "rev" ? { ...l, values: { "FY27-H1": 150, "FY26-H2": 140, "FY26-H1": 120 } } : l));
    expect(isHalfYearly(halfLines.find((l) => l.id === "rev"), base)).toBe(true);
    const f = defaultFormat({ company: "Made-up Pumps", lines: halfLines, links, plan: null, pnlSpec: null, base }).format;
    expect(f.grain).toBe("half");
    expect(f.compare).toEqual(["previousHalf", "sameHalfLastYear"]);
    const s = buildSheet({ format: f, company: "Made-up Pumps", business: null, lines: halfLines, links, base });
    expect(s.current).toBe("H1 FY27");
    expect(s.columns).toEqual([
      { figure: "H2 FY26", change: "HoH" },
      { figure: "H1 FY26", change: "YoY" },
    ]);
    expect(s.kindLabel).toBe("Half-year result");
    expect(s.rows[0]?.compares[1]?.change.text).toBe("+25.0%");
  });
});

describe("buildSheet", () => {
  it("the table: figures, margins under their rows, loss quarters in ₹ Cr, costs coloured as costs", () => {
    const s = sheetOf(def());
    const row = (l: string) => s.rows.find((r) => r.label === l);
    expect(s.columns).toEqual([
      { figure: "Q1 FY27", change: "QoQ" },
      { figure: "Q2 FY26", change: "YoY" },
    ]);
    expect(row("Net revenue")?.cur.text).toBe("80.00");
    expect(row("CM2 margin")?.cur.text).toBe("12.5%");
    expect(row("CM2 margin")?.compares.map((c) => c.change.text)).toEqual(["−217 bps", "+393 bps"]);
    expect(row("EBITDA")?.compares.map((c) => c.change.text)).toEqual(["−2.00 Cr", "+2.00 Cr"]);
    expect(row("Performance marketing")?.compares[0]?.change.tone).toBe("bad");
    expect(row("Performance marketing as % of revenue")?.look).toBe("sub");
    expect(s.periodLine).toBe("Innerwear · Q2 FY27 · Jul–Sep 2026 · ₹ Cr");
  });
  it("the automatic headline: revenue vs last year, the mix's movers, EBITDA's direction", () => {
    const s = sheetOf(def());
    expect(s.headline).toBe("Revenue up 14% on last year to ₹80.0\u00a0Cr, led by website and quick commerce. EBITDA loss narrowed to ₹3.0\u00a0Cr from ₹5.0\u00a0Cr, but widened from Q1.");
    expect(sheetOf({ ...def(), headline: "Our own words." }).headline).toBe("Our own words.");
  });
  it("auto makes 2 images with a pressed mix that draws, or with no mix 6 metrics with figures, else 1 with the Key metrics strip", () => {
    const rich = sheetOf(def());
    expect(rich.layout).toEqual({ images: 2, image2: true, keyStrip: false });
    expect(rich.mixes[0]?.ties).toBe(true);
    expect(rich.groups.map((g) => g.name)).toEqual(["Business metrics", "Balance sheet"]);
    const tile = (id: string) => rich.groups.flatMap((g) => g.tiles).find((t) => t.id === id);
    expect(tile("m-units")?.value).toBe("34.0 lakh");
    expect(tile("m-units")?.sub).toBe("+13% YoY");
    expect(tile("cash")?.sub).toBe("Sep 2026");
    // A pressed mix that draws is enough for Image 2 (2026-12-14), however few tiles.
    expect(sheetOf({ ...def(), metrics: def().metrics.slice(0, 3), keyMetrics: [] }).layout).toEqual({ images: 2, image2: true, keyStrip: false });
    // No mix: 6 tiles with figures earn Image 2; fewer go on the Key metrics strip.
    expect(def().metrics.length).toBeGreaterThanOrEqual(6);
    expect(sheetOf({ ...def(), mix: [] }).layout).toEqual({ images: 2, image2: true, keyStrip: false });
    const thin = sheetOf({ ...def(), mix: [], metrics: def().metrics.slice(0, 3), keyMetrics: [] });
    expect(thin.layout).toEqual({ images: 1, image2: false, keyStrip: true });
    expect(thin.keyMetrics.map((t) => t.id)).toEqual(["m-units", "m-orders", "m-cust"]);
    const off = sheetOf({ ...def(), mix: [], metrics: [], keyMetrics: [] });
    expect(off.layout.images).toBe(1);
    expect(sheetOf({ ...def(), images: "two", mix: [], metrics: [] }).layout.images).toBe(2);
    expect(sheetOf({ ...def(), images: "one" }).layout).toEqual({ images: 1, image2: true, keyStrip: false });
  });
  it("a row opened shows its parts indented (max 8, the rest as Others); edited labels win", () => {
    const f = def();
    const rev = f.rows.find((r) => r.label === "Net revenue");
    if (!rev) throw new Error("no revenue row");
    const s = sheetOf({ ...f, rows: f.rows.map((r) => (r.id === rev.id ? { ...r, open: "g-channel" } : r)), labels: { [`row:${rev.id}`]: "Revenue", footnote: "Our footnote." } });
    const i = s.rows.findIndex((r) => r.label === "Revenue");
    expect(s.rows.slice(i + 1, i + 9).every((r) => r.look === "part")).toBe(true);
    expect(s.rows[i + 1]?.label).toBe("Website");
    expect(s.footnote).toBe("Our footnote.");
  });
  it("data flags name the lines, never figures; a row with no figure is kept and listed", () => {
    const f = { ...def(), rows: [...def().rows, { id: "x", kind: "line" as const, lineId: "nofig", label: "Retail MBO", style: "normal" as const, showMargin: false, open: null, hidden: false }] };
    const withLine = [...lines, line("nofig", "Retail MBO", [null, 2, 2])];
    const s = buildSheet({ format: f, company: "Made-up Threads", business: null, lines: withLine, links, base, issueKeys: new Set(["perf|FY27-Q2", "rev|FY26-Q2"]) });
    expect(s.flags).toEqual({ count: 2, lines: ["Net revenue", "Performance marketing"] });
    expect(s.notes.at(-1)).toBe("2 data flags: Net revenue, Performance marketing.");
    expect(s.missing).toEqual(["Retail MBO: not in the files for Q2 FY27"]);
    expect(s.rows.find((r) => r.label === "Retail MBO")?.cur.text).toBe("–");
  });
});

describe("small helpers", () => {
  it("file names, margin labels, counts, month spans", () => {
    expect(imageNames("Made-up Threads", "Q2 FY27", 2)).toEqual(["Made-up Threads result Q2 FY27 (1 of 2).png", "Made-up Threads result Q2 FY27 (2 of 2).png"]);
    expect(imageNames("Made-up Threads", "Q2 FY27", 1, true)).toEqual(["Made-up Threads result Q2 FY27 (revised).png"]);
    expect(marginLabel("Contribution Margin 2 (CM2)")).toBe("CM2 margin");
    expect(marginLabel("Gross profit")).toBe("Gross margin");
    expect(countText(2_345_600)).toBe("23.5 lakh");
    expect(countText(12_345)).toBe("12,345");
    expect(monthSpan("FY27-Q2")).toBe("Jul–Sep 2026");
    expect(monthSpan("FY27-Q4")).toBe("Jan–Mar 2027");
  });
  it("headline templates for the other EBITDA cases", () => {
    const c = (rev: number, ebitda: number) => ({ on: "on last quarter", from: "from Q4", revenue: rev, ebitda, movers: [] });
    expect(autoHeadline({ revenue: 18, ebitda: -4, compares: [c(30, 1.5)] })).toBe("Revenue down 40% on last quarter to ₹18.0\u00a0Cr. EBITDA turned to a loss of ₹4.0\u00a0Cr from ₹1.5\u00a0Cr.");
    // No figure for last year: the sentence leads with last quarter instead of coming out empty.
    const noYear = { on: "on last year", from: "from last year", revenue: null, ebitda: null, movers: [] };
    expect(autoHeadline({ revenue: 250, ebitda: -10, compares: [noYear, { ...c(200, -12), on: "on last quarter", from: "from Q1" }] })).toMatch(/^Revenue up 25% on last quarter to ₹250\.0\u00a0Cr\./);
    expect(autoHeadline({ revenue: 75, ebitda: 6, compares: [c(50, -2.5)] })).toBe("Revenue up 50% on last quarter to ₹75.0\u00a0Cr. EBITDA turned positive at ₹6.0\u00a0Cr from a loss of ₹2.5\u00a0Cr.");
    expect(autoHeadline({ revenue: 110, ebitda: 8.8, compares: [c(100, 11)] })).toBe("Revenue up 10% on last quarter to ₹110.0\u00a0Cr. EBITDA down 20% to ₹8.8\u00a0Cr (8.0% margin).");
  });
  it("a v2 format parses with defaults filled", () => {
    const f = resultFormatV2Z.parse({ version: 2, title: "X", compare: ["previousQuarter"], rows: [] });
    expect(f).toMatchObject({ grain: "quarter", compareShows: "figureAndChange", images: "auto", lossChange: "abs", labels: {}, headline: null });
  });
});
