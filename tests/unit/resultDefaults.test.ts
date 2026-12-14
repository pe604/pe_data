// Company default result formats (SPEC §15.24): what changed, in words; what a new quarter starts from; the v2 Excel
// rows. Made-up companies and figures only.
import { describe, expect, it } from "vitest";
import { defaultFormat } from "@/lib/domain/defaultResultFormat";
import { carryForward, defaultDiff, diffSummary, isQuarterOnlyLabel, sameDefault } from "@/lib/domain/resultDefaults";
import { resultFormatV2Z, type ResultFormatV2 } from "@/lib/domain/resultFormat";
import { buildSheet } from "@/lib/domain/resultSheet";
import { sheetToBuilt } from "@/lib/domain/resultSheetExcel";
import { fasteners, threads, type ResultFixture } from "../fixtures/resultSheets";

const fmt = (fx: ResultFixture): ResultFormatV2 => defaultFormat({ company: fx.name, lines: fx.lines, links: fx.links, plan: fx.plan, pnlSpec: null, base: fx.base }).format;
const sheetOf = (fx: ResultFixture, f: ResultFormatV2) => buildSheet({ format: f, company: fx.name, business: fx.business, lines: fx.lines, links: fx.links, base: fx.base, issueKeys: new Set() });

describe("carryForward", () => {
  it("keeps rows, compare, mix, metrics, images and labels; drops the edited headline, essence and quarter-only words", () => {
    const f = fmt(threads);
    const edited: ResultFormatV2 = {
      ...f,
      headline: "A made-up headline.",
      essence: "A made-up essence.",
      images: "two",
      labels: { "row:x": "Net sales", "mix-shift:mix-1": "Web up.", "metric-sub:m-units": "a note", period: "Q2", footnote2: "n", footnote: "Kept." },
    };
    const next = carryForward(edited);
    expect(next.headline).toBeNull();
    expect(next.essence).toBeNull();
    expect(next.images).toBe("two");
    expect(next.rows).toEqual(f.rows);
    expect(next.compare).toEqual(f.compare);
    expect(next.mix).toEqual(f.mix);
    expect(next.metrics).toEqual(f.metrics);
    expect(next.labels).toEqual({ "row:x": "Net sales", footnote: "Kept." });
    expect(() => resultFormatV2Z.parse(next)).not.toThrow();
  });

  it("knows which labels belong to one quarter", () => {
    expect(["mix-shift:a", "metric-sub:b", "period", "footnote2"].every(isQuarterOnlyLabel)).toBe(true);
    expect(["row:a", "margin:a", "mix:a", "metric:a", "footnote", "group:Balance sheet", "subtitle2"].some(isQuarterOnlyLabel)).toBe(false);
  });
});

describe("defaultDiff", () => {
  const f = fmt(fasteners);
  const find = (label: RegExp) => {
    const r = f.rows.find((x) => label.test(x.label));
    if (!r) throw new Error(`no row ${label}`);
    return r;
  };

  it("says nothing for the same format, or one that differs only in its headline", () => {
    expect(defaultDiff(f, f)).toEqual([]);
    expect(defaultDiff(f, { ...f, headline: "Edited." })).toEqual([]);
    expect(sameDefault(f, { ...f, headline: "Edited.", labels: { "mix-shift:x": "y" } })).toBe(true);
    expect(diffSummary([])).toBe("No changes");
  });

  it("names added, hidden, shown, renamed and margin rows in words", () => {
    const emp = find(/^Employee/);
    const ebitda = find(/^EBITDA$/);
    const to: ResultFormatV2 = {
      ...f,
      rows: [
        ...f.rows.map((r) => (r.id === emp.id ? { ...r, hidden: true } : r.id === ebitda.id ? { ...r, showMargin: !r.showMargin } : r)),
        { id: "l-cm3", kind: "line", lineId: "cm3", label: "CM3", style: "key", showMargin: true, open: null, hidden: false },
      ],
      labels: { [`row:${find(/^Other expenses/).id}`]: "Other costs" },
    };
    const words = defaultDiff(f, to);
    expect(words).toContain("adds CM3 and its margin");
    expect(words).toContain(`hides ${emp.label}`);
    expect(words).toContain(ebitda.showMargin ? "drops EBITDA margin" : "adds EBITDA margin");
    expect(words).toContain("renames Other expenses to Other costs");
    expect(diffSummary(words)).toMatch(/^Adds CM3 and its margin; /);
  });

  it("names compare, columns, images, mix and metrics changes", () => {
    const t = fmt(threads);
    const to: ResultFormatV2 = {
      ...t,
      compare: ["sameQuarterLastYear"],
      compareShows: "changeOnly",
      images: "two",
      mix: t.mix.slice(0, 1),
      metrics: t.metrics.filter((m) => m.id !== "m-units"),
    };
    const words = defaultDiff(t, to);
    expect(words).toContain("compares with same quarter last year");
    expect(words).toContain("columns show change only");
    expect(words).toContain("Image 2 now always on");
    expect(words.find((w) => w.startsWith("mix: drops"))).toBe(`mix: drops ${t.mix[1]?.title}`);
    expect(words).toContain("metrics: drops Units sold");
  });

  it("notices a reorder", () => {
    const rows = [...f.rows];
    const [a, b] = [rows.findIndex((r) => !r.hidden), rows.findIndex((r, i) => !r.hidden && i > rows.findIndex((x) => !x.hidden))];
    const ra = rows[a];
    const rb = rows[b];
    if (!ra || !rb) throw new Error("rows");
    rows[a] = rb;
    rows[b] = ra;
    expect(defaultDiff(f, { ...f, rows })).toEqual(["reorders the lines"]);
  });
});

describe("sheetToBuilt (the v2 Excel rows)", () => {
  it("keeps the compare columns and rows, with money and margins as numbers", () => {
    const f = fmt(fasteners);
    const s = sheetOf(fasteners, f);
    const b = sheetToBuilt(s);
    expect(b.headers).toEqual([s.current, ...s.columns.flatMap((c) => [c.figure, c.change])]);
    expect(b.change).toEqual([false, ...s.columns.flatMap(() => [false, true])]);
    const rows = b.tables[0]?.rows ?? [];
    expect(rows.map((r) => r.label)).toEqual(s.rows.map((r) => r.label));
    const rev = rows[0];
    expect(rev?.style).toBe("key");
    expect(rev?.cells[0]?.value).toBe(134.2);
    expect(rev?.cells[2]?.text).toBe(s.rows[0]?.compares[0]?.change.text);
    const margin = rows.find((r) => r.pct);
    expect(margin?.style).toBe("sub");
    expect(typeof margin?.cells[0]?.value).toBe("number");
    expect(b.notes[0]).toBe(s.footnote);
    expect(b.title).toBe(`Made-up Fasteners · quarterly result · ${s.periodLabel}`);
  });

  it("change only: the current figure, then a change per compare", () => {
    const f = { ...fmt(fasteners), compareShows: "changeOnly" as const };
    const s = sheetOf(fasteners, f);
    const b = sheetToBuilt(s);
    expect(b.headers).toEqual([s.current, ...s.columns.map((c) => c.change)]);
    expect(b.tables[0]?.rows[0]?.cells).toHaveLength(1 + s.columns.length);
  });
});

describe("defaultFormat: parts behind Open", () => {
  it("the recommended format keeps a row's breakup behind its Open control, not as rows of their own", () => {
    const fx: ResultFixture = { ...threads, plan: null };
    const { format, source } = defaultFormat({ company: fx.name, lines: fx.lines, links: fx.links, plan: null, pnlSpec: null, base: fx.base });
    expect(source).toBe("recommended");
    const lineIds = format.rows.flatMap((r) => (r.kind === "line" ? [r.lineId] : []));
    expect(lineIds).toContain("rev");
    for (const part of ["web", "mkt", "qc", "trunk", "vest"]) expect(lineIds).not.toContain(part);
    // Without the links, the same lines stay rows.
    const flat = defaultFormat({ company: fx.name, lines: fx.lines, links: [], plan: null, pnlSpec: null, base: fx.base }).format;
    expect(flat.rows.some((r) => r.kind === "line" && r.lineId === "web")).toBe(true);
  });
});
