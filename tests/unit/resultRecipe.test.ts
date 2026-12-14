// The result's summed rows read as the Numbers page's recipes do (SPEC §15.24, 2026-12-14): a group's first-entity part
// before its second entity's files, a change across bases marked not like for like, optional parts, the mix against the
// table's revenue, and a quarter the Numbers page works out. Made-up company, entities and figures.
import { describe, expect, it } from "vitest";
import type { BasisSetting } from "@/lib/domain/basis";
import type { DashPlan } from "@/lib/domain/dashPlan";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import type { LinkItem } from "@/lib/domain/lineLinks";
import type { PnlSpec } from "@/lib/domain/pnlSpec";
import { fillFromStandard } from "@/lib/domain/resultFills";
import type { ResultFormatV2 } from "@/lib/domain/resultFormat";
import { buildSheet } from "@/lib/domain/resultSheet";
import { formulaValue } from "@/lib/domain/resultTerms";
import type { StatementLine, TableRow } from "@/lib/domain/statements";

const P = ["FY27-Q2", "FY27-Q1", "FY26-Q2"] as const;
let order = 0;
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
  values: Object.fromEntries(P.flatMap((p, i) => (v[i] == null ? [] : [[p, v[i] as number]]))),
  ...extra,
});

// A group: Home's MIS lines (Home is the standard lines), Abroad's from Jan-26, an elimination not always given.
const lines = [
  line("rev_h", "Revenue from operations", [100, 80, 60], { std: "REV_OPS" }),
  line("rev_a", "Abroad revenue", [10, 8, null]),
  line("ic", "Intercompany elimination", [0, null, null]),
  line("eb_h", "EBITDA", [12, 6, 5], { std: "EBITDA" }),
  line("eb_a", "Abroad EBITDA", [1, 1, null]),
  line("x_h", "One-off item", [null, 2, 1]),
  line("x_a", "Abroad one-off item", [null, 1, null]),
  line("on", "Online", [60, 50, 40]),
  line("off", "Stores", [40, 30, 20]),
  line("orders", "Orders", [5, 4, 3], { unit: "NUM" }),
];
const spec: PnlSpec = {
  fileName: "made-up.xlsx",
  setAt: "2026-12-12",
  rows: [
    { id: "rev", label: "Group revenue", key: true, sum: [{ id: "rev-h", sign: 1 }, { id: "rev-a", sign: 1 }, { id: "ic", sign: 1 }] },
    { id: "rev-h", label: "Home revenue", line: "rev_h" },
    { id: "rev-a", label: "Abroad", line: "rev_a" },
    { id: "ic", label: "Intercompany elimination", line: "ic" },
    { id: "eb", label: "EBITDA", key: true, sum: [{ id: "eb-h", sign: 1 }, { id: "eb-a", sign: 1 }] },
    { id: "eb-h", label: "Home", line: "eb_h" },
    { id: "eb-a", label: "Abroad", line: "eb_a" },
    { id: "x", label: "One-off items", sum: [{ id: "x-h", sign: 1 }, { id: "x-a", sign: 1 }] },
    { id: "x-h", label: "Home", line: "x_h" },
    { id: "x-a", label: "Abroad", line: "x_a" },
  ],
};
const links: LinkItem[] = ["on", "off"].map((c) => ({ groupId: "g-ch", parentId: "rev_h", childId: c, op: "SUM", sign: 1, source: "MANUAL", driverKind: null, verified: 4 }));
const plan: DashPlan = {
  business: "",
  metrics: [
    { id: "m-rev", label: "Revenue", as: "VALUE", line: "rev_h", num: null, den: null, why: "" },
    { id: "m-ord", label: "Orders", as: "VALUE", line: "orders", num: null, den: null, why: "" },
  ] as DashPlan["metrics"],
  charts: [],
  segments: [],
  pnl: [],
  stdRatios: [],
  ratios: [],
};
const basis: BasisSetting = {
  rules: [
    { to: "2025-12", label: "Home entity (Abroad not in files)", grains: ["M", "Q", "H"] },
    { from: "2026-01", label: "Group (Home + Abroad)", grains: ["M", "Q", "H"] },
  ],
};
const built = () => defaultFormat({ company: "Made-up Cases", lines, links, plan, pnlSpec: spec, base: "FY27-Q2", part: { until: "2025-12", suffix: "-h" } });
const sheetOf = (f: ResultFormatV2) => buildSheet({ format: f, company: "Made-up Cases", business: null, lines, links, base: "FY27-Q2", basis });

describe("summed rows read as the Numbers page's recipe does", () => {
  it("the group row carries the first entity's part for the months up to the recipe's", () => {
    const { format } = built();
    const rev = format.rows.find((r) => r.label === "Group revenue");
    expect(format.marginBase).toBe(rev?.id);
    expect(rev?.kind).toBe("formula");
    if (rev?.kind !== "formula") return;
    expect(rev.terms.map((t) => [t.lineId, t.label, !!t.opt])).toEqual([
      ["rev_h", "Home revenue", false],
      ["rev_a", "Abroad", false],
      ["ic", "Intercompany elimination", true],
    ]);
    expect(rev.part).toEqual({ until: "2025-12", terms: [{ lineId: "rev_h", sign: 1 }] });
  });

  it("an optional part with no figure counts as nothing; a needed part with none blanks the row", () => {
    const val = (id: string, p: string) => lines.find((l) => l.id === id)?.values[p] ?? null;
    const row = { id: "r", kind: "formula" as const, label: "R", style: "normal" as const, showMargin: false, open: null, hidden: false, part: null, terms: [{ lineId: "rev_h", sign: 1 as const }, { lineId: "ic", sign: 1 as const, opt: true }] };
    expect(formulaValue(row, "FY27-Q1", val, () => "")?.value).toBe(80);
    expect(formulaValue({ ...row, terms: [{ lineId: "rev_h", sign: 1 }, { lineId: "ic", sign: 1 }] }, "FY27-Q1", val, () => "")).toBeNull();
    expect(formulaValue({ ...row, terms: [{ lineId: "ic", sign: 1, opt: true }] }, "FY27-Q1", val, () => "")).toBeNull();
  });

  it("a compared period on another basis shows its figure and its change with an asterisk; the footnote says why, with the like-for-like part", () => {
    const s = sheetOf(built().format);
    const rev = s.rows.find((r) => r.label === "Group revenue");
    expect(rev?.cur.value).toBe(110);
    expect(rev?.compares.map((c) => c.figure.value)).toEqual([88, 60]); // Q1 FY27: 80 + 8 + no elimination; Q2 FY26: Home's
    expect(rev?.compares[0]?.change.text).toBe("+25.0%");
    expect(rev?.compares[1]?.change.text).toBe("+83.3%*");
    expect(s.rows.find((r) => r.label === "EBITDA")?.compares[1]).toMatchObject({ figure: { value: 5 }, change: { text: "+160.0%*" } });
    expect(s.footnote).toContain("*Q2 FY26: Home entity (Abroad not in files). Home revenue like for like: +66.7% (100.00 vs 60.00).");
    // The headline never presents the asterisked change as like for like: it says the like-for-like part.
    expect(s.headline).toMatch(/^Revenue ₹110\.0\u00a0Cr; Home revenue up 67% on last year like for like\./);
    expect(s.headline).not.toMatch(/83%/);
  });

  it("without a basis setting, a row reading its part in one period only still carries the asterisk", () => {
    const s = buildSheet({ format: built().format, company: "Made-up Cases", business: null, lines, links, base: "FY27-Q2" });
    expect(s.rows.find((r) => r.label === "Group revenue")?.compares[1]?.change.text).toBe("+83.3%*");
    expect(s.footnote).toContain("*Q2 FY26: the first entity only");
  });

  it("a summed row with no figure for the result's quarter is hidden, as a line row is", () => {
    const x = built().format.rows.find((r) => r.label === "One-off items");
    expect(x?.hidden).toBe(true);
  });
});

describe("Image 1 and Image 2 on the same revenue", () => {
  it("a mix splitting one entity's revenue under a group row says what it covers and what is not split", () => {
    const f = { ...built().format, images: "two" as const };
    expect(f.mix[0]?.total).toBe("rev_h");
    const s = sheetOf(f);
    expect(s.mixes[0]?.scope).toBe("Revenue mix covers Home revenue; Abroad ₹10.0 Cr not split");
    expect(s.image2Note).toContain("Revenue mix covers Home revenue; Abroad ₹10.0 Cr not split.");
    // The group's growth is not put down to the channels.
    expect(s.headline).not.toMatch(/led by/i);
  });

  it("a tile on another revenue line is left out of Image 2 when the table's revenue is the group's", () => {
    const ids = built().format.metrics.map((m) => m.id);
    expect(ids).toContain("m-ord");
    expect(ids).not.toContain("m-rev");
  });

  it("a mix on the table's own revenue line has no such note", () => {
    const plain = defaultFormat({ company: "Made-up Cases", lines, links, plan, pnlSpec: null, base: "FY27-Q2" });
    const s = buildSheet({ format: { ...plain.format, images: "two" }, company: "Made-up Cases", business: null, lines, links, base: "FY27-Q2" });
    expect(s.mixes[0]?.scope).toBeNull();
  });
});

describe("a quarter the Numbers page works out", () => {
  const Q = ["FY26-Q1", "FY26-Q4", "FY27-Q1"];
  const row = (vals: (number | null)[]): TableRow[] => [{ id: "sc:op", cells: vals.map((v) => ({ value: v, how: v == null ? null : "Derived: Sales − Expenses", issue: false })) } as unknown as TableRow];
  const eb = (v: (number | null)[]) => ({ ...line("e", "EBITDA", [], { std: "EBITDA" }), values: Object.fromEntries(Q.flatMap((p, i) => (v[i] == null ? [] : [[p, v[i] as number]]))) });
  it("fills the line's gap where the standard row is the line's own figure elsewhere, marked worked out", () => {
    const [l] = fillFromStandard([eb([null, null, 7])], Q, row([4, 5, 7]));
    expect(l?.values).toEqual({ "FY26-Q1": 4, "FY26-Q4": 5, "FY27-Q1": 7 });
    expect(l?.filled).toEqual({ "FY26-Q1": "Sales − Expenses", "FY26-Q4": "Sales − Expenses" });
    const s = buildSheet({ format: defaultFormat({ company: "X", lines: [line("r", "Revenue", [], { std: "REV_OPS" }), l as StatementLine], links: [], plan: null, pnlSpec: null, base: "FY27-Q1" }).format, company: "X", business: null, lines: [l as StatementLine], links: [], base: "FY27-Q1" });
    expect(s.footnote).toContain("worked out as on the Numbers page: Sales − Expenses.");
  });
  it("leaves the line alone where the standard row is another figure (another definition) or never meets it", () => {
    const other = eb([null, null, 7]);
    expect(fillFromStandard([other], Q, row([4, 5, 9]))[0]).toBe(other);
    const never = eb([null, null, null]);
    expect(fillFromStandard([never], Q, row([4, 5, 7]))[0]).toBe(never);
  });
});
