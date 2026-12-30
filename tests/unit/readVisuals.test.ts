import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRead, readV4Z, shownRead, storedAnyZ, type ReadContext } from "@/lib/domain/read";
import { axisRange, fmtNum, linesCross, logRange, logTicks, needsLog, overlap, placeLabels, squarify, staggerLabels, textWidth, ticks, waterfallBars, withUnit, wrapText } from "@/lib/domain/readVisuals";
import { readFlow } from "@/lib/domain/readMoneyFlow";
import { flowGraph } from "@/lib/domain/moneyFlow";
import { madeUpReadV3, madeUpReadV4, madeUpVisuals } from "../e2e/madeUpRead";

// A schema 4 read's optional visuals (2026-12-16). Made-up company and figures only.
const base = madeUpReadV4("Saucewell Foods");
const ctx: ReadContext = { principleCodes: base.thesis.map((t) => t.code), themeCodes: base.theme.code ? [base.theme.code] : [] };
const load = (visuals: unknown) => {
  const p = parseRead({ ...madeUpReadV4("Saucewell Foods"), visuals }, ctx);
  return p.ok ? [] : p.reasons.map((r) => `${r.code} ${r.at}`);
};
/** One made-up visual by kind, with some fields changed. */
const one = (kind: string, change: Record<string, unknown> = {}) => [{ ...madeUpVisuals().find((v) => v.kind === kind), ...change }];

describe("visuals on a schema 4 read", () => {
  it("loads one of each kind, none, and an empty list; a read without visuals is unchanged", () => {
    expect(load(madeUpVisuals())).toEqual([]);
    expect(load([])).toEqual([]);
    const p = parseRead(madeUpReadV4("Saucewell Foods"), ctx);
    expect(p.ok && "visuals" in p.read).toBe(false);
  });
  it("is stored and shown as loaded, and only schema 4 takes it", () => {
    const shown = shownRead(storedAnyZ.parse({ ...readV4Z.parse({ ...base, visuals: madeUpVisuals() }), sweetCheck: null }));
    expect(shown.schema === 4 && shown.visuals).toEqual(madeUpVisuals());
    expect(parseRead({ ...madeUpReadV3("Saucewell Foods"), visuals: [] }, ctx).ok).toBe(false);
  });
  it("takes at most sixteen, on a known part, of a known kind, with a title and a source", () => {
    expect(load(Array.from({ length: 16 }, () => one("FLOW")[0]))).toEqual([]);
    expect(load(Array.from({ length: 17 }, () => one("FLOW")[0]))).toEqual(["SHAPE visuals"]);
    expect(load(one("FLOW", { part: "RISKS" }))).toEqual(["SHAPE visuals.0.part"]);
    expect(load(one("FLOW", { kind: "PIE" }))).toEqual(["SHAPE visuals.0.kind"]);
    for (const k of ["title", "source"]) expect(load(one("BARS", { [k]: undefined }))).toEqual([`SHAPE visuals.0.${k}`]);
    expect(load(one("BARS", { title: "x".repeat(121) }))).toEqual(["SHAPE visuals.0.title"]);
    expect(load(one("BARS", { source: "x".repeat(201) }))).toEqual(["SHAPE visuals.0.source"]);
    expect(load(one("BARS", { colour: "red" }))).toEqual(["SHAPE visuals.0"]);
  });
  it("checks the title as judgement text, and dashes everywhere", () => {
    expect(load(one("BARS", { title: "Why we should invest" }))).toEqual(["BANNED_WORD visuals.0.title"]);
    expect(load(one("BARS", { title: "A T06 company" }))).toEqual(["CODE_IN_TEXT visuals.0.title"]);
    expect(load(one("FLOW", { note: "Steel — bought in" }))).toEqual(["EM_DASH visuals.0.note"]);
  });
  it("flow: 1 or 2 rows of 2 to 6 boxes, short labels, up to 3 lines", () => {
    const box = { label: "Box" };
    expect(load(one("FLOW", { rows: [[box, box]], note: undefined }))).toEqual([]);
    expect(load(one("FLOW", { rows: [[box]] }))).toEqual(["SHAPE visuals.0.rows.0"]);
    expect(load(one("FLOW", { rows: [Array(7).fill(box)] }))).toEqual(["SHAPE visuals.0.rows.0"]);
    expect(load(one("FLOW", { rows: [[box, box], [box, box], [box, box]] }))).toEqual(["SHAPE visuals.0.rows"]);
    expect(load(one("FLOW", { rows: [[box, { label: "x".repeat(31) }]] }))).toEqual(["SHAPE visuals.0.rows.0.1.label"]);
    expect(load(one("FLOW", { rows: [[box, { label: "Box", sub: ["a", "b", "c", "d"] }]] }))).toEqual(["SHAPE visuals.0.rows.0.1.sub"]);
    expect(load(one("FLOW", { note: "x".repeat(161) }))).toEqual(["SHAPE visuals.0.note"]);
  });
  it("bars: a value for every category, at most 3 series and 10 categories, no negative in a stack", () => {
    for (const k of ["BARS", "STACKED_BARS"]) {
      expect(load(one(k, { categories: ["FY25", "FY26"], series: [{ name: "A", values: [1] }] }))).toEqual(["VISUAL_VALUES visuals.0.series.0.values"]);
      expect(load(one(k, { categories: ["FY25"], series: Array(4).fill({ name: "A", values: [1] }) }))).toEqual(["SHAPE visuals.0.series"]);
      expect(load(one(k, { categories: Array(11).fill("FY"), series: [{ name: "A", values: [1] }] }))).toEqual(["SHAPE visuals.0.categories"]);
      expect(load(one(k, { unit: undefined }))).toEqual(["SHAPE visuals.0.unit"]);
      expect(load(one(k, { categories: ["FY25"], series: [{ name: "A", values: ["12"] }] }))).toEqual(["SHAPE visuals.0.series.0.values.0"]);
    }
    expect(load(one("STACKED_BARS", { categories: ["FY25"], series: [{ name: "A", values: [-1] }] }))).toEqual(["VISUAL_VALUES visuals.0.series.0.values"]);
  });
  it("scatter: 3 to 15 points, both axes named", () => {
    const pt = { label: "A", x: 1, y: 2 };
    expect(load(one("SCATTER", { points: [pt, pt] }))).toEqual(["SHAPE visuals.0.points"]);
    expect(load(one("SCATTER", { points: Array(16).fill(pt) }))).toEqual(["SHAPE visuals.0.points"]);
    expect(load(one("SCATTER", { points: [pt, pt, { ...pt, label: "x".repeat(26) }] }))).toEqual(["SHAPE visuals.0.points.2.label"]);
    expect(load(one("SCATTER", { x: { unit: "%" } }))).toEqual(["SHAPE visuals.0.x.label"]);
    expect(load(one("SCATTER", { x: { label: "Size" } }))).toEqual([]);
  });
});

describe("chart geometry", () => {
  it("figures with their units", () => {
    expect([fmtNum(1163), fmtNum(-9), fmtNum(26.349)]).toEqual(["1,163", "−9", "26.35"]);
    expect([withUnit(45, "₹ Cr"), withUnit(-9, "₹ Cr"), withUnit(26.3, "%"), withUnit(12, "months"), withUnit(7)]).toEqual(["₹45 Cr", "−₹9 Cr", "26.3%", "12 months", "7"]);
  });
  it("ticks are round and cover the range", () => {
    expect(ticks(0, 430)).toEqual([0, 200, 400, 600]);
    expect(ticks(-9, 127)).toEqual([-50, 0, 50, 100, 150]);
    expect(ticks(0, 0)).toContain(0);
    expect(ticks(5, 5)[0]).toBeLessThanOrEqual(5);
    expect(axisRange([130, 1163])[0]).toBe(0);
    expect(axisRange([80, 100])[0]).toBeGreaterThan(70);
  });
  it("wraps by words, and breaks a word longer than the line", () => {
    const lines = wrapText("Operating cash flow, two years", 80, 11);
    expect(lines.join(" ")).toBe("Operating cash flow, two years");
    expect(lines.every((l) => textWidth(l, 11) <= 80)).toBe(true);
    expect(wrapText("Incomprehensibilities", 40, 11).length).toBeGreaterThan(2);
  });
  it.each([["desktop", 600, 250, 24, 80], ["phone", 300, 90, 8, 100]])("places 15 crowded labels on a %s without covering a label, and keeps them inside", (_name, w, x, step, label) => {
    const area = { x: 30, y: 20, w, h: 210 };
    const pts = Array.from({ length: 15 }, (_, i) => ({ x: x + (i % 5) * step, y: 90 + Math.floor(i / 5) * 20, w: label, highlight: i === 7 }));
    const spots = placeLabels(pts, area, { r: 6, h: 15 });
    expect(spots).toHaveLength(15);
    for (let i = 0; i < 15; i++) {
      const a = spots[i];
      if (!a) throw new Error("no spot");
      expect(overlap(a, area)).toBeCloseTo(a.w * a.h);
      for (let j = i + 1; j < 15; j++) expect(overlap(a, spots[j] ?? a)).toBe(0);
    }
  });
});

// A real sample, kept out of the repo (git-ignored thesis/ folder): where present, it must load.
const SAMPLE = process.env.READ_VISUALS_SAMPLE ?? "thesis/read-format/visuals-sample.json";
describe.skipIf(!existsSync(SAMPLE))("the reader's sample visuals", () => {
  it("load", () => expect(load(JSON.parse(readFileSync(SAMPLE, "utf8")))).toEqual([]));
});

describe("a log axis and a single bar", () => {
  it("turns logarithmic only when the largest figure is over 20 times the smallest, and never with zero or less", () => {
    expect(needsLog([10, 200])).toBe(false);
    expect(needsLog([10, 201])).toBe(true);
    expect(needsLog([0, 500])).toBe(false);
    expect(needsLog([-5, 500])).toBe(false);
  });
  it("covers the figures, with round marks thinned to fit", () => {
    const [lo, hi] = logRange([8, 9000]);
    expect(lo).toBeLessThan(8);
    expect(hi).toBeGreaterThan(9000);
    expect(logTicks(lo, hi, 20)).toEqual([10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]);
    expect(logTicks(lo, hi, 7)).toEqual([10, 30, 100, 300, 1000, 3000, 10000]);
    expect(logTicks(lo, hi, 4)).toEqual([10, 100, 1000, 10000]);
  });
  it("drops a label a row when it would touch another, and keeps every label inside the card", () => {
    const wide = [{ at: 100, w: 80 }, { at: 300, w: 80 }];
    expect(staggerLabels(wide, 400).map((s) => s.row)).toEqual([0, 0]);
    const close = [{ at: 100, w: 80 }, { at: 120, w: 80 }, { at: 395, w: 80 }];
    const spots = staggerLabels(close, 400);
    expect(spots.map((s) => s.row)).toEqual([0, 1, 0]);
    for (const [i, s] of spots.entries()) expect(s.x >= 0 && s.x + (close[i]?.w ?? 0) <= 400).toBe(true);
    expect(linesCross(wide, staggerLabels(wide, 400))).toBe(false);
    expect(linesCross(close, spots)).toBe(true);
  });
});

// Squares for a mix, a waterfall and sub-head labels (2026-12-21). Made-up figures only.
const treemap = {
  part: "WHAT_IT_DOES",
  kind: "TREEMAP",
  title: "Enclosures make most of the sales",
  source: "Deck page 6.",
  unit: "% of revenue",
  groups: [
    { name: "Products", tiles: [{ label: "Enclosures", value: 70, highlight: true }, { label: "Spares", value: 30 }] },
    { name: "Buyers", total: "₹10 Cr", tiles: [{ label: "Utilities", value: 6, note: "four states" }, { label: "Contractors", value: 4 }] },
  ],
};
const waterfall = {
  part: "QUALITY",
  kind: "WATERFALL",
  title: "Of ₹100 of sales, ₹8 is left",
  source: "Derived from the deck.",
  unit: "₹",
  steps: [
    { label: "Sales", value: 100, kind: "START" },
    { label: "Steel", value: -60, kind: "STEP" },
    { label: "People", value: -32, kind: "STEP" },
    { label: "EBITDA", value: 8, kind: "TOTAL" },
  ],
};
describe("squares, waterfalls and sub-heads", () => {
  it("loads a treemap and a waterfall, and refuses bad ones", () => {
    expect(load([treemap, waterfall])).toEqual([]);
    expect(load([{ ...treemap, groups: [] }])).toEqual(["SHAPE visuals.0.groups"]);
    expect(load([{ ...treemap, groups: [{ name: "One", tiles: [{ label: "Only", value: 1 }] }] }])).toEqual(["SHAPE visuals.0.groups.0.tiles"]);
    expect(load([{ ...treemap, groups: [{ name: "Neg", tiles: [{ label: "A", value: -1 }, { label: "B", value: 2 }] }] }])).toEqual(["SHAPE visuals.0.groups.0.tiles.0.value"]);
    expect(load([{ ...waterfall, steps: waterfall.steps.slice(1) }])).toEqual(["VISUAL_VALUES visuals.0.steps.0.kind"]);
    expect(load([{ ...waterfall, steps: [{ label: "Sales", value: 1, kind: "MIDDLE" }, ...waterfall.steps] }])).toEqual(["SHAPE visuals.0.steps.0.kind"]);
  });
  it("places a visual under a sub-head only when the part has that sub-head", () => {
    const r = madeUpReadV4("Saucewell Foods");
    const what = r.business.find((b) => b.part === "WHAT_IT_DOES")!;
    what.items = what.items.map((x, i) => ({ ...x, label: i === 0 ? "What it sells" : "How it is made" }));
    expect(parseRead({ ...r, visuals: [{ ...treemap, label: "What it sells" }] }, ctx).ok).toBe(true);
    const p = parseRead({ ...r, visuals: [{ ...treemap, label: "Unit economics" }] }, ctx);
    expect(p.ok ? [] : p.reasons.map((x) => `${x.code} ${x.at}`)).toEqual(["VISUAL_LABEL visuals.0.label"]);
  });
  it("takes more than eight items in a part only when every item has a sub-head", () => {
    const r = madeUpReadV4("Saucewell Foods");
    const what = r.business.find((b) => b.part === "WHAT_IT_DOES")!;
    const x = what.items[0]!;
    what.items = Array.from({ length: 12 }, () => ({ ...x }));
    const p = parseRead(r, ctx);
    expect(p.ok ? [] : p.reasons.map((y) => y.code)).toEqual(["PART_ITEMS"]);
    what.items = what.items.map((y) => ({ ...y, label: "What it sells" }));
    expect(parseRead(r, ctx).ok).toBe(true);
  });
  it("cuts a box into tiles that fill it without overlap", () => {
    const boxes = squarify([52, 22, 9, 9, 7], 1.6);
    expect(boxes).toHaveLength(5);
    const area = boxes.reduce((a, b) => a + b.w * b.h, 0);
    expect(area).toBeCloseTo(1, 6);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(-1e-9);
      expect(b.y).toBeGreaterThanOrEqual(-1e-9);
      expect(b.x + b.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(b.y + b.h).toBeLessThanOrEqual(1 + 1e-9);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!)).toBeLessThan(1e-9);
    expect(squarify([])).toEqual([]);
  });
  it("walks a waterfall from its start to its total", () => {
    expect(waterfallBars(waterfall.steps as { value: number; kind: "START" | "STEP" | "TOTAL" }[])).toEqual([
      { from: 0, to: 100, shown: 100 },
      { from: 100, to: 40, shown: -60 },
      { from: 40, to: 8, shown: -32 },
      { from: 0, to: 8, shown: 8 },
    ]);
  });
});

// Donut, line and dumbbell (2026-12-21). Made-up figures only.
describe("donuts, lines and dumbbells", () => {
  const donut = { part: "MARKET", kind: "DONUT", title: "Online is a quarter of sales", source: "Made up.", unit: "%", center: "₹100 Cr", slices: [{ label: "Online", value: 25, highlight: true }, { label: "Shops", value: 75 }] };
  const line = { part: "QUALITY", kind: "LINE", title: "Margin rose for three years", source: "Made up.", unit: "%", categories: ["FY24", "FY25", "FY26"], series: [{ name: "Company", values: [5, 8, 11], highlight: true }, { name: "Peer", values: [9, 9, 10] }] };
  const dumb = { part: "QUALITY", kind: "DUMBBELL", title: "Costs fell as a share of sales", source: "Made up.", unit: "% of revenue", from: "FY24", to: "FY26", rows: [{ label: "Ads", a: 40, b: 32, highlight: true }, { label: "People", a: 20, b: 18 }] };
  it("loads each, and refuses bad ones", () => {
    expect(load([donut, line, dumb])).toEqual([]);
    expect(load([{ ...donut, slices: donut.slices.slice(0, 1) }])).toEqual(["SHAPE visuals.0.slices"]);
    expect(load([{ ...line, series: [{ name: "Company", values: [1, 2] }] }])).toEqual(["VISUAL_VALUES visuals.0.series.0.values"]);
    expect(load([{ ...dumb, rows: dumb.rows.slice(0, 1) }])).toEqual(["SHAPE visuals.0.rows"]);
    expect(load([{ ...dumb, from: undefined }])).toEqual(["SHAPE visuals.0.from"]);
  });
});

// The money flow in a read (2026-12-22), drawn with the Numbers Sankey. Made-up figures only.
describe("a read's money flow", () => {
  const mf = {
    part: "QUALITY",
    kind: "MONEYFLOW",
    title: "₹100 Cr of sales leaves ₹12 Cr of EBITDA",
    source: "Made up.",
    unit: "₹ Cr",
    period: "FY25",
    revenue: 100,
    split: { label: "Revenue by channel", parts: [{ name: "Online", value: 60 }, { name: "Shops", value: 40 }] },
    costs: [
      { name: "Materials", value: 45, after: "Gross profit" },
      { name: "Ads", value: 18 },
      { name: "People and overheads", value: 25, derived: true, parts: [{ name: "People", value: 15 }, { name: "Other", value: 10, derived: true }] },
    ],
    ebitda: 12,
    below: { income: [{ name: "Other income", value: 1 }], costs: [{ name: "Depreciation", value: 3 }, { name: "Finance cost", value: 2 }, { name: "Tax", value: 2 }], pat: 6 },
  };
  it("loads one that adds up, and refuses one that doesn't", () => {
    expect(load([mf])).toEqual([]);
    expect(load([{ ...mf, ebitda: 20 }])).toEqual(["VISUAL_VALUES visuals.0.ebitda", "VISUAL_VALUES visuals.0.below.pat"]);
    expect(load([{ ...mf, split: { ...mf.split, parts: [{ name: "Online", value: 60 }, { name: "Shops", value: 30 }] } }])).toEqual(["VISUAL_VALUES visuals.0.split.parts"]);
    expect(load([{ ...mf, costs: [{ ...mf.costs[0], parts: [{ name: "A", value: 1 }, { name: "B", value: 1 }] }, ...mf.costs.slice(1)] }])).toEqual(["VISUAL_VALUES visuals.0.costs.0.parts"]);
    expect(load([{ ...mf, unit: "₹ lakh" }])).toEqual(["SHAPE visuals.0.unit"]);
  });
  it("becomes a Flow the Sankey draws: blocks, what is left, EBITDA and PAT", () => {
    const p = parseRead({ ...madeUpReadV4("Saucewell Foods"), visuals: [mf] }, ctx);
    expect(p.ok).toBe(true);
    const f = readFlow(mf as Parameters<typeof readFlow>[0]);
    expect(f.steps.map((s) => [s.block, s.after, s.total, s.sub])).toEqual([
      ["Materials", "Gross profit", 45, 55],
      ["Ads", "After ads", 18, 37],
      ["People and overheads", "EBITDA", 25, 12],
    ]);
    expect(f.steps[2]?.parts.map((x) => x.worked)).toEqual([false, true]);
    expect(f.below?.pat).toBe(6);
    const g = flowGraph(f, new Set(["rev", "s2"]));
    expect(g.nodes.map((n) => n.kind)).toContain("pat");
    expect(g.nodes.filter((n) => n.kind === "split").map((n) => n.name)).toEqual(["Online", "Shops"]);
    expect(g.nodes.filter((n) => n.kind === "part").map((n) => n.name)).toEqual(["People", "Other"]);
  });
  it("draws a loss as funded by investors", () => {
    const loss = { ...mf, costs: [{ name: "Costs", value: 130 }], ebitda: -30, below: undefined, split: undefined };
    expect(load([loss])).toEqual([]);
    const g = flowGraph(readFlow(loss as Parameters<typeof readFlow>[0]), new Set());
    expect(g.nodes.find((n) => n.kind === "loss")?.value).toBe(30);
  });
  it("never calls what is left of other income PAT when EBITDA is a loss", () => {
    const loss = { ...mf, costs: [{ name: "Costs", value: 130 }], ebitda: -30, split: undefined, below: { income: [{ name: "Other income", value: 12 }], costs: [{ name: "Tax", value: 2 }], pat: -20 } };
    expect(load([loss])).toEqual([]);
    const g = flowGraph(readFlow(loss as Parameters<typeof readFlow>[0]), new Set());
    expect(g.nodes.some((n) => n.name === "PAT")).toBe(false);
    expect(g.nodes.find((n) => n.kind === "pat")).toMatchObject({ name: "Narrows the loss", value: 10 });
  });
});
