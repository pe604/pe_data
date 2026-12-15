// The Numbers P&L as Screener's company page works it (2026-12-14): Sales + opens its growth, every cost row carries its
// % of revenue, Other income + splits recurring from exceptional, Net profit + shows the profit without exceptional items
// and its growth, a Segments view replaces the table with one block per split, a source row names each column's file,
// and the annual view gets a TTM column and growth boxes. The Company view walks the company's own business map (its
// P&L setting) from revenue down to EBITDA, then the standard rows below EBITDA. Pure: no React, no Prisma.

import { basisOf, grainOf, type BasisSetting } from "./basis";
import { normName, type FlowSplitMap } from "./moneyFlowMaps";
import { specHeadlines, specRows, specTableRows, type PnlSpec, type PnlSpecRow } from "./pnlSpec";
import { endMonth, figure, periodBefore, quarterOfMonth, type Cell, type StatementLine, type TableRow } from "./statements";

/** Two figures tie within this (₹ Cr, rounded to the paisa crore) */
export const VIEW_TIE = 0.02;
const blank = (how: string | null = null): Cell => ({ value: null, how, issue: false });
const num = (c: Cell | undefined): number | null => (c && c.value !== null && c.value !== undefined && Number.isFinite(c.value) ? c.value : null);

/** Periods back to the same period a year earlier: 4 quarters, 12 months, 2 halves, 1 year. */
export function yearBack(p: string): number {
  const g = grainOf(p);
  return g === "Q" ? 4 : g === "M" ? 12 : g === "H" ? 2 : 1;
}

/**
 * Growth on the same period a year before (quarters and months: YoY; years: growth), as a row's cells: blank where the
 * earlier period is not among `periods`, n.m. across a basis break or from a zero or negative base.
 */
export function growthCells(cells: readonly Cell[], periods: readonly string[], basis: BasisSetting | null, what = "the same period a year before"): Cell[] {
  return periods.map((p, i) => {
    const prev = periodBefore(p, yearBack(p));
    const j = prev ? periods.indexOf(prev) : -1;
    const a = num(cells[i]);
    const b = j >= 0 ? num(cells[j]) : null;
    if (a === null || b === null) return blank(j < 0 ? "No figure for the same period a year before on view" : null);
    if (prev && basisOf(basis, p) !== basisOf(basis, prev)) return { value: null, how: "n.m.: the basis changes", issue: false, nm: true };
    if (b <= 0) return { value: null, how: "n.m.: from a zero or negative base", issue: false, nm: true };
    return { value: (a / b - 1) * 100, how: `On ${what}`, issue: false };
  });
}

/** Each cell's % of revenue (a ratio of sums: the column's cost over the column's revenue), and the TTM's. */
export function withShare(r: TableRow, sales: TableRow): TableRow {
  const cells = r.cells.map((c, i) => {
    const v = num(c);
    const s = num(sales.cells[i]);
    return { ...c, share: v !== null && s !== null && s > 0 ? (v / s) * 100 : null };
  });
  const ttmShare = r.ttm !== null && sales.ttm !== null && sales.ttm > 0 ? (r.ttm / sales.ttm) * 100 : null;
  return { ...r, cells, ttmShare };
}

const row = (r: Partial<TableRow> & Pick<TableRow, "id" | "label" | "cells">): TableRow => ({
  unit: "INR_CR",
  unitLabel: null,
  kind: "FLOW",
  depth: 0,
  key: false,
  children: [],
  parent: null,
  group: "",
  ttm: null,
  ...r,
});

/** A row and everything under it, in order. */
function subtree(rows: readonly TableRow[], id: string): TableRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: TableRow[] = [];
  const seen = new Set<string>();
  const walk = (x: string) => {
    const r = byId.get(x);
    if (!r || seen.has(x)) return;
    seen.add(x);
    out.push(r);
    for (const c of r.children) walk(c);
  };
  walk(id);
  return out;
}

// ─── Segments ───────────────────────────────────────────────────────────────

export interface SegmentPart {
  label: string;
  cells: Cell[];
  /** Growth on the same period a year before (worked out over every period built, so the first columns have one) */
  growth?: Cell[];
}
export interface SegmentMenu {
  id: string;
  /** "Channel", "Product", "Cluster", or the row split ("Revenue – goods split") */
  label: string;
  /** The block's title: "Revenue by channel", "Revenue – goods split" */
  title: string;
  parts: SegmentPart[];
  /** The base less the parts, every period, where they don't add up in some period (else null) */
  unrec: Cell[] | null;
  /** What the parts add up to: revenue, or one of its own lines ("Stay revenue") where the parts are that line's */
  base: { label: string; cells: Cell[] };
  /** Segment result or contribution, per part (only where the file has it), named by its section */
  results: { title: string; parts: SegmentPart[] } | null;
  /** Capital employed per part (only where the file has it) */
  capital: SegmentPart[] | null;
}

const BUILD = /\b(gmv|gross (sales|revenue)|less|discount|returns?|cancell?ations?|gst|sales after|total sales)\b/i;
// A balancing line (revenue less the parts) is never a segment: the gap row is worked out here (G22).
const REST = /^unreconciled|^other breakdowns$|^unallocated\b|\bbalancing\b/i;

function partsOf(rows: readonly TableRow[], parentId: string): TableRow[] {
  return rows.filter((r) => r.parent === parentId && r.kind === "FLOW" && r.unit === "INR_CR" && !REST.test(r.label.trim()) && !BUILD.test(r.label) && !r.id.endsWith(":other") && !/:(note|unrec|qsum)$/.test(r.id));
}

function menuLabel(parts: readonly string[], splits: readonly FlowSplitMap[]): string | null {
  const names = parts.map(normName);
  for (const s of splits) {
    const sn = s.parts.map((p) => normName(p.name));
    const hits = names.filter((n) => sn.some((x) => x === n || (x.length > 3 && (n.includes(x) || x.includes(n))))).length;
    if (hits >= Math.max(2, Math.ceil(names.length / 2))) return cap(s.label.replace(/^revenue by\s+/i, ""));
  }
  return null;
}
const cap = (s: string) => (s ? s[0]?.toUpperCase() + s.slice(1) : s);

/**
 * The ways revenue splits, from the P&L rows under Sales (the company's own rows: its channels, units or streams; and
 * each "By …" breakdown under Other breakdowns), best first. Parts must add up to revenue, else an Unreconciled row.
 * Segment results and capital employed come from the files' own sections, matched to the parts by name.
 */
export function segmentMenus(rows: readonly TableRow[], periods: readonly string[], lines: readonly StatementLine[], splits: readonly FlowSplitMap[] = [], basis: BasisSetting | null = null): SegmentMenu[] {
  const g = (p: SegmentPart): SegmentPart => ({ ...p, growth: growthCells(p.cells, periods, basis) });
  const sales = rows.find((r) => r.id === "sc:sales");
  if (!sales) return [];
  const out: SegmentMenu[] = [];
  const direct = partsOf(rows, "sc:sales");
  const gapsTo = (base: TableRow, parts: readonly SegmentPart[]) =>
    periods.map((_, i) => {
      const s = num(base.cells[i]);
      const vs = parts.map((x) => num(x.cells[i]));
      if (s === null || vs.every((v) => v === null)) return null;
      return s - vs.reduce<number>((a, v) => a + (v ?? 0), 0);
    });
  const worst = (gs: (number | null)[]) => (gs.some((x) => x !== null) ? Math.max(...gs.map((x) => Math.abs(x ?? 0))) : Infinity);
  // own: the row the parts are under (its own split: they add up to it); else revenue, or one of revenue's own lines.
  const make = (id: string, named: string | null, ps: TableRow[], own: TableRow | null) => {
    if (ps.length < 2) return;
    // A "Less:" row beside the parts (sales returns) is taken away: a part with its sign (2026-12-14).
    const less = rows.filter((r) => r.parent === ps[0]?.parent && /^less\b/i.test(r.label.trim()) && r.unit === "INR_CR" && r.kind === "FLOW" && r.cells.some((c) => num(c) !== null));
    const parts = [...ps.map((r) => ({ label: r.label, cells: r.cells })), ...less.map((r) => ({ label: r.label, cells: r.cells.map((c) => (num(c) === null ? c : { ...c, value: -(num(c) as number) })) }))];
    // The base: revenue, unless the parts are one of revenue's own lines (they tie to it, not to revenue).
    let base: TableRow = own ?? sales;
    let gs = gapsTo(base, parts);
    if (!own && worst(gs) > VIEW_TIE)
      for (const d of direct) {
        if (ps.some((x) => x.id === d.id)) continue;
        const g2 = gapsTo(d, parts);
        if (worst(g2) <= VIEW_TIE) {
          base = d;
          gs = g2;
          break;
        }
      }
    const baseLabel = base === sales ? "Revenue" : base.label;
    const gaps = gs.map((g) => (g === null ? blank() : { value: Math.abs(g) <= VIEW_TIE ? 0 : g, how: `${cap(baseLabel)} less the parts`, issue: false }));
    const results = segmentResults(parts, periods, lines);
    const label = named ?? (base === sales ? "Revenue split" : `${base.label} split`);
    out.push({
      id,
      label,
      title: named ? `${baseLabel} by ${named.toLowerCase()}` : label,
      parts: parts.map(g),
      unrec: gs.some((x) => x !== null && Math.abs(x) > VIEW_TIE) ? gaps : null,
      base: { label: baseLabel, cells: base.cells },
      results: results ? { ...results, parts: results.parts.map(g) } : null,
      capital: segmentCapital(parts, periods, lines),
    });
  };
  make("seg:main", menuLabel(direct.map((r) => r.label), splits), direct, null);
  // Every other row under Sales that splits into parts of its own (2026-12-14: goods by meter type, a product line by
  // product, "By cluster" under Other breakdowns): one menu each, the parts adding up to that row.
  for (const r of subtree(rows, "sc:sales")) {
    if (r.id === "sc:sales" || r.kind !== "FLOW" || r.unit !== "INR_CR" || REST.test(r.label.trim()) || /:(note|unrec|qsum)$/.test(r.id)) continue;
    const ps = partsOf(rows, r.id);
    if (ps.length < 2) continue;
    const by = /^by\s+/i.test(r.label) ? cap(r.label.replace(/^by\s+/i, "")) : null;
    if (!by && !r.cells.some((c) => num(c) !== null)) continue;
    make(`seg:${r.id}`, by ?? menuLabel(ps.map((x) => x.label), splits), ps, by ? null : r);
  }
  return out;
}

const RESULT_SECTION: [RegExp, number][] = [
  [/segment results?/i, 5],
  [/\bcm ?3\b.*\bby\b|contribution 3/i, 4],
  [/\bcm ?2\b.*\bby\b|contribution 2/i, 3],
  [/\bcm ?1\b.*\bby\b|contribution 1|contribution by/i, 2],
  [/gross margin by|gross profit by/i, 1],
];

function matchLines(parts: readonly SegmentPart[], pool: readonly StatementLine[]): (StatementLine | null)[] {
  return parts.map((p) => pool.find((l) => normName(l.label) === normName(p.label)) ?? null);
}

function segmentResults(parts: readonly SegmentPart[], periods: readonly string[], lines: readonly StatementLine[]): SegmentMenu["results"] {
  const money = lines.filter((l) => l.entity === "" && l.unit === "INR_CR" && l.kind !== "RATIO");
  const bySection = new Map<string, StatementLine[]>();
  for (const l of money) bySection.set(l.section, [...(bySection.get(l.section) ?? []), l]);
  const ranked = [...bySection.keys()].map((s) => ({ s, rank: RESULT_SECTION.find(([re]) => re.test(s))?.[1] ?? 0 })).filter((x) => x.rank > 0).sort((a, b) => b.rank - a.rank);
  for (const { s } of ranked) {
    const hit = matchLines(parts, bySection.get(s) ?? []);
    if (hit.filter(Boolean).length < Math.max(2, Math.ceil(parts.length / 2))) continue;
    const ps = parts.map((p, k) => ({ label: p.label, cells: periods.map((pp) => { const l = hit[k]; const f = l ? figure(l, pp) : null; return f ? { value: f.value, how: f.how, issue: false } : blank(); }) }));
    if (ps.some((p) => p.cells.some((c) => c.value !== null))) return { title: s, parts: ps };
  }
  return null;
}

function segmentCapital(parts: readonly SegmentPart[], periods: readonly string[], lines: readonly StatementLine[]): SegmentPart[] | null {
  const pool = lines.filter((l) => l.entity === "" && l.unit === "INR_CR" && /capital employed/i.test(l.section));
  if (!pool.length) return null;
  const hit = matchLines(parts, pool);
  if (hit.filter(Boolean).length < 2) return null;
  const ps = parts.map((p, k) => ({ label: p.label, cells: periods.map((pp) => { const l = hit[k]; const f = l ? figure(l, pp) : null; return f ? { value: f.value, how: f.how, issue: false } : blank(); }) }));
  return ps.some((p) => p.cells.some((c) => c.value !== null)) ? ps : null;
}

// ─── The standard view (Screener's rows) ────────────────────────────────────

const COST_IDS = new Set(["sc:exp", "sc:cogs", "sc:emp", "sc:oexp"]);
/** A statement's bridge rows that stay in the standard view: Total income, a consolidation adjustment (2026-12-14). */
const BRIDGE = /^total income\b|^consolidation adjustments?\b|^(less:?\s*)?(minority|non-?controlling) interests?\b/i;
/** Memo lines a P&L layout puts under Net profit (per the accounts, attributable, capital deployed): Business KPIs. */
export const MEMO = /\(per the accounts\)|\battributable\b|\bcapital deployed\b|\badvances? received\b|work-in-progress/i;

/**
 * The standard P&L rows as Screener's page opens them: Sales + is its growth (segments move to the Segments view);
 * Expenses + is its cost rows and the files' cost lines, each with its % of revenue (margin levels belong to the
 * Company view); Other income + is recurring and exceptional; Net profit + is the exceptional items after tax, the profit
 * without them and its growth. `periods` may hold earlier periods than those shown (for the growth): trim afterwards.
 */
export function screenerView(rows: readonly TableRow[], periods: readonly string[], basis: BasisSetting | null, grain: "M" | "Q" | "Y"): TableRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const sales = byId.get("sc:sales");
  if (!sales) return [...rows];
  const under = (rootId: string) => new Set(subtree(rows, rootId).map((r) => r.id).filter((x) => x !== rootId));
  const salesKids = under("sc:sales");
  const expKids = under("sc:exp");
  const drop = new Set<string>();
  // Where a kept row hangs when its own parent isn't on view (2026-12-14: nothing the column's file gives is lost, G25).
  const moveTo = new Map<string, string>();
  const money = (r: TableRow | undefined) => !!r && r.unit === "INR_CR" && r.kind === "FLOW";
  const container = (r: TableRow) => /^other breakdowns$/i.test(r.label.trim()) || r.id.endsWith(":other");
  // Sales: its own notes stay (another file's figure, the gaps). Rows that are a Segments menu's parts (or its base) go
  // there; every other line of the file under Sales (a GMV build-up, a lone breakdown) stays under Sales +, as given.
  const inMenu = new Set<string>();
  for (const id of [...salesKids, "sc:sales"]) {
    const r0 = byId.get(id);
    if (!r0 || (id !== "sc:sales" && (r0.kind !== "FLOW" || r0.unit !== "INR_CR" || REST.test(r0.label.trim()) || /:(note|unrec|qsum)$/.test(id)))) continue;
    const ps = partsOf(rows, id);
    if (ps.length >= 2) {
      inMenu.add(id);
      for (const x of ps) for (const y of subtree(rows, x.id)) inMenu.add(y.id);
    }
  }
  const OWN_S = "sc:sales:own";
  const salesOwn: TableRow[] = [];
  for (const id of salesKids) {
    if (id.startsWith("sc:sales:")) continue;
    const r = byId.get(id);
    if (!r || id === "sc:sales" || inMenu.has(id) || !money(r) || container(r) || REST.test(r.label.trim()) || /:(note|unrec|qsum)$/.test(id) || !r.cells.some((c) => num(c) !== null)) { drop.add(id); continue; }
    salesOwn.push(r);
  }
  for (const r of salesOwn) {
    const par = r.parent ? byId.get(r.parent) : undefined;
    if (!par || drop.has(par.id) || par.id === "sc:sales") moveTo.set(r.id, OWN_S);
  }
  // Expenses: margin levels and ratios are the Company view's, except gross profit (a row of its own below) whose cost
  // lines stay among the file's cost lines.
  const GP = /^(total\s+)?gross (profit|margin)\b/i;
  const gpLine = [...expKids].map((id) => byId.get(id)).find((r): r is TableRow => !!r && money(r) && GP.test(r.label.trim()));
  for (const id of expKids) {
    const r = byId.get(id);
    if (!r || id.startsWith("sc:")) continue;
    if (r.kind === "RATIO" || r.unit === "PCT") drop.add(id);
    else if (r === gpLine) drop.add(id);
    else if (r.key) for (const x of subtree(rows, id)) drop.add(x.id);
  }
  if (gpLine) for (const x of subtree(rows, gpLine.id)) if (x.id !== gpLine.id && x.parent === gpLine.id && money(x) && !x.key) { drop.delete(x.id); moveTo.set(x.id, "sc:exp"); }
  // Operating profit: a margin row the OPM row already gives.
  for (const id of under("sc:op")) {
    const r = byId.get(id);
    if (r && !id.startsWith("sc:") && (r.kind === "RATIO" || r.unit === "PCT")) drop.add(id);
  }
  // Other income and Net profit: rebuilt below. The files' lines that only repeat a standard row go; the rest stay
  // (2026-12-14): tax parts under Tax, exceptional items under Exceptional items, a statement's bridge rows (Total
  // income, a consolidation adjustment) and other lines where they are; memo lines go to Business KPIs.
  const scRows = rows.filter((r) => r.id.startsWith("sc:") && money(r));
  const repeats = (r: TableRow) => r.cells.every((c, i) => { const v = num(c); return v === null || scRows.some((s) => { const w = num(s.cells[i]); return w !== null && Math.abs(Math.abs(w) - Math.abs(v)) <= 0.011; }); });
  const TAXP = /\btax\b|provision(ing)? (of|for) earlier years|short ?\/? ?excess provision/i;
  const EXCP = /exceptional|extra-?ordinary|prior period/i;
  for (const id of [...under("sc:oi"), ...under("sc:pat")]) {
    const r = byId.get(id);
    if (!r || id.startsWith("sc:")) continue;
    if (!money(r) || container(r) || MEMO.test(r.label) || REST.test(r.label.trim()) || /:(note|unrec|qsum)$/.test(id) || repeats(r) || !r.cells.some((c) => num(c) !== null)) { drop.add(id); continue; }
    const par = r.parent ? byId.get(r.parent) : undefined;
    if (TAXP.test(r.label) && byId.has("sc:tax")) moveTo.set(id, "sc:tax");
    else if (EXCP.test(r.label)) moveTo.set(id, "sc:oi:exc");
    else if (!par || container(par)) moveTo.set(id, under("sc:pat").has(id) ? "sc:pat" : "sc:oi");
  }
  // Containers whose lines moved out go.
  for (const r of rows) if (!r.id.startsWith("sc:") && container(r) && !r.children.some((c) => !drop.has(c) && !moveTo.has(c))) drop.add(r.id);

  const growthLabel = grain === "Y" ? "Sales growth %" : "Sales growth, YoY %";
  const sGrowth = row({ id: "sc:sales:growth", label: growthLabel, unit: "PCT", kind: "MARGIN", depth: 1, parent: "sc:sales", cells: growthCells(sales.cells, periods, basis), note: "On the same period a year before; n.m. across a basis break" });
  const exc = byId.get("sc:exc");
  const oi = byId.get("sc:oi");
  const pat = byId.get("sc:pat");
  const pbt = byId.get("sc:pbt");
  const tax = byId.get("sc:tax");
  const extra = new Map<string, TableRow[]>();
  extra.set("sc:sales", [sGrowth, ...(salesOwn.some((r) => moveTo.get(r.id) === OWN_S) ? [row({ id: OWN_S, label: "Revenue lines as the company's file gives them", depth: 1, parent: "sc:sales", cells: periods.map(() => blank()), note: "The file's own lines under revenue that are not a segment split (a build-up from GMV, a lone breakdown)" })] : [])]);
  // Gross profit (the file's line, else Sales less cost of materials) with Gross margin % under it, and Net profit
  // margin % (2026-12-14): ratios of the column's own figures (the TTM's a ratio of the sums).
  const cogs = byId.get("sc:cogs");
  const ratioCells = (n: (i: number) => number | null, how: string) => periods.map((_, i) => {
    const a = n(i), b = num(sales.cells[i]);
    return a !== null && b !== null && b > 0 ? { value: (a / b) * 100, how, issue: false } : blank();
  });
  const gpCells: Cell[] = periods.map((_, i) => {
    const f = gpLine ? num(gpLine.cells[i]) : null;
    if (f !== null) return gpLine?.cells[i] as Cell;
    const c = cogs ? num(cogs.cells[i]) : null, sv = num(sales.cells[i]);
    return c !== null && sv !== null ? { value: sv - c, how: "Sales − Cost of materials", issue: false, derived: true } : blank();
  });
  const gpRows: TableRow[] = gpCells.some((c) => c.value !== null)
    ? [
        withShare(row({ id: "sc:gp", label: "Gross profit", depth: 0, key: false, children: ["sc:gpm"], cells: gpCells, note: gpLine ? "The file's gross profit; else Sales less cost of materials" : "Sales less cost of materials" }), sales),
        row({ id: "sc:gpm", label: "Gross margin %", unit: "PCT", kind: "MARGIN", depth: 1, parent: "sc:gp", cells: ratioCells((i) => num(gpCells[i]), "Gross profit ÷ Sales"), note: "Gross profit as a % of Sales" }),
      ]
    : [];
  if (oi) {
    extra.set("sc:oi", [
      row({ id: "sc:oi:normal", label: "Other income, recurring", depth: 1, parent: "sc:oi", cells: oi.cells.map((c) => ({ ...c })), ttm: oi.ttm, note: "Other income as the files give it; exceptional items sit in a row of their own" }),
      row({ id: "sc:oi:exc", label: "Exceptional items", depth: 1, parent: "sc:oi", cells: (exc?.cells ?? periods.map(() => blank())).map((c) => ({ ...c })), ttm: exc?.ttm ?? null, note: "Exceptional, extraordinary and prior-period items: never in other income, shown in their own row above PBT" }),
    ]);
  }
  if (pat) {
    const after = periods.map((_, i) => {
      const e = num(exc?.cells[i]);
      if (e === null) return blank();
      const b = num(pbt?.cells[i]);
      const t = num(tax?.cells[i]);
      const rate = b !== null && t !== null && b > 0 ? Math.min(1, Math.max(0, t / b)) : 0;
      return { value: e * (1 - rate), how: rate ? `Exceptional items less tax at the period's rate (${(rate * 100).toFixed(1)}%)` : "Exceptional items (no tax charge to apply)", issue: false };
    });
    const excl = periods.map((_, i) => {
      const p = num(pat.cells[i]);
      const a = num(after[i]);
      return p === null ? blank() : { value: p - (a ?? 0), how: a === null ? "No exceptional items" : "Net profit less exceptional items after tax", issue: false };
    });
    extra.set("sc:pat", [
      row({ id: "sc:pat:npm", label: "Net profit margin %", unit: "PCT", kind: "MARGIN", depth: 1, parent: "sc:pat", cells: ratioCells((i) => num(pat.cells[i]), "Net profit ÷ Sales") }),
      row({ id: "sc:pat:excat", label: "Exceptional items after tax", depth: 1, parent: "sc:pat", cells: after }),
      row({ id: "sc:pat:excl", label: "Profit excluding exceptional items", depth: 1, parent: "sc:pat", cells: excl }),
      row({ id: "sc:pat:growth", label: grain === "Y" ? "Profit growth %" : "Profit growth, YoY %", unit: "PCT", kind: "MARGIN", depth: 1, parent: "sc:pat", cells: growthCells(pat.cells, periods, basis) }),
    ]);
  }
  // The files' own cost lines (the MIS's) sit under one row of their own in Expenses, beside the three standard ones.
  const OWN = "sc:exp:own";
  const parentOf = (r: TableRow): string | null => {
    const m = moveTo.get(r.id);
    if (m) return m === "sc:exp" ? OWN : m;
    if (r.parent && drop.has(r.parent)) return expKids.has(r.id) ? (r.id.startsWith("sc:") ? "sc:exp" : OWN) : r.parent;
    if (r.parent === "sc:exp" && !r.id.startsWith("sc:")) return OWN;
    return r.parent;
  };
  const kept = rows.filter((r) => !drop.has(r.id));
  const ownTop = kept.filter((r) => parentOf(r) === OWN);
  const all: TableRow[] = [];
  for (const r of kept) {
    if (ownTop.length && r === ownTop[0]) all.push(row({ id: OWN, label: "Cost lines as the company's file gives them", depth: 1, parent: "sc:exp", cells: periods.map(() => blank()), note: "The company's own cost lines, each with its % of revenue" }));
    if (r.id === "sc:op") all.push(...gpRows);
    all.push(r, ...(extra.get(r.id) ?? []));
  }
  // The tree as it now stands: each row's parent, its children in order, its depth from the top.
  // Rows added here keep their own parent; the file's rows take the one worked out above.
  const par = new Map<string, string | null>(all.map((r) => [r.id, byId.get(r.id) === r ? parentOf(r) : r.parent]));
  const ids = new Set(all.map((r) => r.id));
  for (const [id, p0] of par) if (p0 && !ids.has(p0)) par.set(id, id.startsWith("sc:") ? null : expKids.has(id) ? OWN : under("sc:oi").has(id) ? "sc:oi" : under("sc:pat").has(id) ? "sc:pat" : "sc:sales");
  const kidsOf = new Map<string, string[]>();
  for (const r of all) { const p0 = par.get(r.id); if (p0) kidsOf.set(p0, [...(kidsOf.get(p0) ?? []), r.id]); }
  const byAll = new Map(all.map((r) => [r.id, r]));
  const out: TableRow[] = [];
  const emit = (id: string, depth: number) => {
    const r = byAll.get(id);
    if (!r) return;
    const parent = par.get(id) ?? null;
    let x: TableRow = { ...r, parent, depth, children: kidsOf.get(id) ?? [] };
    const inExp = COST_IDS.has(id) || expKids.has(id) || moveTo.has(id) || (!id.startsWith("sc:") && BRIDGE.test(r.label.trim()));
    if (inExp && x.unit === "INR_CR" && x.kind === "FLOW" && !/:(note|unrec|qsum)$/.test(id) && !x.cells.some((c) => c.share !== undefined)) x = withShare(x, sales);
    out.push(x);
    for (const k of x.children) emit(k, depth + 1);
  };
  for (const r of all) if (!par.get(r.id)) emit(r.id, 0);
  return out;
}

/**
 * Memo lines a P&L layout puts under Net profit (advances received, capital deployed, contract costs in work-in-progress,
 * a shareholder's attributable profit): not P&L rows, shown in Business KPIs (2026-12-14).
 */
export function memoRows(rows: readonly TableRow[]): TableRow[] {
  const pat = new Set(subtree(rows, "sc:pat").map((r) => r.id));
  return rows
    .filter((r) => pat.has(r.id) && !r.id.startsWith("sc:") && r.unit === "INR_CR" && MEMO.test(r.label))
    .map((r) => ({ ...r, id: `memo:${r.id}`, parent: null, depth: 0, children: [], key: false }));
}

// ─── The Company view (the company's business map) ──────────────────────────

/** The margin levels of a company's own P&L setting, revenue to EBITDA (bold rows in between). */
export function companyLevels(spec: PnlSpec | null, lines: readonly StatementLine[]): { levels: string[]; ownLevels: boolean } | null {
  if (!spec) return null;
  const h = specHeadlines(spec, lines);
  if (!h.revenue || !h.ebitda) return null;
  const top = spec.rows;
  const a = top.indexOf(h.revenue);
  const b = top.indexOf(h.ebitda);
  if (a < 0 || b <= a) return null;
  const levels = top.slice(a + 1, b).filter((r) => r.key && !r.ratio).map((r) => r.label);
  if (!levels.length) return null;
  // A company view of its own: a level beyond gross profit or margin (CM1, contribution, material margin, cluster…).
  return { levels, ownLevels: levels.some((l) => !/^\s*(total\s+)?gross (profit|margin)\b/i.test(l)) };
}

/**
 * The Company view: the company's P&L setting from revenue down to EBITDA (each margin level bold, its % of revenue
 * under it; each cost block a + row to its lines, with their % of revenue), then the standard rows from Other income
 * down. Where a column's EBITDA from the setting is missing or isn't the standard Operating profit (a period with only
 * a statement, or a file on another layout), the levels are blank with the reason and EBITDA is the standard one: one
 * EBITDA per company (G20). `lines` are the group's lines with the one-source plan applied.
 */
export function companyView(inp: {
  spec: PnlSpec;
  lines: readonly StatementLine[];
  periods: readonly string[];
  issues: ReadonlySet<string>;
  /** The standard view's rows over the same periods (screenerView's output) */
  std: readonly TableRow[];
  /** The kind of file each column's Sales came from (STATEMENT, MIS, RESULT) */
  salesSrc?: readonly (string | null)[];
  basis: BasisSetting | null;
  grain: "M" | "Q" | "Y";
  ttm: boolean;
  /** A group whose months and quarters up to `until` are its first entity's part (a recipe's part): that part's setting */
  part?: { spec: PnlSpec; until: string } | null;
  /** The money flow map's steps (block → level), to name a cost block the setting has no row for */
  steps?: readonly { block: string; after: string }[];
}): TableRow[] | null {
  const { spec, lines, periods, std } = inp;
  const h = specHeadlines(spec, lines);
  if (!h.revenue || !h.ebitda) return null;
  let all = specTableRows(spec, lines, periods, inp.issues, inp.ttm);
  const part = inp.part;
  if (part) {
    const idx = periods.flatMap((p, i) => (grainOf(p) !== "Y" && (endMonth(p) ?? "9999") <= part.until ? [i] : []));
    if (idx.length) {
      const pr = new Map(specTableRows(part.spec, lines, periods, inp.issues, false).map((r) => [r.id, r]));
      all = all.map((r) => {
        const q = pr.get(r.id);
        return q ? { ...r, cells: r.cells.map((c, i) => (idx.includes(i) ? (q.cells[i] as Cell) : c)) } : r;
      });
    }
  }
  const byId = new Map(all.map((r) => [r.id, r]));
  const top = spec.rows;
  const a = top.indexOf(h.revenue);
  const b = top.indexOf(h.ebitda);
  if (a < 0 || b <= a) return null;
  // A cost nested under a level (CM1 → Direct costs) is a block before that level.
  const COST = /\b(costs?|expenses?|marketing|commissions?|charges|spends?|fees?|salar(y|ies)|people|rent|incentives?)\b/i;
  const NOT_COST = /margin|contribution|profit|ebitda|revenue|income|\bcm ?\d/i;
  const walk: PnlSpecRow[] = [];
  const lifted = new Set<string>();
  for (const r of top.slice(a, b + 1).filter((x) => !x.ratio)) {
    if (r.key && r !== h.revenue && r !== h.ebitda) {
      const out = (r.children ?? []).filter((c) => !c.key && !c.ratio && COST.test(c.label) && !NOT_COST.test(c.label));
      for (const c of out) lifted.add(c.id);
      walk.push(...out, r);
    } else walk.push(r);
  }
  const stdRow = (id: string) => std.find((r) => r.id === id);
  const sales = stdRow("sc:sales");
  const op = stdRow("sc:op");
  const P = (id: string) => `co:${id}`;
  const rev = byId.get(h.revenue.id);
  const ebitda = byId.get(h.ebitda.id);
  if (!rev || !ebitda || !sales || !op) return null;
  // Columns where the setting's EBITDA is the standard one: the levels show; elsewhere they don't split.
  const split = periods.map((_, i) => {
    const e = num(ebitda.cells[i]);
    const o = num(op.cells[i]);
    return e !== null && o !== null && Math.abs(e - o) <= VIEW_TIE;
  });
  const why = (i: number) => {
    const s = inp.salesSrc?.[i];
    if (num(op.cells[i]) === null) return "No EBITDA for this period";
    return s === "STATEMENT" ? "The statement doesn't split it" : "This period's file doesn't split it this way";
  };
  // A column whose EBITDA isn't the setting's (no EBITDA, or another layout) still shows the cost lines and levels its
  // file gives (2026-12-14); only an audited year that doesn't split them stays blank.
  const open = (i: number) => split[i] || inp.salesSrc?.[i] !== "STATEMENT";
  const revCells = periods.map((_, i) => {
    const v = num(rev.cells[i]);
    const s = num(sales.cells[i]);
    if (open(i) && v !== null) return rev.cells[i] as Cell;
    return s !== null ? { ...(sales.cells[i] as Cell), how: sales.cells[i]?.how ?? "Sales, as the standard P&L reads it" } : blank(why(i));
  });
  const specById = new Map(specRows(spec.rows).map((r) => [r.id, r]));
  // A figure shows where the column splits the setting's way, or its file gives it; an audited year that doesn't split
  // it says so.
  const cellsOf = (r0: TableRow): Cell[] => r0.cells.map((c, i) => (split[i] ? (c as Cell) : open(i) ? (num(c) !== null ? (c as Cell) : blank(c.how ?? "No such line in this period's file")) : blank(why(i))));
  // A subtree of the setting as rows under `parent` (P ids, depth from it): money rows with their % of revenue, a
  // margin or rate of the setting's as a % row (2026-12-14: the revenue parts, a take rate, a margin on part of revenue).
  const subRows = (rootIds: readonly string[], parent: TableRow, base: TableRow): TableRow[] => {
    const res: TableRow[] = [];
    for (const rid of rootIds) {
      const t = subtree(all, rid);
      const d0 = (t[0]?.depth ?? 0) - (parent.depth + 1);
      for (const r0 of t) {
        if (r0.unit === "PCT" && r0.kind !== "RATIO") continue;
        // A ratio of the parent level over revenue repeats its % row.
        const ra = specById.get(r0.id)?.ratio;
        if (ra && ra.den === h.revenue?.id && `co:${ra.num}` === parent.id) continue;
        // A ratio behind "Other breakdowns" shows with the parts (the take rate).
        const lift = r0.kind === "RATIO" && !!r0.parent && r0.parent.endsWith(":other");
        let x: TableRow = { ...r0, id: P(r0.id), key: false, parent: r0.id === rid || lift ? parent.id : r0.parent ? P(r0.parent) : parent.id, depth: lift ? parent.depth + 1 : r0.depth - d0, children: r0.children.filter((c) => t.some((y) => y.id === c)).map(P), cells: cellsOf(r0) };
        if (x.unit === "INR_CR" && x.kind === "FLOW") x = withShare(x, base);
        res.push(x);
      }
    }
    // Lifted ratios: their parent row lists them; the Other breakdowns row no longer does.
    for (const x of res) if (x.kind === "RATIO" && x.parent === parent.id) parent.children = [...parent.children, x.id];
    for (const x of res) if (x.id.endsWith(":other")) x.children = x.children.filter((c) => res.some((y) => y.id === c && y.parent === x.id));
    return res.filter((x) => !(x.id.endsWith(":other") && !x.children.length));
  };
  const revRow: TableRow = { ...rev, id: P(rev.id), parent: null, depth: 0, key: true, children: [`${P(rev.id)}:growth`], cells: revCells, ttm: inp.ttm ? sales.ttm : null };
  const revenueBase: TableRow = { ...revRow };
  // The revenue's parts as the setting gives them (goods and services; CASE and AMC with the take rate), under its +.
  const revKids = (h.revenue.children ?? []).map((c) => c.id).concat((h.revenue.other ?? []).length ? [`${h.revenue.id}:other`] : []);
  const revParts = subRows(revKids, revRow, revenueBase);
  revRow.children = [...revRow.children, ...revParts.filter((x) => x.parent === revRow.id && x.kind !== "RATIO").map((x) => x.id), ...revRow.children.filter((c) => !c.endsWith(":growth") && !revParts.some((x) => x.id === c && x.kind !== "RATIO"))].filter((c, k, a) => a.indexOf(c) === k);
  const out: TableRow[] = [revRow, row({ id: `${P(rev.id)}:growth`, label: inp.grain === "Y" ? "Revenue growth %" : "Revenue growth, YoY %", unit: "PCT", kind: "MARGIN", depth: 1, parent: P(rev.id), cells: growthCells(revCells, periods, inp.basis) }), ...revParts];
  const pctRow = (r: TableRow, den: TableRow = revenueBase): TableRow =>
    row({
      id: `${r.id}:pct`,
      label: `${r.label.replace(/\s*\(.*\)\s*$/, "")} %${den === revenueBase ? "" : ` (of ${den.label.replace(/\s*\(.*\)\s*$/, "")})`}`,
      unit: "PCT",
      kind: "MARGIN",
      owner: r.id,
      cells: r.cells.map((c, i) => {
        const v = num(c);
        const s = num(den.cells[i]);
        return v !== null && s !== null && s > 0 ? { value: (v / s) * 100, how: `${r.label} ÷ ${den === revenueBase ? "revenue" : den.label}`, issue: false } : blank(c.how);
      }),
      ttm: r.ttm !== null && den.ttm !== null && den.ttm > 0 ? (r.ttm / den.ttm) * 100 : null,
    });
  // G19: each level is the level before less the cost blocks between; each block is its lines. Where the file's figures
  // don't do that, a named Unreconciled row shows the gap (never a figure changed).
  let level: TableRow = revRow;
  let blocks: TableRow[] = [];
  /** Blocks added on the way to the next level (another business's EBITDA), not taken away */
  const adds = new Set<string>();
  /** Most columns with figures tie (three in five; a file's own difference shows as its own Unreconciled gap) */
  const tiesAll = (g: (i: number) => number | null) => {
    const gs = periods.map((_, i) => (open(i) ? g(i) : null)).filter((x): x is number => x !== null);
    return gs.length > 0 && gs.filter((x) => Math.abs(x) <= VIEW_TIE).length >= 0.6 * gs.length;
  };
  /** A block of the setting (a row and its lines), as cost rows of this view */
  const blockRows = (id: string, check = true): TableRow[] => {
    const t = subtree(all, id).filter((r) => r.kind !== "RATIO" && r.unit !== "PCT");
    const d0 = t[0]?.depth ?? 0;
    const made = t.map((r0, k) => withShare({ ...r0, id: P(r0.id), key: false, parent: k === 0 ? null : r0.parent ? P(r0.parent) : null, depth: r0.depth - d0, children: r0.children.filter((c) => t.some((y) => y.id === c)).map(P), cells: cellsOf(r0) }, revenueBase));
    const head = made[0];
    // A cost block's lines add up to it, or the gap shows under it (another business's EBITDA is not a sum of its lines).
    const direct = made.filter((x) => x.parent === head?.id && x.label !== "Other breakdowns" && x.unit === "INR_CR");
    if (check && head && direct.length) {
      const gap = periods.map((_, i) => {
        const B = num(head.cells[i]);
        const vs = direct.map((d) => num(d.cells[i]));
        const g = !open(i) || B === null || vs.every((v) => v === null) ? null : B - vs.reduce<number>((a, v) => a + (v ?? 0), 0);
        return g !== null && Math.abs(g) > VIEW_TIE ? { value: g, how: "The figures as the file gives them don't add up by this much", issue: false } : blank();
      });
      if (gap.some((c) => c.value !== null)) {
        const u = withShare(row({ id: `${head.id}:unrec`, label: "Unreconciled (lines vs total)", depth: head.depth + 1, parent: head.id, cells: gap, note: "The block less its lines: the file's own figures" }), revenueBase);
        head.children = [...head.children, u.id];
        made.push(u);
      }
    }
    return made;
  };
  // The first level built on one part of revenue, not all of it (CASE net revenue less direct costs = CASE CM1, the AMC's
  // revenue outside it): that part is the level the costs come off, shown bold with its share of revenue.
  let baseRow: TableRow | null = null;
  {
    const k1 = walk.findIndex((r, k) => k > 0 && ((r.key && !lifted.has(r.id)) || r === h.ebitda));
    const l1 = k1 > 0 && walk[k1] !== h.ebitda ? byId.get((walk[k1] as PnlSpecRow).id) : undefined;
    const bs = walk.slice(1, Math.max(k1, 1)).map((r) => byId.get(r.id));
    const gapFrom = (b: TableRow) => (i: number) => {
      const B = num(b.cells[i]);
      const L = l1 ? num(l1.cells[i]) : null;
      const cs = bs.map((x) => (x ? num(x.cells[i]) : null));
      return B === null || L === null || !cs.length || cs.some((c) => c === null) ? null : B - cs.reduce<number>((a, c) => a + (c ?? 0), 0) - L;
    };
    // How many columns tie, of those with figures.
    const tieCount = (g: (i: number) => number | null) => {
      const gs = periods.map((_, i) => (open(i) ? g(i) : null)).filter((x): x is number => x !== null);
      return { n: gs.length, ties: gs.filter((x) => Math.abs(x) <= VIEW_TIE).length };
    };
    const whole = tieCount(gapFrom(rev));
    if (l1 && bs.length && whole.ties < 0.8 * whole.n) {
      // The part ties where the whole doesn't, in most columns (before the other business began, both tie).
      const part = (h.revenue.children ?? []).filter((c) => !c.ratio && !c.key).map((c) => byId.get(c.id)).find((b): b is TableRow => {
        if (!b || b.unit !== "INR_CR") return false;
        const t = tieCount(gapFrom(b));
        return t.ties > whole.ties && t.ties >= 0.6 * t.n;
      });
      if (part) {
        baseRow = { ...part, id: `${P(part.id)}:base`, label: part.label, key: true, parent: null, depth: 0, children: [], cells: cellsOf(part), note: "The part of revenue the margin levels below are built on; the rest comes back as its own block before EBITDA" };
        out.push(baseRow, pctRow(baseRow));
        level = baseRow;
      }
    }
  }
  const gapCells = (f: (i: number) => number | null, toEbitda = false) => periods.map((_, i) => {
    const g = open(i) ? f(i) : null;
    // Into EBITDA where the column's EBITDA is the standard Operating profit, not the setting's own: says so.
    const how = toEbitda && !split[i] ? "The file's level less costs against the standard Operating profit (this period's file gives another EBITDA, or none)" : "The figures as the file gives them don't add up by this much";
    return g !== null && Math.abs(g) > VIEW_TIE ? { value: g, how, issue: false } : blank();
  });
  for (const s of walk.slice(1)) {
    const base = byId.get(s.id);
    if (!base) continue;
    const isEbitda = s === h.ebitda;
    // EBITDA is a level: what makes it is the walk above (its "incl. other income" breakdowns are not shown).
    const liftedHere = new Set(lifted.has(s.id) ? [] : base.children.filter((c) => lifted.has(c)).flatMap((c) => subtree(all, c).map((y) => y.id)));
    // A margin of the setting's on part of revenue (material margin on goods) stays; the level's own % over revenue is
    // its % row.
    const ownRatio = (r: TableRow) => {
      const ra = specById.get(r.id)?.ratio;
      return !!ra && ra.num === s.id && ra.den === h.revenue?.id;
    };
    const tree = isEbitda ? [base] : subtree(all, s.id).filter((r) => (r.kind === "RATIO" ? !ownRatio(r) : r.unit !== "PCT") && !liftedHere.has(r.id));
    const made: TableRow[] = [];
    for (const r0 of tree) {
      const root = r0.id === s.id;
      let cells = cellsOf(r0);
      if (isEbitda && root) cells = op.cells.map((c, i) => (split[i] ? (r0.cells[i] as Cell) : { ...c, how: c.how ?? "Operating profit, as the standard P&L reads it" }));
      const kids = r0.children.filter((c) => tree.some((x) => x.id === c)).map(P);
      const d0 = tree[0]?.depth ?? 0;
      let x: TableRow = { ...r0, id: P(r0.id), parent: root ? null : r0.parent ? P(r0.parent) : null, depth: root ? 0 : r0.depth - d0, children: kids, cells, ttm: isEbitda && root ? op.ttm : r0.ttm };
      const isLevel = root && ((s.key && !lifted.has(s.id)) || isEbitda);
      if (isLevel) x = { ...x, key: true };
      else {
        if (root) x = { ...x, key: false };
        if (x.unit === "INR_CR" && x.kind === "FLOW") x = withShare(x, revenueBase);
      }
      made.push(x);
    }
    const head = made[0] as TableRow;
    // A setting whose levels are one business's (CASE CM1 on CASE net revenue): before EBITDA, the costs of that
    // business's EBITDA are its block, and each other business's EBITDA is a block of its own, added (2026-12-14).
    if (isEbitda && baseRow) {
      const kids = (h.ebitda.children ?? []).filter((c) => !c.ratio && !c.key);
      const lv = level;
      const own = kids.find((x) => {
        const costs = (x.children ?? []).filter((c) => !c.ratio && COST.test(c.label) && !NOT_COST.test(c.label));
        const xr = byId.get(x.id);
        return !!xr && costs.length > 0 && tiesAll((i) => {
          const X = num(xr.cells[i]);
          const L = num(lv.cells[i]);
          const cs = costs.map((c) => num(byId.get(c.id)?.cells[i]));
          return X === null || L === null || cs.some((c) => c === null) ? null : L - cs.reduce<number>((a, c) => a + (c ?? 0), 0) - X;
        });
      });
      if (own) {
        for (const o of kids.filter((x) => x !== own)) {
          const rows = blockRows(o.id, false);
          const h0 = rows[0];
          if (!h0) continue;
          h0.label = `${h0.label} (its own block, added)`;
          out.push(...rows);
          blocks.push(h0);
          adds.add(h0.id);
        }
        for (const c of (own.children ?? []).filter((c) => !c.ratio && COST.test(c.label) && !NOT_COST.test(c.label))) {
          const rows = blockRows(c.id);
          if (!rows[0]) continue;
          out.push(...rows);
          blocks.push(rows[0]);
        }
      }
    }
    if (head.key && !blocks.length) {
      // No cost row before this level in the setting (a villa operator's owner share): worked out, named from the money
      // flow map where it names it.
      const lv = level;
      const step = inp.steps?.find((st) => normName(st.after) === normName(head.label) || normName(head.label).includes(normName(st.after)) || normName(st.after).includes(normName(head.label)));
      const cells = periods.map((_, i) => {
        const L = num(head.cells[i]);
        const Pv = num(lv.cells[i]);
        return open(i) && !(isEbitda && !split[i]) && L !== null && Pv !== null ? { value: Pv - L, how: `${lv.label} less ${head.label}: the file gives no line for it`, issue: false } : blank(open(i) ? null : why(i));
      });
      if (cells.some((c) => c.value !== null && Math.abs(c.value) > VIEW_TIE)) {
        const w = withShare(row({ id: `${head.id}:before`, label: `${step ? step.block : `Costs before ${head.label}`}, worked out`, cells, note: "Worked out: the level before less this level (the file has no line for it)" }), revenueBase);
        out.push(w);
        blocks.push(w);
      }
    }
    if (head.key && blocks.length && !blocks.some((b) => b.id.endsWith(":before"))) {
      // A column whose file gives none of the cost lines before this level: the costs, worked out, in a row of their
      // own (the level before less this level), not an Unreconciled gap.
      const lv = level;
      const bl = blocks;
      const cells = periods.map((_, i) => {
        const L = num(head.cells[i]);
        const Pv = num(lv.cells[i]);
        return open(i) && !(isEbitda && !split[i]) && L !== null && Pv !== null && bl.every((b) => num(b.cells[i]) === null) ? { value: Pv - L, how: `${lv.label} less ${head.label}: this period's file gives none of the cost lines`, issue: false } : blank();
      });
      if (cells.some((c) => c.value !== null && Math.abs(c.value) > VIEW_TIE)) {
        const w = withShare(row({ id: `${head.id}:before`, label: `Costs before ${head.label.replace(/\s*\(.*\)\s*$/, "")}, worked out`, cells, note: "Worked out where the file splits no costs: the level before less this level" }), revenueBase);
        out.push(w);
        blocks.push(w);
      }
    }
    if (head.key) {
      const prev = level;
      const costs = blocks;
      // Into EBITDA only where it is the setting's own (elsewhere it is the standard Operating profit).
      const gap = gapCells((i) => {
        const L = num(head.cells[i]);
        const Pv = num(prev.cells[i]);
        if (L === null || Pv === null) return null;
        // No cost line between in this column's file: nothing to reconcile (the costs are blank, not a gap).
        if (costs.length && costs.every((b) => num(b.cells[i]) === null)) return null;
        return Pv - costs.reduce((a, b) => a + (adds.has(b.id) ? -1 : 1) * (num(b.cells[i]) ?? 0), 0) - L;
      }, isEbitda);
      if (gap.some((c) => c.value !== null)) out.push(withShare(row({ id: `${head.id}:unrec`, label: `Unreconciled (${prev.label.replace(/\s*\(.*\)\s*$/, "")} less costs vs ${head.label.replace(/\s*\(.*\)\s*$/, "")})`, cells: gap, note: "The level before, less the cost blocks between, less this level: the file's own figures" }), revenueBase));
      out.push(head, pctRow(head, baseRow && !isEbitda ? baseRow : revenueBase), ...made.slice(1));
      level = head;
      blocks = [];
    } else {
      // A block with lines under it: the lines add up to it, or the gap shows under it.
      const direct = made.filter((x) => x.parent === head.id && x.label !== "Other breakdowns" && x.unit === "INR_CR");
      if (direct.length) {
        const gap = gapCells((i) => {
          const B = num(head.cells[i]);
          const vs = direct.map((d) => num(d.cells[i]));
          return B === null || vs.every((v) => v === null) ? null : B - vs.reduce<number>((a, v) => a + (v ?? 0), 0);
        });
        if (gap.some((c) => c.value !== null)) {
          const u = withShare(row({ id: `${head.id}:unrec`, label: "Unreconciled (lines vs total)", depth: head.depth + 1, parent: head.id, cells: gap, note: "The block less its lines: the file's own figures" }), revenueBase);
          head.children = [...head.children, u.id];
          made.push(u);
        }
      }
      out.push(...made);
      blocks.push(head);
    }
  }
  // Below EBITDA: the standard rows, from Other income down to total comprehensive income.
  for (const id of ["sc:oi", "sc:oi:other", "sc:dep", "sc:int", "sc:exc", "sc:pbt", "sc:taxpct", "sc:pat", "sc:oci", "sc:tci"]) {
    if (id === "sc:taxpct") {
      const t = stdRow("sc:taxpct");
      if (t) out.push(...subtree(std, "sc:taxpct"));
      else if (stdRow("sc:tax")) out.push(...subtree(std, "sc:tax"));
      continue;
    }
    if (stdRow(id)) out.push(...subtree(std, id));
  }
  return out;
}

// ─── Each column's file ─────────────────────────────────────────────────────

export interface ColumnSource {
  /** Shown under the column */
  label: string;
  /** The one file it is read from (a link), or null */
  fileId: string | null;
  /** Every file, for the tooltip */
  title: string;
}

const SOURCE_STD = new Set(["REV_OPS", "COGS", "EMPLOYEE", "OTHER_EXP", "TOTAL_EXP", "EBITDA", "OTHER_INC", "DEP", "FIN_COST", "PBT", "TAX", "PAT"]);

/** The file each P&L column is read from: the one-source plan's, else the file the column's standard lines came from. */
export function columnSources(lines: readonly StatementLine[], periods: readonly string[], plan: Readonly<Record<string, { fileId: string; file: string }>> | null, names: Readonly<Record<string, string>>): ColumnSource[] {
  const pl = lines.filter((l) => l.entity === "" && l.section === "P&L" && l.unit === "INR_CR" && l.kind !== "RATIO");
  return periods.map((p) => {
    const c = plan?.[p];
    if (c) return { label: short(c.file), fileId: c.fileId, title: `Read from ${c.file} alone (one source per column)` };
    const tally = (ks: readonly string[]) => {
      const count = new Map<string, number>();
      for (const l of pl) {
        if (!l.std || !SOURCE_STD.has(l.std)) continue;
        for (const k of ks) {
          const f = l.files?.[k];
          if (f && l.values[k] !== undefined && l.sources?.[k] !== "DERIVED") count.set(f, (count.get(f) ?? 0) + 1);
        }
      }
      return [...count.entries()].sort((x, y) => y[1] - x[1] || (names[y[0]] ?? "").localeCompare(names[x[0]] ?? ""));
    };
    let ranked = tally([p]);
    let summed = false;
    if (!ranked.length) {
      // Months added up, or the year from its quarters: name the files its parts came from.
      const g = grainOf(p);
      const e = endMonth(p);
      const n = g === "Q" ? 3 : g === "Y" ? 12 : 0;
      const months = e ? Array.from({ length: n }, (_, k) => (k === 0 ? e : periodBefore(e, k))).filter((m): m is string => !!m) : [];
      ranked = tally([...months, ...new Set(g === "Y" ? months.map(quarterOfMonth) : [])]);
      summed = true;
      if (!ranked.length) return { label: g === "Y" || g === "Q" ? "Sum of its parts" : "", fileId: null, title: "No file gives this period as a whole: worked out from its months or quarters" };
    }
    const [fid] = ranked[0] as [string, number];
    const name = names[fid] ?? "a file";
    const how = summed ? "Added up from its months or quarters, read from " : "Read from ";
    if (ranked.length === 1) return { label: short(name), fileId: fid, title: `${how}${name}` };
    return { label: `${short(name)} +${ranked.length - 1}`, fileId: fid, title: `${summed ? "Added up from its months or quarters; lines" : "Lines"} from ${ranked.length} files: ${ranked.map(([f]) => names[f] ?? "a file").join("; ")}` };
  });
}
const short = (n: string) => (n.length > 28 ? `${n.slice(0, 26)}…` : n);

// ─── Annual view: TTM and the growth boxes ──────────────────────────────────

/**
 * The trailing twelve months for the annual view, from the quarterly table: the last four quarters, all on one basis
 * and each with Sales. Flows add up; OPM and Tax % are ratios of the sums. Null where the quarters don't allow it.
 */
export function annualTtm(qRows: readonly TableRow[], quarters: readonly string[], basis: BasisSetting | null): { period: string; values: Map<string, number> } | null {
  const qs = quarters.filter((q) => /^FY\d{2}-Q[1-4]$/.test(q));
  const last = qs.slice(-4);
  if (last.length < 4) return null;
  // Consecutive quarters, one basis
  for (let k = 1; k < 4; k++) if (periodBefore(last[k] as string, 1) !== last[k - 1]) return null;
  if (new Set(last.map((q) => basisOf(basis, q))).size > 1) return null;
  const idx = last.map((q) => quarters.indexOf(q));
  const sales = qRows.find((r) => r.id === "sc:sales");
  if (!sales || idx.some((i) => num(sales.cells[i]) === null)) return null;
  const values = new Map<string, number>();
  for (const r of qRows) {
    if (!r.id.startsWith("sc:") || r.unit !== "INR_CR" || r.kind !== "FLOW" || /:(note|unrec|qsum|growth)$/.test(r.id)) continue;
    const vs = idx.map((i) => num(r.cells[i]));
    if (vs.every((v) => v !== null)) values.set(r.id, vs.reduce<number>((a, v) => a + (v as number), 0));
  }
  const s = values.get("sc:sales");
  const o = values.get("sc:op");
  if (s && o !== undefined && s > 0) values.set("sc:opm", (o / s) * 100);
  const t = values.get("sc:tax"), b = values.get("sc:pbt");
  if (t !== undefined && b && b > 0) values.set("sc:taxpct", (t / b) * 100);
  return { period: last[3] as string, values };
}

export interface GrowthBox {
  label: string;
  items: { k: string; value: number | null; nm?: boolean; how: string }[];
}

/**
 * Screener's compounded growth boxes under the annual table: Revenue, EBITDA and PAT, 3 and 2 years to the latest year,
 * and TTM on the twelve months before. Only where the history exists, on one basis, from a positive base.
 */
export function growthBoxes(yRows: readonly TableRow[], years: readonly string[], basis: BasisSetting | null, ttm: { now: Map<string, number>; before: Map<string, number> | null } | null): GrowthBox[] {
  const out: GrowthBox[] = [];
  for (const [id, label] of [["sc:sales", "Revenue"], ["sc:op", "EBITDA"], ["sc:pat", "PAT"]] as const) {
    const r = yRows.find((x) => x.id === id);
    if (!r) continue;
    const items: GrowthBox["items"] = [];
    const lastI = years.length - 1;
    for (const n of [3, 2]) {
      const i0 = lastI - n;
      if (i0 < 0) continue;
      const a = num(r.cells[lastI]);
      const b = num(r.cells[i0]);
      if (a === null || b === null) continue;
      const span = years.slice(i0, lastI + 1);
      if (new Set(span.map((y) => basisOf(basis, y))).size > 1) items.push({ k: `${n}Y`, value: null, nm: true, how: "n.m.: the basis changes in these years" });
      else if (b <= 0 || a <= 0) items.push({ k: `${n}Y`, value: null, nm: true, how: "n.m.: a zero or negative end" });
      else items.push({ k: `${n}Y`, value: (Math.pow(a / b, 1 / n) - 1) * 100, how: `Compounded a year, ${years[i0]} to ${years[lastI]}` });
    }
    if (ttm?.before) {
      const a = ttm.now.get(id);
      const b = ttm.before.get(id);
      if (a !== undefined && b !== undefined) items.push(b > 0 ? { k: "TTM", value: (a / b - 1) * 100, how: "The last twelve months on the twelve before" } : { k: "TTM", value: null, nm: true, how: "n.m.: from a zero or negative base" });
    }
    if (items.length) out.push({ label, items });
  }
  return out;
}

/** Segment menus with their cells cut to some of the periods they were built over. */
export function pickSegments(menus: readonly SegmentMenu[], from: readonly string[], to: readonly string[]): SegmentMenu[] {
  const idx = to.map((p) => from.indexOf(p));
  const cut = (cs: Cell[] | undefined): Cell[] => idx.map((i) => (i >= 0 ? (cs?.[i] ?? blank()) : blank()));
  const part = (p: SegmentPart): SegmentPart => ({ label: p.label, cells: cut(p.cells), ...(p.growth ? { growth: cut(p.growth) } : {}) });
  return menus.map((m) => ({ ...m, base: { label: m.base.label, cells: cut(m.base.cells) }, parts: m.parts.map(part), unrec: m.unrec ? cut(m.unrec) : null, results: m.results ? { title: m.results.title, parts: m.results.parts.map(part) } : null, capital: m.capital ? m.capital.map(part) : null }));
}

/** Rows with their cells cut to some of the periods they were built over. */
export function pickColumns(rows: readonly TableRow[], from: readonly string[], to: readonly string[]): TableRow[] {
  const idx = to.map((p) => from.indexOf(p));
  return rows.map((r) => ({ ...r, cells: idx.map((i) => (i >= 0 ? (r.cells[i] ?? blank()) : blank())) }));
}

// ─── The whole P&L view, as the page shows it (the gates build the same) ────

export interface PnlViewModel {
  rows: TableRow[];
  /** The standard rows over the same columns (the Company view's EBITDA must equal their Operating profit, G20) */
  std: TableRow[];
  ttm: boolean;
  boxes: GrowthBox[];
  segments: SegmentMenu[];
  sources: ColumnSource[];
  view: "company" | "standard";
  /** Memo lines from the P&L file, for Business KPIs (not P&L rows) */
  memos: TableRow[];
}

/**
 * The P&L for the columns on view: built over the columns and the same periods a year before (for growth), then cut to
 * the columns. `build` builds the standard P&L over periods (the page's builder). Quarterly TTM only where the last four
 * quarters on view are on one basis; the annual view's TTM from the last four quarters (G22).
 */
export function pnlViewModel(o: {
  build: (periods: string[], ttm: boolean) => { rows: TableRow[]; srcs: Record<string, (string | null)[]> };
  cols: string[];
  /** Every period of the grain (in order); the partial quarter's key comes last when on view */
  periods: string[];
  partialKey: string | null;
  grain: "M" | "Q" | "Y";
  basis: BasisSetting | null;
  /** Every quarter (for the annual TTM) */
  quarters: string[];
  view: "company" | "standard";
  company: { spec: PnlSpec; lines: readonly StatementLine[]; part: { spec: PnlSpec; until: string } | null; steps: readonly { block: string; after: string }[] } | null;
  issues: ReadonlySet<string>;
  lines: readonly StatementLine[];
  oneSource: Readonly<Record<string, { fileId: string; file: string }>> | null;
  fileNames: Readonly<Record<string, string>>;
  splits: readonly FlowSplitMap[];
}): PnlViewModel {
  const { cols, grain, basis } = o;
  const want = new Set(cols);
  for (const p of cols) {
    const b = periodBefore(p, yearBack(p));
    if (b) want.add(b);
  }
  const ext = [...o.periods.filter((p) => want.has(p)), ...(o.partialKey && cols.includes(o.partialKey) ? [o.partialKey] : [])];
  const t = o.build(ext, false);
  // TTM is the annual view's only (as Screener), from the last four complete quarters on one basis (a partial
  // quarter never counts): every money row the sum of its four quarters, every % row a ratio of those sums.
  const raw = t.rows.map((r) => ({ ...r, ttm: null }));
  const viewOf = (rws: TableRow[], ps: string[], g: "M" | "Q" | "Y", srcs: readonly (string | null)[] = []): { std: TableRow[]; rows: TableRow[]; company: boolean } => {
    const st = screenerView(rws, ps, basis, g);
    if (o.view === "company" && o.company) {
      const co = companyView({ spec: o.company.spec, lines: o.company.lines, periods: ps, issues: o.issues, std: st, salesSrc: srcs, basis, grain: g, ttm: false, part: o.company.part, steps: o.company.steps });
      if (co) return { std: st, rows: co, company: true };
    }
    return { std: st, rows: st, company: false };
  };
  let ttmOn = false;
  let ttmNow: Map<string, number> | null = null;
  let ttmBefore: Map<string, number> | null = null;
  let ttmRows: Map<string, number | null> | null = null;
  let ttmStd: Map<string, number | null> | null = null;
  if (grain === "Y") {
    const full = o.quarters.filter((q) => /^FY\d{2}-Q[1-4]$/.test(q) && q !== o.partialKey);
    const qt = full.length ? o.build(full, false).rows : [];
    const qs = qt.find((r) => r.id === "sc:sales");
    // The last quarter with Sales, and the four quarters up to it (consecutive, one basis)
    let end = full.length - 1;
    while (end >= 0 && num(qs?.cells[end]) === null) end--;
    const four = (e: number) => {
      if (e < 3) return null;
      const w = full.slice(e - 3, e + 1);
      for (let k = 1; k < 4; k++) if (periodBefore(w[k] as string, 1) !== w[k - 1]) return null;
      if (new Set(w.map((q) => basisOf(basis, q))).size > 1) return null;
      if (w.some((q) => num(qs?.cells[full.indexOf(q)]) === null)) return null;
      return w;
    };
    const now = four(end);
    if (now) {
      const back = four(end - 4);
      const ps = [...(back ?? []), ...now];
      const tb = o.build(ps, false);
      const v = viewOf(tb.rows, ps, "Q", tb.srcs["sc:sales"] ?? []);
      const sumOf = (rws: TableRow[], w: string[]) => {
        const idx = w.map((q) => ps.indexOf(q));
        const m = new Map<string, number | null>();
        for (const r of rws) {
          if (r.unit !== "INR_CR" || (r.kind !== "FLOW" && r.kind !== "MARGIN") || /:(growth)$/.test(r.id)) continue;
          const vs = idx.map((i) => num(r.cells[i]));
          m.set(r.id, vs.every((x) => x !== null) ? vs.reduce<number>((acc, x) => acc + (x as number), 0) : null);
        }
        return m;
      };
      const ratio = (n: number | null | undefined, d: number | null | undefined) => (n === null || n === undefined || d === null || d === undefined || d <= 0 ? null : (n / d) * 100);
      const sm = sumOf(v.std, now);
      sm.set("sc:opm", ratio(sm.get("sc:op"), sm.get("sc:sales")));
      sm.set("sc:taxpct", ratio(sm.get("sc:tax"), sm.get("sc:pbt")));
      const sS = sm.get("sc:sales");
      if (v.std.some((r) => r.id === "sc:gpm")) sm.set("sc:gpm", ratio(sm.get("sc:gp"), sS));
      sm.set("sc:pat:npm", ratio(sm.get("sc:pat"), sS));
      const m = new Map([...sm, ...(v.company ? sumOf(v.rows, now) : [])]);
      const rev = m.get(v.company ? (v.rows[0]?.id ?? "sc:sales") : "sc:sales") ?? null;
      for (const r of v.rows) if (!m.has(r.id) && r.owner && r.unit === "PCT") m.set(r.id, ratio(m.get(r.owner), rev));
      ttmRows = m;
      ttmStd = sm;
      ttmOn = true;
      const toMap = (x: Map<string, number | null>) => new Map([...x].filter((e): e is [string, number] => e[1] !== null));
      ttmNow = toMap(sm);
      if (back) ttmBefore = toMap(sumOf(v.std, back));
    }
  }
  const V = viewOf(raw, ext, grain, t.srcs["sc:sales"] ?? []);
  const std0 = V.std;
  let rows0 = V.rows;
  const view: "company" | "standard" = V.company ? "company" : "standard";
  // The TTM column and each row's % of revenue there (a ratio of the sums)
  const withTtm = (rws: TableRow[], revId: string, m0: Map<string, number | null> | null): TableRow[] => {
    if (!m0) return rws;
    const m = m0;
    const rv = m.get(revId) ?? null;
    return rws.map((r) => {
      const tv = m.get(r.id) ?? null;
      const share = r.cells.some((c) => c.share !== undefined);
      return { ...r, ttm: tv, ...(share ? { ttmShare: tv !== null && rv !== null && rv > 0 ? (tv / rv) * 100 : null } : {}) };
    });
  };
  const std = withTtm(std0, "sc:sales", ttmStd);
  rows0 = V.company ? withTtm(rows0, rows0[0]?.id ?? "", ttmRows) : std;
  // A partial quarter's column: its label stays, but it has no growth (G22 and the reviewer's rule, 2026-12-14).
  const pi = o.partialKey ? ext.indexOf(o.partialKey) : -1;
  const noPartialGrowth = (rws: TableRow[]) => (pi < 0 ? rws : rws.map((r) => (/:growth$/.test(r.id) ? { ...r, cells: r.cells.map((c, i) => (i === pi ? blank("A part of the quarter: no growth") : c)) } : r)));
  const rows = noPartialGrowth(rows0);
  const menus = segmentMenus(t.rows, ext, o.lines, o.splits, basis).map((mn) => (pi < 0 ? mn : { ...mn, parts: mn.parts.map((x) => ({ ...x, ...(x.growth ? { growth: x.growth.map((c, i) => (i === pi ? blank("A part of the quarter: no growth") : c)) } : {}) })) }));
  const stdCols = pickColumns(noPartialGrowth(std), ext, cols);
  return {
    rows: pickColumns(rows, ext, cols),
    std: stdCols,
    ttm: ttmOn,
    boxes: grain === "Y" ? growthBoxes(stdCols, cols, basis, ttmNow ? { now: ttmNow, before: ttmBefore } : null) : [],
    segments: pickSegments(menus, ext, cols),
    sources: columnSources(o.lines, cols, o.oneSource, o.fileNames),
    view,
    memos: pickColumns(memoRows(t.rows), ext, cols),
  };
}

/**
 * One EBITDA and one revenue per company (G20): the page's headline series (tiles, the header chip, Compare, the money
 * flow, CFO / EBITDA) take the P&L's Operating profit and Sales for the columns read from one file (G17), so a column
 * never shows one EBITDA in the P&L and another on a tile.
 */
export function alignHeadline<T extends StatementLine>(h: { revenue?: T; ebitda?: T } | null, cols: Readonly<Record<string, { op: number | null; sales: number | null; /** a one-source column: a blank stays blank */ strict?: boolean }>> | null): { revenue?: T; ebitda?: T } | null {
  if (!h || !cols || !Object.keys(cols).length) return h;
  const set = (l: T | undefined, k: "op" | "sales"): T | undefined => {
    if (!l) return l;
    const values = { ...l.values };
    const none: Record<string, true> = { ...(l.none ?? {}) };
    for (const [p, c] of Object.entries(cols)) {
      const v = c[k];
      if (v === null && !c.strict) continue;
      if (v === null) {
        delete values[p];
        none[p] = true;
      } else {
        values[p] = v;
        delete none[p];
      }
    }
    return { ...l, values, none };
  };
  // No EBITDA line at all (a company with statements only): the P&L's own Operating profit is the page's one EBITDA
  // (G20), so the chip and tile show what the P&L shows (2026-12-14).
  const opOnly = !h.ebitda && h.revenue && Object.values(cols).some((c) => c.op !== null) ? ({ ...h.revenue, id: `${h.revenue.id}:op`, label: "EBITDA", std: "EBITDA", values: {}, none: {}, sources: {}, note: "Operating profit as the P&L works it out: the files give no EBITDA line" } as T) : undefined;
  return { revenue: set(h.revenue, "sales"), ebitda: set(h.ebitda ?? opOnly, "op") };
}

const isGapRow = (r: TableRow) => /^unreconciled\b/i.test(r.label) || r.id.endsWith(":unrec");

/**
 * The Company view as it opens (SPEC §15.20, 2026-12-15): only the levels (revenue, gross margin, CM1 … EBITDA) and their
 * % rows show; each block of costs between two levels, and each gap row ("Unreconciled …"), folds under the level it
 * leads to and opens with that level's +. Below EBITDA only gap rows fold. A gap row with no figure in any column is
 * dropped. Display only: the rows' figures and the gates' view are unchanged.
 */
export function foldLevels(rows: readonly TableRow[]): TableRow[] {
  // A row with no figure anywhere under it (in the columns given) is left out, a level excepted; a gap row needs a
  // figure that isn't nil.
  const kids = new Map<string, TableRow[]>();
  for (const r of rows) if (r.parent) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r]);
  const has = new Map<string, boolean>();
  const hasFig = (r: TableRow): boolean => {
    const k = has.get(r.id);
    if (k !== undefined) return k;
    has.set(r.id, false);
    const own = r.cells.some((c) => c.value !== null && (!isGapRow(r) || Math.abs(c.value) >= 0.005));
    const v = own || (kids.get(r.id) ?? []).some(hasFig);
    has.set(r.id, v);
    return v;
  };
  const src = rows.filter((r) => (r.key && !isGapRow(r)) || hasFig(r));
  const ebitdaAt = src.findIndex((r) => r.depth === 0 && r.key && /\bebitda\b/i.test(r.label));
  // Groups: a depth-0 row with the rows under it that follow
  const groups: TableRow[][] = [];
  for (const r of src) {
    if (r.depth === 0 || !groups.length) groups.push([r]);
    else groups[groups.length - 1]?.push(r);
  }
  const out: TableRow[] = [];
  let pending: TableRow[][] = [];
  // The folded rows wait for the level's own % rows, so the % stays beside its level
  let carry: TableRow[] = [];
  const flush = () => {
    out.push(...carry);
    carry = [];
  };
  let at = 0;
  for (const g of groups) {
    const head = g[0] as TableRow; // a group is never empty
    const idx = at;
    at += g.length;
    if (head.kind === "MARGIN" && !head.parent && carry.length) {
      // The % row, then the costs that make the level, then the level's own split
      out.push(head);
      flush();
      out.push(...g.slice(1));
      continue;
    }
    flush();
    if (head.key && head.kind !== "MARGIN") {
      const moved = pending.map((p) => p.map((r, i) => ({ ...r, depth: r.depth + 1, parent: i === 0 ? head.id : r.parent })));
      pending = [];
      out.push({ ...head, children: [...moved.map((p) => (p[0] as TableRow).id), ...head.children] }, ...g.slice(1));
      carry = moved.flat();
      continue;
    }
    const foldable = head.kind !== "MARGIN" && !head.pinned && (isGapRow(head) || (ebitdaAt >= 0 && idx < ebitdaAt));
    if (foldable) pending.push(g);
    else {
      // Gap rows wait for the next level; a cost block that reached no level stays where it was
      if (pending.some((p) => !isGapRow(p[0] as TableRow))) {
        for (const p of pending) out.push(...p);
        pending = [];
      }
      out.push(...g);
    }
  }
  flush();
  for (const p of pending) out.push(...p);
  return out;
}
