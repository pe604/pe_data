// The result maker's rules of 2026-12-14 (SPEC §15.24): one basis per result, changes that aren't like for like, the
// headline's words, the quarter, columns and rows, mixes, the margin control and the default format's rows. One test per
// rule at least. Made-up companies, lines and figures only.
import { describe, expect, it } from "vitest";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import type { LinkItem } from "@/lib/domain/lineLinks";
import type { PnlSpec } from "@/lib/domain/pnlSpec";
import { cleanUpFormat } from "@/lib/domain/resultCleanup";
import { resultFormatV2Z, type ResultFormatV2, type ResultFormatV2Input } from "@/lib/domain/resultFormat";
import { autoHeadline, HEADLINE_PCT_CAP } from "@/lib/domain/resultHeadline";
import { MIX_ONE_PART, mixFor } from "@/lib/domain/resultMix";
import { buildSheet, formatQuarters, type SheetInput } from "@/lib/domain/resultSheet";
import type { StatementLine } from "@/lib/domain/statements";

let order = 0;
const mk = (id: string, label: string, values: Record<string, number>, extra: Partial<StatementLine> = {}): StatementLine => ({
  id,
  section: "P&L",
  label,
  unit: "INR_CR",
  kind: "FLOW",
  std: null,
  entity: "",
  unitLabel: null,
  sortOrder: order++,
  values,
  ...extra,
});
const Q = (a: number | null, b: number | null, c: number | null): Record<string, number> =>
  Object.fromEntries(
    (
      [
        ["FY27-Q2", a],
        ["FY27-Q1", b],
        ["FY26-Q2", c],
      ] as const
    ).flatMap(([k, v]) => (v == null ? [] : [[k, v]])),
  );
const fmt = (x: Partial<ResultFormatV2Input> & { rows: ResultFormatV2Input["rows"] }): ResultFormatV2 =>
  resultFormatV2Z.parse({ version: 2, title: "", compare: ["sameQuarterLastYear", "previousQuarter"], ...x });
const lineRow = (id: string, lineId: string, label: string, extra: Record<string, unknown> = {}) => ({ id, kind: "line" as const, lineId, label, style: "normal" as const, ...extra });
const sheet = (f: ResultFormatV2, lines: StatementLine[], extra: Partial<SheetInput> = {}) =>
  buildSheet({ format: f, company: "Made-up Co", business: null, lines, links: [], base: "FY27-Q2", ...extra });

// A plain one-entity company.
const plain = [
  mk("rev", "Revenue from operations", Q(100, 90, 80), { std: "REV_OPS" }),
  mk("ti", "Total income", Q(104, 93, 82), { std: "TOTAL_INC" }),
  mk("cogs", "Cost of goods sold", Q(40, 36, 32), { std: "COGS" }),
  mk("eb", "EBITDA", Q(12, 9, -3), { std: "EBITDA" }),
  mk("pat", "Profit after tax", Q(5, 4, -6), { std: "PAT" }),
  mk("gm", "Gross margin %", Q(60, 60, 60), { unit: "PCT", kind: "RATIO" }),
];

describe("one basis per result", () => {
  // A group's revenue is two named lines; rows named for one line go to tiles under that line's name.
  const lines = [
    mk("ra", "Line A net revenue", Q(30, 28, 25)),
    mk("rb", "Line B net revenue", Q(10, 9, 8)),
    mk("cma", "Line A CM1", Q(24, 22, 20)),
    mk("eb", "EBITDA", Q(-5, -6, -8), { std: "EBITDA" }),
  ];
  const spec: PnlSpec = {
    fileName: "made-up.xlsx",
    setAt: "2026-12-12",
    rows: [
      { id: "rev", label: "Net revenue", key: true, sum: [{ id: "ra", sign: 1 }, { id: "rb", sign: 1 }] },
      { id: "ra", label: "Line A net revenue", line: "ra" },
      { id: "rb", label: "Line B net revenue", line: "rb" },
      { id: "cma", label: "Line A CM1", line: "cma", key: true },
      { id: "eb", label: "EBITDA", line: "eb", key: true },
    ],
  };
  it("a row on one part's basis leaves the table and shows as that part's tiles, margin over the part's revenue", () => {
    const { format } = defaultFormat({ company: "Made-up Co", lines, links: [], plan: null, pnlSpec: spec, base: "FY27-Q2" });
    expect(format.rows.some((r) => r.label === "Line A CM1")).toBe(false);
    expect(format.rows.some((r) => r.label === "Line A net revenue")).toBe(true);
    const tiles = format.metrics.filter((m) => m.group === "Line A");
    expect(tiles.map((m) => m.as)).toEqual(["VALUE", "VALUE", "PCT"]);
    expect(tiles[2]).toMatchObject({ num: "cma", den: "ra" });
    const s = buildSheet({ format: { ...format, images: "two" }, company: "Made-up Co", business: null, lines, links: [], base: "FY27-Q2" });
    const g = s.groups.find((x) => x.name === "Line A");
    expect(g?.tiles.map((t) => t.value)).toContain("80.0%");
  });
});

describe("changes that aren't like for like", () => {
  it("a period whose monthly files start inside it shows its change with an asterisk and says which months it holds", () => {
    const rev = mk("rev", "Revenue from operations", { ...Q(30, 27, 3), "2025-09": 3, "2026-07": 9, "2026-08": 10, "2026-09": 11 }, { std: "REV_OPS" });
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue", { style: "key" })], marginBase: "r" });
    const s = sheet(f, [rev]);
    const yoy = s.rows[0]?.compares[0];
    expect(yoy?.change.text).toMatch(/\*$/);
    expect(s.footnote).toContain("*Q2 FY26 is Sep 2025 only.");
    // The headline never uses that change: it leads with last quarter.
    expect(s.headline).toMatch(/on last quarter/);
    expect(s.headline).not.toMatch(/on last year/);
  });
  it("the headline says the like-for-like part across another basis, never the starred % as growth", () => {
    const h = autoHeadline({ revenue: 120, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 60, ebitda: null, movers: [], star: true, lfl: { label: "Home revenue", cur: 100, base: 80 } }] });
    expect(h).toBe("Revenue ₹120.0 Cr; Home revenue up 25% on last year like for like.");
    const bare = autoHeadline({ revenue: 120, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 60, ebitda: null, movers: [], star: true, lfl: null }] });
    expect(bare).toBe("Revenue up 100%* on last year to ₹120.0 Cr.");
  });
  it("a reported figure always wins over a worked-out one: the gap fill only fills a missing figure", () => {
    const lines = [mk("a", "Contribution 2", Q(20, 18, 16)), mk("b", "Brand spend", Q(5, null, 4)), mk("c", "Contribution 3", Q(14, 12, 12))];
    const f = fmt({
      rows: [
        lineRow("ka", "a", "Contribution 2", { style: "key" }),
        { id: "m", kind: "formula", label: "Brand spend", style: "normal", terms: [{ lineId: "b", sign: 1 }], gap: { from: "ka", less: "kc" } },
        lineRow("kc", "c", "Contribution 3", { style: "key" }),
      ],
      marginBase: "ka",
    });
    const s = sheet(f, lines);
    const m = s.rows.find((r) => r.id === "m");
    expect(m?.cur.value).toBe(5); // reported, not 20 − 14
    expect(m?.compares.map((c) => c.figure.value)).toEqual([4, 6]); // Q1 FY27 worked out: 18 − 12
    expect(s.footnote).toContain("Brand spend for Q1 FY27 worked out as Contribution 2 − Contribution 3 (its parts not in the files).");
  });
});

describe("headline words", () => {
  it(`says a change of ${HEADLINE_PCT_CAP}% or more in ₹`, () => {
    const h = autoHeadline({ revenue: 8.3, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 0.1, ebitda: null, movers: [] }] });
    expect(h).toBe("Revenue up ₹8.2 Cr on last year to ₹8.3 Cr.");
    expect(autoHeadline({ revenue: 4.9, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 1, ebitda: null, movers: [] }] })).toMatch(/up 390%/);
  });
  it("never says turned positive on an adjusted figure", () => {
    const h = autoHeadline({ revenue: 100, ebitda: 3, ebitdaAdjusted: true, ebitdaLabel: "Adjusted EBITDA", compares: [{ on: "on last year", from: "from last year", revenue: 80, ebitda: -2, movers: [] }] });
    expect(h).not.toMatch(/turned/);
    expect(h).toContain("Adjusted EBITDA ₹3.0 Cr, against a loss of ₹2.0 Cr last year.");
    const rep = autoHeadline({ revenue: 100, ebitda: 3, compares: [{ on: "on last year", from: "from last year", revenue: 80, ebitda: -2, movers: [] }] });
    expect(rep).toContain("EBITDA turned positive at ₹3.0 Cr from a loss of ₹2.0 Cr.");
  });
  it("puts names in sentence case inside the sentence, keeping codes and one-word brand names", () => {
    const h = autoHeadline({ revenue: 100, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 80, ebitda: null, movers: [{ label: "Room Revenue", delta: 15 }, { label: "F&B", delta: 5 }] }] });
    expect(h).toBe("Revenue up 25% on last year to ₹100.0 Cr, led by room revenue and F&B.");
    const brand = autoHeadline({ revenue: 100, ebitda: null, compares: [{ on: "on last year", from: "from last year", revenue: 80, ebitda: null, movers: [{ label: "Zestora", delta: 15 }] }] });
    expect(brand).toContain("led by Zestora");
  });
  it("uses the format's label overrides in the headline and footnote", () => {
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue from operations", { style: "key" }), lineRow("e", "eb", "EBITDA", { style: "key" })], marginBase: "r", labels: { "row:e": "Operating EBITDA" } });
    const s = sheet(f, plain);
    expect(s.rows.find((r) => r.id === "e")?.label).toBe("Operating EBITDA");
  });
  it("never puts a group's growth down to one entity's channels", () => {
    // The mix's total is one line inside a summed revenue row: the headline names no movers.
    const lines = [mk("h", "Home revenue", Q(80, 70, 60), { std: "REV_OPS" }), mk("a", "Abroad revenue", Q(20, 18, 15)), mk("on", "Online", Q(50, 40, 30)), mk("off", "Stores", Q(30, 30, 30))];
    const f = fmt({
      rows: [{ id: "g", kind: "formula", label: "Revenue", style: "key", terms: [{ lineId: "h", sign: 1 }, { lineId: "a", sign: 1 }] }],
      marginBase: "g",
      images: "two",
      mix: [{ id: "mx", title: "Revenue by channel", total: "h", group: null, parts: ["on", "off"] }],
    });
    const s = sheet(f, lines);
    expect(s.mixes[0]?.scope).toMatch(/covers Home revenue/);
    expect(s.headline).not.toMatch(/led by|online/i);
  });
});

describe("quarter, columns and rows", () => {
  it("opens on a quarter the format's revenue row has a figure for", () => {
    const rev = mk("rev", "Revenue", { "FY27-Q1": 50, "FY26-Q4": 45 }, { std: "REV_OPS" });
    const other = mk("o", "Other line", { "FY27-Q2": 3, "FY27-Q1": 2 });
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue", { style: "key" }), lineRow("o", "o", "Other line")], marginBase: "r" });
    expect(formatQuarters({ format: f, company: "X", business: null, lines: [rev, other], links: [] }, ["FY27-Q2", "FY27-Q1", "FY26-Q4"])).toEqual(["FY27-Q1", "FY26-Q4"]);
  });
  it("leaves out a compare column with no figures at all, and says so; skips a row blank in every period", () => {
    const rev = mk("rev", "Revenue", { "FY27-Q2": 50, "FY27-Q1": 45 }, { std: "REV_OPS" });
    const blank = mk("x", "Blank line", {});
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue", { style: "key" }), lineRow("x", "x", "Blank line")], marginBase: "r" });
    const s = sheet(f, [rev, blank]);
    expect(s.columns.map((c) => c.change)).toEqual(["QoQ"]);
    expect(s.notes).toContain("YoY left out: no figures for Q2 FY26 in the files.");
    expect(s.rows.some((r) => r.id === "x")).toBe(false);
  });
  it("never works margins out over total income", () => {
    const f = fmt({ rows: [lineRow("t", "ti", "Total income", { style: "key" }), lineRow("r", "rev", "Revenue from operations"), lineRow("e", "eb", "EBITDA", { showMargin: true })], marginBase: "t" });
    const s = sheet(f, plain);
    expect(s.marginBaseId).toBe("r");
    expect(s.rows.find((r) => r.id === "e:margin")?.cur.value).toBeCloseTo(12);
  });
  it("Clean up format drops duplicate EBITDA spellings and folds tax sub-lines into one Tax row", () => {
    const lines = [
      mk("rev", "Revenue", Q(100, 90, 80), { std: "REV_OPS" }),
      mk("e1", "EBITDA", Q(10, 9, 8), { std: "EBITDA" }),
      mk("e2", "EBDITA", Q(10, 9, 8)),
      mk("e3", "EBIDTA", Q(10, 9, 8)),
      mk("t1", "Current tax", Q(2, 2, 2)),
      mk("t2", "Deferred tax", Q(1, 0, 1)),
    ];
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue"), lineRow("a", "e1", "EBITDA"), lineRow("b", "e2", "EBDITA"), lineRow("c", "e3", "EBIDTA"), lineRow("d", "t1", "Current tax"), lineRow("g", "t2", "Deferred tax")] });
    const out = cleanUpFormat(f, lines);
    expect(out?.format.rows.map((r) => r.label)).toEqual(["Revenue", "EBITDA", "Tax"]);
    expect(out?.changes).toEqual(["removes EBDITA (the same as EBITDA)", "removes EBIDTA (the same as EBITDA)", "folds 2 tax sub-lines into one Tax row"]);
    expect(cleanUpFormat(out?.format as ResultFormatV2, lines)).toBeNull();
  });
});

describe("mixes", () => {
  it(`skips a mix where one part is ${MIX_ONE_PART}% or more, and says so`, () => {
    const m = mixFor([{ id: "a", label: "A", cur: 95, base: 90 }, { id: "b", label: "B", cur: 5, base: 5 }], { cur: 100, base: 95 }, "Q2 FY27", "Q2 FY26");
    expect(m.ties).toBe(false);
    expect(m.why).toBe("one part is 95% of it");
  });
  it("says what is wrong when a mix can't be drawn", () => {
    expect(mixFor([{ id: "a", label: "A", cur: null, base: 5 }], { cur: 10, base: 10 }, "Q2 FY27", "Q2 FY26").why).toBe("no figures for the parts in Q2 FY27");
    expect(mixFor([{ id: "a", label: "A", cur: 5, base: 5 }, { id: "b", label: "B", cur: 5, base: 5 }], { cur: null, base: 10 }, "Q2 FY27", "Q2 FY26").why).toBe("no total for Q2 FY27");
    expect(mixFor([{ id: "a", label: "A", cur: 50, base: 5 }, { id: "b", label: "B", cur: 30, base: 5 }], { cur: 100, base: 10 }, "Q2 FY27", "Q2 FY26").why).toBe("the parts are 20% under the total in Q2 FY27");
  });
  it("checks a units mix against a units total, never the ₹ revenue", () => {
    const lines = [
      mk("rev", "Revenue", Q(100, 90, 80), { std: "REV_OPS" }),
      mk("u", "Units sold", Q(1000, 900, 800), { unit: "NUM" }),
      mk("u1", "Units online", Q(600, 500, 400), { unit: "NUM" }),
      mk("u2", "Units stores", Q(400, 400, 400), { unit: "NUM" }),
    ];
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue", { style: "key" })], marginBase: "r", images: "two", mix: [{ id: "mu", title: "Units by channel", total: "u", group: null, parts: ["u1", "u2"] }] });
    const m = sheet(f, lines).mixes[0];
    expect(m?.ties).toBe(true);
    expect(m?.money).toBe(false);
    expect(m?.scope).toBeNull();
  });
  it("in auto, one pressed mix that draws is enough for Image 2", () => {
    const lines = [mk("rev", "Revenue", Q(100, 90, 80), { std: "REV_OPS" }), mk("on", "Online", Q(60, 50, 40)), mk("off", "Stores", Q(40, 40, 40))];
    const f = fmt({ rows: [lineRow("r", "rev", "Revenue", { style: "key" })], marginBase: "r", mix: [{ id: "mx", title: "Revenue by channel", total: "rev", group: null, parts: ["on", "off"] }] });
    expect(sheet(f, lines).layout).toEqual({ images: 2, image2: true, keyStrip: false });
    expect(sheet({ ...f, mix: [] }, lines).layout.images).toBe(1);
  });
  it("offers every split once, draws up to two that add up, by channel and by category both", () => {
    const lines = [
      mk("rev", "Revenue from operations", Q(100, 90, 80), { std: "REV_OPS" }),
      mk("on", "Online", Q(60, 50, 40), { section: "Revenue by channel" }),
      mk("off", "Stores", Q(40, 40, 40), { section: "Revenue by channel" }),
      mk("c1", "Bags", Q(70, 60, 50), { section: "Revenue by category" }),
      mk("c2", "Shoes", Q(30, 30, 30), { section: "Revenue by category" }),
      mk("p1", "Product X", Q(null, 5, 4), { section: "Revenue by product" }),
      mk("p2", "Product Y", Q(null, 5, 4), { section: "Revenue by product" }),
    ];
    const link = (g: string, c: string): LinkItem => ({ groupId: g, parentId: "rev", childId: c, op: "SUM", sign: 1, source: "MANUAL", driverKind: null, verified: 4 });
    const links = [link("g1", "on"), link("g1", "off"), link("g2", "c1"), link("g2", "c2"), link("g3", "p1"), link("g3", "p2")];
    const out = defaultFormat({ company: "Made-up Co", lines, links, plan: null, pnlSpec: null, base: "FY27-Q2" });
    expect(out.mixOptions.map((m) => m.title).sort()).toEqual(["Revenue by category", "Revenue by channel", "Revenue by product"]);
    expect(out.format.mix.map((m) => m.title).sort()).toEqual(["Revenue by category", "Revenue by channel"]);
    // The one that can't draw says why on the sheet.
    const p = out.mixOptions.find((m) => m.title === "Revenue by product");
    const s = buildSheet({ format: { ...out.format, mix: [p as NonNullable<typeof p>] }, company: "Made-up Co", business: null, lines, links, base: "FY27-Q2" });
    expect(s.mixes[0]?.why).toBe("no figures for the parts in Q2 FY27");
  });
});

describe("margin control", () => {
  it("knows which rows are ₹, which are costs and which already have a % row", () => {
    const f = fmt({
      rows: [lineRow("r", "rev", "Revenue", { style: "key" }), lineRow("c", "cogs", "Cost of goods sold"), lineRow("e", "eb", "EBITDA"), lineRow("g", "gm", "Gross margin %"), { id: "er", kind: "ratio", num: "e", den: "r", label: "EBITDA margin", style: "sub" }],
      marginBase: "r",
    });
    const s = sheet(f, plain);
    expect(s.marginBaseId).toBe("r");
    expect(s.rowFacts.c).toEqual({ money: true, cost: true, hasPctRow: false });
    expect(s.rowFacts.e).toEqual({ money: true, cost: false, hasPctRow: true });
    expect(s.rowFacts.g?.money).toBe(false);
  });
});

describe("the default format's rows", () => {
  const lines = [
    mk("rev", "Revenue from operations", Q(100, 90, 80), { std: "REV_OPS" }),
    mk("gp", "Gross margin", Q(50, 45, 40)),
    mk("gpp", "Gross margin %", Q(50, 50, 50), { unit: "PCT", kind: "RATIO" }),
    mk("cm2", "CM2", Q(30, 27, 24)),
    mk("bm1", "Brand marketing – content", Q(2, null, 1)),
    mk("bm2", "Brand marketing – digital", Q(3, null, 2)),
    mk("cm3", "CM3", Q(25, 22, 21)),
    mk("adj", "Adjusted EBITDA", Q(4, 2, -1)),
    mk("eb", "EBITDA", Q(1, -1, -4), { std: "EBITDA" }),
    mk("x1", "Exceptional items", Q(2, 2, 2)),
    mk("x2", "ESOP cost", Q(1, 1, 1)),
  ];
  const spec: PnlSpec = {
    fileName: "made-up.xlsx",
    setAt: "2026-12-12",
    rows: [
      { id: "rev", label: "Revenue from operations", line: "rev", key: true },
      { id: "gp", label: "Gross margin", line: "gp" },
      { id: "gpp", label: "Gross margin %", line: "gpp" },
      { id: "cm2", label: "CM2", line: "cm2" },
      { id: "bm1", label: "Brand marketing – content", line: "bm1" },
      { id: "bm2", label: "Brand marketing – digital", line: "bm2" },
      { id: "cm3", label: "CM3", line: "cm3" },
      { id: "eb", label: "EBITDA", sum: [{ id: "adjr", sign: 1 }] },
      { id: "adjr", label: "Adjusted", line: "adj" },
      { id: "x", label: "Exceptional & ESOP items", sum: [{ id: "x1r", sign: 1 }, { id: "x2r", sign: 1 }] },
      { id: "x1r", label: "Exceptional items", line: "x1" },
      { id: "x2r", label: "ESOP cost", line: "x2" },
    ],
  };
  const { format } = defaultFormat({ company: "Made-up Co", lines, links: [], plan: null, pnlSpec: spec, base: "FY27-Q2" });
  it("calls the ₹ gross margin row Gross profit and its % row Gross margin", () => {
    expect(format.rows.find((r) => r.kind === "line" && r.lineId === "gp")?.label).toBe("Gross profit");
    expect(format.rows.find((r) => r.kind === "line" && r.lineId === "gpp")?.label).toBe("Gross margin");
  });
  it("names an EBITDA on an adjusted line Adjusted EBITDA, with the reported one under it", () => {
    const i = format.rows.findIndex((r) => r.label === "Adjusted EBITDA");
    expect(i).toBeGreaterThanOrEqual(0);
    const rep = format.rows[i + 1];
    expect(rep?.label).toBe("Reported EBITDA");
    expect(rep?.kind === "formula" ? rep.terms.map((t) => t.lineId) : rep?.kind === "line" ? [rep.lineId] : []).toEqual(["eb"]);
    // The headline reads the reported one.
    const s = buildSheet({ format, company: "Made-up Co", business: null, lines, links: [], base: "FY27-Q2" });
    expect(s.headline).toMatch(/Reported EBITDA turned positive/);
  });
  it("shows the parts of a summed one-off row", () => {
    const x = format.rows.find((r) => r.label === "Exceptional & ESOP items");
    expect(x?.open).toBe("terms");
    // A one-off part not given counts as nothing.
    expect(x?.kind === "formula" && x.terms.every((t) => t.opt)).toBe(true);
  });
  it("makes one brand marketing row, worked out from the key rows around it where its parts have no figure", () => {
    const bm = format.rows.filter((r) => /brand marketing/i.test(r.label));
    expect(bm.map((r) => r.label)).toEqual(["Brand marketing"]);
    const s = buildSheet({ format, company: "Made-up Co", business: null, lines, links: [], base: "FY27-Q2" });
    const row = s.rows.find((r) => r.label === "Brand marketing");
    expect(row?.cur.value).toBe(5);
    expect(row?.compares.map((c) => c.figure.value)).toEqual([5, 3]); // QoQ first: Q1 FY27 is CM2 − CM3 = 27 − 22
    expect(s.footnote).toMatch(/Brand marketing for Q1 FY27 worked out as CM2 − CM3/);
  });
});
