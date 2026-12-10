// The balance sheet as Screener sets it out (SPEC §15.17, 2026-12-11): columns only at year-ends and quarter-ends
// where the file gives a full balance sheet (its total liabilities and total assets, tying), each March year-end then
// the latest one after it; ten rows (equity capital, reserves, borrowings, other liabilities, total liabilities, fixed
// assets, CWIP, investments, other assets, total assets), a "+" under four of them opening to their parts and the
// file's lines, a proof per column (total liabilities = total assets, never plugged) and a memo block below (net
// worth, total debt, cash & bank, net debt, net working capital) that the balance tiles can read at every date.
// Which bucket each file line belongs to is proposed here (classifyBsLine) and stored once per company (BsSetting), so
// it is stable and can be corrected. Pure and client-safe; unit-tested in tests/unit/balanceSheet.test.ts.
import { z } from "zod";
import { lineKey } from "./misHistory";
import { sameEnd } from "./resultCalc";
import { endMonth, figure, tabOf, type Cell, type StatementLine, type TableRow } from "./statements";

/** The parts a line can add to (Screener's rows and what their "+" opens). */
export const BS_PARTS = [
  "equity_capital",
  "reserves",
  "lt_borrowings",
  "st_borrowings",
  "lease",
  "other_borrowings",
  "payables",
  "advances",
  "provisions",
  "nci",
  "other_liabilities",
  "gross_block",
  "acc_dep",
  "net_block",
  "cwip",
  "investments",
  "current_investments",
  "inventory",
  "receivables",
  "cash",
  "loans_advances",
  "other_assets",
] as const;
export type BsPart = (typeof BS_PARTS)[number];

/**
 * The file's own totals: never added, only a cross-check (and the figure of their row where no line under it has one).
 * subtotal: a total the table has no row for (current assets, net working capital); skip: not part of the balance sheet.
 */
export const BS_TOTALS = ["total_net_worth", "total_debt", "total_liabilities", "total_assets", "subtotal", "skip"] as const;
export type BsTotal = (typeof BS_TOTALS)[number];
export type BsCode = BsPart | BsTotal;
export const BS_CODES = [...BS_PARTS, ...BS_TOTALS] as const;

/** A stored code: "<code>", or "<part>:fill" for a line that counts only where its part has no other figure that date. */
export const BS_MAP_VALUES = [...BS_CODES, ...BS_PARTS.map((p) => `${p}:fill` as const)] as const;
export type BsMapValue = (typeof BS_MAP_VALUES)[number];

/** The balance tiles the memo block can feed (standard line codes). */
export const BS_TILE_CODES = ["NET_WORTH", "DEBT", "CASH", "NET_DEBT", "RECEIVABLES", "INVENTORY", "PAYABLES", "NWC"] as const;
export type BsTileCode = (typeof BS_TILE_CODES)[number];

const lineIdZ = z.string().min(1).max(40);

/**
 * A company's balance sheet setting (AppSetting `numbers:bs-map:<companyId>`): which entity's lines are the group's
 * balance sheet, each line's bucket, per balance tile whether it reads the memo block or keeps its own line, and lines
 * shown apart under "Other breakdowns" with a heading (an MIS's balances of one country, "India only").
 */
export const bsSettingZ = z.object({
  entity: z.string().max(80),
  map: z.record(lineIdZ, z.enum(BS_MAP_VALUES)),
  // current: the company's own line; memo: the memo block at every date; statement: the memo block on dates where all
  // of it comes from a statement (signed, audited), the company's own line (the MIS) on every other date.
  tiles: z.partialRecord(z.enum(BS_TILE_CODES), z.enum(["current", "memo", "statement"])).default({}),
  other: z.record(lineIdZ, z.string().min(1).max(60)).default({}),
});
export type BsSetting = z.infer<typeof bsSettingZ>;

export const parseBsCode = (v: BsMapValue): { code: BsCode; fill: boolean } =>
  v.endsWith(":fill") ? { code: v.slice(0, -5) as BsPart, fill: true } : { code: v as BsCode, fill: false };

// ─── Rows ────────────────────────────────────────────────────────────────────

type RowId = "equity" | "reserves" | "borrowings" | "other_liab" | "fixed" | "cwip" | "investments" | "other_assets";
interface RowDef {
  id: RowId;
  label: string;
  side: "L" | "A";
  parts: { part: BsPart; label: string }[];
  /** The file's total that stands for the row where no line under it has a figure */
  total: BsTotal | null;
}
const ROWS: RowDef[] = [
  { id: "equity", label: "Equity capital", side: "L", parts: [{ part: "equity_capital", label: "Equity capital" }], total: null },
  { id: "reserves", label: "Reserves", side: "L", parts: [{ part: "reserves", label: "Reserves" }], total: null },
  {
    id: "borrowings",
    label: "Borrowings",
    side: "L",
    parts: [
      { part: "lt_borrowings", label: "Long-term borrowings" },
      { part: "st_borrowings", label: "Short-term borrowings" },
      { part: "lease", label: "Lease liabilities" },
      { part: "other_borrowings", label: "Other borrowings" },
    ],
    total: "total_debt",
  },
  {
    id: "other_liab",
    label: "Other liabilities",
    side: "L",
    parts: [
      { part: "payables", label: "Trade payables" },
      { part: "advances", label: "Advances from customers" },
      { part: "provisions", label: "Provisions" },
      { part: "nci", label: "Non-controlling interest" },
      { part: "other_liabilities", label: "Other liability items" },
    ],
    total: null,
  },
  {
    id: "fixed",
    label: "Fixed assets",
    side: "A",
    parts: [
      { part: "gross_block", label: "Gross block" },
      { part: "acc_dep", label: "Accumulated depreciation" },
      { part: "net_block", label: "Net block" },
    ],
    total: null,
  },
  { id: "cwip", label: "CWIP", side: "A", parts: [{ part: "cwip", label: "CWIP" }], total: null },
  {
    id: "investments",
    label: "Investments",
    side: "A",
    parts: [
      { part: "investments", label: "Non-current investments" },
      { part: "current_investments", label: "Current investments" },
    ],
    total: null,
  },
  {
    id: "other_assets",
    label: "Other assets",
    side: "A",
    parts: [
      { part: "inventory", label: "Inventories" },
      { part: "receivables", label: "Trade receivables" },
      { part: "cash", label: "Cash & bank" },
      { part: "loans_advances", label: "Loans & advances" },
      { part: "other_assets", label: "Other asset items" },
    ],
    total: null,
  },
];
/** Parts whose lines show under the row by their own names (NCDs, vendor financing, loans from directors). */
const NAMED_PARTS: ReadonlySet<BsPart> = new Set(["other_borrowings"]);
const PART_LABEL = new Map(ROWS.flatMap((r) => r.parts.map((p) => [p.part, p.label] as const)));
export const bsPartLabel = (c: BsCode): string => PART_LABEL.get(c as BsPart) ?? c.replace(/_/g, " ");

// ─── Classifying a line ──────────────────────────────────────────────────────

/** Sections whose lines are not the company's own balance sheet (a subsidiary's AOC-1, facility-wise debt, fund use). */
const NOT_BS_SECTION = /\baoc\b|subsidiar|associates?\b|joint ventures?|order book|banking limits|bank utili[sz]ations?|debt profile|utili[sz]ation of funds|status of funds|cash ?flow/;
/** Lines that are not balance sheet figures, wherever they sit (limits, days, order books, assets under management). */
const NOT_BS_LABEL =
  /\bdays\b|\blimits?\b|sanction|order ?book|\baum\b|assets under management|^assets in\b|loan book|book size|capacity|utili[sz]ed|available|facility|facilities|outstanding|status of funds|increase|decrease|non fund based|^fund based$|subsidiar|employees|per share|number of|fee based|non fee|assets held/;

/**
 * The bucket a stored line proposes for the balance sheet: by its standard code where it has one, else its label and
 * section (as classifyCfLine does for the cash flow). `sure` is false where the line fell to other liability / asset
 * items, or could not be placed (skip): those are listed for a person. Null = not a balance sheet line at all.
 * A line outside the balance sheet section (a "Key metrics" repeat of a figure) is proposed as `fill`: it counts only
 * where its part has no other figure that date, so a figure read twice is not counted twice.
 */
export function classifyBsLine(l: Pick<StatementLine, "label" | "std" | "section" | "kind" | "unit">): { value: BsMapValue; sure: boolean } | null {
  if (l.unit !== "INR_CR" || l.kind !== "STOCK") return null;
  const tab = tabOf(l);
  if (tab === "cf" || tab === "pnl") return null;
  const s = lineKey(l.section);
  const t = lineKey(l.label);
  const inBs = tab === "bs";
  // Schedule III's own wording, which the "not a balance sheet figure" words would otherwise catch ("outstanding").
  const sched = inBs && !NOT_BS_SECTION.test(s) ? scheduleIII(t) : null;
  if (sched) return { value: sched, sure: true };
  if (NOT_BS_SECTION.test(s) || NOT_BS_LABEL.test(t)) return inBs ? { value: "skip", sure: true } : null;
  const code = bsCodeOf(t, l.std);
  if (code) {
    const fill = !inBs && (BS_PARTS as readonly string[]).includes(code);
    return { value: fill ? (`${code}:fill` as BsMapValue) : code, sure: true };
  }
  if (!inBs) return null;
  // A balance sheet line no rule knows: to the side its words name, else left out and listed.
  if (/asset/.test(t)) return { value: "other_assets", sure: false };
  if (/liabilit/.test(t)) return { value: "other_liabilities", sure: false };
  return { value: "skip", sure: false };
}

/**
 * Lines a Schedule III balance sheet prints under its own names: trade payables split into dues of micro and small
 * enterprises and of other creditors; equity pending allotment or in warrants; totals with their (A+B) letters.
 */
function scheduleIII(t: string): BsCode | null {
  if (/dues (of )?(micro|creditors|msme|other than micro)|due to (micro|msme|other than micro|others)|creditors other than micro|^msme$/.test(t)) return "payables";
  if (/employee benefit obligations?/.test(t)) return "provisions";
  // Tally's groups: "Capital Account" is share capital and reserves together; a vendor payment facility is vendor financing.
  if (/^capital account$/.test(t)) return "total_net_worth";
  if (/vendor payment facilit/.test(t)) return "other_borrowings";
  if (/share application money|instruments (entirely equity|in the nature of equity)|(money (received )?against )?share warrants?/.test(t)) return "reserves";
  if (/^total shareholders? funds?$/.test(t)) return "total_net_worth";
  if (/^total assets( [a-z])+$/.test(t)) return "total_assets";
  if (/^total (current|non current) (assets|liabilities)( [a-z])+$/.test(t)) return "subtotal";
  if (/^secured borrowings?$|^unsecured borrowings?$/.test(t)) return "other_borrowings";
  return null;
}

function bsCodeOf(t: string, std: string | null): BsCode | null {
  switch (std) {
    case "NET_WORTH":
      return "total_net_worth";
    case "DEBT":
      return "total_debt";
    case "NET_DEBT":
    case "NWC":
      return "subtotal";
    case "CASH":
      return "cash";
    case "INVENTORY":
      return "inventory";
    case "RECEIVABLES":
      return "receivables";
    case "PAYABLES":
      return "payables";
  }
  // The file's totals.
  if (/total (equity|shareholders funds) and liabilit|total liabilities and (equity|shareholders)|total capital and liabilit/.test(t)) return "total_liabilities";
  if (/^total assets$/.test(t)) return "total_assets";
  if (/^(total )?net worth$|^total equity$|shareholders? funds|equity attributable/.test(t)) return "total_net_worth";
  if (/^total (debt|borrowings)$|^gross debt$|total group debt|^total fund based debt$/.test(t)) return "total_debt";
  if (/^total (property|fixed assets|tangible|intangible)/.test(t)) return "subtotal";
  if (/^(total )?(current|non current) (assets|liabilities)$|^total liabilit|^net debt|^net working capital|^net current assets|^working capital$|^total non/.test(t)) return "subtotal";
  // Liabilities and equity.
  if (/non controlling|minority interest/.test(t)) return "nci";
  if (/share capital|^equity capital$|paid up/.test(t)) return "equity_capital";
  if (/reserves|surplus|retained earnings|other equity|securities premium|^net income/.test(t)) return "reserves";
  if (/lease liabilit/.test(t)) return "lease";
  // Assets that read like borrowings ("short term loans and advances") first; trade receivables "incl. advances" stay receivables.
  if (/^trade receivables?\b/.test(t)) return "receivables";
  if (/loans? (and|&) advances|capital advances?|advances? (to|paid)|prepaid|security deposits?$|^deposits?( asset)?$/.test(t)) return "loans_advances";
  if (/(long term|non current).*(borrowing|loan|debt)|(borrowings?|loans?|debt) (long term|non current)|term loans?|term debt/.test(t)) return "lt_borrowings";
  if (/(short term|current).*(borrowing|loan|debt)|(borrowings?|loans?|debt) (short term|current)|working capital (loan|debt|borrowing)|overdraft|\bod\b|cash credit/.test(t)) return "st_borrowings";
  if (/debentures?|\bncds?\b|vendor financ|loans? from (directors?|promoters?|related)|unsecured (loans?|borrowings?)|secured loans?|inter corporate|^loans$|^borrowings$|commercial paper/.test(t)) return "other_borrowings";
  if (/advances? (from|received from) customers|customer advances|contract liabilit|advances? received|deferred revenue|unearned/.test(t)) return "advances";
  if (/provision/.test(t)) return "provisions";
  if (/payable|creditors/.test(t)) return "payables";
  if (/other (current |non current |financial )?liabilit|deferred tax liabilit|statutory dues|duties and taxes/.test(t)) return "other_liabilities";
  // Assets.
  if (/gross block|gross (fixed assets|carrying)/.test(t)) return "gross_block";
  if (/accumulated (depreciation|amorti)|less depreciation/.test(t)) return "acc_dep";
  if (/capital work|\bcwip\b|under development/.test(t)) return "cwip";
  if (/net block|property plant|tangible assets|intangible|fixed assets|right of use|\brou\b|goodwill|^land$|^buildings?$|plant and machinery|furniture|vehicles|office equipment/.test(t)) return "net_block";
  // Investments: current (short-term, liquid funds) apart, as net debt nets them off; any other is non-current.
  if (/investment/.test(t)) return /non current|long term/.test(t) ? "investments" : /current|short term|liquid|mutual funds?/.test(t) ? "current_investments" : "investments";
  if (/inventor|stock in trade|^(rm|wip|fg)$|raw materials?|finished goods|work in progress|goods in transit|stores and spares/.test(t)) return "inventory";
  if (/receivable|debtors|retentions? with/.test(t)) return "receivables";
  if (/cash|bank balances?|^bank( accounts)?$|fixed deposits?|\bfds?\b|\bfdr\b|bank deposits|lien/.test(t)) return "cash";
  if (/other (current |non current |financial )?assets|deferred tax assets?|mat credit|\bgst\b|input (tax )?credit|tax assets|unbilled|accrued|contract assets/.test(t)) return "other_assets";
  return null;
}

/** The entity whose lines make the group's balance sheet: the main one, unless only a consolidated entity has statements. */
export function proposeBsEntity(lines: readonly StatementLine[]): string {
  const stat = (e: string) => lines.some((l) => l.entity === e && classifyBsLine(l) && Object.values(l.sources ?? {}).includes("STATEMENT"));
  if (stat("")) return "";
  const cons = [...new Set(lines.map((l) => l.entity))].find((e) => /consolidated/i.test(e) && stat(e));
  return cons ?? "";
}

/**
 * The proposed setting for a company: every balance sheet line's bucket; tiles keep their own lines. Where the group
 * balance sheet is another entity's, the main entity's own balance sheet lines (an MIS's) go under Other breakdowns.
 */
export function proposeBsSetting(lines: readonly StatementLine[]): { setting: BsSetting; unsure: string[] } {
  const map: Record<string, BsMapValue> = {};
  const unsure: string[] = [];
  for (const l of lines) {
    const c = classifyBsLine(l);
    if (!c) continue;
    map[l.id] = c.value;
    if (!c.sure) unsure.push(l.id);
  }
  const entity = proposeBsEntity(lines);
  const other: Record<string, string> = {};
  if (entity !== "")
    for (const l of lines) {
      const v = map[l.id];
      if (l.entity === "" && v && v !== "skip" && !v.endsWith(":fill") && tabOf(l) === "bs" && Object.keys(l.values).length) other[l.id] = "MIS balances";
    }
  return { setting: { entity, map, tiles: {}, other }, unsure };
}

// ─── Building the table ──────────────────────────────────────────────────────

export interface BsColumn {
  /** The month the balance sheet is at, "2026-09" */
  key: string;
  label: string;
}
/** A year-end or quarter-end the file gives in full that is left out of the table: its own lines do not tie, to the paisa. */
export interface BsHidden {
  key: string;
  label: string;
  /** How far out: total liabilities less total assets, else ours less the file's total; null where a side has no line */
  gap: number | null;
  note: string;
}
export interface BsCheck {
  key: string;
  label: string;
  /** What the file's total was checked against */
  what: string;
  line: string;
  given: number;
  ours: number;
}
export interface BsMemo {
  netWorth: number | null;
  debt: number | null;
  cash: number | null;
  currentInvestments: number | null;
  netDebt: number | null;
  nwc: number | null;
  inventory: number | null;
  receivables: number | null;
  payables: number | null;
}
/** What one memo figure at one date is made of (for the dry run and the tile check). */
export interface BsBasis {
  /** Ids of the lines added */
  lines: string[];
  /** The file's total used where no line under it had a figure */
  total: string | null;
}
/** Why a date is, or is not, a column: the file's two totals and whether they tie. */
export interface BsFullProof {
  liabilities: { id: string; v: number } | null;
  assets: { id: string; v: number } | null;
  full: boolean;
  why: string;
  /** The file both totals come from (a full balance sheet only): every line of its column comes from it */
  basis?: string;
}
export interface BalanceSheetTable {
  entity: string;
  /** Year-ends and quarter-ends with a full balance sheet whose own lines tie; may be empty (the memo still feeds the tiles) */
  columns: BsColumn[];
  rows: TableRow[];
  memo: TableRow[];
  /** Full balance sheets left out because their lines do not tie */
  hidden: BsHidden[];
  checks: BsCheck[];
  /** Every month-end with a mapped figure, oldest first (the memo and the tiles' series reach every one of them) */
  dates: string[];
  memoAt: (date: string) => BsMemo;
  basisAt: (date: string, what: BasisWhat) => BsBasis;
  fullAt: (date: string) => BsFullProof;
  /** Whether everything behind the memo figure(s) at a date comes from a statement */
  onStatement: (date: string, whats: readonly BasisWhat[]) => boolean;
}
export type BasisWhat ="netWorth" | "debt" | "cash" | "currentInvestments" | "inventory" | "receivables" | "payables";

/** Rounding (₹ Cr): a column ties, and a tile may switch to the memo on its own, within 0.01. */
export const BS_TIE = 0.01;
/** Within rounding: at most 0.01 apart (the tiny epsilon absorbs floating-point sums). A column ties only so. */
const withinRounding = (a: number, b: number) => Math.abs(a - b) <= BS_TIE + 1e-9;

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const bsColumnLabel = (m: string) => `${MON[Number(m.slice(5, 7)) - 1] ?? m.slice(5, 7)} ${m.slice(0, 4)}`;
/** A year-end or quarter-end month: the only dates a column can be at (31 Aug stays in the monthly view). */
export const isQuarterEnd = (m: string) => /^\d{4}-(03|06|09|12)$/.test(m);

const sum = (vs: (number | null)[]): number | null => (vs.some((v) => v !== null) ? vs.reduce<number>((s, v) => s + (v ?? 0), 0) : null);

/** The stored key a balance's figure at a month-end comes from ("FY26" for Mar 2026), as figure() picks it. */
function keyAt(l: StatementLine, d: string): string | null {
  for (const k of [d, ...sameEnd(d)]) if (l.values[k] !== undefined) return k;
  return null;
}
/** The basis of a figure: the file it came from, else its source (STATEMENT, MIS, …). */
const basisOf = (l: StatementLine, k: string) => (l.files?.[k] ? `file:${l.files[k]}` : `src:${l.sources?.[k] ?? ""}`);
const isStatement = (l: StatementLine, k: string) => l.sources?.[k] === "STATEMENT";

/** Every file's figure (the readings) on the lines the setting maps, for the one-file-per-column rule. */
export function withReadings<T extends StatementLine>(lines: readonly T[], rows: readonly { lineId: string; period: string; fileId: string; value: number; source: string }[]): T[] {
  const by = new Map<string, Record<string, Record<string, { v: number; s: string }>>>();
  for (const r of rows) {
    const m = by.get(r.lineId) ?? {};
    (m[r.period] ??= {})[r.fileId] = { v: r.value, s: r.source };
    by.set(r.lineId, m);
  }
  return lines.map((l) => (by.has(l.id) ? { ...l, readings: by.get(l.id) } : l));
}

/** A line's figure at a month-end as one file gave it (`basis` "file:<id>"), else undefined. */
function figIn(l: StatementLine, d: string, basis: string): number | undefined {
  const fid = basis.startsWith("file:") ? basis.slice(5) : null;
  for (const k of [d, ...sameEnd(d)]) {
    const v = l.values[k];
    if (v !== undefined && basisOf(l, k) === basis) return v;
    const r = fid ? l.readings?.[k]?.[fid] : undefined;
    if (r) return r.v;
  }
  return undefined;
}
/** Every file's figure for a line at a month-end: the shown one first, then each other file's reading. */
function figsAt(l: StatementLine, d: string): { v: number; basis: string; statement: boolean }[] {
  const out: { v: number; basis: string; statement: boolean }[] = [];
  const k = keyAt(l, d);
  const v = k === null ? undefined : l.values[k];
  if (k !== null && v !== undefined) out.push({ v, basis: basisOf(l, k), statement: isStatement(l, k) });
  for (const kk of [d, ...sameEnd(d)])
    for (const [fid, r] of Object.entries(l.readings?.[kk] ?? {}))
      if (!out.some((o) => o.basis === `file:${fid}`)) out.push({ v: r.v, basis: `file:${fid}`, statement: r.s === "STATEMENT" });
  return out;
}

/**
 * Within one part at one date: figures that are a breakdown of another figure there (raw materials + WIP + finished
 * goods = inventory; lien-marked + free = cash) are not added again, nor is a figure given twice. Returns the ids kept.
 */
export function dropBreakdowns(items: readonly { id: string; v: number }[]): Set<string> {
  const keep = new Set(items.map((x) => x.id));
  const live = () => items.filter((x) => keep.has(x.id) && Math.abs(x.v) > 0.005);
  // The same figure twice: the first stays. "The same" to ₹5,000 (a wider tolerance took two small, different lines in
  // one file for one figure given twice, and the column was off by their difference).
  const seen: number[] = [];
  for (const x of live()) {
    if (seen.some((v) => Math.abs(v - x.v) <= 0.0005)) keep.delete(x.id);
    else seen.push(x.v);
  }
  // A figure that is the sum of two or more others: the others are its breakdown (largest totals first).
  for (const big of [...live()].sort((a, b) => Math.abs(b.v) - Math.abs(a.v))) {
    if (!keep.has(big.id)) continue;
    const rest = live().filter((x) => x.id !== big.id);
    if (rest.length < 2 || rest.length > 12) continue;
    let best: number | null = null;
    for (let mask = 1; mask < 1 << rest.length; mask++) {
      const n = popcount(mask);
      if (n < 2) continue;
      let s = 0;
      for (let i = 0; i < rest.length; i++) if (mask & (1 << i)) s += rest[i]?.v ?? 0;
      if (Math.abs(s - big.v) <= 0.01 * n + 0.005 && (best === null || n > popcount(best))) best = mask;
    }
    if (best !== null) rest.forEach((x, i) => best !== null && best & (1 << i) && keep.delete(x.id));
  }
  return keep;
}
const popcount = (n: number) => {
  let c = 0;
  for (let x = n; x; x &= x - 1) c++;
  return c;
};

/**
 * One part's figures at one date never mix files: where its lines come from different files (an MIS's cash and the
 * annual report's), only one file's are added: the statement's, else the file with the most of them, else the first.
 */
export function pickOneBasis<T extends { basis: string; statement: boolean }>(items: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const x of items) groups.set(x.basis, [...(groups.get(x.basis) ?? []), x]);
  if (groups.size <= 1) return [...items];
  const ranked = [...groups.values()].sort((a, b) => Number(b.some((x) => x.statement)) - Number(a.some((x) => x.statement)) || b.length - a.length);
  return ranked[0] ?? [];
}

/**
 * The balance sheet of a company's entity from its lines and stored setting. Null when the entity has no mapped line.
 * `upTo` (YYYY-MM): later dates are projections and left out.
 */
export function buildBalanceSheet(all: readonly StatementLine[], setting: BsSetting, opts: { upTo?: string; entity?: string; issues?: ReadonlySet<string> } = {}): BalanceSheetTable | null {
  const entity = opts.entity ?? setting.entity;
  const issues = opts.issues ?? new Set<string>();
  const mapped = all
    .filter((l) => l.entity === entity && setting.map[l.id])
    .map((l) => ({ l, ...parseBsCode(setting.map[l.id] as BsMapValue) }))
    .filter((x) => x.code !== "skip");
  if (!mapped.length) return null;

  // Every month-end a mapped line has a figure for.
  const dateSet = new Set<string>();
  for (const x of mapped)
    for (const k of Object.keys(x.l.values)) {
      const m = endMonth(k);
      if (m && (!opts.upTo || m <= opts.upTo)) dateSet.add(m);
    }
  const dates = [...dateSet].sort();
  const at = (l: StatementLine, d: string) => figure(l, d)?.value ?? null;

  /*
   * One part at one date: its lines (a fill line only where nothing else has a figure), one file's only, less
   * breakdowns. `only` (a column's file): every line comes from that file, and a part it does not give stays empty,
   * never filled from another file.
   */
  const partCache = new Map<string, { value: number | null; used: string[]; shown: string[]; otherFile: string[] }>();
  const partAt = (part: BsPart, d: string, only: string | null = null) => {
    const ck = `${part}|${d}|${only ?? ""}`;
    const hit = partCache.get(ck);
    if (hit) return hit;
    const members = mapped.filter((x) => x.code === part);
    const withFig = (xs: typeof members) =>
      xs.flatMap((x) => {
        const k = keyAt(x.l, d);
        const v = k === null ? undefined : x.l.values[k];
        return k === null || v === undefined ? [] : [{ id: x.l.id, v, basis: basisOf(x.l, k), statement: isStatement(x.l, k) }];
      });
    // The column's file's own figures (its readings), whatever figure the line shows.
    const inFile = (xs: typeof members) =>
      only === null
        ? []
        : xs.flatMap((x) => {
            const v = figIn(x.l, d, only);
            return v === undefined ? [] : [{ id: x.l.id, v, basis: only, statement: false }];
          });
    const all0 = withFig(members.filter((x) => !x.fill));
    const fills = withFig(members.filter((x) => x.fill));
    const own = inFile(members.filter((x) => !x.fill));
    const items = only === null ? (all0.length ? all0 : fills) : [...all0, ...fills, ...own];
    const one = only === null ? pickOneBasis(items) : own.length ? own : inFile(members.filter((x) => x.fill));
    const keep = dropBreakdowns(one);
    const used = one.filter((y) => keep.has(y.id));
    let value = sum(used.map((y) => y.v));
    // Accumulated depreciation reduces the block whatever sign the file gives it.
    if (part === "acc_dep" && value !== null) value = -Math.abs(value);
    const oneIds = new Set(one.map((y) => y.id));
    const shownIds = [...new Set(items.map((y) => y.id))];
    const r = { value, used: used.map((y) => y.id), shown: shownIds, otherFile: shownIds.filter((x) => !oneIds.has(x)) };
    partCache.set(ck, r);
    return r;
  };
  const totalLines = (code: BsTotal) => mapped.filter((x) => x.code === code);
  const totalAt = (code: BsTotal, d: string, only: string | null = null): { v: number; id: string } | null => {
    for (const x of totalLines(code)) {
      const v = only === null ? (at(x.l, d) ?? undefined) : figIn(x.l, d, only);
      if (v !== undefined) return { v, id: x.l.id };
    }
    return null;
  };

  /** A full balance sheet at a date: a year-end or quarter-end where one file gives both totals and they tie. */
  const fullCache = new Map<string, BsFullProof>();
  const fullAt = (d: string): BsFullProof => {
    const hit = fullCache.get(d);
    if (hit) return hit;
    // Every file's totals (the shown figure and each file's reading): a statement's pair first, else the shown one's.
    const figs = (code: BsTotal) => totalLines(code).flatMap((x) => figsAt(x.l, d).map((f) => ({ id: x.l.id, ...f })));
    const ls = figs("total_liabilities");
    const as = figs("total_assets");
    let r: BsFullProof;
    const pairs = ls.flatMap((a) => as.filter((b) => b.basis === a.basis && withinRounding(a.v, b.v)).map((b) => [a, b] as const));
    const pair = pairs.find(([a, b]) => a.statement && b.statement) ?? pairs[0];
    const pick = (x: { id: string; v: number } | undefined) => (x ? { id: x.id, v: x.v } : null);
    if (!isQuarterEnd(d)) r = { liabilities: pick(ls[0]), assets: pick(as[0]), full: false, why: "not a year-end or quarter-end" };
    else if (pair) r = { liabilities: pick(pair[0]), assets: pick(pair[1]), full: true, why: "both totals given and tie", basis: pair[0].basis };
    else if (!ls.length && !as.length) r = { liabilities: null, assets: null, full: false, why: "no total liabilities or total assets in the file" };
    else if (!ls.length) r = { liabilities: null, assets: pick(as[0]), full: false, why: "no total liabilities in the file" };
    else if (!as.length) r = { liabilities: pick(ls[0]), assets: null, full: false, why: "no total assets in the file" };
    else r = { liabilities: pick(ls[0]), assets: pick(as[0]), full: false, why: "the file's totals do not tie, or come from different files" };
    fullCache.set(d, r);
    return r;
  };

  const rowAt = (r: RowDef, d: string, only: string | null = null): { value: number | null; total: string | null } => {
    if (r.id === "fixed") {
      // Net block where the file gives it, else gross block less accumulated depreciation.
      const net = partAt("net_block", d, only).value;
      if (net !== null) return { value: net, total: null };
      const g = partAt("gross_block", d, only).value;
      const a = partAt("acc_dep", d, only).value;
      return { value: g !== null ? g + (a ?? 0) : null, total: null };
    }
    const v = sum(r.parts.map((p) => partAt(p.part, d, only).value));
    if (v !== null || !r.total) return { value: v, total: null };
    // No line under it: the file's own total (total debt) is that date's figure.
    const t = totalAt(r.total, d, only);
    return t ? { value: t.v, total: t.id } : { value: null, total: null };
  };
  const rowDef = (id: RowId) => ROWS.find((r) => r.id === id) as RowDef;
  /**
   * Net worth: equity capital + reserves where the file gives both; else the file's net worth where it gives one;
   * else, only in a full balance sheet, what there is (a share capital line alone is not the net worth of a date).
   */
  const netWorthAt = (d: string, only: string | null = null): { value: number | null; total: string | null } => {
    const cap = rowAt(rowDef("equity"), d, only).value;
    const res = rowAt(rowDef("reserves"), d, only).value;
    if (cap !== null && res !== null) return { value: cap + res, total: null };
    const t = totalAt("total_net_worth", d, only);
    if (t) return { value: t.v, total: t.id };
    // (A column a file states with one total is that file's own balance sheet too: what it gives is its net worth.)
    return { value: fullAt(d).full || (only !== null && stated(d) !== null) ? sum([cap, res]) : null, total: null };
  };
  const sideAt = (side: "L" | "A", d: string, only: string | null = null): number | null => {
    if (side === "L") return sum([netWorthAt(d, only).value, rowAt(rowDef("borrowings"), d, only).value, rowAt(rowDef("other_liab"), d, only).value]);
    return sum(ROWS.filter((r) => r.side === "A").map((r) => rowAt(r, d, only).value));
  };

  /*
   * Columns: each March with a full balance sheet, then the latest full one after the last such March. A column is
   * read from one file only (the one its two totals come from) and shown only where those lines tie to the paisa:
   * total liabilities = total assets = the file's totals. Any other is left out with a note, never plugged or filled
   * from another file.
   *
   * A date's balance sheet as one file states it (2026-12-11, "every company"): a full one (both totals, tying), else a
   * year- or quarter-end where a file gives at least one of the two totals (a sheet whose other "Total" was not read,
   * or whose two totals do not tie). Its file is a statement's where one gives a total there, else the first. Such a
   * date is a column only if its lines tie to the totals the file gives; otherwise it is left out with a note, never
   * dropped silently. The memo and the tiles still read fullAt only.
   */
  type Stated = { basis: string; liabilities: number | null; assets: number | null };
  const statedCache = new Map<string, Stated | null>();
  const stated = (d: string): Stated | null => {
    const hit = statedCache.get(d);
    if (hit !== undefined) return hit;
    const f = fullAt(d);
    let r: Stated | null = null;
    if (f.full && f.basis) r = { basis: f.basis, liabilities: f.liabilities?.v ?? null, assets: f.assets?.v ?? null };
    else if (isQuarterEnd(d)) {
      const figs = (code: BsTotal) => totalLines(code).flatMap((x) => figsAt(x.l, d));
      const ls = figs("total_liabilities");
      const as = figs("total_assets");
      const pick = [...ls, ...as].find((g) => g.statement) ?? ls[0] ?? as[0];
      if (pick) r = { basis: pick.basis, liabilities: ls.find((g) => g.basis === pick.basis)?.v ?? null, assets: as.find((g) => g.basis === pick.basis)?.v ?? null };
    }
    statedCache.set(d, r);
    return r;
  };
  const full = dates.filter((d) => stated(d) !== null);
  const marches = full.filter((d) => d.endsWith("-03"));
  const lastMarch = marches[marches.length - 1] ?? "";
  const after = full.filter((d) => d > lastMarch).pop();
  const candidates = [...marches, ...(after ? [after] : [])];
  const fileOf = (d: string) => stated(d)?.basis ?? null;
  const hidden: BsHidden[] = [];
  const colKeys = candidates.filter((d) => {
    const f = stated(d);
    const only = fileOf(d);
    const L = sideAt("L", d, only);
    const A = sideAt("A", d, only);
    const TL = f?.liabilities ?? null;
    const TA = f?.assets ?? null;
    if (L !== null && A !== null && (TL !== null || TA !== null) && withinRounding(L, A) && (TL === null || withinRounding(L, TL)) && (TA === null || withinRounding(A, TA))) return true;
    const label = bsColumnLabel(d);
    const gap = L === null || A === null ? null : !withinRounding(L, A) ? L - A : TL !== null && !withinRounding(L, TL) ? L - TL : TA !== null ? A - TA : null;
    const note =
      gap === null
        ? `${label} hidden: the file gives no ${L === null ? "liabilities" : "assets"} lines`
        : `${label} hidden: off by ${Math.abs(gap).toFixed(2)}`;
    hidden.push({ key: d, label, gap, note });
    return false;
  });
  const shownFile = new Map(colKeys.map((k) => [k, fileOf(k)]));
  /** The file a date's figures are read from: a shown column's own, else any (one file per part). */
  const onlyAt = (d: string) => shownFile.get(d) ?? null;
  /** A line's figure in a column: the column's file's own, else the one shown (then marked not counted). */
  const cellAt = (l: StatementLine, k: string) => {
    const o = onlyAt(k);
    return (o === null ? undefined : figIn(l, k, o)) ?? at(l, k);
  };
  const columns = colKeys.map((k) => ({ key: k, label: bsColumnLabel(k) }));
  const nameOf = new Map(mapped.map((x) => [x.l.id, x.l.label]));

  const cell = (value: number | null, how: string | null = null, issue = false): Cell => ({ value, how, issue });
  const row = (r: Partial<TableRow> & Pick<TableRow, "id" | "label" | "cells">): TableRow => ({ unit: "INR_CR", unitLabel: null, kind: "STOCK", depth: 0, key: false, children: [], parent: null, group: "", ttm: null, ...r });
  const lineCells = (l: StatementLine, part: BsPart) =>
    colKeys.map((k) => {
      const v = cellAt(l, k);
      const p = partAt(part, k, onlyAt(k));
      const counted = p.used.includes(l.id);
      const why =
        v === null
          ? null
          : !p.shown.includes(l.id)
            ? "Not counted: its part has other figures for this date"
            : p.otherFile.includes(l.id)
              ? "Not counted: from another file than this column's balance sheet"
              : counted
                ? null
                : "Not counted: part of another figure, or the same figure given twice";
      return cell(v, why, issues.has(`${l.id}|${k}`));
    });
  const partHow = (part: BsPart, k: string) => {
    const n = partAt(part, k, onlyAt(k)).used.length;
    return n > 1 ? `Sum of ${n} lines` : null;
  };

  const out: TableRow[] = [];
  const add = (r: TableRow, kids: TableRow[]) => {
    r.children = kids.filter((k) => k.parent === r.id).map((k) => k.id);
    out.push(r, ...kids);
  };
  /** The lines of a part as rows under `parent` (only lines with a figure in a column). */
  const lineRows = (part: BsPart, parent: string, depth: number) =>
    mapped
      .filter((x) => x.code === part && colKeys.some((k) => cellAt(x.l, k) !== null))
      .map((x) => row({ id: `${parent}:${x.l.id}`, label: x.l.label, cells: lineCells(x.l, part), depth, parent, line: x.l.id }));

  const totalRow = (id: string, label: string, side: "L" | "A") =>
    row({
      id,
      label,
      key: true,
      cells: colKeys.map((k) => {
        const o = onlyAt(k);
        const nw = netWorthAt(k, o);
        const how = side === "L" && nw.total && rowAt(rowDef("equity"), k, o).value === null && rowAt(rowDef("reserves"), k, o).value === null ? `Net worth as the file gives it (${nameOf.get(nw.total) ?? "a total"}), not split into capital and reserves` : null;
        return cell(sideAt(side, k, o), how);
      }),
    });

  if (colKeys.length) {
    for (const r of ROWS) {
      const id = `bs:${r.id}`;
      const cells = colKeys.map((k) => {
        const v = rowAt(r, k, onlyAt(k));
        return cell(v.value, v.total ? `As the file gives it (${nameOf.get(v.total) ?? "a total"}); no lines under it` : r.parts.length === 1 ? partHow(r.parts[0]?.part as BsPart, k) : null);
      });
      const kids: TableRow[] = [];
      if (r.parts.length === 1) {
        const lr = lineRows(r.parts[0]?.part as BsPart, id, 1);
        if (lr.length > 1) kids.push(...lr);
      } else
        for (const p of r.parts) {
          // Named parts: each line under the row by its own name ("Loans from directors").
          if (NAMED_PARTS.has(p.part)) {
            kids.push(...lineRows(p.part, id, 1));
            continue;
          }
          const lr = lineRows(p.part, `${id}:${p.part}`, 2);
          if (!lr.length) continue;
          const pid = `${id}:${p.part}`;
          const pcells = colKeys.map((k) => cell(partAt(p.part, k, onlyAt(k)).value, partHow(p.part, k)));
          if (lr.length === 1) {
            const only = lr[0] as TableRow;
            kids.push(row({ id: pid, label: p.label, cells: pcells, depth: 1, parent: id, ...(only.line ? { line: only.line } : {}) }));
          } else {
            kids.push(row({ id: pid, label: p.label, cells: pcells, depth: 1, parent: id, children: lr.map((x) => x.id) }), ...lr);
          }
        }
      add(row({ id, label: r.label, cells }), kids);
      if (r.id === "other_liab") out.push(totalRow("bs:total_liabilities", "Total liabilities", "L"));
    }
    out.push(totalRow("bs:total_assets", "Total assets", "A"));
  }

  // Every shown column ties to the file's two totals; its net worth and borrowings are cross-checked against the file's.
  const checks: BsCheck[] = [];
  for (const c of columns) {
    const o = onlyAt(c.key);
    const check = (code: BsTotal, what: string, ours: number | null, skipIf = false) => {
      const t = totalAt(code, c.key, o);
      if (t && ours !== null && !skipIf && !withinRounding(t.v, ours)) checks.push({ key: c.key, label: c.label, what, line: nameOf.get(t.id) ?? "", given: t.v, ours });
    };
    const nw = netWorthAt(c.key, o);
    check("total_net_worth", "Net worth", nw.value, nw.total !== null);
    const b = rowAt(rowDef("borrowings"), c.key, o);
    check("total_debt", "Borrowings", b.value, b.total !== null);
  }

  // Other breakdowns (the group view only): lines the setting shows apart, under their heading, as the file gives them.
  if (colKeys.length && entity === setting.entity) {
    const byId = new Map(all.map((l) => [l.id, l]));
    const heads = [...new Set(Object.values(setting.other ?? {}))];
    const groups = heads
      .map((h, i) => ({
        id: `bs:breakdowns:${i}`,
        label: h,
        lines: Object.entries(setting.other ?? {})
          .filter(([, g]) => g === h)
          .map(([id]) => byId.get(id))
          .filter((l): l is StatementLine => !!l && colKeys.some((k) => at(l, k) !== null)),
      }))
      .filter((g) => g.lines.length);
    if (groups.length) {
      out.push(row({ id: "bs:breakdowns", label: "Other breakdowns", cells: colKeys.map(() => cell(null)), children: groups.map((g) => g.id) }));
      for (const g of groups) {
        out.push(row({ id: g.id, label: g.label, cells: colKeys.map(() => cell(null)), depth: 1, parent: "bs:breakdowns", children: g.lines.map((l) => `${g.id}:${l.id}`) }));
        for (const l of g.lines) out.push(row({ id: `${g.id}:${l.id}`, label: l.label, cells: colKeys.map((k) => cell(at(l, k), null, issues.has(`${l.id}|${k}`))), depth: 2, parent: g.id, line: l.id }));
      }
    }
  }

  /*
   * The memo at a date. The tiles' series (o = null) follows precedence: one file per part, the statement's first. The
   * table's memo rows (o = the column's file) are that file's own figures, like the column above them.
   */
  const memoIn = (d: string, o: string | null): BsMemo => {
    const netWorth = netWorthAt(d, o).value;
    const debt = rowAt(rowDef("borrowings"), d, o).value;
    const cash = partAt("cash", d, o).value;
    const currentInvestments = partAt("current_investments", d, o).value;
    const inventory = partAt("inventory", d, o).value;
    const receivables = partAt("receivables", d, o).value;
    const payables = partAt("payables", d, o).value;
    return {
      netWorth,
      debt,
      cash,
      currentInvestments,
      // Net debt nets off cash & bank and current investments; non-current investments are not netted off.
      netDebt: debt !== null && cash !== null ? debt - cash - (currentInvestments ?? 0) : null,
      nwc: inventory !== null && receivables !== null && payables !== null ? inventory + receivables - payables : null,
      inventory,
      receivables,
      payables,
    };
  };
  const memoAt = (d: string) => memoIn(d, null);
  const basisAt: BalanceSheetTable["basisAt"] = (d, what) => {
    const o = null;
    if (what === "netWorth") {
      const nw = netWorthAt(d, o);
      return { lines: nw.total ? [] : [...partAt("equity_capital", d, o).used, ...partAt("reserves", d, o).used], total: nw.total };
    }
    if (what === "debt") {
      const b = rowAt(rowDef("borrowings"), d, o);
      return { lines: b.total ? [] : rowDef("borrowings").parts.flatMap((p) => partAt(p.part, d, o).used), total: b.total };
    }
    if (what === "currentInvestments") return { lines: partAt("current_investments", d, o).used, total: null };
    return { lines: partAt(what, d, o).used, total: null };
  };

  const memoRow = (id: string, label: string, f: (m: BsMemo) => number | null, how: string) => row({ id: `bs:memo:${id}`, label, cells: colKeys.map((k) => cell(f(memoIn(k, onlyAt(k))), how)) });
  // The file's own net debt and net working capital (a net current assets line) beside the memo's, by their own names.
  const fileRows = mapped.filter((x) => x.code === "subtotal" && (x.l.std === "NET_DEBT" || x.l.std === "NWC"));
  // Where the file gives its own net debt, the non-current investments the memo does not net off sit under it, each
  // line by its own name: what the gap between the two figures is made of.
  const nciRows: TableRow[] = [];
  if (fileRows.some((x) => x.l.std === "NET_DEBT")) {
    const id = "bs:memo:nci";
    const kids = lineRows("investments", id, 1);
    nciRows.push(
      row({ id, label: "Non-current investments (not netted off)", cells: colKeys.map((k) => cell(partAt("investments", k, onlyAt(k)).value, "Non-current investments: the file's net debt may net these off; the memo's does not")), children: kids.length > 1 ? kids.map((k) => k.id) : [] }),
      ...(kids.length > 1 ? kids : []),
    );
  }
  const memo = [
    memoRow("nw", "Net worth", (m) => m.netWorth, "Equity capital + reserves"),
    memoRow("debt", "Total debt", (m) => m.debt, "Borrowings"),
    memoRow("cash", "Cash & bank", (m) => m.cash, "Cash & bank under other assets"),
    memoRow("ci", "Current investments", (m) => m.currentInvestments, "Current investments under investments"),
    memoRow("netdebt", "Net debt", (m) => m.netDebt, "Total debt less cash & bank and current investments"),
    memoRow("nwc", "Net working capital", (m) => m.nwc, "Inventories + trade receivables − trade payables"),
    ...fileRows.map((x) => row({ id: `bs:memo:file:${x.l.id}`, label: x.l.label, line: x.l.id, cells: colKeys.map((k) => cell(at(x.l, k), "As the file gives it", issues.has(`${x.l.id}|${k}`))) })),
    ...nciRows,
  ].filter((r) => r.cells.some((c) => c.value !== null));
  // A file's own figure never shares a name with the memo's worked-out one (an MIS "Net working capital" beside ours).
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const taken = new Set(memo.filter((r) => !r.id.startsWith("bs:memo:file:")).map((r) => norm(r.label)));
  for (const r of memo) {
    if (!r.id.startsWith("bs:memo:file:")) continue;
    const x = fileRows.find((y) => y.l.id === r.line);
    if (!x) continue;
    const fromMis = Object.values(x.l.sources ?? {}).every((s) => s === "MIS");
    const base = x.l.std === "NWC" ? "Net current assets" : "Net debt";
    let label = taken.has(norm(r.label)) ? `${base} (${fromMis ? "MIS" : "as the file gives it"})` : r.label;
    for (let n = 2; taken.has(norm(label)); n++) label = `${base} (${fromMis ? "MIS" : "as the file gives it"}, ${n})`;
    r.label = label;
    taken.add(norm(label));
  }

  /** Every line (and file total) behind a memo figure at a date comes from a statement (signed, audited). */
  const onStatement: BalanceSheetTable["onStatement"] = (d, whats) => {
    const ids = whats.flatMap((w) => {
      const b = basisAt(d, w);
      return [...b.lines, ...(b.total ? [b.total] : [])];
    });
    if (!ids.length) return false;
    const byId = new Map(mapped.map((x) => [x.l.id, x.l]));
    return ids.every((id) => {
      const l = byId.get(id);
      const k = l ? keyAt(l, d) : null;
      return !!l && k !== null && isStatement(l, k);
    });
  };

  return { entity, columns, rows: out, memo, hidden, checks, dates, memoAt, basisAt, fullAt, onStatement };
}

// ─── The memo block as lines (one source for the balance tiles and ratios) ─────

const MEMO_OF: Record<BsTileCode, { label: string; f: (m: BsMemo) => number | null }> = {
  NET_WORTH: { label: "Net worth", f: (m) => m.netWorth },
  DEBT: { label: "Total debt", f: (m) => m.debt },
  CASH: { label: "Cash & bank", f: (m) => m.cash },
  NET_DEBT: { label: "Net debt", f: (m) => m.netDebt },
  RECEIVABLES: { label: "Trade receivables", f: (m) => m.receivables },
  INVENTORY: { label: "Inventories", f: (m) => m.inventory },
  PAYABLES: { label: "Trade payables", f: (m) => m.payables },
  NWC: { label: "Net working capital", f: (m) => m.nwc },
};

/** One memo figure as a balance line, at every month-end the balance sheet has a figure for (full or not). */
export function memoLine(bs: BalanceSheetTable, code: BsTileCode): StatementLine {
  const values: Record<string, number> = {};
  for (const d of bs.dates) {
    const v = MEMO_OF[code].f(bs.memoAt(d));
    if (v !== null) values[d] = v;
  }
  return { id: `bs-memo:${code}`, section: "Balance sheet", label: MEMO_OF[code].label, unit: "INR_CR", unitLabel: null, kind: "STOCK", std: code, entity: "", sortOrder: -1, values, note: "From the balance sheet's memo block" };
}

const BASIS_OF: Partial<Record<BsTileCode, BasisWhat>> = {
  NET_WORTH: "netWorth",
  DEBT: "debt",
  CASH: "cash",
  INVENTORY: "inventory",
  RECEIVABLES: "receivables",
  PAYABLES: "payables",
};

export interface TileComparison {
  code: BsTileCode;
  /** The company's own line the tile reads today (null: the company has none) */
  current: StatementLine | null;
  memo: StatementLine;
  points: { period: string; current: number | null; memo: number | null; memoLines: string[]; memoTotal: string | null }[];
  /** The memo figure is made of the tile's own line, alone, in every period the tile shows */
  sameBasis: boolean;
  /** The largest move, current → memo, over those periods (Infinity where one side has no figure) */
  move: number;
  /** Switch to the memo block: same basis and no move beyond the rounding */
  auto: boolean;
}

/**
 * For each balance tile the company has a line for: today's figure and the memo block's over the periods the tile
 * shows, what the memo adds, and whether it can switch on its own (same basis, |move| ≤ 0.01 everywhere). Net debt and
 * net working capital are worked out in the memo, so never the same basis as a line given in a file.
 */
export function compareTiles(lines: readonly StatementLine[], bs: BalanceSheetTable, periods: readonly string[]): TileComparison[] {
  const out: TileComparison[] = [];
  for (const code of BS_TILE_CODES) {
    const current = lines.find((l) => l.entity === "" && l.std === code && l.kind !== "RATIO") ?? null;
    if (!current) continue;
    const memo = memoLine(bs, code);
    const basis = BASIS_OF[code];
    const points = periods
      .map((p) => {
        const end = endMonth(p) ?? p;
        const b = basis ? bs.basisAt(end, basis) : { lines: [], total: null };
        return { period: p, current: figure(current, p)?.value ?? null, memo: figure(memo, p)?.value ?? null, memoLines: b.lines, memoTotal: b.total };
      })
      .filter((x) => x.current !== null || x.memo !== null);
    const sameBasis = !!basis && points.length > 0 && points.every((x) => x.current === null || (x.memoTotal === current.id && !x.memoLines.length) || (x.memoLines.length === 1 && x.memoLines[0] === current.id && !x.memoTotal));
    const move = points.reduce((m, x) => Math.max(m, x.current === null || x.memo === null ? Infinity : Math.abs(x.memo - x.current)), 0);
    out.push({ code, current, memo, points, sameBasis, move, auto: sameBasis && move <= BS_TIE });
  }
  return out;
}

/**
 * The lines the balance tiles, charts and ratios read: for each tile the setting switches to the memo block, the memo
 * line takes the standard code from the company's own line (which stays, without the code). Unchanged otherwise.
 */
export function withBalanceMemo(lines: StatementLine[], bs: BalanceSheetTable | null, setting: BsSetting | null): StatementLine[] {
  if (!bs || !setting) return lines;
  const codes = BS_TILE_CODES.filter((c) => setting.tiles[c] === "memo" || setting.tiles[c] === "statement");
  if (!codes.length) return lines;
  const memo = codes
    .map((c) => (setting.tiles[c] === "statement" ? statementLine(lines, bs, c) : memoLine(bs, c)))
    .filter((l) => Object.keys(l.values).length);
  const taken = new Set(memo.map((l) => l.std));
  return [...memo, ...lines.map((l) => (l.std && taken.has(l.std) ? { ...l, std: null } : l))];
}

/** What each tile's memo figure is made of, for the statement test. */
const WHATS_OF: Record<BsTileCode, BasisWhat[]> = {
  NET_WORTH: ["netWorth"],
  DEBT: ["debt"],
  CASH: ["cash"],
  NET_DEBT: ["debt", "cash", "currentInvestments"],
  RECEIVABLES: ["receivables"],
  INVENTORY: ["inventory"],
  PAYABLES: ["payables"],
  NWC: ["inventory", "receivables", "payables"],
};

/**
 * A tile in "statement" mode: the memo figure on every date where all of it comes from a statement (signed, audited),
 * the company's own line (the MIS) on every other date.
 */
export function statementLine(lines: readonly StatementLine[], bs: BalanceSheetTable, code: BsTileCode): StatementLine {
  const own = lines.find((l) => l.entity === "" && l.std === code && l.kind !== "RATIO");
  const memo = memoLine(bs, code);
  const stmt = new Set(bs.dates.filter((d) => memo.values[d] !== undefined && bs.onStatement(d, WHATS_OF[code])));
  const values: Record<string, number> = {};
  const sources: Record<string, string> = {};
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(own?.values ?? {})) {
    if (stmt.has(endMonth(k) ?? "")) continue;
    values[k] = v;
    const s = own?.sources?.[k];
    const f = own?.files?.[k];
    if (s) sources[k] = s;
    if (f) files[k] = f;
  }
  for (const d of stmt) {
    values[d] = memo.values[d] as number;
    sources[d] = "STATEMENT";
  }
  return { ...(own ?? memo), id: `bs-stmt:${code}`, std: code, entity: "", values, sources, files, note: "The balance sheet's statement figure where there is one, else the company's own line" };
}

/**
 * What the balance sheet section says when it has no column and none was left out (2026-12-11: never "No balance sheet"
 * when the files do give balance sheet lines): no lines at all, else the lines they give with no total at a period end.
 */
export function balanceSheetNote(lines: readonly StatementLine[], entity = ""): string {
  const names = [...new Set(lines.filter((l) => l.entity === entity && tabOf(l) === "bs" && Object.keys(l.values).length).map((l) => l.label))];
  if (!names.length) return "No balance sheet in the files yet";
  return `No full balance sheet in the files yet: they give only ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
}
