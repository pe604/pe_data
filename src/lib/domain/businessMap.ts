// Business map (docs/business-map-spec.md, SPEC §15.18): how a company's lines connect. Links are SUM (children add
// up, with a sign for "less"), RATIO (parent = numerator / denominator) or DRIVER (a volume or base behind a revenue
// or cost line, shown with its implied rate). Pure: no React or Prisma, unit-tested in tests/unit/businessMap.test.ts.

import { lineKey } from "./misHistory";

export const LINK_OPS = ["SUM", "RATIO", "DRIVER"] as const;
export type LinkOp = (typeof LINK_OPS)[number];
/** FIGURES: found by the figures alone (a set of lines that adds up to another, SPEC §15.18, 2026-12-04). */
export const LINK_SOURCES = ["FORMULA", "LAYOUT", "FIGURES", "AI", "MANUAL"] as const;
export type LinkSource = (typeof LINK_SOURCES)[number];

/** Within 2% is a tie (docs/business-map-spec.md, design 3). */
export const TIE = 0.02;
/** A SUM or RATIO is kept when at least 75% of its shared periods agree (at least 2). */
export const KEEP_SHARE = 0.75;
export const MIN_SHARED = 2;

/** Period → figure. */
export type Series = Record<string, number>;

// ─── Excel formulas ─────────────────────────────────────────────────────────

export interface CellRef {
  /** null = the formula's own sheet */
  sheet: string | null;
  col: string;
  row: number;
}

/** What a cell's formula says about its row: a sum of other cells (signed), a ratio, or one other cell. */
export type CellFormula =
  | { op: "SUM"; terms: { ref: CellRef; sign: 1 | -1 }[] }
  | { op: "RATIO"; num: CellRef; den: CellRef }
  | { op: "REF"; ref: CellRef };

const REF = String.raw`(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w .&-]*))!)?\$?([A-Z]{1,3})\$?(\d+)`;
const refAt = (m: RegExpExecArray): CellRef => ({ sheet: m[1] ? m[1].replace(/''/g, "'") : (m[2] ?? null), col: m[3] ?? "", row: Number(m[4]) });

function colNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function colOf(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** The cells of a range (same sheet), e.g. K10:K13, or a single cell. */
function expand(a: CellRef, b: CellRef | null): CellRef[] {
  if (!b) return [a];
  const out: CellRef[] = [];
  const [r0, r1] = [Math.min(a.row, b.row), Math.max(a.row, b.row)];
  const [c0, c1] = [Math.min(colNum(a.col), colNum(b.col)), Math.max(colNum(a.col), colNum(b.col))];
  if ((r1 - r0 + 1) * (c1 - c0 + 1) > 200) return [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ sheet: a.sheet, col: colOf(c), row: r });
  return out;
}

/**
 * A cell formula as the business map reads it (SheetJS's cell.f / exceljs's cell.formula, without "="):
 * `D16+D17-D18`, `SUM(D10:D13)`, `D11+SUM(D15:D17)` → SUM (a minus → sign -1); `D25/D24` → RATIO;
 * `'BU-wise'!K14` → REF. Anything else (constants, *, other functions) → null.
 */
export function parseFormula(formula: string): CellFormula | null {
  const f = formula.replace(/^=/, "").replace(/\s+/g, "");
  if (!f) return null;
  const one = new RegExp(`^${REF}$`);
  let m = one.exec(f);
  if (m) return { op: "REF", ref: refAt(m) };
  const ratio = new RegExp(`^(${REF})/(${REF})$`);
  if ((m = ratio.exec(f))) {
    const a = new RegExp(`^${REF}$`).exec(m[1] ?? "");
    const b = new RegExp(`^${REF}$`).exec(m[6] ?? "");
    if (a && b) return { op: "RATIO", num: refAt(a), den: refAt(b) };
  }
  // Terms: [+-] then a ref, or SUM(ref[:ref][,ref[:ref]]...)
  const terms: { ref: CellRef; sign: 1 | -1 }[] = [];
  const term = new RegExp(`([+-]?)(?:SUM\\(([^()]*)\\)|(${REF}))`, "gy");
  let pos = 0;
  while (pos < f.length) {
    term.lastIndex = pos;
    const t = term.exec(f);
    if (!t || t.index !== pos) return null;
    if (!t[1] && pos > 0) return null; // two terms with no operator between
    const sign: 1 | -1 = t[1] === "-" ? -1 : 1;
    if (t[2] !== undefined) {
      for (const part of t[2].split(",")) {
        const [x, y] = part.split(":");
        const a = new RegExp(`^${REF}$`).exec(x ?? "");
        const b = y === undefined ? null : new RegExp(`^${REF}$`).exec(y);
        if (!a || (y !== undefined && !b)) return null;
        for (const ref of expand(refAt(a), b ? { ...refAt(b), sheet: refAt(a).sheet } : null)) terms.push({ ref, sign });
      }
    } else {
      const a = new RegExp(`^${REF}$`).exec(t[3] ?? "");
      if (!a) return null;
      terms.push({ ref: refAt(a), sign });
    }
    pos = term.lastIndex;
  }
  return terms.length ? { op: "SUM", terms } : null;
}

/** A row's link as its formulas give it: rows on this sheet or another (column dropped). */
export type RowRef = { sheet: string; row: number };
export type RowFormula = { op: "SUM"; terms: { ref: RowRef; sign: 1 | -1 }[] } | { op: "RATIO"; num: RowRef; den: RowRef };

/**
 * The link a row's formulas give, from its cells' formulas (column → formula). Only formulas about other rows count:
 * on its own sheet, every cell referred to must be in the cell's own column (a quarter = its months is a roll-up of
 * periods, not a link). A REF to another sheet is a SUM of one (the line equals that line). The formula most cells
 * share wins; null when none does.
 */
export function rowFormula(sheet: string, row: number, formulas: Map<string, string>): RowFormula | null {
  const votes = new Map<string, { n: number; f: RowFormula }>();
  for (const [col, text] of formulas) {
    const p = parseFormula(text);
    if (!p) continue;
    const ok = (r: CellRef) => (r.sheet === null || r.sheet === sheet ? r.col === col && r.row !== row : true);
    const rowRef = (r: CellRef): RowRef => ({ sheet: r.sheet ?? sheet, row: r.row });
    let f: RowFormula | null = null;
    if (p.op === "REF") f = ok(p.ref) && (p.ref.sheet ?? sheet) !== sheet ? { op: "SUM", terms: [{ ref: rowRef(p.ref), sign: 1 }] } : null;
    else if (p.op === "RATIO") f = ok(p.num) && ok(p.den) ? { op: "RATIO", num: rowRef(p.num), den: rowRef(p.den) } : null;
    // A REF inside the sheet (the row repeats another row) isn't a link either.
    else if (p.terms.every((t) => ok(t.ref))) {
      const terms = p.terms.map((t) => ({ ref: rowRef(t.ref), sign: t.sign }));
      // `R18-R18` and the like: nothing left once a row cancels itself out.
      if (terms.length > 1 || terms[0]?.ref.sheet !== sheet) f = { op: "SUM", terms };
    }
    if (!f) continue;
    const key = JSON.stringify(f);
    const v = votes.get(key);
    if (v) v.n++;
    else votes.set(key, { n: 1, f });
  }
  return [...votes.values()].sort((a, b) => b.n - a.n)[0]?.f ?? null;
}

// ─── Layout ─────────────────────────────────────────────────────────────────

export interface LayoutLine {
  id: string;
  section: string;
  label: string;
  unit: string;
  entity: string;
}

/**
 * SUM links the labels propose (design 2, layout): "<total> – <part>" is a part of "<total>" in the same section and
 * entity; "Less: x" or "(-) x" subtracts. A line in a section named "<section> – <line>" is that line's part.
 */
export function layoutLinks(lines: LayoutLine[]): { parentId: string; children: { lineId: string; sign: 1 | -1 }[] }[] {
  const byParent = new Map<string, { lineId: string; sign: 1 | -1 }[]>();
  const add = (p: string, c: string, sign: 1 | -1) => {
    if (p === c) return;
    const list = byParent.get(p) ?? [];
    if (!list.some((x) => x.lineId === c)) list.push({ lineId: c, sign });
    byParent.set(p, list);
  };
  const find = (entity: string, section: string, label: string, unit: string) =>
    lines.find((l) => l.entity === entity && lineKey(l.section) === lineKey(section) && lineKey(l.label) === lineKey(label) && l.unit === unit);
  for (const l of lines) {
    const less = /^(?:less\s*[:\-]|\(-\)|-)\s*/i.test(l.label);
    const i = l.label.lastIndexOf(" – ");
    if (i > 0) {
      const head = l.label.slice(0, i).replace(/^(?:less\s*[:\-]|\(-\))\s*/i, "");
      const p = find(l.entity, l.section, head, l.unit);
      if (p) add(p.id, l.id, less ? -1 : 1);
      continue;
    }
    const j = l.section.lastIndexOf(" – ");
    if (j > 0) {
      const p = find(l.entity, l.section.slice(0, j), l.section.slice(j + 3), l.unit);
      if (p) add(p.id, l.id, less ? -1 : 1);
    }
  }
  return [...byParent].filter(([, c]) => c.length >= 2).map(([parentId, children]) => ({ parentId, children }));
}

// ─── The proof ──────────────────────────────────────────────────────────────

export interface Member {
  series: Series;
  sign: 1 | -1;
}

/** What the children make the parent in one period; null if a child has no figure there. */
export function expectedValue(op: "SUM" | "RATIO", children: Member[], period: string, pct: boolean): number | null {
  const vals = children.map((c) => c.series[period]);
  if (vals.some((v) => v === undefined || !Number.isFinite(v))) return null;
  if (op === "SUM") return children.reduce((s, c) => s + c.sign * (c.series[period] ?? 0), 0);
  const num = children.find((c) => c.sign === 1)?.series[period];
  const den = children.find((c) => c.sign === -1)?.series[period];
  if (num === undefined || den === undefined || den === 0) return null;
  return (num / den) * (pct ? 100 : 1);
}

/** How far apart two figures are, as a share of the larger (0 when both are about zero). */
export function gapOf(actual: number, expected: number): number {
  const big = Math.max(Math.abs(actual), Math.abs(expected));
  if (big < 1e-9) return 0;
  // Figures stored to 2 decimals: a sum of small rounded parts may be off by a cent or two.
  if (Math.abs(actual - expected) <= 0.015) return 0;
  return Math.abs(actual - expected) / big;
}

/** One member scaled by a power of ten: -1 = the parent, else the child's index. */
export interface ScaleFix {
  member: number;
  factor: number;
}

export type BreakCause =
  | { kind: "UNIT"; fixes: ScaleFix[] }
  | { kind: "PART_MISSING" }
  | { kind: "PART_EXTRA" }
  | { kind: "DEFINITION" }
  | { kind: "UNKNOWN" };

export interface PeriodCheck {
  period: string;
  actual: number;
  expected: number;
  gap: number;
  status: "TIE" | "UNIT" | "BREAK";
  cause: BreakCause | null;
}

export interface Proof {
  shared: number;
  ties: number;
  /** Periods that tie once one or two figures are scaled by a power of ten (a unit slip) */
  unitSlips: number;
  kept: boolean;
  worstGap: number;
  periods: PeriodCheck[];
}

const FACTORS = [10, 100, 1000, 0.1, 0.01, 0.001];

/** The fewest figures (one, else the parent and one child) to scale by a power of ten for the period to tie. */
export function unitFix(op: "SUM" | "RATIO", parent: number, children: Member[], period: string, pct: boolean): ScaleFix[] | null {
  // A slip copies the same digits in another unit: fixed, it ties almost exactly (0.6%), and it left a real gap (5%).
  // Small misses (a restated figure) are not slips, however some scaling happens to close them.
  const before = expectedValue(op, children, period, pct);
  if (before === null || gapOf(parent, before) <= 0.05) return null;
  const tryFix = (fixes: ScaleFix[]) => {
    const scale = (i: number) => fixes.find((x) => x.member === i)?.factor ?? 1;
    const kids = children.map((c, i) => ({ ...c, series: { [period]: (c.series[period] ?? 0) * scale(i) } }));
    const e = expectedValue(op, kids, period, pct);
    return e !== null && gapOf(parent * scale(-1), e) <= 0.006;
  };
  let best: ScaleFix[] | null = null;
  for (let m = -1; m < children.length && !best; m++) for (const f of FACTORS) if (tryFix([{ member: m, factor: f }])) { best = [{ member: m, factor: f }]; break; }
  if (best) return best;
  for (const fp of FACTORS) for (let m = 0; m < children.length; m++) for (const f of FACTORS) if (tryFix([{ member: -1, factor: fp }, { member: m, factor: f }])) return [{ member: -1, factor: fp }, { member: m, factor: f }];
  return null;
}

/**
 * Proves a SUM or RATIO link on the figures (design 3): each shared period ties (within 2%), ties once a figure is
 * scaled by a power of ten (a unit slip), or breaks. Kept when ties and unit slips are at least 75% of at least 2
 * shared periods, with at least 2 real ties. Breaks are given a likely cause: a part missing (the parts fall short),
 * a part extra (they overshoot), or a definition change (the breaks are a run at the start or end of the history).
 */
export function proveLink(op: "SUM" | "RATIO", parent: Series, children: Member[], periods: string[], pct = false): Proof {
  const checks: PeriodCheck[] = [];
  for (const p of periods) {
    const a = parent[p];
    if (a === undefined) continue;
    const e = expectedValue(op, children, p, pct);
    if (e === null) continue;
    const gap = gapOf(a, e);
    if (gap <= TIE) {
      checks.push({ period: p, actual: a, expected: e, gap, status: "TIE", cause: null });
      continue;
    }
    const fixes = unitFix(op, a, children, p, pct);
    checks.push({ period: p, actual: a, expected: e, gap, status: fixes ? "UNIT" : "BREAK", cause: fixes ? { kind: "UNIT", fixes } : null });
  }
  const ties = checks.filter((c) => c.status === "TIE").length;
  const unitSlips = checks.filter((c) => c.status === "UNIT").length;
  const shared = checks.length;
  // A run of breaks before the first tie or after the last: the line was defined differently then.
  const firstTie = checks.findIndex((c) => c.status === "TIE");
  const lastTie = checks.map((c) => c.status).lastIndexOf("TIE");
  checks.forEach((c, i) => {
    if (c.status !== "BREAK") return;
    if (firstTie >= 0 && (i < firstTie || i > lastTie) && checks.filter((x) => x.status === "BREAK").length >= 2) c.cause = { kind: "DEFINITION" };
    else if (op === "SUM") c.cause = Math.abs(c.actual) > Math.abs(c.expected) ? { kind: "PART_MISSING" } : { kind: "PART_EXTRA" };
    else c.cause = { kind: "UNKNOWN" };
  });
  return {
    shared,
    ties,
    unitSlips,
    kept: shared >= MIN_SHARED && ties >= MIN_SHARED && (ties + unitSlips) / shared >= KEEP_SHARE,
    worstGap: checks.reduce((w, c) => Math.max(w, c.gap), 0),
    periods: checks,
  };
}

// ─── Sums found by the figures (2026-12-04) ─────────────────────────────────

export interface SumLine {
  id: string;
  section: string;
  unit: string;
  kind: string;
  /** What the line's figures multiply by to compare with others of its unit (a count in lakh: 1e5); 1 for money */
  scale: number;
  values: Series;
  /** Its name: a profit or margin line (what is left after costs) is never a part of a breakup */
  label?: string;
  /** Its standard line (revenue, employee cost, tax, …): a standard line is never a found part */
  std?: string | null;
}
export interface FoundSum {
  parentId: string;
  children: string[];
  shared: number;
  ties: number;
}

const MAX_PARTS = 6;
const MAX_CANDIDATES = 14;
/** What is left after costs (revenue = costs + EBITDA is arithmetic, not a breakup): never a found part. */
const RESIDUAL = /\b(ebitda|ebit|profit|pat|pbt|margin|cm\s*\d|contribution|surplus|loss|tax|taxes|depreciation|amorti[sz]ation)\b/i;
/** A cost: its parts are costs, and a cost is never a part of anything else (revenue = expenses + tax is a coincidence). */
const COSTLIKE = /\b(costs?|expenses?|expenditure|salar(y|ies)|employee|payouts?|purchases?|materials?|opex|overheads?|spends?|marketing|advertis\w*|commissions?|rent|fees paid|finance cost|interest expense)\b/i;
/** A row named for a period ("Aug", "Q3", "FY26"): a table read sideways, never a parent or a part. */
const PERIODISH = /^\s*((jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(\s*[-'’]?\s*\d{2,4})?|q[1-4](\s*fy\s*\d{2,4})?|h[12](\s*fy\s*\d{2,4})?|fy\s*\d{2,4})\s*$/i;
/** The side of a balance sheet a line is on: assets never add up to a liability (the balance sheet's identity). */
const sideOf = (label: string) => (/\b(liabilit\w*|equity|net worth|borrowings?|payables?|provisions?)\b/i.test(label) ? "L" : /\bassets?\b/i.test(label) ? "A" : null);
/** Gross or net: a gross line's parts are never net lines, nor the other way (smallcase's dry run, 2026-12-04). */
const basisOf = (label: string) => (/\bgross\b/i.test(label) ? "G" : /\bnet\b/i.test(label) ? "N" : null);
/** A line's name without its unit or brackets, for "the same line in another table" (never its own part). */
const nameKey = (label: string) => label.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/** The tie a found sum needs: tighter than a formula's (more sets tried, more chances of a coincidence). */
const FIG_TIE = 0.01;
const FIG_MIN_TIES = 3;

function* combos(n: number, k: number, start = 0, acc: number[] = []): Generator<number[]> {
  if (acc.length === k) {
    yield acc;
    return;
  }
  for (let i = start; i <= n - (k - acc.length); i++) yield* combos(n, k, i + 1, [...acc, i]);
}

/**
 * Lines that add up to another, found by trying sets of 2 to 6 of them (SPEC §15.18, 2026-12-04). Only lines of the
 * same unit and kind, compared in one unit (`scale`), each no larger than the parent, at least 1% of it in some period
 * and never negative. Never a standard line, a profit, tax or depreciation line as a part; a cost's parts are costs and
 * a cost is a part of costs only (revenue = expenses + tax is a coincidence of the figures, not a breakup); never a
 * net line under a gross one or the other way, an asset under a liability, the same name from another table, or a row
 * named for a period. The parts come from the parent's own table, else all from one other table. A set is kept when
 * it ties within 1% in 75% of the periods all of them share and in at least 3 periods for 2 parts, one more for each
 * part more, and one more again for parts from another table (more sets tried, more chances of a coincidence). The fewest parts that tie win (the coarsest breakup); at that
 * size the best set wins (most ties, most periods), other sets that share no line with it are kept as other
 * breakdowns, and a different set as good as the best that overlaps it makes the parent ambiguous: no link. Lines with
 * the same figures as another candidate count once (the one with more periods).
 */
export function findSums(lines: SumLine[]): { found: FoundSum[]; ambiguous: string[] } {
  const found: FoundSum[] = [];
  const ambiguous: string[] = [];
  const sv = (l: SumLine): Series => Object.fromEntries(Object.entries(l.values).map(([p, v]) => [p, v * l.scale]));
  const scaled = new Map(lines.map((l) => [l.id, sv(l)]));
  const usable = lines.filter((l) => l.unit !== "PCT" && l.kind !== "RATIO" && Object.keys(l.values).length >= FIG_MIN_TIES && !PERIODISH.test(l.label ?? ""));
  for (const parent of usable) {
    const pv = scaled.get(parent.id) ?? {};
    const pps = Object.keys(pv).filter((p) => (pv[p] ?? 0) > 0);
    if (pps.length < FIG_MIN_TIES) continue;
    const parentCost = COSTLIKE.test(parent.label ?? "");
    const parentSide = sideOf(parent.label ?? "");
    const parentName = nameKey(parent.label ?? "");
    const parentBasis = basisOf(parent.label ?? "");
    const shareWith = (cv: Series) => pps.filter((p) => cv[p] !== undefined);
    const raw = usable
      .filter(
        (c) =>
          c.id !== parent.id &&
          c.unit === parent.unit &&
          c.kind === parent.kind &&
          !c.std &&
          !RESIDUAL.test(c.label ?? "") &&
          COSTLIKE.test(c.label ?? "") === parentCost &&
          !(parentSide && sideOf(c.label ?? "") && sideOf(c.label ?? "") !== parentSide) &&
          !(parentName && nameKey(c.label ?? "") === parentName) &&
          !(parentBasis && basisOf(c.label ?? "") && basisOf(c.label ?? "") !== parentBasis),
      )
      .map((c) => ({ c, cv: scaled.get(c.id) ?? {} }))
      .filter(({ cv }) => {
        const sh = shareWith(cv);
        if (sh.length < FIG_MIN_TIES) return false;
        // No larger than the parent, never negative, and not the parent's own figures (a copy of it).
        if (sh.some((p) => (cv[p] ?? 0) < 0 || (cv[p] ?? 0) > (pv[p] ?? 0) * 1.01 + 0.015)) return false;
        if (sh.every((p) => gapOf(pv[p] ?? 0, cv[p] ?? 0) <= TIE)) return false;
        // A part that matters: at least 1% of the parent in some period.
        return sh.some((p) => (cv[p] ?? 0) >= (pv[p] ?? 0) * 0.01);
      })
      .sort((a, b) => shareWith(b.cv).length - shareWith(a.cv).length);
    // Copies of one another count once.
    const cands: typeof raw = [];
    for (const x of raw) {
      const dup = cands.find((y) => {
        const sh = Object.keys(x.cv).filter((p) => y.cv[p] !== undefined);
        return sh.length >= 2 && sh.every((p) => gapOf(x.cv[p] ?? 0, y.cv[p] ?? 0) <= 0.005);
      });
      if (!dup) cands.push(x);
    }
    // The smallest sets first; the search stops at the first size where a set ties (the coarsest breakup).
    // Each part more needs one tie more (2 parts 3 ties, 4 parts 5): more lines tried, more chances of a coincidence.
    const run = (pool: typeof cands, sameSection: boolean) => {
      const n = Math.min(pool.length, MAX_CANDIDATES);
      for (let k = 2; k <= Math.min(MAX_PARTS, n); k++) {
        const need = (sameSection ? FIG_MIN_TIES : FIG_MIN_TIES + 1) + (k - 2);
        const hits: FoundSum[] = [];
        for (const idx of combos(n, k)) {
          const parts = idx.map((i) => pool[i]).filter((x): x is (typeof pool)[number] => !!x);
          const shared = pps.filter((p) => parts.every((x) => x.cv[p] !== undefined));
          if (shared.length < need) continue;
          let ties = 0;
          for (const p of shared) if (gapOf(pv[p] ?? 0, parts.reduce((s, x) => s + (x.cv[p] ?? 0), 0)) <= FIG_TIE) ties++;
          if (ties >= need && ties / shared.length >= KEEP_SHARE) {
            hits.push({ parentId: parent.id, children: parts.map((x) => x.c.id), shared: shared.length, ties });
            if (hits.length > 50) break; // far too many ways to add up: ambiguous whatever the rest say
          }
        }
        if (hits.length) return hits;
      }
      return [];
    };
    // Its own table first; else the parts all from one other table (a breakup table), never a mix of tables.
    let hits = run(cands.filter((x) => x.c.section === parent.section), true);
    if (!hits.length) {
      const others = [...new Set(cands.map((x) => x.c.section))].filter((sec) => sec !== parent.section);
      const all = others.flatMap((sec) => run(cands.filter((x) => x.c.section === sec), false));
      const fewest = Math.min(...all.map((h) => h.children.length));
      hits = all.filter((h) => h.children.length === fewest);
    }
    if (!hits.length) continue;
    hits.sort((a, b) => b.ties - a.ties || b.shared - a.shared);
    const best = hits[0] as FoundSum;
    const rival = hits.slice(1).find((h) => h.ties === best.ties && h.shared === best.shared && h.children.length === best.children.length && h.children.some((c) => best.children.includes(c)));
    if (rival) {
      ambiguous.push(parent.id);
      continue;
    }
    const kept = [best];
    for (const h of hits.slice(1)) if (kept.length < 3 && kept.every((k) => !k.children.some((c) => h.children.includes(c)))) kept.push(h);
    found.push(...kept);
  }
  return { found, ambiguous };
}

/** "10×", "1/10", "100× (lakh vs thousand)" for a factor on a line with that unit label. */
export function factorText(factor: number, unitLabel: string | null = null): string {
  const big = factor >= 1 ? factor : 1 / factor;
  const t = factor >= 1 ? `${Math.round(big)}×` : `1/${Math.round(big)}`;
  return Math.round(big) === 100 && /lakh|lac|000|thousand|\bk\b/i.test(unitLabel ?? "") ? `${t} (lakh vs thousand)` : t;
}

/** A break's cause in words, for the data issue. Names the member to fix for a unit slip. */
export function causeText(cause: BreakCause, names: { parent: string; children: string[] }, unitLabels: (string | null)[] = []): string {
  switch (cause.kind) {
    case "UNIT":
      return cause.fixes
        .map((f) => {
          const who = f.member === -1 ? names.parent : (names.children[f.member] ?? "a part");
          // The figure shown is off by 1/factor: scaling it by factor makes it tie.
          return `${who} looks ${factorText(f.factor >= 1 ? f.factor : 1 / f.factor, unitLabels[f.member + 1] ?? null)} too ${f.factor >= 1 ? "low" : "high"} (unit slip)`;
        })
        .join("; ");
    case "PART_MISSING":
      return "the parts fall short of the total: a part is missing";
    case "PART_EXTRA":
      return "the parts add up to more than the total: a part is extra or counted twice";
    case "DEFINITION":
      return "the total was defined differently in these periods (definition change)";
    default:
      return "does not tie";
  }
}

// ─── Unit slips against the source file ─────────────────────────────────────

/**
 * Periods where the figure shown is a power of ten (10×, 100×, 1000×, or the inverse) away from the source file's
 * own figure for that line: a unit slip in reading. Figures within 2% are fine; anything else is not a slip.
 */
export function fileSlips(shown: Series, file: Series): { period: string; shown: number; file: number; factor: number }[] {
  const out: { period: string; shown: number; file: number; factor: number }[] = [];
  for (const [p, f] of Object.entries(file)) {
    const s = shown[p];
    if (s === undefined || !f || !s) continue;
    const r = s / f;
    for (const k of FACTORS) if (Math.abs(r / k - 1) <= TIE) out.push({ period: p, shown: s, file: f, factor: k });
  }
  return out;
}

// ─── Drivers ────────────────────────────────────────────────────────────────

export const DRIVER_KINDS = ["VOLUME", "BASE", "PRICE"] as const;
export type DriverKind = (typeof DRIVER_KINDS)[number];

/** Months in a period key: a quarter is 3, a half 6, a year 12, a month 1 (YTD: to its month in the FY). */
export function periodMonthsCount(p: string): number {
  if (/^FY\d{2}-Q[1-4]$/.test(p)) return 3;
  if (/^FY\d{2}-H[12]$/.test(p)) return 6;
  if (/^FY\d{2}$/.test(p)) return 12;
  if (/^\d{4}-\d{2}$/.test(p)) return 1;
  const ytd = /^YTD-\d{4}-(\d{2})$/.exec(p);
  if (ytd) return ((Number(ytd[1]) + 8) % 12) + 1;
  return 12;
}

/**
 * The rate a driver implies per period (design 5): revenue ÷ base. For a stock base (assets, loan book, subscribers
 * at a date) the rate is annualised (yield, take rate on assets); for a flow base (orders, amount transacted) it's per
 * unit in the period. `pct` gives it as a percentage. Periods missing either side are left out.
 */
export function impliedRate(revenue: Series, base: Series, opts: { stock: boolean; pct: boolean }): Series {
  const out: Series = {};
  for (const [p, r] of Object.entries(revenue)) {
    const b = base[p];
    if (b === undefined || !b) continue;
    const per = r / b;
    const annual = opts.stock ? per * (12 / periodMonthsCount(p)) : per;
    out[p] = opts.pct ? annual * 100 : annual;
  }
  return out;
}

/**
 * Periods whose implied rate is a power of ten off the others' median (a unit slip in the revenue or the base); only
 * judged with at least 4 periods, and only when the other periods agree with each other (within 3× of the median).
 */
export function rateSlips(rate: Series): { period: string; factor: number }[] {
  const vals = Object.entries(rate).filter(([, v]) => v > 0);
  if (vals.length < 4) return [];
  const sorted = vals.map(([, v]) => v).sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
  if (!med) return [];
  const out: { period: string; factor: number }[] = [];
  for (const [p, v] of vals) {
    const r = v / med;
    for (const k of [10, 100, 1000, 0.1, 0.01, 0.001]) if (Math.abs(Math.log10(r) - Math.log10(k)) <= 0.12) out.push({ period: p, factor: k });
  }
  const rest = vals.filter(([p]) => !out.some((o) => o.period === p));
  return rest.every(([, v]) => v / med < 3 && med / v < 3) ? out : [];
}

// ─── Matching sheet rows to lines ───────────────────────────────────────────

/** A sheet row's figures by period (already converted to the line's stored unit) and its label. */
export interface SheetRow {
  sheet: string;
  row: number;
  label: string;
  /** Figures as the sheet shows them (percent cells as percent) */
  values: Series;
  /** The row's stated money unit as a factor to ₹ Cr ("INR cr" → 1, "Rs lakh" → 0.01); null when none is stated */
  toCr: number | null;
}

/** A row's figures in a line's stored unit: money in ₹ Cr (by the row's stated unit), anything else as shown. */
export const rowValues = (r: SheetRow, unit: string): Series =>
  unit === "INR_CR" && r.toCr !== null && r.toCr !== 1 ? Object.fromEntries(Object.entries(r.values).map(([p, v]) => [p, v * (r.toCr ?? 1)])) : r.values;

/** Words of a label for matching ("Non-fee assets – 1P" → non, fee, assets, 1p). */
const words = (s: string) => new Set(lineKey(s).split(" ").filter((w) => w.length > 0 && !["of", "the", "and", "in", "total"].includes(w)));

export function labelOverlap(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w) || y.has(w.replace(/s$/, "")) || y.has(`${w}s`)) n++;
  return n / Math.min(x.size, y.size);
}

export interface RowMatch {
  sheet: string;
  row: number;
  lineId: string;
  /** Periods equal to the file (within 0.5%) */
  equal: number;
  /** Periods a power of ten away (a unit slip) */
  slips: { period: string; shown: number; file: number; factor: number }[];
}

/**
 * Which line each sheet row is (pilot and rollout, for files read before the reader kept cells): a line matches a row
 * when, over at least 2 shared periods, each figure equals the file's or is a power of ten away (up to 1 in 5 may
 * differ: restated later), with at least 2
 * equal, or (no equal one, all slipped by one factor) when the labels share most words. Best match per line wins
 * (most equal periods, then label overlap); several rows may be one line (the summary repeats the unit sheet).
 */
export function matchRows(rows: SheetRow[], lines: { id: string; label: string; section: string; unit: string; values: Series }[]): RowMatch[] {
  const out: RowMatch[] = [];
  for (const l of lines) {
    let best: { m: RowMatch; score: number }[] = [];
    for (const r of rows) {
      const fileValues = rowValues(r, l.unit);
      const shared = Object.keys(fileValues).filter((p) => l.values[p] !== undefined && fileValues[p] !== 0);
      if (shared.length < 2) continue;
      let equal = 0;
      const slips: RowMatch["slips"] = [];
      let bad = 0;
      for (const p of shared) {
        const s = l.values[p] ?? 0;
        const f = fileValues[p] ?? 0;
        if (Math.abs(s - f) <= Math.max(0.005 * Math.abs(f), 0.006)) equal++;
        else {
          const k = FACTORS.find((x) => Math.abs(s / f / x - 1) <= 0.005);
          if (k) slips.push({ period: p, shown: s, file: f, factor: k });
          else bad++;
        }
      }
      const overlap = Math.max(labelOverlap(l.label, r.label), labelOverlap(`${l.section} ${l.label}`, r.label));
      // A restated period or two (the figure shown came from a later file) don't stop a match.
      const ok = bad <= Math.floor(0.2 * shared.length) && (equal >= 2 || (equal === 0 && slips.length >= 2 && new Set(slips.map((s) => s.factor)).size === 1 && overlap >= 0.6) || (equal >= 1 && slips.length >= 1 && overlap >= 0.6));
      if (!ok) continue;
      const score = equal * 10 + slips.length * 2 + overlap;
      best.push({ m: { sheet: r.sheet, row: r.row, lineId: l.id, equal, slips }, score });
    }
    if (!best.length) continue;
    const top = Math.max(...best.map((b) => b.score));
    best = best.filter((b) => b.score >= top - 1e-9);
    for (const b of best) out.push(b.m);
  }
  return out;
}

/** Sheet columns → period, by the votes of matched figures (the period whose figure sits in that column most often). */
export function columnPeriods(votes: { sheet: string; col: string; period: string }[]): Map<string, string> {
  const tally = new Map<string, Map<string, number>>();
  for (const v of votes) {
    const k = `${v.sheet}|${v.col}`;
    const t = tally.get(k) ?? new Map<string, number>();
    t.set(v.period, (t.get(v.period) ?? 0) + 1);
    tally.set(k, t);
  }
  const out = new Map<string, string>();
  const used = new Map<string, Set<string>>();
  const tops = [...tally].map(([k, t]) => [k, [...t].sort((a, b) => b[1] - a[1])[0] ?? ["", 0]] as const).sort((a, b) => b[1][1] - a[1][1]);
  for (const [k, [p, n]] of tops) {
    if (!p || n < 2) continue;
    const sheet = k.split("|")[0] ?? "";
    const u = used.get(sheet) ?? new Set<string>();
    if (u.has(p)) continue; // one column per period on a sheet: the first (most votes) wins
    u.add(p);
    used.set(sheet, u);
    out.set(k, p);
  }
  return out;
}

// ─── Equal lines and the reader's scale (decisions of 2026-12-03) ───────────

/**
 * Two lines a workbook formula says are equal ("='BU-wise'!K14") are one line when their figures tie within 2% in
 * every period both have (at least one).
 */
export function tiesEverywhere(a: Series, b: Series): { shared: number; ties: boolean } {
  const shared = Object.keys(a).filter((p) => b[p] !== undefined);
  return { shared: shared.length, ties: shared.length > 0 && shared.every((p) => gapOf(a[p] ?? 0, b[p] ?? 0) <= TIE) };
}

/**
 * The reader's scale fix: a row whose parts in the same file add up to it at the cells' own figures is in the parts'
 * unit. When the parts agree on one scale and the row was given another, the row takes theirs (this stops the 10x
 * slips at the source). `raws` are the cells as the sheet holds them, by period. Returns row key → the scale to use.
 */
export function partsScale<S extends string>(
  rows: readonly { key: string; scale: S | null; raws: Series }[],
  parts: ReadonlyMap<string, readonly { key: string; sign: number }[]>,
): Map<string, S> {
  const at = new Map(rows.map((r) => [r.key, r]));
  const out = new Map<string, S>();
  for (const [k, ps] of parts) {
    const row = at.get(k);
    if (!row || !ps.length) continue;
    const members = ps.map((p) => ({ sign: p.sign, r: at.get(p.key) }));
    const scales = new Set(members.map((m) => m.r?.scale ?? null));
    const s = [...scales][0];
    if (scales.size !== 1 || !s || s === row.scale) continue;
    const shared = Object.keys(row.raws).filter((p) => members.every((m) => m.r?.raws[p] !== undefined) && row.raws[p] !== 0);
    if (!shared.length) continue;
    const ties = shared.every((p) => gapOf(row.raws[p] ?? 0, members.reduce((sum, m) => sum + m.sign * (m.r?.raws[p] ?? 0), 0)) <= 0.005);
    if (ties) out.set(k, s);
  }
  return out;
}