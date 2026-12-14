// A company's P&L as the team set it from its latest MIS (SPEC §15.18, 2026-12-04): the rows, their order and nesting,
// subtotals worked out from other rows (CASE + AMC), margins and rates, and "Other breakdowns" under a row's +. Every
// figure comes from the lines (so older quarters fill the same rows, worked out as every other table does); a sum is
// shown only when all its parts have the period (never a part passed off as the whole). Pure: no Prisma, no React.

import { z } from "zod";
import { figure, lastQuarter, type StatementLine, type TableRow } from "./statements";
import type { MisLayout, MisLayoutRow } from "./misLayout";
import { quarterKey } from "./resultCalc";
import { matches, type ReadingProfile } from "./readRules";
import { comparePeriods } from "./misHistory";
import { marginPct } from "./numbersRules";

const idZ = z.string().min(1).max(60);

export interface PnlSpecRow {
  /** Stable id within the spec ("case-nr") */
  id: string;
  label: string;
  /** A line's figures */
  line?: string | null;
  /**
   * Where the line has no figure for a period, the first of these lines that has one: an older file's name for the same
   * line ("Less: Fixed expense" before the MIS renamed it). The cell says which line it was read from.
   */
  alt?: string[] | null;
  /**
   * Or the sum of other rows of the spec, by id, with a sign (subtracted with -1). With a line too: the line's figure
   * where it has one, else the sum (smallcase's Group EBITDA: the MIS's own group line, else CASE + AMC). A part marked
   * `opt` is one an older file has no line for: where it has no figure it counts as nothing (the sum still needs one part).
   */
  sum?: { id: string; sign: 1 | -1; opt?: boolean }[] | null;
  /** Or one row over another, in percent (a margin, a take rate) */
  ratio?: { num: string; den: string } | null;
  /** Bold: a subtotal the eye follows */
  key?: boolean;
  /** The row's basis, shown as its tooltip ("Excl. other income; Ind AS 116"), at most 160 characters (SPEC §15.20) */
  note?: string;
  /**
   * A sum row's note for a period where some parts have a figure and others don't, so the sum stays blank (at most 160
   * characters): "Group needs the second entity before Jan-26". Without it the cell says which parts are missing.
   */
  gapNote?: string;
  /** Shown under it when opened (+) */
  children?: PnlSpecRow[];
  /** Shown under it when opened, behind an "Other breakdowns" row */
  other?: PnlSpecRow[];
}

const rowZ: z.ZodType<PnlSpecRow> = z.lazy(() =>
  z.object({
    id: idZ,
    label: z.string().min(1).max(120),
    line: idZ.nullable().optional(),
    alt: z.array(idZ).min(1).max(4).nullable().optional(),
    sum: z.array(z.object({ id: idZ, sign: z.union([z.literal(1), z.literal(-1)]), opt: z.boolean().optional() })).min(1).max(12).nullable().optional(),
    ratio: z.object({ num: idZ, den: idZ }).nullable().optional(),
    key: z.boolean().optional(),
    note: z.string().trim().min(1).max(160).optional(),
    gapNote: z.string().trim().min(1).max(160).optional(),
    children: z.array(rowZ).max(60).optional(),
    other: z.array(rowZ).max(10).optional(),
  }),
);

export const pnlSpecZ = z.object({
  /** The MIS file the structure was taken from */
  fileName: z.string().max(300),
  /** Who set it and when (History says the same) */
  setAt: z.string(),
  rows: z.array(rowZ).min(1).max(120),
});
export type PnlSpec = z.infer<typeof pnlSpecZ>;

/** Every row of the spec, depth first (children, then other breakdowns). */
export function specRows(rows: readonly PnlSpecRow[]): PnlSpecRow[] {
  return rows.flatMap((r) => [r, ...specRows(r.children ?? []), ...specRows(r.other ?? [])]);
}

/** What is wrong with a spec against the lines: unknown lines, unknown or circular row references. Empty when fine. */
export function specProblems(spec: PnlSpec, lines: readonly StatementLine[]): string[] {
  const all = specRows(spec.rows);
  const ids = new Map(all.map((r) => [r.id, r]));
  const lineIds = new Set(lines.map((l) => l.id));
  const out: string[] = [];
  if (ids.size !== all.length) out.push("two rows share an id");
  for (const r of all) {
    if (r.ratio && (r.line || r.sum)) out.push(`${r.id}: a ratio and a line or sum`);
    if (r.line && !lineIds.has(r.line)) out.push(`${r.id}: no such line`);
    if (r.alt?.length && !r.line) out.push(`${r.id}: another name for a line it has none of`);
    for (const a of r.alt ?? []) if (!lineIds.has(a)) out.push(`${r.id}: no such line ${a}`);
    if (r.sum?.length && r.sum.every((x) => x.opt)) out.push(`${r.id}: every part of the sum may be missing`);
    for (const x of r.sum ?? []) if (!ids.has(x.id)) out.push(`${r.id}: sums an unknown row ${x.id}`);
    if (r.ratio && (!ids.has(r.ratio.num) || !ids.has(r.ratio.den))) out.push(`${r.id}: ratio of an unknown row`);
  }
  // A sum or ratio that reaches itself would never end.
  const deps = (r: PnlSpecRow) => [...(r.sum ?? []).map((x) => x.id), ...(r.ratio ? [r.ratio.num, r.ratio.den] : [])];
  const seen = new Set<string>();
  const walk = (id: string, path: Set<string>): boolean => {
    if (path.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const r = ids.get(id);
    return !!r && deps(r).some((d) => walk(d, new Set([...path, id])));
  };
  for (const r of all) if (walk(r.id, new Set())) out.push(`${r.id}: refers to itself`);
  return [...new Set(out)];
}

/** One row's figure for a period: its line's, the sum of its parts (all of them, or none), or a ratio in percent. */
export function specValue(id: string, period: string, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>): { value: number; how: string | null } | null {
  const r = byRow.get(id);
  if (!r) return null;
  if (r.line) {
    const l = byLine.get(r.line);
    const f = l ? figure(l, period) : null;
    if (f) return f;
    for (const a of r.alt ?? []) {
      const al = byLine.get(a);
      const g = al ? figure(al, period) : null;
      if (g) return { value: g.value, how: `"${al?.label}", this period's file's name for the line${g.how ? `; ${g.how}` : ""}` };
    }
    if (!r.sum) return f;
  }
  if (r.sum) {
    let v = 0;
    const used: typeof r.sum = [];
    for (const x of r.sum) {
      const f = specValue(x.id, period, byRow, byLine);
      if (!f) {
        if (x.opt) continue;
        return null;
      }
      v += x.sign * f.value;
      used.push(x);
    }
    if (!used.length) return null;
    const missing = r.sum.filter((x) => !used.includes(x)).map((x) => byRow.get(x.id)?.label ?? x.id);
    return { value: v, how: used.map((x, i) => `${i === 0 ? (x.sign < 0 ? "− " : "") : x.sign < 0 ? " − " : " + "}${byRow.get(x.id)?.label ?? x.id}`).join("") + (missing.length ? ` (no ${missing.join(", ")} line in this period's file)` : "") };
  }
  if (r.ratio) {
    const n = specValue(r.ratio.num, period, byRow, byLine);
    const d = specValue(r.ratio.den, period, byRow, byLine);
    if (!n || !d || d.value === 0) return null;
    return { value: (n.value / d.value) * 100, how: `${byRow.get(r.ratio.num)?.label ?? ""} ÷ ${byRow.get(r.ratio.den)?.label ?? ""}` };
  }
  return null;
}

/**
 * Why a sum row is blank in a period where some of its parts have a figure (the others don't, so the sum isn't shown):
 * the row's gap note, else the parts missing. A ratio over such a row says the same. Null where the row has a figure or
 * none of its parts has one.
 */
export function specGap(id: string, period: string, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>, seen: Set<string> = new Set()): string | null {
  const r = byRow.get(id);
  if (!r || seen.has(id) || specValue(id, period, byRow, byLine)) return null;
  seen.add(id);
  if (r.sum) {
    const has = r.sum.map((x) => specValue(x.id, period, byRow, byLine) !== null);
    if (!has.some(Boolean)) return null;
    const missing = r.sum.filter((x, i) => !has[i] && !x.opt).map((x) => byRow.get(x.id)?.label ?? x.id);
    return r.gapNote ?? `Needs ${missing.join(", ")} for this period`;
  }
  if (r.ratio) return r.gapNote ?? specGap(r.ratio.num, period, byRow, byLine, seen) ?? specGap(r.ratio.den, period, byRow, byLine, seen);
  return null;
}

/**
 * A margin the files give for some periods only (XYXX's GM % has months but no FY27-Q2: a percent can't be added up):
 * worked out for the rest from the money row it sits under, or right after, over a money row above that (revenue),
 * the pair being the one that gives the file's own figure in at least 80% of the periods the file has it (at least
 * three). SPEC §15.18.
 */
export function marginFallbacks(spec: PnlSpec, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>): Map<string, { num: string; den: string }> {
  const out = new Map<string, { num: string; den: string }>();
  const money = (r: PnlSpecRow | undefined) => !!r && !r.ratio && (r.sum ? true : r.line ? byLine.get(r.line)?.unit === "INR_CR" : false);
  const top = spec.rows;
  const visit = (rows: readonly PnlSpecRow[], parent: PnlSpecRow | null) => {
    rows.forEach((r, i) => {
      const line = r.line ? byLine.get(r.line) : undefined;
      if (line && line.unit === "PCT") {
        const anchor = money(parent ?? undefined) ? parent : [...rows.slice(0, i)].reverse().find((x) => money(x)) ?? null;
        const at = anchor ? top.findIndex((x) => x.id === anchor.id || specRows(x.children ?? []).some((y) => y.id === anchor.id)) : -1;
        const dens = top.slice(0, Math.max(at + 1, 0)).filter((x) => money(x) && x.id !== anchor?.id);
        const own = Object.entries(line.values);
        if (anchor)
          for (const d of dens) {
            const checked = own.filter(([p]) => specValue(anchor.id, p, byRow, byLine) && specValue(d.id, p, byRow, byLine));
            const hits = checked.filter(([p, v]) => {
              const n = specValue(anchor.id, p, byRow, byLine)?.value ?? 0;
              const dd = specValue(d.id, p, byRow, byLine)?.value ?? 0;
              return dd !== 0 && Math.abs((n / dd) * 100 - v) <= 0.6;
            }).length;
            // Nearly every period: one bad year in the files (a total read twice) shouldn't hide the margin.
            const ok = checked.length >= 3 && hits >= 0.8 * checked.length;
            if (ok) {
              out.set(r.id, { num: anchor.id, den: d.id });
              break;
            }
          }
      }
      visit(r.children ?? [], r);
      visit(r.other ?? [], r);
    });
  };
  visit(top, null);
  return out;
}

/** "nm" where a ratio's figure means nothing (SPEC §15.20): its denominator a money row under ₹0.5 Cr, or the ratio beyond 200%. */
function marginOver(num: string, den: string, period: string, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>): "nm" | null {
  const d = byRow.get(den);
  const money = !!d && (d.line ? byLine.get(d.line)?.unit === "INR_CR" : !!d.sum);
  if (!money) return null;
  const n = specValue(num, period, byRow, byLine);
  const x = specValue(den, period, byRow, byLine);
  return marginPct(n?.value, x?.value) === "nm" ? "nm" : null;
}

/** The spec as table rows for the periods on view: main rows on view, the rest under their row's +. */
export function specTableRows(spec: PnlSpec, lines: readonly StatementLine[], periods: readonly string[], issues: ReadonlySet<string>, ttm = false): TableRow[] {
  const byRow = new Map(specRows(spec.rows).map((r) => [r.id, r]));
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const margins = marginFallbacks(spec, byRow, byLine);
  const worked = (id: string, p: string) => {
    const m = margins.get(id);
    if (!m) return null;
    const n = specValue(m.num, p, byRow, byLine);
    const d = specValue(m.den, p, byRow, byLine);
    return n && d && d.value !== 0 ? { value: (n.value / d.value) * 100, how: `${byRow.get(m.num)?.label ?? ""} ÷ ${byRow.get(m.den)?.label ?? ""} (worked out)` } : null;
  };
  const out: TableRow[] = [];
  const empty = () => periods.map(() => ({ value: null, how: null, issue: false }));
  const add = (r: PnlSpecRow, depth: number, parent: string | null) => {
    const line = r.line ? byLine.get(r.line) : undefined;
    const kids = r.children ?? [];
    const other = r.other ?? [];
    const otherId = `${r.id}:other`;
    out.push({
      id: r.id,
      label: r.label,
      unit: r.ratio ? "PCT" : (line?.unit ?? "INR_CR"),
      unitLabel: line?.unitLabel ?? null,
      kind: r.ratio ? "RATIO" : (line?.kind ?? "FLOW"),
      depth,
      key: !!r.key,
      children: [...kids.map((k) => k.id), ...(other.length ? [otherId] : [])],
      parent,
      group: "",
      ...(r.note ? { note: r.note } : {}),
      cells: periods.map((p) => {
        const f = specValue(r.id, p, byRow, byLine) ?? worked(r.id, p);
        if (!f) return { value: null, how: specGap(r.id, p, byRow, byLine), issue: false };
        // A margin or rate over a money row: n.m. where it means nothing (SPEC §15.20).
        const m = r.ratio ? marginOver(r.ratio.num, r.ratio.den, p, byRow, byLine) : null;
        if (m === "nm") return { value: null, how: f.how, issue: false, nm: true };
        return { value: f.value, how: f.how, issue: !!line && issues.has(`${line.id}|${p}`) };
      }),
      ttm: ttm ? specTtm(r.id, periods, byRow, byLine) : null,
      ...(line ? { line: line.id } : {}),
    });
    for (const k of kids) add(k, depth + 1, r.id);
    if (other.length) {
      out.push({ id: otherId, label: "Other breakdowns", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: depth + 1, key: false, children: other.map((o) => o.id), parent: r.id, group: "", cells: empty(), ttm: null });
      for (const o of other) add(o, depth + 2, otherId);
    }
  };
  for (const r of spec.rows) add(r, 0, null);
  return out;
}

/**
 * A row's trailing twelve months at the last period on view, when that is a quarter: the four quarters to it, each
 * complete (all three months, SPEC §15.18 2026-12-04), added up; a ratio of the two rows' TTMs. Null when any is
 * missing or the row is a balance.
 */
export function specTtm(id: string, periods: readonly string[], byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>): number | null {
  // The latest whole quarter: a partial quarter's months after it are never in TTM.
  const last = lastQuarter(periods);
  const q = /^FY(\d{2})-Q([1-4])$/.exec(last);
  if (!q) return null;
  const fy = Number(q[1]);
  const n = Number(q[2]);
  const four = [0, 1, 2, 3].map((k) => (n - k >= 1 ? quarterKey(fy, n - k) : quarterKey(fy - 1, n - k + 4)));
  const sum = (rid: string): number | null => {
    const r = byRow.get(rid);
    if (!r) return null;
    if (r.ratio) return null;
    const flowsOnly = (x: PnlSpecRow): boolean => (x.line ? byLine.get(x.line)?.kind === "FLOW" : (x.sum ?? []).every((s) => { const y = byRow.get(s.id); return !!y && flowsOnly(y); }));
    if (!flowsOnly(r)) return null;
    const vs = four.map((p) => specValue(rid, p, byRow, byLine)?.value ?? null);
    return vs.every((v) => v !== null) ? (vs as number[]).reduce((a, b) => a + b, 0) : null;
  };
  const r = byRow.get(id);
  if (r?.ratio) {
    const a = sum(r.ratio.num);
    const b = sum(r.ratio.den);
    return a !== null && b ? (a / b) * 100 : null;
  }
  return sum(id);
}

// ─── The P&L from the latest MIS, for every company (SPEC §15.18, 2026-12-04) ────────────────────────────────────

const REVENUE = new Set(["REV_OPS", "TOTAL_INC"]);
const PROFIT = new Set(["EBITDA", "PBT", "PAT"]);
const isRevenueLabel = (s: string) => /\b(net\s+)?(revenues?|sales|income from operations|total income)\b/i.test(s) && !/%|growth|cost|expense/i.test(s);
const isEbitdaLabel = (s: string) => /\bebitda\b/i.test(s) && !/%|margin/i.test(s);
const isProfitLabel = (s: string) => /\b(ebitda|pbt|pat|profit before tax|profit after tax|net profit|profit for the (year|period))\b/i.test(s) && !/%|margin/i.test(s);
/** The same figures within 0.5% (or a rounding speck), period by period, on at least 3 periods both have. */
const tiesSum = (a: Readonly<Record<string, number>>, parts: readonly Readonly<Record<string, number>>[]): boolean => {
  const ps = Object.keys(a).filter((p) => parts.every((x) => x[p] !== undefined));
  if (ps.length < 3) return false;
  return ps.every((p) => {
    const s = parts.reduce((t, x) => t + (x[p] ?? 0), 0);
    const v = a[p] ?? 0;
    return Math.abs(v - s) <= Math.max(0.005 * Math.max(Math.abs(v), Math.abs(s)), 0.011);
  });
};

/** As tiesSum, in at least 80% of the periods (at least 3): one bad figure in the files doesn't break a split. */
const tiesMostly = (a: Readonly<Record<string, number>>, parts: readonly Readonly<Record<string, number>>[]): boolean => {
  const ps = Object.keys(a).filter((p) => parts.every((x) => x[p] !== undefined));
  const hits = ps.filter((p) => {
    const s = parts.reduce((t, x) => t + (x[p] ?? 0), 0);
    const v = a[p] ?? 0;
    return Math.abs(v - s) <= Math.max(0.005 * Math.max(Math.abs(v), Math.abs(s)), 0.011);
  }).length;
  return hits >= 3 && hits >= 0.8 * ps.length;
};

/**
 * Below the line, separated (SPEC §15.19): where the company shows an adjusted EBITDA, it is the headline, and the one-
 * offs between it and the reported EBITDA sit under it, the reported EBITDA last ("EBITDA (reported)").
 */
export function adjustedHeadline(rows: PnlSpecRow[], pattern?: string): PnlSpecRow[] {
  const isAdj = (r: PnlSpecRow) => (pattern ? matches(pattern, r.label) : /\badjusted\s+ebitda\b/i.test(r.label) && !/%|margin/i.test(r.label));
  const a = rows.findIndex(isAdj);
  const adj = rows[a];
  if (a < 0 || !adj) return rows;
  const e = rows.findIndex((r, i) => i > a && !isAdj(r) && isEbitdaLabel(r.label));
  const reported = rows[e];
  if (e < 0 || !reported || e - a > 12) return rows.map((r, i) => (i === a ? { ...r, key: true } : r));
  const head: PnlSpecRow = {
    ...adj,
    key: true,
    children: [...(adj.children ?? []), ...rows.slice(a + 1, e), { ...reported, label: /reported/i.test(reported.label) ? reported.label : `${reported.label} (reported)`, key: false }],
  };
  return [...rows.slice(0, a), head, ...rows.slice(e + 1)];
}

/**
 * Check every total (SPEC §15.19): a row whose parts are all money flows (the rows its formula adds up, where `totals`
 * names the formula totals) must equal their sum, within 2% (or a rounding
 * speck), in each period the file gave all of them. Worded for the company: "Revenue ≠ its parts in FY27-Q2".
 */
export function partsProblems(rows: readonly PnlSpecRow[], byId: ReadonlyMap<string, StatementLine>, totals?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const walk = (r: PnlSpecRow) => {
    const kids = r.children ?? [];
    const line = r.line ? byId.get(r.line) : undefined;
    const parts = kids.map((k) => (k.line ? byId.get(k.line) : undefined));
    if ((!totals || totals.has(r.id)) && line && line.unit === "INR_CR" && line.kind === "FLOW" && parts.length >= 2 && parts.every((p) => p && p.unit === "INR_CR" && p.kind === "FLOW")) {
      const off = Object.keys(line.values).filter((p) => {
        if (!parts.every((x) => x?.values[p] !== undefined)) return false;
        const s = parts.reduce((t, x) => t + (x?.values[p] ?? 0), 0);
        const v = line.values[p] ?? 0;
        return Math.abs(v - s) > Math.max(0.02 * Math.max(Math.abs(v), Math.abs(s)), 0.011);
      });
      const latest = off.sort((x, y) => comparePeriods(y, x))[0];
      if (latest) out.push(`${r.label} ≠ the sum of its parts in ${latest}${off.length > 1 ? ` (and ${off.length - 1} more periods)` : ""}`);
    }
    for (const k of kids) walk(k);
  };
  for (const r of rows) walk(r);
  return out;
}

/**
 * A row the sheet puts above EBITDA that belongs below it (SPEC §15.19, a profile's belowEbitda: Insolare's indirect
 * income is other income): moved to just after EBITDA, and each money subtotal from where it was down to EBITDA is shown
 * without it (that subtotal less the row), the MIS's own figure kept under Other breakdowns; percent rows under those
 * subtotals become the subtotal over the first money row (revenue).
 */
export function moveBelowEbitda(rows: PnlSpecRow[], patterns: readonly string[], byId: ReadonlyMap<string, StatementLine>): PnlSpecRow[] {
  let out = rows;
  const unitOf = (r: PnlSpecRow) => (r.line ? byId.get(r.line)?.unit : undefined);
  for (const pat of patterns) {
    const i = out.findIndex((r) => !!r.line && matches(pat, r.label));
    const moved = out[i];
    if (i < 0 || !moved) continue;
    // Only the row moves: rows nested under it (by indent) stay where they were.
    const rest = [...out.slice(0, i), ...(moved.children ?? []), ...out.slice(i + 1)];
    const at = i;
    const movedRow: PnlSpecRow = { ...moved, children: undefined };
    const e = rest.findIndex((r, k) => k >= at && (isEbitdaLabel(r.label) || (r.line ? byId.get(r.line)?.std === "EBITDA" : false)));
    if (e < 0) continue;
    const rev = rest.find((r) => unitOf(r) === "INR_CR");
    const without = (r: PnlSpecRow): PnlSpecRow => {
      if (!r.key || !r.line || unitOf(r) !== "INR_CR") return r;
      const raw = `${r.id}:mis`;
      const children = (r.children ?? []).map((k): PnlSpecRow => (unitOf(k) === "PCT" && rev ? { id: k.id, label: k.label, ratio: { num: r.id, den: rev.id } } : k));
      return { id: r.id, label: r.label, key: true, sum: [{ id: raw, sign: 1 }, { id: moved.id, sign: -1 }], children, other: [...(r.other ?? []), { id: raw, label: `${r.label}, as in the MIS (with ${moved.label})`.slice(0, 120), line: r.line }] };
    };
    out = [...rest.slice(0, at), ...rest.slice(at, e + 1).map(without), movedRow, ...rest.slice(e + 1)];
  }
  return out;
}
/**
 * A split set out below the P&L (XYXX's revenue by channel under Net Profit): a run of money rows after the last
 * profit row that adds up to a row above (in at least three periods) opens under that row instead (SPEC §15.19).
 */
export function tailSplits(rows: PnlSpecRow[], byId: ReadonlyMap<string, StatementLine>): PnlSpecRow[] {
  const lineOf = (r: PnlSpecRow) => (r.line ? byId.get(r.line) : undefined);
  const money = (r: PnlSpecRow) => lineOf(r)?.unit === "INR_CR";
  let last = -1;
  rows.forEach((r, i) => {
    if (isProfitLabel(r.label) || PROFIT.has(lineOf(r)?.std ?? "")) last = i;
  });
  if (last < 0) return rows;
  const out = rows.slice(0, last + 1).map((r) => ({ ...r }));
  let i = last + 1;
  const rest: PnlSpecRow[] = [];
  while (i < rows.length) {
    let took = 0;
    for (let k = Math.min(15, rows.length - i); k >= 2 && !took; k--) {
      const run = rows.slice(i, i + k);
      if (!run.every(money)) continue;
      const vals = run.map((r) => lineOf(r)?.values ?? {});
      const host = out.find((r) => money(r) && tiesMostly(lineOf(r)?.values ?? {}, vals));
      if (host) {
        // Its own parts stay its parts; a second split of it opens under Other breakdowns.
        if (host.children?.length) host.other = [...(host.other ?? []), ...run].slice(0, 10);
        else host.children = run;
        took = k;
      }
    }
    if (took) i += took;
    else rest.push(rows[i++] as PnlSpecRow); // i < rows.length
  }
  return [...out, ...rest];
}

/**
 * The P&L's own headline rows (2026-12-06), for the key figures: revenue is the net revenue row (smallcase: Net revenue,
 * CASE + AMC; Theater: Net revenue net of GST and returns), else the row on standard revenue, else the first revenue
 * row; EBITDA is the headline EBITDA: adjusted (Mokobara), else group or consolidated (smallcase, Kimbal), else the row
 * on standard EBITDA, else the first EBITDA row.
 */
export function specHeadlines(spec: PnlSpec, lines: readonly StatementLine[]): { revenue: PnlSpecRow | null; ebitda: PnlSpecRow | null } {
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const top = spec.rows.filter((r) => !r.ratio && (!r.line || byLine.get(r.line)?.unit === "INR_CR"));
  const std = (r: PnlSpecRow) => (r.line ? byLine.get(r.line)?.std : null);
  const revenue =
    top.find((r) => /^\s*(total\s+)?net\s+revenues?\b/i.test(r.label) && !/%|growth/i.test(r.label)) ?? top.find((r) => std(r) === "REV_OPS") ?? top.find((r) => isRevenueLabel(r.label)) ?? null;
  const eb = top.filter((r) => isEbitdaLabel(r.label) || std(r) === "EBITDA");
  const ebitda = eb.find((r) => /\badj(usted)?\b/i.test(r.label)) ?? eb.find((r) => /\b(group|consolidated|total)\b/i.test(r.label)) ?? eb.find((r) => std(r) === "EBITDA") ?? eb[0] ?? null;
  return { revenue, ebitda };
}

/** A spec row as a line (its figure in every period the lines have), for the key figures and charts. */
export function specRowLine(spec: PnlSpec, row: PnlSpecRow, lines: readonly StatementLine[], std: string): StatementLine {
  const byRow = new Map(specRows(spec.rows).map((r) => [r.id, r]));
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const periods = new Set(lines.filter((l) => l.entity === "").flatMap((l) => Object.keys(l.values)));
  const values: Record<string, number> = {};
  const sources: Record<string, string> = {};
  for (const p of periods) {
    const f = specValue(row.id, p, byRow, byLine);
    if (!f) continue;
    values[p] = f.value;
    const s = specSource(row.id, p, byRow, byLine, new Set());
    if (s) sources[p] = s;
  }
  return { id: `spec:${row.id}`, section: "P&L", label: row.label, unit: "INR_CR", unitLabel: null, kind: "FLOW", std, entity: "", sortOrder: 0, values, sources };
}

/**
 * Where a spec row's figure for a period came from, so a quarter worked out from it as a difference stays within one basis
 * (2026-12-10): a line's own source, the one source all of a sum's rows share, else "mixed"; null when unknown.
 */
function specSource(id: string, p: string, byRow: ReadonlyMap<string, PnlSpecRow>, byLine: ReadonlyMap<string, StatementLine>, seen: Set<string>): string | null {
  const r = byRow.get(id);
  if (!r || seen.has(id)) return null;
  seen.add(id);
  const l = r.line ? byLine.get(r.line) : undefined;
  if (l && l.values[p] !== undefined) return l.sources?.[p] ?? null;
  if (!r.sum) return null;
  const ss = r.sum.map((x) => specSource(x.id, p, byRow, byLine, seen)).filter((s): s is string => !!s);
  const first = ss[0] ?? null;
  return ss.every((s) => s === first) ? first : "mixed";
}

const SUBTOTAL_RE = /\b(gross (profit|margin)s?|material margin|contribution( (profit|margin))?|cm ?[1-4]|ebitda|ebidta|operating profit|profit before|profit after|net profit|pbt|pat|ebt)\b/i;
/**
 * The MIS P&L as a partner reads it (2026-12-06, as the standard P&L's subtotals view): on view, the net revenue row,
 * each subtotal (gross margin, CM1–CM3, EBITDA, PBT, PAT) and its margin; the build-up above net revenue (GMV, discount,
 * returns, GST) opens under its +, and each cost under the subtotal it leads to. Rows after the last subtotal stay.
 */
export function collapseSpecRows(rows: TableRow[], revenueId: string | null): TableRow[] {
  const blocks: TableRow[][] = [];
  for (const r of rows) {
    if (r.depth === 0) blocks.push([r]);
    else if (blocks.length) blocks[blocks.length - 1]?.push(r);
    else blocks.push([r]);
  }
  const isPct = (r: TableRow) => r.unit === "PCT";
  const isHead = (r: TableRow) => r.id === revenueId || (!isPct(r) && SUBTOTAL_RE.test(r.label) && !/%/.test(r.label));
  const out: TableRow[] = [];
  let pending: TableRow[][] = [];
  let lastHead = -1;
  for (const b of blocks) {
    const head = b[0] as TableRow;
    // A margin row stays on view under the subtotal just shown.
    if (isPct(head) && !pending.length && lastHead >= 0) {
      out.push(...b);
      continue;
    }
    if (!isHead(head)) {
      pending.push(b);
      continue;
    }
    const nested = pending.flatMap((p) => p.map((r, i) => ({ ...r, depth: r.depth + 1, parent: i === 0 ? head.id : r.parent })));
    out.push({ ...head, children: [...pending.map((p) => (p[0] as TableRow).id), ...head.children] }, ...b.slice(1), ...nested);
    lastHead = out.length;
    pending = [];
  }
  out.push(...pending.flat());
  return lastHead < 0 ? rows : out;
}

/** Why a company's latest MIS can't give its P&L, or what is off in the one it gives (for the audit). */
export interface AutoPnl {
  spec: PnlSpec | null;
  /** The sheet the P&L came from */
  sheet: string | null;
  /** Business blocks under one total (smallcase: CASE, AMC) */
  blocks: string[];
  /** What keeps it from being a clean P&L; empty when clean */
  problems: string[];
}

/**
 * The P&L as the latest MIS sets it out (SPEC §15.18, decisions of 2026-12-04):
 * a. the P&L sheet is the one whose rows tie to revenue and to EBITDA, PBT or PAT (the most tied rows when several do);
 *    its rows, order, nesting (indents) and bold rows are the P&L's. Where the sheet has separate business blocks (a
 *    heading over each, each with its own revenue), their total is on top with the blocks' revenues under it: the
 *    line that ties to their sum (a summary sheet's), else the sum; and the same for EBITDA at the foot.
 * b. no such sheet, or no layout: null, and the standard P&L stays.
 * Rows no line ties to can't be filled for older periods: left out, and counted as a problem.
 */
export function autoPnl(layout: MisLayout | null, lines: readonly StatementLine[], profile?: ReadingProfile | null): AutoPnl {
  const none = (why: string): AutoPnl => ({ spec: null, sheet: null, blocks: [], problems: [why] });
  if (!layout?.sheets.length) return none("no Excel MIS layout");
  const byId = new Map(lines.filter((l) => l.entity === "").map((l) => [l.id, l]));
  const stdOf = (r: MisLayoutRow) => (r.lineId ? (byId.get(r.lineId)?.std ?? null) : null);
  const tiedRow = (r: MisLayoutRow) => !!r.lineId && byId.has(r.lineId);
  // Revenue and a profit line by standard code; else (no sheet so coded) by the tied rows' own names.
  const score = (byName: boolean) =>
    layout.sheets
      .map((s) => ({
        s,
        rev: s.rows.some((r) => tiedRow(r) && (REVENUE.has(stdOf(r) ?? "") || (byName && isRevenueLabel(r.label)))),
        prof: s.rows.some((r) => tiedRow(r) && (PROFIT.has(stdOf(r) ?? "") || (byName && isProfitLabel(r.label)))),
        tied: s.rows.filter(tiedRow).length,
      }))
      .filter((x) => x.rev && x.prof)
      .sort((a, b) => b.tied - a.tied);
  const named = profile?.pnlSheet ? layout.sheets.find((s) => matches(profile.pnlSheet, s.name)) : undefined;
  const pick = named ? { s: named } : (score(false)[0] ?? score(true)[0]);
  if (!pick) return none("no sheet ties to both revenue and EBITDA, PBT or PAT");
  const sheet = pick.s;
  const problems: string[] = [];
  const lineRows = sheet.rows.filter((r) => r.kind === "line");
  const untied = lineRows.filter((r) => !r.lineId || !byId.has(r.lineId));
  if (untied.length) problems.push(`${untied.length} of ${lineRows.length} rows tie to no line (left out)`);

  // Blocks: headings that each lead a run of rows with its own revenue.
  type Run = { head: string | null; rows: { r: MisLayoutRow; i: number }[] };
  const runs: Run[] = [];
  sheet.rows.forEach((r, i) => {
    if (r.kind === "head") runs.push({ head: r.label, rows: [] });
    else if (r.lineId && byId.has(r.lineId)) {
      if (!runs.length) runs.push({ head: null, rows: [] });
      runs[runs.length - 1]?.rows.push({ r, i });
    }
  });
  const withRows = runs.filter((x) => x.rows.length);
  const revenueOf = (run: Run) => run.rows.find((x) => REVENUE.has(stdOf(x.r) ?? "")) ?? run.rows.find((x) => isRevenueLabel(x.r.label) && !/gross/i.test(x.r.label)) ?? run.rows.find((x) => isRevenueLabel(x.r.label));
  const blocks = withRows.filter((x) => x.head && revenueOf(x));
  const blockMode = blocks.length >= 2 && blocks.length === withRows.length;

  // Nesting within a run (SPEC §15.19): a row's parts are the rows its formula adds up (only +); else it sits under the
  // nearest row above it with a smaller indent, unless that row is a formula total that doesn't count it (Mokobara's
  // COGS is indented under Revenue but isn't part of it). A percent row may sit under a total by indent.
  const used = new Set<string>();
  const formulaTotals = new Set<string>();
  const nest = (rows: { r: MisLayoutRow; i: number }[], prefix: string): PnlSpecRow[] => {
    const made: { r: MisLayoutRow; row: PnlSpecRow }[] = [];
    for (const { r, i } of rows) {
      const line = r.lineId ?? "";
      if (used.has(line)) continue; // a line once: the first row that ties to it
      used.add(line);
      made.push({ r, row: { id: `m${i}`, label: r.label, line, ...(r.bold ? { key: true } : {}) } });
    }
    const bySheetRow = new Map(made.flatMap((x) => (x.r.row !== undefined ? [[x.r.row, x] as const] : [])));
    const parent = new Map<PnlSpecRow, PnlSpecRow>();
    const under = (a: PnlSpecRow, b: PnlSpecRow): boolean => {
      for (let p: PnlSpecRow | undefined = b; p; p = parent.get(p)) if (p === a) return true;
      return false;
    };
    for (const x of made) {
      const ps = x.r.parts;
      if (!ps || ps.length < 2 || ps.some((p) => p.sign !== 1)) continue;
      const kids = ps.map((p) => bySheetRow.get(p.row)).filter((k): k is (typeof made)[number] => !!k && k !== x);
      for (const k of kids) if (!parent.has(k.row) && !under(k.row, x.row)) parent.set(k.row, x.row);
      if (kids.length === ps.length) formulaTotals.add(x.row.id);
    }
    // A sheet of typed values (no formulas, Mokobara): a money row's parts are the rows right below it, else right
    // above it (rows not yet a part), that add up to it in every period both have (at least 3).
    const totalsHere = new Set<string>();
    if (!made.some((x) => x.r.parts?.length)) {
      const vals = (x: (typeof made)[number]) => byId.get(x.row.line ?? "")?.values ?? {};
      const money = (x: (typeof made)[number]) => byId.get(x.row.line ?? "")?.unit === "INR_CR";
      made.forEach((x, i) => {
        if (!money(x)) return;
        for (let k = 2; k <= 15 && i + k < made.length; k++) {
          const run = made.slice(i + 1, i + 1 + k);
          if (run.some((y) => !money(y) || parent.has(y.row))) break;
          // Not when one of them is itself the rest's total (that would count it twice).
          if (run.some((y, j) => j < run.length - 2 && tiesSum(vals(y), run.slice(j + 1).map(vals)))) continue;
          if (tiesSum(vals(x), run.map(vals))) {
            for (const y of run) parent.set(y.row, x.row);
            totalsHere.add(x.row.id);
            break;
          }
        }
      });
      const roots: (typeof made)[number][] = [];
      for (const x of made) {
        if (parent.has(x.row)) continue;
        if (money(x) && !totalsHere.has(x.row.id))
          for (let k = 2; k <= Math.min(12, roots.length); k++) {
            const run = roots.slice(-k);
            if (run.some((y) => !money(y))) break;
            if (tiesSum(vals(x), run.map(vals))) {
              for (const y of run) parent.set(y.row, x.row);
              roots.splice(roots.length - k, k);
              totalsHere.add(x.row.id);
              break;
            }
          }
        roots.push(x);
      }
      for (const id of totalsHere) formulaTotals.add(id);
    }
    // Indent nests a row only where the sheet shows no totals of its own; a percent row always may.
    const known = made.some((x) => x.r.parts?.length) || totalsHere.size > 0;
    const stack: { depth: number; x: (typeof made)[number] }[] = [];
    for (const x of made) {
      while (stack.length && (stack[stack.length - 1]?.depth ?? 0) >= x.r.depth) stack.pop();
      const ip = stack[stack.length - 1]?.x;
      const pct = byId.get(x.row.line ?? "")?.unit === "PCT";
      if (ip && !parent.has(x.row) && (pct || (!known && !ip.r.parts?.length)) && !under(x.row, ip.row)) parent.set(x.row, ip.row);
      stack.push({ depth: x.r.depth, x });
    }
    for (const x of made) {
      const p = parent.get(x.row);
      if (p) p.children = [...(p.children ?? []), x.row];
    }
    const top = made.filter((x) => !parent.has(x.row)).map((x) => x.row);
    for (const t of top) t.label = `${prefix}${t.label}`;
    return top;
  };

  let rows: PnlSpecRow[];
  if (!blockMode) {
    // Counts (orders, customers, AOV) are business KPIs, not P&L rows: left out here, shown under Business KPIs.
    const noCounts = (rs: PnlSpecRow[]): PnlSpecRow[] =>
      rs.filter((r) => !r.line || byId.get(r.line)?.unit !== "NUM").map((r) => (r.children ? { ...r, children: noCounts(r.children) } : r));
    rows = noCounts(tailSplits(moveBelowEbitda(adjustedHeadline(nest(withRows.flatMap((x) => x.rows), ""), profile?.headline), profile?.belowEbitda ?? [], byId), byId));
  } else {
    const names = blocks.map((b) => b.head ?? "");
    const parts = blocks.map((b) => ({ b, rev: revenueOf(b), nested: nest(b.rows, `${b.head} `) }));
    const findRow = (rs: PnlSpecRow[], id: string): PnlSpecRow | null => {
      for (const r of rs) {
        if (r.id === id) return r;
        const k = findRow([...(r.children ?? []), ...(r.other ?? [])], id);
        if (k) return k;
      }
      return null;
    };
    const valuesOf = (lineId: string | null | undefined) => (lineId ? (byId.get(lineId)?.values ?? {}) : {});
    // The total: a line that ties to the blocks' sum (a summary sheet's), else their sum.
    const total = (label: string, ids: { id: string; line: string }[]): PnlSpecRow => {
      const parts = ids.map((x) => valuesOf(x.line));
      const given = [...byId.values()].find((l) => !ids.some((x) => x.line === l.id) && l.kind === "FLOW" && tiesSum(l.values, parts));
      return given ? { id: `total:${label}`, label, line: given.id, key: true } : { id: `total:${label}`, label, key: true, sum: ids.map((x) => ({ id: x.id, sign: 1 as const })) };
    };
    const revRows = parts.map((p) => (p.rev ? findRow(p.nested, `m${p.rev.i}`) : null));
    const revIds = parts.flatMap((p) => (p.rev ? [{ id: `m${p.rev.i}`, line: p.rev.r.lineId ?? "" }] : []));
    const top = total(`Net revenue, ${names.join(" + ")} (MIS)`, revIds);
    // The blocks' revenues (with their breakdowns) under the total; each block's other rows after it.
    const detach = (rs: PnlSpecRow[], id: string): PnlSpecRow[] => rs.filter((r) => r.id !== id).map((r) => ({ ...r, ...(r.children ? { children: detach(r.children, id) } : {}) }));
    top.children = revRows.filter((r): r is PnlSpecRow => !!r);
    rows = [top];
    for (const p of parts) rows.push(...(p.rev ? detach(p.nested, `m${p.rev.i}`) : p.nested));
    const ebitdas = parts.map((p) => p.b.rows.find((x) => isEbitdaLabel(x.r.label) || stdOf(x.r) === "EBITDA"));
    if (ebitdas.every((x) => !!x)) {
      const ids = ebitdas.map((x) => ({ id: `m${x?.i}`, line: x?.r.lineId ?? "" }));
      if (ids.every((x) => findRow(rows, x.id))) rows.push(total(`EBITDA, ${names.join(" + ")}`, ids));
    }
  }
  if (!rows.length) return none(`the ${sheet.name} sheet has no rows that tie to lines`);
  // Basis written on the line (SPEC §15.19): "MIS basis", "100% of SPVs".
  const withBasis = (rs: PnlSpecRow[]): PnlSpecRow[] =>
    rs.map((r) => {
      const b = profile?.basis?.find((x) => matches(x.label, r.label));
      const label = b && !r.label.toLowerCase().includes(b.text.toLowerCase()) ? `${r.label} (${b.text})`.slice(0, 120) : r.label;
      return { ...r, label, ...(r.children ? { children: withBasis(r.children) } : {}) };
    });
  rows = withBasis(rows);
  // A total that isn't the sum of its parts in the company's own sheet is the company's figure, never a problem
  // (2026-12-06); partsProblems stays for checking our own nesting by hand.
  const spec: PnlSpec = { fileName: layout.fileName, setAt: "", rows };
  const parsed = pnlSpecZ.safeParse(spec);
  if (!parsed.success) return { spec: null, sheet: sheet.name, blocks: blockMode ? blocks.map((b) => b.head ?? "") : [], problems: [...problems, "the layout is too large to show as a P&L"] };
  problems.push(...specProblems(parsed.data, lines));
  // Revenue and a profit line must show for the latest complete quarter.
  return { spec: parsed.data, sheet: sheet.name, blocks: blockMode ? blocks.map((b) => b.head ?? "") : [], problems };
}