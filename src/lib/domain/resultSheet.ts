// Building a result's images (SPEC §15.24): Image 1 (the P&L table with its compare columns, margins and breakups, a
// Key metrics strip) and Image 2 (an essence line, up to 2 mixes, metric tiles in named groups), from a v2 format and
// the figures history. Every figure comes from the lines through the period calculator; the format only says which
// lines, in what order, and what words. Pure: no React, no Prisma. Unit-tested in tests/unit/resultSheet.test.ts.
import { metricValue, type Metric as PlanMetric } from "./dashPlan";
import { groupLinks, lineCountScale, type LinkItem } from "./lineLinks";
import { metricCatalog, type MetricWhat } from "./metrics";
import { periodLabel, periodMonths } from "./misHistory";
import { quarterLabel } from "./quarters";
import { halfKey, parseQuarter } from "./resultCalc";
import { changeText, fmtNum, fmtPct, NA, NOT_LFL, shortChange, type Change, type FigureKind, type GoodWay } from "./resultChange";
import { refPeriod, type CompareKind, type MetricDef, type ResultFormatV2, type RowV2 } from "./resultFormat";
import { autoEssence, autoHeadline, type HeadlineCompare } from "./resultHeadline";
import { mixFor, type BuiltMix } from "./resultMix";
import { basisOf, type BasisSetting } from "./basis";
import { formulaValue, readsPart } from "./resultTerms";
import { figure, type StatementLine } from "./statements";

export interface SheetInput {
  format: ResultFormatV2;
  /** The company's name (the format's title wins when set) */
  company: string;
  /** A few words on the business for the period line ("Men's innerwear"); null leaves them out */
  business: string | null;
  lines: readonly StatementLine[];
  links: readonly LinkItem[];
  /** The result's quarter, "FY27-Q2" (a half-yearly company: the quarter that closes the half) */
  base: string;
  /** "<lineId>|<period>" with an open data issue */
  issueKeys?: ReadonlySet<string>;
  /** The company's basis per column (SPEC §15.20; a recipe's where none is stored): a change across two bases is not like for like */
  basis?: BasisSetting | null;
}

export interface SheetCell {
  text: string;
  value: number | null;
  /** How a worked-out figure was made, for the maker (hover) */
  how?: string | null;
}

export interface SheetRow {
  id: string;
  /** The label's element id in labels: "row:<id>", "margin:<id>", "part:<id>:<line>" */
  labelId: string;
  label: string;
  look: "key" | "line" | "sub" | "part" | "heading";
  kind: FigureKind;
  cur: SheetCell;
  compares: { figure: SheetCell; change: Change }[];
}

export interface SheetColumn {
  /** Header of the figure column ("Q1 FY27") and of the change column ("QoQ") */
  figure: string;
  change: string;
}

export interface Tile {
  id: string;
  labelId: string;
  label: string;
  value: string;
  sub: string;
  tone: Change["tone"];
  has: boolean;
  /** For the essence line: the same metric's earlier figure, as shown, and whether it rose */
  baseText: string | null;
  up: boolean | null;
}

export interface SheetMix extends BuiltMix {
  id: string;
  labelId: string;
  title: string;
  shiftId: string;
  /** The column heading over the parts ("Channel", "Product"): the title's last words */
  partsHead: string;
  /** "share of net revenue · YoY vs Q2 FY26" */
  note: string;
  changeHead: string;
  /** Where the mix's total isn't the table's revenue: what it covers and what is not split; null when it is */
  scope: string | null;
}

export interface Sheet {
  company: string;
  /** "Quarterly result" or "Half-year result" */
  kindLabel: string;
  periodLabel: string;
  /** "Men's innerwear · Q2 FY27 · Jul–Sep 2026 · ₹ Cr" */
  periodLine: string;
  headline: string;
  /** The automatic sentence (what the headline shows when it isn't edited) */
  autoHeadline: string;
  current: string;
  columns: SheetColumn[];
  changeOnly: boolean;
  rows: SheetRow[];
  keyMetrics: Tile[];
  essence: string;
  autoEssence: string;
  mixes: SheetMix[];
  groups: { name: string; labelId: string; tiles: Tile[] }[];
  /** How many PNGs, and what goes where */
  layout: { images: 1 | 2; image2: boolean; keyStrip: boolean };
  footnote: string;
  autoFootnote: string;
  /** Extra notes under the footnote: the format's own note, data flags */
  notes: string[];
  image2Note: string;
  image2Subtitle: string;
  flags: { count: number; lines: string[] };
  /** Rows whose line has no figure for the result's period ("Retail MBO: not in the files for Q3 FY27") */
  missing: string[];
}

// ─── Periods ────────────────────────────────────────────────────────────────

interface ComparePeriods {
  kind: CompareKind;
  /** The figure shown */
  shown: string;
  /** The two periods the change is between: a against b */
  a: string;
  b: string;
  figureHead: string;
  changeHead: string;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jul–Sep 2026", "Oct 2026–Mar 2027". */
export function monthSpan(period: string): string {
  const ms = periodMonths(period);
  const first = ms[0];
  const last = ms[ms.length - 1];
  if (!first || !last) return "";
  const [y1, m1] = first.split("-").map(Number);
  const [y2, m2] = last.split("-").map(Number);
  if (first === last) return `${MON[(m1 ?? 1) - 1]} ${y1}`;
  return y1 === y2 ? `${MON[(m1 ?? 1) - 1]}–${MON[(m2 ?? 1) - 1]} ${y2}` : `${MON[(m1 ?? 1) - 1]} ${y1}–${MON[(m2 ?? 1) - 1]} ${y2}`;
}

/** The result's own period: the quarter, or for a half-yearly company the half the quarter closes. */
export function currentPeriod(grain: ResultFormatV2["grain"], base: string): string {
  const b = parseQuarter(base);
  if (!b || grain !== "half") return base;
  return halfKey(b.fy, b.q <= 2 ? 1 : 2);
}

const ytdHead = (base: string, back: number) => {
  const b = parseQuarter(base);
  return b ? `${b.q * 3}M FY${String(b.fy - back).padStart(2, "0")}` : "";
};

export function comparePeriods(kind: CompareKind, grain: ResultFormatV2["grain"], base: string): ComparePeriods | null {
  const cur = currentPeriod(grain, base);
  const ref = (type: "quarter" | "half" | "year" | "ytd", back: number) => refPeriod({ type, back }, base);
  const vs = (shown: string | null, changeHead: string): ComparePeriods | null => (shown ? { kind, shown, a: cur, b: shown, figureHead: periodLabel(shown), changeHead } : null);
  switch (kind) {
    case "previousQuarter":
      return vs(ref("quarter", 1), "QoQ");
    case "sameQuarterLastYear":
      return vs(ref("quarter", 4), "YoY");
    case "previousHalf":
      return vs(ref("half", 1), "HoH");
    case "sameHalfLastYear":
      return vs(ref("half", 2), "YoY");
    case "ytd": {
      const a = ref("ytd", 0);
      const b = ref("ytd", 1);
      return a && b ? { kind, shown: a, a, b, figureHead: ytdHead(base, 0), changeHead: `${ytdHead(base, 0).split(" ")[0]} YoY` } : null;
    }
    case "fullYear": {
      const a = ref("year", 0);
      const b = ref("year", 1);
      return a && b ? { kind, shown: a, a, b, figureHead: periodLabel(a), changeHead: "FY YoY" } : null;
    }
  }
}

// ─── Which way is good ───────────────────────────────────────────────────────

const COST = /\b(costs?|logistics|freight|shipping|packaging|fulfil\w*|expenses?|expenditure|salar\w*|employee|payouts?|rent|cogs|purchases?|materials?|commission\w*|opex|overheads?|marketing|advertis\w*|discounts?|returns?|depreciation|interest|finance cost|tax|debt|borrowings?|days)\b/i;
const GOOD_UP = /\b(realisation|realization|price|rate|aov|asp|share|revenues?|income|sales|gmv|profit|margin|pat|pbt|ebitda|ebit|cm\s*\d|contribution|cash|net worth|orders?|users?|customers?|units?|volume)\b/i;

function goodOfWhat(what: MetricWhat | undefined, label: string): GoodWay {
  switch (what) {
    case "Cost":
    case "Marketing":
      return "down";
    case "Revenue":
    case "Segment revenue":
    case "EBITDA":
    case "Profit":
    case "Volume":
    case "Users":
    case "Base":
    case "Price":
      return "up";
    default:
      if (COST.test(label)) return "down";
      if (GOOD_UP.test(label)) return "up";
      return "none";
  }
}

/** A ratio row's direction from its words: a margin up is good; a cost's share of revenue up is bad. */
function goodOfRatio(label: string): GoodWay {
  if (/margin|yield|take rate|realisation|realization|occupancy|share/i.test(label) && !COST.test(label.replace(/margin/i, ""))) return "up";
  if (COST.test(label)) return "down";
  return "none";
}

// ─── Building ────────────────────────────────────────────────────────────────

/** A row's own words on the image: its label, or the edited one. */
const say = (labels: Record<string, string>, id: string, fallback: string) => labels[id]?.trim() || fallback;

/** "Gross margin", "CM1 margin" (from "Contribution Margin 1 (CM1)"), "EBITDA margin". */
export function marginLabel(label: string): string {
  const t = label.trim();
  if (/^gross profit\b/i.test(t)) return "Gross margin";
  const code = /\(((?:cm|gp|ebitda|ebit|pat|pbt)\s*\d?)\)/i.exec(t)?.[1];
  if (code) return `${code.toUpperCase().replace(/\s+/g, "")} margin`;
  return /margin/i.test(t) ? `${t} %` : `${t} margin`;
}

/** A count as people say it: 23.5 lakh, 1.5 Cr, 12,345. */
export function countText(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `${fmtNum(n / 1e7, 1)} Cr`;
  if (a >= 1e5) return `${fmtNum(n / 1e5, 1)} lakh`;
  return fmtNum(n, a >= 100 ? 0 : a >= 10 ? 1 : 2);
}

function figureText(kind: FigureKind, v: number | null): string {
  if (v == null) return "–";
  if (kind === "pct") return fmtPct(v);
  if (kind === "count") return fmtNum(v, Math.abs(v) >= 100 ? 0 : 2);
  return fmtNum(v, 2);
}

function scaleWord(l: Pick<StatementLine, "label" | "unitLabel">): string {
  const s = lineCountScale(l);
  return s === 1e7 ? " Cr" : s === 1e6 ? " mn" : s === 1e5 ? " lakh" : s === 1e3 ? "k" : "";
}

/** Days in a period's months (a quarter: 91 or 92). */
function daysIn(period: string): number {
  return periodMonths(period).reduce((n, m) => {
    const [y, mo] = m.split("-").map(Number);
    return n + new Date(Date.UTC(y ?? 2000, mo ?? 1, 0)).getUTCDate();
  }, 0);
}

export function buildSheet(input: SheetInput): Sheet {
  const { format: f, base } = input;
  const labels = f.labels;
  const byId = new Map(input.lines.map((l) => [l.id, l]));
  const what = new Map(metricCatalog([...input.lines], [...input.links]).map((m) => [m.id, m.what]));
  const issue = input.issueKeys ?? new Set<string>();
  const cur = currentPeriod(f.grain, base);
  const curLabel = periodLabel(cur);
  const compares = f.compare.map((k) => comparePeriods(k, f.grain, base)).filter((c): c is ComparePeriods => !!c);
  const shownPeriods = [...new Set([cur, ...compares.flatMap((c) => [c.shown, c.a, c.b])])];
  const lineVal = (id: string, p: string) => {
    const l = byId.get(id);
    return l ? (figure(l, p) ?? null) : null;
  };

  // A row's figure for a period (a ratio may stand on another row of the format).
  const rowsById = new Map(f.rows.map((r) => [r.id, r]));
  const memo = new Map<string, { value: number; how: string | null } | null>();
  const rowVal = (r: RowV2, p: string, depth = 0): { value: number; how: string | null } | null => {
    const key = `${r.id}|${p}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    let out: { value: number; how: string | null } | null = null;
    if (depth > 6 || r.kind === "heading") out = null;
    else if (r.kind === "line") out = lineVal(r.lineId, p);
    else if (r.kind === "formula") out = formulaValue(r, p, (id, q) => lineVal(id, q)?.value ?? null, (id) => byId.get(id)?.label ?? "");
    else {
      const side = (id: string) => {
        const row = rowsById.get(id);
        return row ? rowVal(row, p, depth + 1) : lineVal(id, p);
      };
      const n = side(r.num);
      const d = side(r.den);
      out = n && d && d.value !== 0 ? { value: (n.value / d.value) * 100, how: null } : null;
    }
    memo.set(key, out);
    return out;
  };
  const rowKind = (r: RowV2): FigureKind => {
    if (r.kind === "ratio") return "pct";
    if (r.kind === "line") {
      const l = byId.get(r.lineId);
      if (l?.unit === "PCT" || l?.kind === "RATIO") return "pct";
      if (l?.unit === "NUM") return "count";
    }
    return "money";
  };
  const rowGood = (r: RowV2): GoodWay => {
    if (r.kind === "ratio" || rowKind(r) === "pct") return goodOfRatio(r.label);
    return goodOfWhat(r.kind === "line" ? what.get(r.lineId) : undefined, r.label);
  };
  const marginBase = (f.marginBase ? rowsById.get(f.marginBase) : undefined) ?? f.rows.find((r) => r.style === "key" && r.kind !== "heading" && rowKind(r) === "money");

  // A change between two periods on different bases (the company's basis setting, or a row reading its recipe's
  // first-entity part in one period only) is not like for like: both figures show, the change says so (2026-12-14).
  const basis = input.basis ?? null;
  const otherBasis = (c: ComparePeriods) => {
    const a = basisOf(basis, c.a);
    const b = basisOf(basis, c.b);
    return !!a && !!b && a !== b;
  };
  const crossesPart = (r: RowV2 | undefined, c: ComparePeriods) => r?.kind === "formula" && readsPart(r, c.a) !== readsPart(r, c.b);
  const notLfl = new Set<ComparePeriods>();
  const cellOf = (v: { value: number; how: string | null } | null, kind: FigureKind): SheetCell => ({ text: figureText(kind, v?.value ?? null), value: v?.value ?? null, how: v?.how ?? null });
  const sheetRow = (id: string, labelId: string, label: string, look: SheetRow["look"], kind: FigureKind, good: GoodWay, at: (p: string) => { value: number; how: string | null } | null, src?: RowV2): SheetRow => ({
    id,
    labelId,
    label,
    look,
    kind,
    cur: cellOf(at(cur), kind),
    compares: compares.map((c) => {
      const cross = otherBasis(c) || crossesPart(src, c) || crossesPart(marginBase, c);
      const a = at(c.a)?.value;
      const b = at(c.b)?.value;
      if (cross && a != null && b != null) notLfl.add(c);
      return { figure: cellOf(at(c.shown), kind), change: cross && a != null && b != null ? { text: NOT_LFL, tone: "neutral" as const } : changeText(kind, a, b, f.lossChange, good) };
    }),
  });

  const groups = groupLinks([...input.links]);
  const rows: SheetRow[] = [];
  const missing: string[] = [];
  const usedLines = new Set<string>();
  for (const r of f.rows) {
    if (r.hidden) continue;
    const label = say(labels, `row:${r.id}`, r.label);
    if (r.kind === "heading") {
      rows.push({ id: r.id, labelId: `row:${r.id}`, label, look: "heading", kind: "money", cur: { text: "", value: null }, compares: compares.map(() => ({ figure: { text: "", value: null }, change: { text: "", tone: "neutral" } })) });
      continue;
    }
    if (r.kind === "line") usedLines.add(r.lineId);
    if (r.kind === "formula") r.terms.forEach((t) => usedLines.add(t.lineId));
    const kind = rowKind(r);
    const look: SheetRow["look"] = kind === "pct" || r.style === "sub" ? "sub" : r.style === "key" ? "key" : "line";
    const row = sheetRow(r.id, `row:${r.id}`, label, look, kind, rowGood(r), (p) => rowVal(r, p), r);
    if (row.cur.value == null) missing.push(`${label}: not in the files for ${curLabel}`);
    rows.push(row);
    // Its parts, indented under it (max 8, the rest as Others).
    const g = r.open ? groups.find((x) => x.groupId === r.open && x.op === "SUM") : undefined;
    if (g) {
      const parts = g.children.filter((c) => byId.has(c.id));
      const shown = parts.slice(0, 8);
      for (const c of shown) {
        usedLines.add(c.id);
        const l = byId.get(c.id);
        rows.push(sheetRow(`${r.id}:${c.id}`, `part:${r.id}:${c.id}`, say(labels, `part:${r.id}:${c.id}`, l?.label ?? ""), "part", "money", rowGood(r), (p) => lineVal(c.id, p), r));
      }
      const rest = parts.slice(8);
      if (rest.length) {
        const sum = (p: string) => {
          let s = 0;
          for (const c of rest) {
            const v = lineVal(c.id, p);
            if (!v) return null;
            s += v.value;
          }
          return { value: s, how: null };
        };
        rows.push(sheetRow(`${r.id}:others`, `part:${r.id}:others`, say(labels, `part:${r.id}:others`, "Others"), "part", "money", rowGood(r), sum, r));
      }
    }
    // Its margin (a profit row) or share of revenue (a cost row), as a sub row.
    if (r.showMargin && marginBase && marginBase.id !== r.id && kind === "money") {
      const cost = rowGood(r) === "down";
      const mLabel = say(labels, `margin:${r.id}`, cost ? "as % of revenue" : marginLabel(r.label));
      rows.push(
        sheetRow(`${r.id}:margin`, `margin:${r.id}`, mLabel, "sub", "pct", cost ? "down" : "up", (p) => {
          const n = rowVal(r, p);
          const d = rowVal(marginBase, p);
          return n && d && d.value !== 0 ? { value: (n.value / d.value) * 100, how: null } : null;
        }, r),
      );
    }
  }

  // ─── Metrics (Key metrics strip and Image 2 tiles) ───
  const planMetric = (m: MetricDef): PlanMetric => ({ id: m.id, label: m.label, as: m.as as PlanMetric["as"], line: m.line, num: m.num, den: m.den, why: "" });
  const metricAt = (m: MetricDef, p: string): number | null => {
    if (m.as === "DAYS") {
      const n = m.num ? lineVal(m.num, p)?.value : null;
      const d = m.den ? lineVal(m.den, p)?.value : null;
      return n != null && d != null && d !== 0 ? (n / d) * daysIn(p) : null;
    }
    if (m.as === "DIFF") {
      const n = m.num ? lineVal(m.num, p)?.value : null;
      const d = m.den ? lineVal(m.den, p)?.value : null;
      return n != null && d != null ? n - d : null;
    }
    return metricValue(planMetric(m), byId, p);
  };
  const prevQ = refPeriod({ type: "quarter", back: 1 }, base);
  const lastYear = f.grain === "half" ? refPeriod({ type: "half", back: 2 }, base) : refPeriod({ type: "quarter", back: 4 }, base);
  const monthOfEnd = (p: string) => {
    const ms = periodMonths(p);
    return ms.length ? periodLabel(ms[ms.length - 1] ?? "") : "";
  };
  const crText = (v: number) => `₹${fmtNum(v, Math.abs(v) >= 1000 ? 0 : 1)}\u00a0Cr`;
  const tileOf = (m: MetricDef): Tile => {
    const line = m.line ? byId.get(m.line) : undefined;
    const v = metricAt(m, cur);
    const kind: FigureKind = m.as === "PCT" || line?.unit === "PCT" ? "pct" : m.as === "VALUE" && line?.unit === "NUM" ? "count" : "money";
    const valueText = (x: number): string => {
      if (m.as === "PCT" || line?.unit === "PCT") return fmtPct(x);
      if (m.as === "TIMES") return `${fmtNum(x, 1)}x`;
      if (m.as === "PER_UNIT") return `₹${fmtNum(x, x >= 100 ? 0 : 2)}`;
      if (m.as === "DAYS") return `~${fmtNum(x, 0)} days`;
      if (line?.unit === "NUM") {
        const w = scaleWord(line);
        return w ? `${fmtNum(x, Math.abs(x) >= 100 ? 0 : 1)}${w}` : countText(x);
      }
      return crText(x);
    };
    const good: GoodWay = m.as === "DAYS" ? "down" : m.as === "DIFF" ? "up" : m.as === "PCT" ? goodOfRatio(m.label) : goodOfWhat(m.line ? what.get(m.line) : undefined, m.label);
    const balance = m.as === "DIFF" || (m.as === "VALUE" && line?.kind === "STOCK");
    let sub = "";
    let tone: Change["tone"] = "neutral";
    let baseText: string | null = null;
    let up: boolean | null = null;
    if (v != null) {
      const ly = lastYear ? metricAt(m, lastYear) : null;
      const pq = prevQ && f.grain === "quarter" ? metricAt(m, prevQ) : null;
      const vsBase = ly ?? pq;
      if (vsBase != null) {
        baseText = valueText(vsBase);
        up = v > vsBase;
      }
      if (m.as === "DIFF") {
        const n = m.num ? lineVal(m.num, cur)?.value : null;
        const d = m.den ? lineVal(m.den, cur)?.value : null;
        // Net cash: "after ₹10.0 Cr bank debt"; net debt: "debt ₹60.0 Cr − cash ₹40.0 Cr".
        const short = (id: string | null) => (byId.get(id ?? "")?.label ?? "").toLowerCase().replace(/\s+(and|&)\s+.*$/, "");
        sub = n == null || d == null ? monthOfEnd(cur) : byId.get(m.den ?? "")?.std === "CASH" ? `${short(m.num)}\u00a0${crText(n)} − ${short(m.den)}\u00a0${crText(d)}` : `after ${crText(Math.abs(d))} ${short(m.den)}`;
      } else if (m.as === "DAYS") {
        const n = m.num ? lineVal(m.num, cur)?.value : null;
        sub = n != null ? `${crText(n)} of ${(byId.get(m.num ?? "")?.label ?? "").toLowerCase()}` : "";
      } else if (balance) sub = monthOfEnd(cur);
      else if (ly != null) {
        const c = shortChange(kind, v, ly, good);
        sub = `${c.text} YoY`;
        tone = c.tone;
      } else if (pq != null) {
        const c = shortChange(kind, v, pq, good);
        sub = `${c.text} vs last qtr`;
        tone = c.tone;
      }
    }
    return { id: m.id, labelId: `metric:${m.id}`, label: say(labels, `metric:${m.id}`, m.label), value: v == null ? "–" : valueText(v), sub: say(labels, `metric-sub:${m.id}`, sub), tone, has: v != null, baseText, up };
  };
  const tiles = f.metrics.map(tileOf);
  const byMetric = new Map(tiles.map((t) => [t.id, t]));
  const keyIds = f.keyMetrics.length ? f.keyMetrics : f.metrics.slice(0, 6).map((m) => m.id);
  const keyMetrics = keyIds.map((id) => byMetric.get(id)).filter((t): t is Tile => !!t && t.has);
  const groupMap = new Map<string, Tile[]>();
  f.metrics.forEach((m, i) => {
    const t = tiles[i];
    if (t?.has) groupMap.set(m.group, [...(groupMap.get(m.group) ?? []), t]);
  });

  // ─── Mixes ───
  const yoy = compares.find((c) => c.kind === "sameQuarterLastYear" || c.kind === "sameHalfLastYear") ?? compares[0];
  const mixBase = yoy?.b ?? lastYear ?? "";
  const mixScope = (total: string, title: string): string | null => {
    if (!marginBase || (marginBase.kind === "line" && marginBase.lineId === total)) return null;
    const r = rowVal(marginBase, cur)?.value;
    const t = lineVal(total, cur)?.value;
    if (r == null || t == null || Math.abs(r - t) <= Math.abs(r) * 0.02) return null;
    const crCr = (v: number) => `₹${fmtNum(v, Math.abs(v) >= 1000 ? 0 : 1)}\u00a0Cr`;
    const name = (id: string, own?: string) => own ?? byId.get(id)?.label ?? "";
    if (marginBase.kind === "formula") {
      const ts = marginBase.terms;
      const mine = ts.find((x) => x.lineId === total);
      const rest = ts.filter((x) => x.lineId !== total).map((x) => ({ x, v: lineVal(x.lineId, cur)?.value ?? null })).filter((y) => y.v != null && Math.abs(y.v) >= 0.005);
      if (mine && rest.length) return `${title} covers ${name(mine.lineId, mine.label)}; ${rest.map((y) => `${name(y.x.lineId, y.x.label)} ${crCr(y.x.sign * (y.v ?? 0))}`).join(", ")} not split`;
    }
    return `${title} splits ${name(total)} (${crCr(t)}); the table's revenue is ${crCr(r)}`;
  };
  const mixes: SheetMix[] = f.mix.map((d) => {
    const g = d.group ? groups.find((x) => x.groupId === d.group) : undefined;
    const ids = (g ? g.children.map((c) => c.id) : d.parts).filter((id) => byId.has(id));
    const built = mixFor(
      ids.map((id) => ({ id, label: byId.get(id)?.label ?? "", cur: lineVal(id, cur)?.value ?? null, base: mixBase ? (lineVal(id, mixBase)?.value ?? null) : null })),
      { cur: lineVal(d.total, cur)?.value ?? null, base: mixBase ? (lineVal(d.total, mixBase)?.value ?? null) : null },
      curLabel,
      mixBase ? periodLabel(mixBase) : "",
    );
    const title = say(labels, `mix:${d.id}`, d.title);
    const head = /\bby (\w+)/i.exec(d.title)?.[1] ?? "Part";
    const totalLabel = (byId.get(d.total)?.label ?? "revenue").toLowerCase();
    const changeHead = yoy && (yoy.kind === "previousQuarter" || yoy.kind === "previousHalf") ? (yoy.kind === "previousQuarter" ? "QoQ" : "HoH") : "YoY";
    // The mix must split the table's revenue (Image 1's): where its total is another line (one entity's revenue under
    // a group row), it says what it covers and what is not split (2026-12-14).
    const scope = mixScope(d.total, title);
    return {
      ...built,
      parts: built.parts.map((p) => ({ ...p, label: say(labels, `mixpart:${d.id}:${p.id}`, p.label) })),
      id: d.id,
      labelId: `mix:${d.id}`,
      title,
      shiftId: `mix-shift:${d.id}`,
      shift: say(labels, `mix-shift:${d.id}`, built.shift),
      partsHead: head[0]?.toUpperCase() + head.slice(1),
      note: `share of ${totalLabel}${mixBase ? ` · ${changeHead} vs ${periodLabel(mixBase)}` : ""}${scope ? ` · ${scope}` : ""}`,
      changeHead,
      scope,
    };
  });
  const tying = mixes.filter((m) => m.ties);

  // ─── How many images ───
  const withFigure = tiles.filter((t) => t.has).length;
  const content = tying.length > 0 || withFigure > 0;
  const layout: Sheet["layout"] =
    f.images === "two"
      ? { images: 2, image2: true, keyStrip: false }
      : f.images === "one"
        ? content
          ? { images: 1, image2: true, keyStrip: false }
          : { images: 1, image2: false, keyStrip: true }
        : tying.length >= 1 && withFigure >= 6
          ? { images: 2, image2: true, keyStrip: false }
          : { images: 1, image2: false, keyStrip: true };

  // ─── Headline (no AI) ───
  const revRow = marginBase;
  const visibleMoney = f.rows.filter((r) => !r.hidden && r.kind !== "heading" && rowKind(r) === "money");
  const ebitdaRow = visibleMoney.find((r) => r.kind === "line" && what.get(r.lineId) === "EBITDA") ?? visibleMoney.find((r) => /\bebitda\b/i.test(r.label) && !/margin/i.test(r.label));
  const firstMix = layout.image2 ? tying.find((m) => !m.scope) : undefined;
  const firstMixDef = firstMix ? f.mix.find((d) => d.id === firstMix.id) : undefined;
  const hCompares: HeadlineCompare[] = compares
    .filter((c) => c.kind !== "ytd" && c.kind !== "fullYear")
    .sort((a, b) => Number(b.changeHead === "YoY") - Number(a.changeHead === "YoY"))
    .map((c) => {
      const words =
        c.kind === "previousQuarter" ? { on: "on last quarter", from: `from ${periodLabel(c.b).split(" ")[0]}` } : c.kind === "previousHalf" ? { on: "on the last half", from: "from the last half" } : { on: "on last year", from: "from last year" };
      const movers =
        firstMixDef && firstMix
          ? firstMix.parts
              .filter((p) => p.id !== "others")
              .map((p) => ({ label: p.label, delta: p.value - (lineVal(p.id, c.b)?.value ?? p.value) }))
          : [];
      // Not like for like: no growth is claimed across it.
      if (notLfl.has(c)) return { ...words, revenue: null, ebitda: null, movers: [] };
      return { ...words, revenue: revRow ? (rowVal(revRow, c.b)?.value ?? null) : null, ebitda: ebitdaRow ? (rowVal(ebitdaRow, c.b)?.value ?? null) : null, movers };
    });
  const auto = autoHeadline({ revenue: revRow ? (rowVal(revRow, cur)?.value ?? null) : null, ebitda: ebitdaRow ? (rowVal(ebitdaRow, cur)?.value ?? null) : null, compares: hCompares });
  const groupsOut = [...groupMap.entries()].map(([name, ts]) => ({ name: say(labels, `group:${name}`, name), labelId: `group:${name}`, tiles: ts }));
  const essenceAuto = autoEssence(groupsOut.flatMap((g) => g.tiles).map((t) => ({ label: t.label, value: t.value, base: t.baseText, up: t.up })));

  // ─── Footnotes ───
  const derived = f.rows
    .filter((r): r is Extract<RowV2, { kind: "formula" }> => r.kind === "formula" && !r.hidden)
    .map((r) => `${say(labels, `row:${r.id}`, r.label)} = ${r.terms.map((t, i) => `${i === 0 ? (t.sign < 0 ? "−" : "") : t.sign < 0 ? " − " : " + "}${(byId.get(t.lineId)?.label ?? "").replace(/^[A-Z][a-z]/, (s) => (i === 0 ? s : s.toLowerCase()))}`).join("")} (derived).`);
  // A figure the Numbers page worked out (the files give no line for that quarter), named with how.
  const filledNotes = [...usedLines].flatMap((id) => {
    const l = byId.get(id);
    const ps = shownPeriods.filter((p) => l?.filled?.[p]);
    if (!l || !ps.length) return [];
    const hows = [...new Set(ps.map((p) => l.filled?.[p] ?? ""))];
    return [`${l.label} for ${ps.map(periodLabel).join(", ")} worked out as on the Numbers page: ${hows.join("; ")}.`];
  });
  const lflNotes = compares
    .filter((c) => notLfl.has(c))
    .map((c) => {
      const b = basisOf(basis, c.b);
      return `${periodLabel(c.b)}: ${b ?? "the first entity only (the group's later parts not in the files)"}, so ${c.changeHead} shows ${NOT_LFL} (not like for like).`;
    });
  const anyNa = rows.some((r) => r.compares.some((c) => c.change.text === NA) || r.cur.value == null);
  const autoFoot = [
    "Changes: % where both periods are positive, ₹ Cr where either is a loss, bps for margins. Green or red = good or bad for the business (a cost going up is red).",
    ...derived,
    ...filledNotes,
    ...lflNotes,
    ...(anyNa ? ["n.a. = not in the files."] : []),
    "Source: company MIS.",
  ].join(" ");
  // Data flags: lines on the image with an open issue in a period shown (named, never their figures).
  const flagged = new Set<string>();
  const onImage = new Set([...usedLines, ...(layout.image2 ? f.mix.flatMap((d) => [d.total, ...d.parts]) : []), ...f.metrics.flatMap((m) => [m.line, m.num, m.den]).filter((x): x is string => !!x)]);
  for (const id of onImage) if (shownPeriods.some((p) => issue.has(`${id}|${p}`))) flagged.add(byId.get(id)?.label ?? id);
  const flagLines = [...flagged].sort();
  const notes = [...(f.footnote ? [f.footnote] : []), ...(flagLines.length ? [`${flagLines.length} data ${flagLines.length === 1 ? "flag" : "flags"}: ${flagLines.join(", ")}.`] : [])];
  const derivedMetrics = f.metrics
    .filter((m) => m.as !== "VALUE")
    .map((m) => {
      const low = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]?.toLowerCase() + t.slice(1) : t);
      const n = low(byId.get(m.num ?? "")?.label ?? "");
      const d = low(byId.get(m.den ?? "")?.label ?? "");
      const op = m.as === "DIFF" ? `${n} − ${d}` : m.as === "DAYS" ? `${n} ÷ ${d} × days` : `${n} ÷ ${d}`;
      return `${low(m.label)}${m.as === "DAYS" && !/days/i.test(m.label) ? " days" : ""} = ${op}`;
    });
  const unalloc = tying.filter((m) => m.unallocated != null).map((m) => `${m.title} leaves ₹${fmtNum(Math.abs(m.unallocated ?? 0), 2)} Cr unallocated.`);
  // A mix that doesn't split the table's revenue says so in Image 2's footnote (2026-12-14).
  const scopes = layout.image2 ? mixes.filter((m) => m.ties && m.scope).map((m) => `${m.scope}.`) : [];
  const image2Note = [...scopes, derivedMetrics.length ? `Derived: ${derivedMetrics.join("; ")}.` : "", ...unalloc, "Source: company MIS."].filter(Boolean).join(" ");
  const half = f.grain === "half";
  return {
    company: f.title || input.company,
    kindLabel: half ? "Half-year result" : "Quarterly result",
    periodLabel: half ? curLabel : quarterLabel(base),
    periodLine: say(labels, "period", [input.business, curLabel, monthSpan(cur), "₹ Cr"].filter(Boolean).join(" · ")),
    headline: f.headline?.trim() || auto,
    autoHeadline: auto,
    current: curLabel,
    columns: compares.map((c) => ({ figure: c.figureHead, change: c.changeHead })),
    changeOnly: f.compareShows === "changeOnly",
    rows,
    keyMetrics: layout.keyStrip ? keyMetrics : [],
    essence: f.essence?.trim() || essenceAuto,
    autoEssence: essenceAuto,
    mixes,
    groups: groupsOut,
    layout,
    footnote: say(labels, "footnote", autoFoot),
    autoFootnote: autoFoot,
    notes,
    image2Note: say(labels, "footnote2", image2Note),
    image2Subtitle: say(labels, "subtitle2", `Mix and business metrics · ${curLabel} · ${monthSpan(cur)}`),
    flags: { count: flagLines.length, lines: flagLines },
    missing,
  };
}

/** File names: "<Company> result Q2 FY27 (1 of 2).png", or "<Company> result Q2 FY27.png" for one; "Revised" when so. */
export function imageNames(company: string, period: string, images: 1 | 2, revised = false): string[] {
  const stem = `${company} result ${period}${revised ? " (revised)" : ""}`;
  return images === 1 ? [`${stem}.png`] : [`${stem} (1 of 2).png`, `${stem} (2 of 2).png`];
}
