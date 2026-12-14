// The cash flow section as Screener sets it out (SPEC §15.17, 2026-12-10): annual columns (financial years, oldest to
// newest) plus one current year-to-date column when an MIS gives a YTD cash flow; six rows (cash from operating,
// investing and financing activities, net cash flow, free cash flow, cash from operations as a share of EBITDA); a "+"
// under each activity opening to its lines, grouped as the statement groups them. Pure and client-safe; unit-tested in
// tests/unit/cashFlow.test.ts. Nothing is worked out from balance sheets and nothing is estimated: a figure the files
// do not give stays blank, and a period whose parts do not add up is flagged, not forced.
import { lineKey, periodLabel } from "./misHistory";
import { endMonth, figure, tabOf, type Cell, type StatementLine, type TableRow } from "./statements";

export type Activity = "op" | "inv" | "fin";
export type CfRole = "total" | "net" | "opening" | "closing" | "fx" | "subtotal" | "line";

export interface CfClass {
  role: CfRole;
  activity: Activity | null;
  /** The group a detail line sits in, in the statement's own words (null for totals) */
  group: string | null;
}

/** The groups under each activity, in the order the table lists them. */
export const CF_GROUPS: Record<Activity, string[]> = {
  op: ["Profit before tax", "Depreciation & amortisation", "Interest", "Other adjustments", "Receivables", "Inventory", "Payables", "Other working capital", "Working capital changes", "Direct taxes paid", "Other operating items"],
  inv: ["Fixed assets purchased", "Fixed assets sold", "Investments purchased / sold", "Interest & dividend received", "Acquisitions", "Other investing"],
  fin: ["Proceeds from shares", "Proceeds from borrowings", "Repayment of borrowings", "Interest paid", "Dividends paid", "Lease payments", "Other financing"],
};
const ACTIVITY_LABEL: Record<Activity, string> = { op: "Cash from operating activity", inv: "Cash from investing activity", fin: "Cash from financing activity" };
const ACTIVITY_WORD: Record<Activity, RegExp> = { op: /operat/, inv: /invest/, fin: /financ/ };

const OPENING = /(at|as at) the (beginning|start|opening)|(at|as at) (beginning|start)|opening (balance|cash)|beginning of the (year|period)|cash.*(beginning|opening) of/;
const CLOSING = /(at|as at) the (end|close|closing)|(at|as at) (end|close)|closing (balance|cash)|end of the (year|period)|cash.*(end|closing) of/;
const NET = /net (increase|decrease|change|movement)|net cash flow|(increase|decrease) in cash|net (increase|decrease)/;

/** Which activity a line's section names ("Cash flow – Operating activities"), or null. */
function sectionActivity(section: string): Activity | null {
  const s = lineKey(section);
  if (/operat/.test(s)) return "op";
  if (/invest/.test(s)) return "inv";
  if (/financ/.test(s)) return "fin";
  return null;
}

/** The activity a label belongs to when its section doesn't say (only words that settle it). */
function labelActivity(t: string): Activity | null {
  if (/repayment|borrowing|dividend (paid|distribution)|dividends paid|lease (payment|liabilit|rent)|principal.*lease|issue of (shares|equity)|share capital|share application|securities premium|debenture|interest paid|finance cost paid|buy ?back/.test(t)) return "fin";
  if (/fixed assets|property plant|capital work|capex|capital expenditure|intangible|investments?\b|fixed deposits?|bank balances|interest received|dividend received|interest income received|subsidiar|acquisition of|right of use|loans? (given|advanced)/.test(t)) return "inv";
  if (/receivable|debtors|payable|creditors|inventor|working capital|taxes? (paid|refund)|income tax|direct tax|depreciation|before tax|adjustments|operating|operations|loans and advances|other (assets|liabilities)|provisions?/.test(t)) return "op";
  return null;
}

function opGroup(t: string): string {
  if (/working capital (changes|adjustments)|changes in (operating )?(assets and liabilities|working capital)|movement in working capital|adjustments for working capital/.test(t)) return "Working capital changes";
  if (/taxes? (paid|refund)|income tax|direct tax|tax (paid|refund)/.test(t)) return "Direct taxes paid";
  if (/profit (\(?loss\)? )?before (tax|exceptional)|loss before tax|^(net )?profit( loss)?( for the (year|period))?$|profit and loss before tax/.test(t)) return "Profit before tax";
  if (/receivable|debtors/.test(t)) return "Receivables";
  if (/inventor|stock in trade/.test(t)) return "Inventory";
  if (/payable|creditors/.test(t)) return "Payables";
  if (/working capital|loans and advances|other (current |financial |non current )?(assets|liabilities)|provisions?|trade|advances|deposits/.test(t)) return "Other working capital";
  // Screener's build of cash from operations (2026-12-14): depreciation and interest on their own rows, then the rest.
  if (/depreciation|amorti[sz]ation/.test(t) && !/interest|finance/.test(t)) return "Depreciation & amortisation";
  if (/finance costs?|interest (expense|cost|paid|on (borrowings|loans|lease))|^interest$|borrowing costs?/.test(t) && !/income|received/.test(t)) return "Interest";
  if (/depreciation|amorti[sz]ation|finance costs?|interest (expense|income|on)|share based|esop|written off|write off|unrealis|gain|loss on|non cash|bad debts?|impairment|fair value|adjustment|exceptional|dividend income|sundry balances/.test(t)) return "Other adjustments";
  return "Other operating items";
}
function invGroup(t: string): string {
  if (/interest (received|income)|dividend (received|income)|interest and dividend|interest on (fixed|bank|deposits)/.test(t)) return "Interest & dividend received";
  const fixed = /fixed assets|property plant|capital work|capex|capital expenditure|intangible|ppe|right of use|cwip|equipment/.test(t);
  if (fixed && /sale|proceeds|disposal|sold/.test(t)) return "Fixed assets sold";
  if (fixed) return "Fixed assets purchased";
  if (/subsidiar|acquisition of (business|company)|business (combination|acquisition)|acquisitions?\b/.test(t)) return "Acquisitions";
  if (/investment|mutual fund|fixed deposits?|bank balances|deposits|bonds|securities/.test(t)) return "Investments purchased / sold";
  return "Other investing";
}
function finGroup(t: string): string {
  if (/lease/.test(t)) return "Lease payments";
  if (/dividend/.test(t)) return "Dividends paid";
  if (/repayment|redemption|repaid/.test(t) && !/proceeds|availment|raised/.test(t)) return "Repayment of borrowings";
  if (/interest|finance cost/.test(t)) return "Interest paid";
  if (/shares?|equity|share capital|securities premium|preference|esop|capital contribution|buy ?back/.test(t) && !/borrow/.test(t)) return "Proceeds from shares";
  if (/borrowing|loan|debenture|debt|proceeds|availment/.test(t)) return "Proceeds from borrowings";
  return "Other financing";
}

/**
 * What a stored cash flow line is: a total (net cash from an activity), the net change, opening or closing cash, a
 * subtotal of the statement (cash generated from operations), or a line under an activity and a group. By the line's
 * standard code where it has one, else by its label and section. Null activity = cannot be placed (left out).
 */
export function classifyCfLine(label: string, std: string | null, section = ""): CfClass {
  if (std === "CFO") return { role: "total", activity: "op", group: null };
  if (std === "CAPEX") return { role: "line", activity: "inv", group: "Fixed assets purchased" };
  const t = lineKey(label);
  // The effect of exchange rates on cash held abroad: part of the move from opening to closing cash, not an activity.
  if (/exchange (rate )?(difference|fluctuation|changes?)|effect of (foreign )?exchange|translation (difference|reserve)/.test(t) && /cash/.test(t)) return { role: "fx", activity: null, group: null };
  if (OPENING.test(t) && /cash|bank/.test(t)) return { role: "opening", activity: null, group: null };
  if (CLOSING.test(t) && /cash|bank/.test(t)) return { role: "closing", activity: null, group: null };
  if (NET.test(t) && /cash|increase|decrease/.test(t) && !/operat|invest|financ/.test(t)) return { role: "net", activity: null, group: null };
  for (const a of ["op", "inv", "fin"] as const) {
    if (ACTIVITY_WORD[a].test(t) && /^(net )?cash|^net |cash (flow|generated|used|provided)|^(total )?(net )?cash/.test(t) && !/before|changes in|profit|adjust|working capital/.test(t)) {
      // "Cash generated from operations" is a subtotal before tax; "net cash from/(used in) operating activities" is the total.
      if (a === "op" && /generated from operations?$|generated from operating$|cash from operations before/.test(t)) return { role: "subtotal", activity: "op", group: null };
      return { role: "total", activity: a, group: null };
    }
  }
  if (/operating profit (before|prior)|cash generated from operat|cash from operations$/.test(t)) return { role: "subtotal", activity: "op", group: null };
  const a = sectionActivity(section) ?? labelActivity(t);
  if (!a) return { role: "line", activity: null, group: null };
  const group = a === "op" ? opGroup(t) : a === "inv" ? invGroup(t) : finGroup(t);
  return { role: "line", activity: a, group };
}

/**
 * The one EBITDA the P&L tile uses: the headline line the page works out (specHeadlines, then specRowLine) when it has
 * one, else the company's standard EBITDA line (stored, or the one worked out from the statements). Kept in this one
 * small function so the cash flow, the tile and the chip read the same series.
 */
export function ebitdaForCashFlow(
  headline: StatementLine | undefined | null,
  lines: readonly StatementLine[],
  /** The entity whose cash flow is on screen: another entity's statement (the group's consolidated one) is set against
   * that entity's own EBITDA line only, never the main entity's, which may be on another basis (2026-12-11) */
  entity = "",
): StatementLine | null {
  if (headline && entity === "") return headline;
  return lines.find((l) => l.entity === entity && l.std === "EBITDA" && l.unit === "INR_CR") ?? null;
}

export interface CfColumn {
  key: string;
  label: string;
  ytd: boolean;
}

/** A period that does not tie, and why. */
export interface CfFlag {
  key: string;
  label: string;
  /** "sum": CFO + CFI + CFF is not net cash flow; "cash": opening + net is not closing */
  proof: "sum" | "cash";
  gap: number;
}

export interface CashFlowTable {
  columns: CfColumn[];
  rows: TableRow[];
  flags: CfFlag[];
}

/** The most a proof may be out by (rounding in the statements, in ₹ Cr). */
export const CF_TIE = 0.02;

/** The month a period's flows start from: April of the financial year its last month falls in ("FY26", "YTD-2026-09"). */
export function firstMonthOf(key: string): string | null {
  const e = endMonth(key);
  if (!e) return null;
  const y = Number(e.slice(0, 4));
  const m = Number(e.slice(5, 7));
  return `${m >= 4 ? y : y - 1}-04`;
}

const shiftMonth = (m: string, by: number) => {
  const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};

/**
 * The columns: every year a cash flow line has a stored figure for, and (2026-12-11) every year an activity total
 * adds up to from its own months or quarters (an MIS that gives the cash flow month by month), oldest first; then the
 * latest year to date after them: a stored one, else the months after the last year added up (never a projection:
 * nothing after `upTo`).
 */
export function cashFlowColumns(cf: readonly StatementLine[], upTo?: string): CfColumn[] {
  const keys = new Set(cf.flatMap((l) => Object.keys(l.values)));
  const totals = cf.filter((l) => l.kind === "FLOW" && classifyCfLine(l.label, l.std, l.section).role === "total");
  const ends = [...keys].map(endMonth).filter((m): m is string => !!m && (!upTo || m <= upTo));
  const worked = new Set<string>();
  for (const m of ends) {
    const y = Number(m.slice(0, 4)) + (Number(m.slice(5, 7)) >= 4 ? 1 : 0);
    const fy = `FY${String(y % 100).padStart(2, "0")}`;
    if (!keys.has(fy) && (!upTo || `${y}-03` <= upTo) && totals.some((l) => figure(l, fy) !== null)) worked.add(fy);
  }
  const years = [...new Set([...[...keys].filter((k) => /^FY\d{2}$/.test(k)), ...worked])].sort();
  const cols: CfColumn[] = years.map((k) => ({ key: k, label: periodLabel(k), ytd: false }));
  const lastEnd = years.length ? (endMonth(years[years.length - 1] ?? "") ?? "") : "";
  let ytd = [...keys]
    .filter((k) => /^YTD-\d{4}-\d{2}$/.test(k) && !k.endsWith("-03") && (endMonth(k) ?? "") > lastEnd && (!upTo || (endMonth(k) ?? "") <= upTo))
    .sort((a, b) => (endMonth(a) ?? "").localeCompare(endMonth(b) ?? ""))
    .pop();
  // No stored one: the months after the last year, added up (the latest month an activity total reaches).
  const latest = ends.reduce((a, b) => (b > a ? b : a), "");
  if (!ytd && latest > lastEnd) {
    for (let m = latest, n = 0; m > lastEnd && n < 12; m = shiftMonth(m, -1), n++) {
      if (m.endsWith("-03")) break;
      if (totals.some((l) => figure(l, `YTD-${m}`) !== null)) {
        ytd = `YTD-${m}`;
        break;
      }
    }
  }
  if (ytd) cols.push({ key: ytd, label: periodLabel(ytd), ytd: true });
  return cols;
}

/** Whether a company's lines hold a cash flow statement at all (an activity total, or lines under two activities). */
export function hasCashFlow(lines: readonly StatementLine[], entity = ""): boolean {
  const cf = lines.filter((l) => l.entity === entity && l.unit === "INR_CR" && tabOf(l) === "cf");
  const cls = cf.map((l) => classifyCfLine(l.label, l.std, l.section));
  return cls.some((c) => c.role === "total") || new Set(cls.filter((c) => c.activity).map((c) => c.activity)).size >= 2;
}

const val = (l: StatementLine | undefined, key: string): number | null => (l ? (figure(l, key)?.value ?? null) : null);

/**
 * The cash flow table. Null when the files hold no cash flow statement. Rows: the three activities (each opening to
 * its groups and their lines), net cash flow (opening to opening and closing cash), free cash flow, cash from operations
 * over EBITDA. `ebitda` is the P&L's one EBITDA (ebitdaForCashFlow).
 */
export function buildCashFlow(
  lines: readonly StatementLine[],
  ebitda: StatementLine | null,
  issues: ReadonlySet<string> = new Set(),
  /** The entity whose statement is the group's (cashFlowEntity), and the last month (no projections) */
  opts: { entity?: string; upTo?: string } = {},
): CashFlowTable | null {
  const entity = opts.entity ?? "";
  const cf = lines.filter((l) => l.entity === entity && l.unit === "INR_CR" && tabOf(l) === "cf");
  if (!cf.length || !hasCashFlow(lines, entity)) return null;
  const columns = cashFlowColumns(cf, opts.upTo);
  if (!columns.length) return null;
  const keys = columns.map((c) => c.key);

  const classed = cf.map((l) => ({ l, c: classifyCfLine(l.label, l.std, l.section) }));
  // The total of each activity: the standard line, else one that says "net cash", else the first.
  const pickTotal = (a: Activity) => {
    const cands = classed.filter((x) => x.c.role === "total" && x.c.activity === a);
    return (cands.find((x) => x.l.std === "CFO") ?? cands.find((x) => /^net /.test(lineKey(x.l.label))) ?? cands[0])?.l;
  };
  const pickRole = (r: CfRole) => classed.find((x) => x.c.role === r)?.l;
  const total = { op: pickTotal("op"), inv: pickTotal("inv"), fin: pickTotal("fin") };
  const net = pickRole("net");
  const opening = pickRole("opening");
  const closing = pickRole("closing");
  const fx = pickRole("fx");

  const cell = (v: number | null, how: string | null = null, issue = false): Cell => ({ value: v, how, issue });
  // Opening cash of a column added up from months is the first month's opening, not the last month's.
  const fig = (l: StatementLine, k: string) => {
    if (l === opening && l.kind === "STOCK" && l.values[k] === undefined) {
      const m = firstMonthOf(k);
      const f = m ? figure(l, m) : null;
      return f ? { value: f.value, how: `as at the start of ${periodLabel(m ?? k)}` } : null;
    }
    return figure(l, k);
  };
  const own = (l: StatementLine | undefined): Cell[] =>
    keys.map((k) => {
      const f = l ? fig(l, k) : null;
      return cell(f?.value ?? null, f?.how ?? null, !!l && issues.has(`${l.id}|${k}`));
    });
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

  const out: TableRow[] = [];
  const add = (r: TableRow, kids: TableRow[] = []) => {
    r.children = kids.filter((k) => k.parent === r.id).map((k) => k.id);
    out.push(r, ...kids);
  };
  /** The lines under an activity, by group, each group a row opening to its lines when it has more than one. */
  const detail = (a: Activity, parent: string): TableRow[] => {
    const rows: TableRow[] = [];
    for (const g of CF_GROUPS[a]) {
      const members = classed.filter((x) => x.c.role === "line" && x.c.activity === a && x.c.group === g && x.l !== total[a]);
      const withFigures = members.filter((x) => keys.some((k) => val(x.l, k) !== null));
      if (!withFigures.length) continue;
      const gid = `cf:${a}:${g}`;
      if (withFigures.length === 1) {
        const x = withFigures[0] as (typeof withFigures)[number];
        rows.push(row({ id: gid, label: g, cells: own(x.l), depth: 1, parent, line: x.l.id }));
        continue;
      }
      const cells = keys.map((k, i) => {
        const vs = withFigures.map((x) => val(x.l, k));
        return cell(vs.some((v) => v !== null) ? vs.reduce<number>((s, v) => s + (v ?? 0), 0) : null, `Sum of ${withFigures.length} lines`, withFigures.some((x) => own(x.l)[i]?.issue));
      });
      rows.push(row({ id: gid, label: g, cells, depth: 1, parent, children: withFigures.map((x) => `${gid}:${x.l.id}`) }));
      for (const x of withFigures) rows.push(row({ id: `${gid}:${x.l.id}`, label: x.l.label, cells: own(x.l), depth: 2, parent: gid, line: x.l.id }));
    }
    // The statement's own subtotals (cash generated from operations) sit last, named as the file names them.
    for (const x of classed.filter((y) => y.c.role === "subtotal" && y.c.activity === a))
      if (keys.some((k) => val(x.l, k) !== null)) rows.push(row({ id: `cf:${a}:sub:${x.l.id}`, label: x.l.label, cells: own(x.l), depth: 1, parent, line: x.l.id }));
    return rows;
  };

  const totals: Record<Activity, TableRow | null> = { op: null, inv: null, fin: null };
  for (const a of ["op", "inv", "fin"] as const) {
    const t = total[a];
    const kids = detail(a, `cf:${a}`);
    if (!t && !kids.length) continue;
    const top = row({ id: `cf:${a}`, label: ACTIVITY_LABEL[a], cells: own(t), key: true, ...(t ? { line: t.id } : {}) });
    add(top, kids);
    totals[a] = top;
  }

  // Net cash flow, with opening and closing cash under its +.
  const netRow = row({ id: "cf:net", label: "Net cash flow", cells: own(net), key: true, ...(net ? { line: net.id } : {}) });
  const openRow = opening ? row({ id: "cf:open", label: "Cash at the beginning of the period", cells: own(opening), depth: 1, parent: "cf:net", line: opening.id }) : null;
  const fxRow = fx && keys.some((k) => val(fx, k) !== null) ? row({ id: "cf:fx", label: "Effect of exchange rates on cash", cells: own(fx), depth: 1, parent: "cf:net", line: fx.id }) : null;
  const closeRow = closing ? row({ id: "cf:close", label: "Cash at the end of the period", cells: own(closing), depth: 1, parent: "cf:net", line: closing.id }) : null;
  if (net || openRow || closeRow) add(netRow, [openRow, fxRow, closeRow].filter((r): r is TableRow => r !== null));

  // Proofs, per column: the three activities add up to net cash flow; opening plus net is closing.
  const flags: CfFlag[] = [];
  keys.forEach((k, i) => {
    const label = columns[i]?.label ?? k;
    const o = totals.op?.cells[i]?.value ?? null;
    const v = totals.inv?.cells[i]?.value ?? null;
    const f = totals.fin?.cells[i]?.value ?? null;
    const n = val(net, k);
    if (o !== null && v !== null && f !== null && n !== null) {
      const gap = o + v + f - n;
      if (Math.abs(gap) > CF_TIE) flags.push({ key: k, label, proof: "sum", gap });
    }
    const op = opening ? (fig(opening, k)?.value ?? null) : null;
    const cl = val(closing, k);
    if (op !== null && cl !== null && n !== null) {
      const gap = op + n + (val(fx, k) ?? 0) - cl;
      if (Math.abs(gap) > CF_TIE) flags.push({ key: k, label, proof: "cash", gap });
    }
  });
  const flagged = new Map<string, string[]>();
  for (const f of flags) flagged.set(f.key, [...(flagged.get(f.key) ?? []), f.proof === "sum" ? "Operating + investing + financing is not net cash flow" : "Opening cash + net cash flow (+ exchange rate effect) is not closing cash"]);
  const netIdx = out.findIndex((r) => r.id === "cf:net");
  if (netIdx >= 0)
    out[netIdx] = { ...(out[netIdx] as TableRow), cells: (out[netIdx] as TableRow).cells.map((c, i) => (flagged.has(keys[i] ?? "") ? { ...c, how: `Does not tie: ${(flagged.get(keys[i] ?? "") ?? []).join("; ")}` } : c)) };

  // Free cash flow: cash from operations less the fixed assets bought (the standard capex line, else the lines grouped so).
  const capexLines = classed.filter((x) => x.c.role === "line" && x.c.activity === "inv" && x.c.group === "Fixed assets purchased").map((x) => x.l);
  const capexStd = capexLines.find((l) => l.std === "CAPEX");
  const capex = (k: string): number | null => {
    const use = capexStd ? [capexStd] : capexLines;
    const vs = use.map((l) => val(l, k)).filter((v): v is number => v !== null);
    return vs.length ? vs.reduce((s, v) => s + Math.abs(v), 0) : null;
  };
  const cfo = (i: number) => totals.op?.cells[i]?.value ?? null;
  if (totals.op) {
    const cells = keys.map((k, i) => {
      const a = cfo(i);
      const c = capex(k);
      return cell(a !== null && c !== null ? a - c : null, "Cash from operations less fixed assets purchased");
    });
    if (cells.some((c) => c.value !== null)) out.push(row({ id: "cf:fcf", label: "Free cash flow", cells }));
    // Cash from operations over the P&L's EBITDA for the same period (blank where EBITDA is not above zero).
    const pct = keys.map((k, i) => {
      const a = cfo(i);
      const e = val(ebitda ?? undefined, k);
      return cell(a !== null && e !== null && e > 0 ? (a / e) * 100 : null, "Cash from operations over EBITDA");
    });
    if (pct.some((c) => c.value !== null)) out.push(row({ id: "cf:cfo-ebitda", label: "CFO / EBITDA", unit: "PCT", kind: "MARGIN", cells: pct }));
  }
  return { columns, rows: out, flags };
}

/**
 * The entity whose cash flow statement is the group's (2026-12-11): the one the balance sheet setting names as the
 * group's (a consolidated statutory statement where the main entity has only an MIS) when it holds a cash flow
 * statement, else the main entity.
 */
export function cashFlowEntity(lines: readonly StatementLine[], groupEntity: string | null | undefined): string {
  return groupEntity && hasCashFlow(lines, groupEntity) ? groupEntity : "";
}

/**
 * What the cash flow section says when there is no table (2026-12-11: never "No cash flow statement" when the files
 * do give cash flow lines): no lines at all; only a lone line or two that are not a statement (capex alone: the page
 * shows those lines under the note); or a
 * statement whose figures make no full year or year to date yet.
 */
export function cashFlowNote(lines: readonly StatementLine[], entity = ""): string {
  const cf = lines.filter((l) => l.entity === entity && l.unit === "INR_CR" && tabOf(l) === "cf" && Object.keys(l.values).length);
  if (!cf.length) return "No cash flow statement in the files yet";
  if (!hasCashFlow(lines, entity)) {
    const names = [...new Set(cf.map((l) => l.label))];
    return `Not a full cash flow statement: the files give only ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
  }
  return "The files' cash flow figures make no full year or year to date yet";
}
