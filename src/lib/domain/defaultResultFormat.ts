// A company's result format until one is set (SPEC §15.24), built by code from what the desk already knows, no AI:
// P&L rows from the dashboard plan's P&L (DashPlan.pnl), else the P&L the latest MIS sets out (autoPnl / the team's
// spec), else the recommended format; key rows and margins by the metric list; interest and depreciation present but
// off; compare previous quarter and same quarter last year (halves for a half-yearly company); up to 2 mixes and the
// plan's metrics plus cash for Image 2. Pure: unit-tested in tests/unit/defaultResultFormat.test.ts.
import type { DashPlan } from "./dashPlan";
import { breakdowns, groupLinks, type LinkItem } from "./lineLinks";
import { metricCatalog, type MetricWhat } from "./metrics";
import { specHeadlines, specRows, type PnlSpec, type PnlSpecRow } from "./pnlSpec";
import { partSpec } from "./screenerPnl";
import { halfKey, parseQuarter, quarterKey } from "./resultCalc";
import { recommendedFormat, resultFormatV2Z, upgradeV1, type MetricDef, type MixDef, type ResultFormatV2, type RowV2 } from "./resultFormat";
import { formulaValue } from "./resultTerms";
import { figure, type StatementLine } from "./statements";

export interface DefaultInput {
  company: string;
  lines: readonly StatementLine[];
  links: readonly LinkItem[];
  plan: DashPlan | null;
  pnlSpec: PnlSpec | null;
  /** The result's quarter ("FY27-Q2") */
  base: string;
  /** The headline revenue and EBITDA lines (headlineLines, SPEC §15.20 D1), when known */
  revenueId?: string | null;
  ebitdaId?: string | null;
  /**
   * The company's recipe part (plRecipes.ts PlRecipe.part): a group whose months and quarters up to `until` are the
   * first entity's, read from each layout row's part (row id + suffix), as the Numbers page does. Null for none.
   */
  part?: { until: string; suffix: string } | null;
}

/** Where the default came from, for the panel's badge. */
export type DefaultSource = "plan" | "mis" | "recommended";

/** An intercompany elimination: a part that may have no figure yet, so it counts as nothing then (opt). */
const ELIMINATION = /\binter-?company\b|\belimination\b/i;
type Term = { lineId: string; sign: 1 | -1; opt?: boolean; label?: string };
const BELOW = /\b(interest|finance cost|depreciation|amorti[sz]ation)\b/i;
const CONTRIBUTION = /^cm\s*\d|\bcm\s*\d\b|contribution/i;

/** A company that reports half-yearly: no figure for the quarter, but one for the half it closes. */
export function isHalfYearly(rev: StatementLine | undefined, base: string): boolean {
  const b = parseQuarter(base);
  if (!rev || !b || (b.q !== 2 && b.q !== 4)) return false;
  return figure(rev, base) === null && figure(rev, halfKey(b.fy, b.q === 2 ? 1 : 2)) !== null;
}

const rowId = (s: string) => s.replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 40) || "r";

export function defaultFormat(input: DefaultInput): { format: ResultFormatV2; source: DefaultSource } {
  const main = input.lines.filter((l) => l.entity === "");
  const byId = new Map(main.map((l) => [l.id, l]));
  const what = new Map<string, MetricWhat>(metricCatalog(main, [...input.links]).map((m) => [m.id, m.what]));
  const std = (code: string) => main.find((l) => l.std === code && l.kind !== "RATIO");
  const rev = (input.revenueId ? byId.get(input.revenueId) : undefined) ?? std("REV_OPS");

  const lineRow = (l: StatementLine, extra: Partial<RowV2> = {}): RowV2 => ({ id: rowId(`l-${l.id}`), kind: "line", lineId: l.id, label: l.label, style: "normal", showMargin: false, open: null, hidden: false, ...extra }) as RowV2;
  let rows: RowV2[] = [];
  let source: DefaultSource = "recommended";

  // The P&L spec's rows by id, and a spec row as lines with signs (a sum of sums, flattened). Each term keeps the name of
  // the row's own part it came from ("Home revenue", "Abroad"); an elimination with no figure counts as nothing (opt).
  const index = (spec: PnlSpec | null | undefined) => new Map(specRows(spec?.rows ?? []).map((r) => [r.id, r] as const));
  const specById = index(input.pnlSpec);
  const termsIn = (idx: ReadonlyMap<string, PnlSpecRow>, r: PnlSpecRow, sign: 1 | -1, depth = 0, name?: string): Term[] | null => {
    if (depth > 6) return null;
    if (r.line && byId.has(r.line)) {
      const l = byId.get(r.line);
      const opt = ELIMINATION.test(r.label) || (!!l && ELIMINATION.test(l.label));
      return [{ lineId: r.line, sign, ...(opt ? { opt: true } : {}), ...(name ? { label: name.slice(0, 120) } : {}) }];
    }
    if (!r.sum) return null;
    const out: Term[] = [];
    for (const x of r.sum) {
      const sub = idx.get(x.id);
      const t = sub ? termsIn(idx, sub, (sign * x.sign) as 1 | -1, depth + 1, depth === 0 ? sub.label : name) : null;
      if (!t) return null;
      out.push(...t);
    }
    return out;
  };
  const termsOf = (r: PnlSpecRow, sign: 1 | -1) => termsIn(specById, r, sign);
  // The recipe's first-entity part (as the Numbers page reads it): the same row of the layout read for one entity.
  const partIdx = input.part && input.pnlSpec ? index(partSpec(input.pnlSpec, input.part.suffix)) : null;
  const partOf = (r: PnlSpecRow): { until: string; terms: Term[] } | null => {
    if (!input.part || !partIdx || !r.sum?.some((x) => x.id === r.id + input.part?.suffix)) return null;
    const pr = partIdx.get(r.id);
    const t = pr ? termsIn(partIdx, pr, 1) : null;
    return t?.length ? { until: input.part.until, terms: t.slice(0, 12) } : null;
  };
  // The desk's one EBITDA (§15.20 D1) as a row: the P&L spec's headline EBITDA (a line, or a sum as a formula), else
  // the headline line, else the standard one.
  const ebitdaRow = (): RowV2 | null => {
    const h = input.pnlSpec ? specHeadlines(input.pnlSpec, main).ebitda : null;
    if (h) {
      if (h.line && byId.has(h.line)) return { ...(lineRow(byId.get(h.line) as StatementLine)), label: h.label, showMargin: true }; // has() checked
      const terms = termsOf(h, 1);
      if (terms?.length) return { id: rowId(`s-${h.id}`), kind: "formula", terms: terms.slice(0, 12), label: h.label, style: "key", showMargin: true, open: null, hidden: false, part: partOf(h) };
    }
    const l = (input.ebitdaId ? byId.get(input.ebitdaId) : undefined) ?? std("EBITDA");
    return l ? lineRow(l, { showMargin: true }) : null;
  };

  // 1. The plan's P&L: its top rows in order, each with its own margin line shown under it.
  const tops = (input.plan?.pnl ?? []).filter((p) => p.parent === null && byId.has(p.line));
  if (tops.length >= 2) {
    source = "plan";
    if (rev && !tops.some((t) => t.line === rev.id)) rows.push(lineRow(rev));
    for (const t of tops) {
      const l = byId.get(t.line);
      if (l) rows.push(lineRow(l, { showMargin: !!t.pct }));
    }
    // One EBITDA: the plan's EBITDA-like row (an operating profit incl. other income) gives way to the desk's headline
    // EBITDA, in its place (after the last plan row when it has none); a second EBITDA-like row is kept but off.
    const e = ebitdaRow();
    const same = (r: RowV2) => e && ((r.kind === "line" && e.kind === "line" && r.lineId === e.lineId) || r.id === e.id);
    if (e && !rows.some(same)) {
      const like = rows.filter((r) => r.kind === "line" && (what.get(r.lineId) === "EBITDA" || /\bebitda\b|operating profit/i.test(r.label)));
      const at = like[0] ? rows.indexOf(like[0]) : -1;
      for (const r of like) r.hidden = true;
      if (at >= 0) rows.splice(at, 0, e);
      else rows.push(e);
    }
  } else if (input.pnlSpec) {
    // 2. The P&L as the latest MIS sets it out: its top rows; a sum as a formula of lines; a margin over revenue as the
    // row's margin.
    source = "mis";
    const revSpec = input.pnlSpec.rows.find((r) => (r.line && r.line === rev?.id) || (!r.ratio && r.key));
    for (const r of input.pnlSpec.rows) {
      const id = rowId(`s-${r.id}`);
      if (r.ratio) {
        const prev = rows[rows.length - 1];
        if (prev && revSpec && r.ratio.den === revSpec.id && prev.id === rowId(`s-${r.ratio.num}`)) {
          prev.showMargin = true;
          continue;
        }
        rows.push({ id, kind: "ratio", num: rowId(`s-${r.ratio.num}`), den: rowId(`s-${r.ratio.den}`), label: r.label, style: "sub", showMargin: false, open: null, hidden: false });
        continue;
      }
      if (r.line && byId.has(r.line)) {
        rows.push({ id, kind: "line", lineId: r.line, label: r.label, style: r.key ? "key" : "normal", showMargin: false, open: null, hidden: false });
        continue;
      }
      const terms = termsOf(r, 1);
      if (terms?.length) rows.push({ id, kind: "formula", terms: terms.slice(0, 12), label: r.label, style: r.key ? "key" : "normal", showMargin: false, open: null, hidden: false, part: partOf(r) });
    }
  }
  if (!rows.length) {
    // 3. The recommended format (§15.12), as v2.
    rows = upgradeV1(recommendedFormat(input.company, [...input.lines], input.base)).rows;
    source = "recommended";
  }

  // The recommended format lists every line: a row's parts in the business map (an all-plus breakup, "by channel") go
  // behind that row's Open control instead of being rows of their own, as on a team-set P&L. A part that has parts of
  // its own, or a line taken away in a sum (COGS under gross profit), stays a row.
  if (source === "recommended") {
    const onRows = new Set(rows.flatMap((r) => (r.kind === "line" ? [r.lineId] : [])));
    const sums = groupLinks([...input.links]).filter((g) => g.op === "SUM" && g.children.length >= 2 && g.children.every((c) => c.sign === 1) && onRows.has(g.parentId));
    const parents = new Set(sums.map((g) => g.parentId));
    const parts = new Set(sums.flatMap((g) => g.children.map((c) => c.id)).filter((id) => !parents.has(id) && id !== rev?.id));
    rows = rows.filter((r) => !(r.kind === "line" && parts.has(r.lineId)));
  }

  // A margin ratio row right under its own row (the recommended format's) becomes that row's margin: one way to show it.
  const revLineId = rev?.id;
  rows = rows.filter((r, i) => {
    const prev = rows[i - 1];
    if (r.kind !== "ratio" || !prev || prev.kind !== "line" || r.num !== prev.lineId || r.den !== revLineId) return true;
    prev.showMargin = true;
    return false;
  });

  // Key rows and margins by the metric list (a person's spec keeps its own key rows).
  let firstMarketing = true;
  for (const r of rows) {
    if (r.kind !== "line" && r.kind !== "formula") continue;
    const l = r.kind === "line" ? byId.get(r.lineId) : undefined;
    if (l?.unit === "PCT") continue;
    const w = l ? what.get(l.id) : undefined;
    const otherIncome = l?.std === "OTHER_INC" || /other (operating )?income/i.test(r.label);
    const key = !otherIncome && (w === "Revenue" || w === "EBITDA" || w === "Profit" || CONTRIBUTION.test(r.label) || /gross profit/i.test(r.label));
    if (otherIncome && r.style === "key") r.style = "normal";
    if (key) r.style = "key";
    if (source !== "plan" && key && w !== "Revenue" && !(rev && l?.id === rev.id) && (w === "EBITDA" || CONTRIBUTION.test(r.label) || /gross profit/i.test(r.label) || l?.std === "PAT")) r.showMargin = true;
    if (w === "Marketing" && firstMarketing) {
      r.showMargin = true;
      firstMarketing = false;
    }
    if ((l && (l.std === "FIN_COST" || l.std === "DEP")) || BELOW.test(r.label)) r.hidden = true;
  }
  // Interest and depreciation present but off; PAT at the foot.
  const has = (id: string) => rows.some((r) => r.kind === "line" && r.lineId === id);
  for (const code of ["FIN_COST", "DEP"]) {
    const l = std(code);
    if (l && !has(l.id)) rows.push(lineRow(l, { hidden: true }));
  }
  const pat = std("PAT");
  if (pat && !has(pat.id)) rows.push(lineRow(pat, { style: "key" }));
  // A row with no figure for the result's period, or nothing but zeros in it and the periods it compares with, is kept
  // but off. (A half-yearly company: its half and the two halves before.)
  const half = isHalfYearly(rev, input.base);
  const b = parseQuarter(input.base);
  const near = !b
    ? []
    : half
      ? [0, 1, 2].map((k) => { const i = b.fy * 2 + (b.q <= 2 ? 0 : 1) - k; return halfKey(Math.floor(i / 2), (i % 2) + 1); })
      : [0, 1, 4].map((k) => { const i = b.fy * 4 + (b.q - 1) - k; return quarterKey(Math.floor(i / 4), (i % 4) + 1); });
  // A summed row the same way, read as the sheet reads it (its recipe part, optional parts).
  const valAt = (id: string, p: string) => { const l = byId.get(id); return l ? (figure(l, p)?.value ?? null) : null; };
  for (const r of rows) {
    if (r.hidden || (r.kind !== "line" && r.kind !== "formula")) continue;
    let vs: (number | null)[];
    if (r.kind === "line") {
      const l = byId.get(r.lineId);
      if (!l) continue;
      vs = near.map((p) => figure(l, p)?.value ?? null);
    } else vs = near.map((p) => formulaValue(r, p, valAt, () => "")?.value ?? null);
    if (vs[0] == null || vs.every((v) => v == null || v === 0)) r.hidden = true;
  }
  // The revenue row: the revenue line's, unless a summed row above it adds that line to others (a group's revenue over
  // its entities', never one taking anything away or adding other income): then the group's (2026-12-14).
  const lineRevAt = rows.findIndex((r) => r.kind === "line" && r.lineId === rev?.id);
  const groupRevAt = rows.findIndex(
    (r) =>
      r.kind === "formula" &&
      !r.hidden &&
      r.terms.some((t) => t.lineId === rev?.id) &&
      r.terms.every((t) => t.opt || (t.sign === 1 && byId.get(t.lineId)?.std !== "OTHER_INC" && !/other income/i.test(byId.get(t.lineId)?.label ?? ""))),
  );
  const revAt = groupRevAt >= 0 && (lineRevAt < 0 || groupRevAt < lineRevAt) ? groupRevAt : lineRevAt;
  const revRow = (revAt >= 0 ? rows[revAt] : undefined) ?? rows.find((r) => r.style === "key" && r.kind !== "heading");
  if (revRow) revRow.style = "key";


  // ─── Image 2: mixes ───
  const groups = groupLinks([...input.links]);
  const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const mix: MixDef[] = [];
  for (const c of input.plan?.charts ?? []) {
    if (c.type !== "MIX" || !c.total || !byId.has(c.total) || c.parts.length < 2 || mix.length >= 2) continue;
    const g = groups.find((x) => x.op === "SUM" && x.parentId === c.total && sameSet(x.children.map((y) => y.id), c.parts));
    mix.push({ id: `mix-${mix.length + 1}`, title: c.title, total: c.total, group: g?.groupId ?? null, parts: c.parts.filter((p) => byId.has(p)) });
  }
  if (!mix.length && rev && (input.plan?.segments?.length ?? 0) >= 2) {
    mix.push({ id: "mix-1", title: "Revenue by segment", total: rev.id, group: null, parts: (input.plan?.segments ?? []).filter((p) => byId.has(p)) });
  }
  if (!mix.length && rev) {
    const bd = breakdowns([...input.links], byId).get(rev.id);
    for (const g of [bd?.main, ...(bd?.others ?? [])]) {
      if (!g || g.op !== "SUM" || g.children.length < 2 || mix.length >= 2) continue;
      mix.push({ id: `mix-${mix.length + 1}`, title: mix.length ? "Revenue mix (2)" : "Revenue mix", total: rev.id, group: g.groupId, parts: g.children.map((c) => c.id) });
    }
  }

  // ─── Image 2: metrics (never a P&L line already on Image 1) ───
  const rowLines = new Set(rows.flatMap((r) => (r.kind === "line" ? [r.lineId] : [])));
  // Image 2 stands on Image 1's revenue: where the table's revenue is a summed row (a group), a tile on another revenue
  // line or on that line's P&L margins (one entity's) would show a different revenue, so it is left out (2026-12-14).
  const groupRevenue = revRow?.kind === "formula";
  const otherRevenue = (id: string | null | undefined) => {
    const l = id ? byId.get(id) : undefined;
    return !!l && (what.get(l.id) === "Revenue" || l.std === "REV_OPS" || /_PCT$/.test(l.std ?? ""));
  };
  const metrics: MetricDef[] = [];
  for (const m of input.plan?.metrics ?? []) {
    if (metrics.length >= 6) break;
    if (groupRevenue && [m.line, m.num, m.den].some(otherRevenue)) continue;
    if (m.as === "VALUE" && (!m.line || rowLines.has(m.line))) continue;
    if (m.as === "PCT" && m.num && rowLines.has(m.num) && m.den === rev?.id) continue;
    if (m.as !== "VALUE" && (!m.num || !m.den)) continue;
    metrics.push({ id: m.id.slice(0, 60), label: m.label, group: "Business metrics", as: m.as, line: m.line, num: m.num, den: m.den });
  }
  // Balance sheet at the quarter's end, from the standard lines: cash, then net cash or net debt, inventory days and
  // receivables (the PDF of 2026-12-13: the few numbers that matter and are not in the table).
  const cash = std("CASH");
  const debt = std("DEBT");
  const inv = std("INVENTORY");
  const cogs = std("COGS");
  const recv = std("RECEIVABLES");
  const bs = (m: Omit<MetricDef, "group">) => {
    if (!metrics.some((x) => x.id === m.id || (m.line && x.line === m.line))) metrics.push({ ...m, group: "Balance sheet" });
  };
  if (cash) bs({ id: "cash", label: "Cash and bank", as: "VALUE", line: cash.id, num: null, den: null });
  if (cash && debt) {
    const c = figure(cash, input.base)?.value ?? 0;
    const d = figure(debt, input.base)?.value ?? 0;
    bs(c >= d ? { id: "net-cash", label: "Net cash", as: "DIFF", line: null, num: cash.id, den: debt.id } : { id: "net-debt", label: "Net debt", as: "DIFF", line: null, num: debt.id, den: cash.id });
  }
  if (debt) bs({ id: "debt", label: debt.label, as: "VALUE", line: debt.id, num: null, den: null });
  if (inv && cogs) bs({ id: "inv-days", label: "Inventory", as: "DAYS", line: null, num: inv.id, den: cogs.id });
  if (recv) bs({ id: "recv", label: "Receivables", as: "VALUE", line: recv.id, num: null, den: null });

  const format = resultFormatV2Z.parse({
    version: 2,
    title: input.company,
    grain: half ? "half" : "quarter",
    compare: half ? ["previousHalf", "sameHalfLastYear"] : ["previousQuarter", "sameQuarterLastYear"],
    rows: rows.slice(0, 80),
    marginBase: revRow?.id ?? null,
    mix,
    metrics: metrics.slice(0, 12),
    keyMetrics: metrics.slice(0, 6).map((m) => m.id),
    images: "auto",
    lossChange: "abs",
  });
  return { format, source };
}
