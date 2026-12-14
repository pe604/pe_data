// The P&L in Screener's layout for every company (SPEC §15.20, 2026-12-12): Sales +, Expenses + (cost of materials,
// employee cost, other expenses), Operating profit (the one EBITDA), OPM %, Other income +, Interest, Depreciation,
// Profit before tax, Tax %, Net profit +, OCI, Total comprehensive income. Each standard row is filled per period from
// whichever line that period's files carry (a company's statements and its MIS name the same thing differently): the
// company's recipe first (src/lib/domain/plRecipes.ts), then its P&L layout's row of that name, then the standard line.
// The MIS detail (segments, contribution levels, direct and indirect splits) opens under the row's +; nothing is dropped.
// A figure worked out here (a sum of parts, tax = PBT − PAT, TCI = PAT + OCI, EBITDA from PBT) carries the "d" marker
// and names its inputs; a blank cell says why. Pure: no React, no Prisma.

import { basisOf, grainOf, type BasisSetting } from "./basis";
import { headlineLines } from "./headline";
import { lineKey, periodLabel } from "./misHistory";
import { marginPct } from "./numbersRules";
import { specGap, specRows, specTableRows, specValue, type PnlSpec, type PnlSpecRow } from "./pnlSpec";
import { buildTable, endMonth, figure, issueChecker, periodBefore, type Cell, type LayoutItem, type StatementLine, type TableRow } from "./statements";
import type { LinkItem } from "./lineLinks";
import { applyOneSource, NOTE_ROW, type OneSourcePlan } from "./oneSource";

/** The standard rows with an amount (OPM % and Tax % are worked out from them). */
export const PL_KEYS = ["sales", "exp", "cogs", "emp", "oexp", "op", "opinc", "oi", "int", "dep", "exc", "pbt", "tax", "pat", "oci", "tci"] as const;
export type PlKey = (typeof PL_KEYS)[number];

export const PL_LABELS: Record<PlKey | "opm" | "taxpct", string> = {
  sales: "Sales",
  exp: "Expenses",
  cogs: "Cost of materials",
  emp: "Employee cost",
  oexp: "Other expenses",
  op: "Operating profit",
  opinc: "Other operating income (in EBITDA, not in Sales)",
  opm: "OPM %",
  oi: "Other income",
  int: "Interest",
  dep: "Depreciation",
  exc: "Exceptional / extraordinary / prior-period items",
  pbt: "Profit before tax",
  taxpct: "Tax %",
  tax: "Tax",
  pat: "Net profit",
  oci: "Other comprehensive income",
  tci: "Total comprehensive income",
};

/**
 * Where a standard row's figure comes from: a line by its standard code or by its label (a pattern on the main entity's
 * money lines), a row of the company's P&L layout, or a sum of these (every part needed). `sign` subtracts it.
 */
export type PlSource = ({ std: string } | { label: string } | { spec: string } | { all: PlSource[] }) & {
  sign?: 1 | -1;
  /** In a sum: a part the period has no figure for counts as nothing (a statement's change in inventories) */
  opt?: boolean;
  /** In a sum: read for the arithmetic, not a line of the row (revenue in revenue − gross profit), so it feeds nothing (G1) */
  ref?: boolean;
};

/** A company's mapping (kept in code, by company id): sources tried before the layout's rows and the standard lines. */
export interface PlRecipe {
  /** opinc: income the company's EBITDA counts and its revenue line does not (shown under Operating profit) */
  rows?: Partial<Record<Exclude<PlKey, "sales" | "op" | "exp">, PlSource[]>>;
  /** A cost part the company's figures have no line for in any period counts as nil in Expenses; listed parts too */
  nil?: ("cogs" | "emp" | "oexp")[];
  /**
   * Rows read only from the recipe and the layout, never the standard lines: a group whose standard lines are one
   * entity's (a group row before the second entity's figures stays blank, not one entity's figure)
   */
  exclusive?: boolean;
  /** Layout rows (by id) to show under a standard row's +, beyond those it reads */
  under?: Partial<Record<PlKey, string[]>>;
  /**
   * Months and quarters up to a month (never years) read from one entity's part of a group layout: each layout row that
   * sums the entities is read from its part (the row's id + suffix), with this mapping. The cells say whose figures they
   * are (label). A group whose second entity's figures start later (2026-12-12, decided by the team).
   */
  part?: { until: string; suffix: string; label: string; recipe: PlRecipe };
  /** The columns' basis where the company has none stored (numbers:basis): no growth across it */
  basis?: BasisSetting;
  /**
   * A line (pattern) an older MIS gives employee cost and other expenses in together: where neither has a figure, Expenses
   * is the other parts and it, and the two rows say why they are blank
   */
  together?: string;
  /** Operating profit where the layout's EBITDA has none: these sources, each only where it ties to Sales − Expenses */
  opTies?: PlSource[];
}

/** Per standard row and period: whether a line feeding it has a figure (G1, scripts/pl-gates.mjs). */
export type PlFeeds = Record<string, boolean[]>;

export interface ScreenerPnl {
  rows: TableRow[];
  feeds: PlFeeds;
  /** Per standard row and period: the kind of file its figure came from (STATEMENT, MIS, RESULT, DERIVED, MIXED) */
  srcs: Record<string, (string | null)[]>;
  /** Layout rows read into a standard row (layout row id → the standard row's id), G12 */
  claims: Record<string, string>;
  /** Per period: Sales came from the standard Revenue from operations line, the layout's revenue line having none */
  salesStd?: boolean[];
  /** Per period read from one file alone (G17): that file's name */
  oneSource?: Record<string, string>;
}

/** The rows whose quarters should add up to the year (G9). */
export const FLOW_KEYS = ["sales", "exp", "op", "oi", "int", "dep", "pbt", "tax", "pat"] as const;
const SRC_NAME: Record<string, string> = { STATEMENT: "audited statement", MIS: "MIS", RESULT: "results note", DERIVED: "worked out", MIXED: "several files" };
/** A kind of file in words. */
export const srcWords = (s: string | null | undefined): string => (s ? (SRC_NAME[s] ?? "the files") : "the files");
// An audited statement of the whole group: fills a year the group's own lines don't (G11).
const STATUTORY = /^consolidated \(statutory\)$/i;

// A layout row is read for a standard row when its name says so (the MIS calls interest "Finance cost", PBT "EBT").
const SPEC_NAMES: Partial<Record<PlKey, RegExp>> = {
  cogs: /^(cogs|cost of goods sold|cost of (raw )?materials?( consumed)?|material costs?|cost of sales)$/,
  emp: /^(employee (benefits? )?(cost|costs|expenses?)|personnel costs?|staff costs?)$/,
  oexp: /^other (operating )?expenses?$/,
  oi: /^(other income|non operating income)$/,
  int: /^(finance costs?|interest( costs?| expenses?)?|interest net)$/,
  dep: /^(depreciation( and amorti[sz]ation)?( expenses?)?|d ?and ?a)$/,
  pbt: /^(pbt|ebt|profit before tax(es)?|profit loss before tax)$/,
  tax: /^(tax|taxes|tax expenses?|income tax( expenses?)?|total tax( expenses?)?)$/,
  pat: /^(pat|profit after tax|profit for the (year|period)|net profit after tax)$/,
  oci: /^(oci|other comprehensive income)( net of tax)?$/,
  tci: /^(tci|total comprehensive income)$/,
};
// A statement's other material lines: purchases of traded goods, the change in inventories (however worded), direct
// project costs. Each is added where the period has it.
const PURCHASES = "^(purchases? of (stock in trade|traded goods|trading goods)|purchs?ae? of stock in trade)";
// (Labels are matched tidied by lineKey: lower case, punctuation gone, "(Increase)/ decrease in" → "increase decrease in".)
const INVENTORY = "^((increase|decrease) (or )?)?((increase|decrease) )?in inventor|^changes? in (the )?(inventor|finished goods|stock in trade|work in progress)";
const DIRECT = "^direct project costs?";
export const MATERIAL_EXTRAS: PlSource[] = [{ label: PURCHASES, opt: true }, { label: INVENTORY, opt: true }, { label: DIRECT, opt: true }];
// Exceptional, extraordinary and prior-period items (2026-12-12): below the operating line, above PBT. A statement's
// profit before them, and the items' own lines (labels tidied by lineKey).
const BEFORE_EXC = /^profit( loss)? (before|bef) (tax (and )?)?(exceptional|extraordinary|prior period)/;
const NOT_BEFORE_EXC = /other income|finance|depreciation|interest/;
/** The share of joint ventures' and associates' results, and a statement's profit before it (2026-12-14). */
export const JV_SHARE = /^share (of|in) (the )?(net )?((profit|loss|results?|profit loss|loss profit)s? (of|from|in) )?(the )?(joint ventures?|associates?)/;
export const PRE_JV = /^(profit|loss|profit loss|loss profit) before (the )?share (of|in) /;
export const EXC_ITEM = /^(less |add )?(exceptional|extraordinary|prior period)( items?)?( net)?$|^adjust(ments?)? for prior period items?$/;
const STD_CODE: Partial<Record<PlKey, string>> = { cogs: "COGS", emp: "EMPLOYEE", oexp: "OTHER_EXP", oi: "OTHER_INC", int: "FIN_COST", dep: "DEP", pbt: "PBT", tax: "TAX", pat: "PAT" };
const DEFAULTS: Record<Exclude<PlKey, "sales" | "op" | "exp">, PlSource[]> = {
  opinc: [],
  cogs: [
    { all: [{ std: "COGS" }, ...MATERIAL_EXTRAS] },
    { std: "COGS" },
    { all: MATERIAL_EXTRAS },
    // Revenue less gross profit, where the files give gross profit and not the cost (an MIS)
    { all: [{ std: "REV_OPS", ref: true }, { std: "GROSS_PROFIT", sign: -1 }] },
  ],
  // An MIS that splits costs into direct and indirect (2026-12-12: "Direct employee expenses" + "Indirect employee
  // expenses" is the employee cost, "Direct expenses" + "Indirect expenses" the other expenses).
  emp: [{ std: "EMPLOYEE" }, { all: [{ label: "^direct employee( benefits?)? (cost|costs|expenses?)$" }, { label: "^indirect employee( benefits?)? (cost|costs|expenses?)$" }] }],
  oexp: [
    { std: "OTHER_EXP" },
    { label: "^(sales|selling)? ?(general )?(and )?administrat\\w* (and )?(other )?expenses$" },
    { all: [{ label: "^direct expenses$" }, { label: "^indirect expenses$" }] },
    // A results note whose one "other expenses" line holds the employee cost too (taken only where it ties)
    { all: [{ std: "OTHER_EXP" }, { std: "EMPLOYEE", sign: -1, ref: true }] },
  ],
  oi: [{ std: "OTHER_INC" }],
  // Worked out on its own (buildCore): PBT less the statement's profit before these items, else the items' lines.
  exc: [],
  int: [{ std: "FIN_COST" }],
  dep: [{ all: [{ std: "DEP" }, { label: "^amorti[sz]ation( expenses?)?$", opt: true }] }, { std: "DEP" }],
  pbt: [{ std: "PBT" }],
  tax: [{ std: "TAX" }],
  pat: [{ std: "PAT" }],
  oci: [{ label: "^(oci|other comprehensive income)" }],
  tci: [{ label: "^(tci|total comprehensive income)" }],
};

interface Got {
  value: number;
  /** The lines it was read from */
  inputs: string[];
  /** Worked out here, or a derived figure as stored */
  derived: boolean;
  how: string | null;
  /** The kind of file the figure came from (STATEMENT, MIS, RESULT, DERIVED), "" unknown, "MIXED" for a sum of kinds */
  src?: string;
}

export interface ScreenerInput {
  /** The entity's lines (one entity) */
  lines: readonly StatementLine[];
  /** The company's P&L layout (group view only), else null */
  spec: PnlSpec | null;
  /** The page's one revenue and EBITDA (headlineLines) */
  headline: { revenue?: StatementLine; ebitda?: StatementLine };
  periods: readonly string[];
  issues: ReadonlySet<string>;
  ttm?: boolean;
  recipe?: PlRecipe | null;
  /** "<lineId>|<period>" → the stored derived figure's tooltip */
  derivedTips?: Readonly<Record<string, string>>;
  /** Standard P&L inputs where there is no layout (the plan's segments and layout, the business map) */
  segments?: readonly string[];
  layout?: readonly LayoutItem[];
  links?: readonly LinkItem[];
  /** Every entity's lines (an audited consolidated statement fills a year the group's lines don't, G11) */
  allLines?: readonly StatementLine[];
  /** The columns' basis (the quarters-to-year check names it) */
  basis?: BasisSetting | null;
  /** Inner builds: no quarter worked out from its year (G16), which would build the year again */
  noYearFill?: boolean;
  /** Quarters worked out as the year less the other three (G16), by row key and period: they fill blank cells */
  yearFills?: Readonly<Record<string, Readonly<Record<string, { value: number; how: string }>>>>;
  /** Columns read from one file alone (G17, oneSource.ts): applied to the lines before anything is built */
  oneSource?: OneSourcePlan | null;
  /** Periods whose Operating profit is worked out from PBT where Sales − Expenses doesn't tie (one-source columns, G17) */
  opFromPbt?: readonly string[];
}

/** A proof holds within this (two figures rounded to the paisa crore) */
const TIE = 0.02;
const money = (l: StatementLine) => l.unit === "INR_CR" && l.kind !== "RATIO";

function buildCore(inp: ScreenerInput): ScreenerPnl {
  const { lines, spec, headline, periods, issues } = inp;
  const recipe = inp.recipe ?? null;
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const byRow = new Map(spec ? specRows(spec.rows).map((r) => [r.id, r] as const) : []);
  const stdLine = (code: string) => lines.find((l) => l.std === code && money(l));
  const labelLine = (re: string) => {
    const rx = new RegExp(re, "i");
    return lines.find((l) => money(l) && !l.std && rx.test(lineKey(l.label)));
  };
  // The lines under a layout row (its own, or its parts'), for the inputs a tooltip names and for G1.
  const specLines = (id: string, seen = new Set<string>()): string[] => {
    const r = byRow.get(id);
    if (!r || seen.has(id)) return [];
    seen.add(id);
    return [...(r.line ? [r.line, ...(r.alt ?? [])] : []), ...(r.sum ?? []).flatMap((x) => specLines(x.id, seen)), ...(r.ratio ? [] : [])];
  };
  // The lines that feed a source (G1): an add-on part (opt) alone does not make the row.
  const srcLines = (s: PlSource): string[] => {
    if ("std" in s) return [stdLine(s.std)?.id ?? ""].filter(Boolean);
    if ("label" in s) return [labelLine(s.label)?.id ?? ""].filter(Boolean);
    if ("spec" in s) return specLines(s.spec);
    const main = s.all.filter((x) => !x.opt && !x.ref);
    return (main.length ? main : s.all).flatMap(srcLines);
  };
  /** What a source needs for a period and lacks, by name ("Cost of materials consumed"), or null if nothing named */
  const missing = (s: PlSource, p: string): string[] => {
    if ("all" in s) return s.all.filter((x) => !x.opt).flatMap((x) => missing(x, p));
    if ("spec" in s) return get(s, p) ? [] : [byRow.get(s.spec)?.label ?? s.spec];
    const l = "std" in s ? stdLine(s.std) : labelLine(s.label);
    return l && !get(s, p) ? [l.label] : [];
  };
  const srcName = (s: PlSource): string => {
    if ("std" in s) return stdLine(s.std)?.label ?? s.std;
    if ("label" in s) return labelLine(s.label)?.label ?? "a line of that name";
    if ("spec" in s) return byRow.get(s.spec)?.label ?? s.spec;
    return s.all.map((x, i) => `${i === 0 ? ((x.sign ?? 1) < 0 ? "− " : "") : (x.sign ?? 1) < 0 ? " − " : " + "}${srcName(x)}`).join("");
  };
  const lineGot = (l: StatementLine | undefined, p: string): Got | null => {
    const f = l ? figure(l, p) : null;
    if (!l || !f) return null;
    const tip = inp.derivedTips?.[`${l.id}|${p}`];
    return { value: f.value, inputs: [l.id], derived: !!tip || l.sources?.[p] === "DERIVED", how: tip ?? f.how, src: l.sources?.[p] ?? "" };
  };
  // The kind of file a set of lines' figures for a period came from: one kind, or MIXED.
  const kindOf = (ids: readonly string[], p: string): string => {
    const ks = new Set(ids.flatMap((id) => { const l = byLine.get(id); return l && figure(l, p) ? [l.sources?.[p] ?? ""] : []; }).filter(Boolean));
    return ks.size === 1 ? ([...ks][0] ?? "") : ks.size ? "MIXED" : "";
  };
  // The kind of file a worked-out figure's inputs came from.
  const mix = (...gs: (Got | null | undefined)[]): string => {
    const ks = new Set(gs.flatMap((g) => (g?.src ? [g.src] : [])));
    return ks.size === 1 ? ([...ks][0] ?? "") : ks.size ? "MIXED" : "";
  };
  const get = (s: PlSource, p: string): Got | null => {
    const sign = s.sign ?? 1;
    let g: Got | null;
    if ("std" in s) g = lineGot(stdLine(s.std), p);
    else if ("label" in s) g = lineGot(labelLine(s.label), p);
    else if ("spec" in s) {
      const v = byRow.has(s.spec) ? specValue(s.spec, p, byRow, byLine) : null;
      const r = byRow.get(s.spec);
      const one = r?.line && !r.sum ? lineGot(byLine.get(r.line), p) : null;
      g = v ? (one ?? { value: v.value, inputs: specLines(s.spec), derived: !r?.line, how: v.how, src: kindOf(specLines(s.spec), p) }) : null;
    } else {
      const got = s.all.map((x) => [x, get(x, p)] as const);
      if (got.some(([x, v]) => !v && !x.opt)) return null;
      // An add-on joins only from the kind of file the main parts came from (never an MIS's COGS with a statement's
      // change in inventories).
      const mainSrc = new Set(got.filter(([x, v]) => v && !x.opt).map(([, v]) => (v as Got).src).filter(Boolean));
      const used = got.filter(([x, v]) => v && (!x.opt || !mainSrc.size || mainSrc.has(v.src ?? ""))) as (readonly [PlSource, Got])[];
      if (!used.length) return null;
      const one = used.length === 1 ? used[0] : undefined;
      g = one && (one[0].sign ?? 1) > 0
        ? one[1]
        : { value: used.reduce((a, [, v]) => a + v.value, 0), inputs: used.flatMap(([, v]) => v.inputs), derived: true, how: `Derived: ${srcName({ all: used.map(([x]) => x) })}`, src: new Set(used.map(([, v]) => v.src)).size === 1 ? (used[0]?.[1].src ?? "") : "MIXED" };
    }
    return g && sign < 0 ? { ...g, value: -g.value } : g;
  };

  // The layout rows each standard row reads by name (top-level rows only, outside revenue).
  const revSpecId = headline.revenue?.id.startsWith("spec:") ? headline.revenue.id.slice(5) : null;
  const ebitdaSpecId = headline.ebitda?.id.startsWith("spec:") ? headline.ebitda.id.slice(5) : null;
  const specAuto = (k: PlKey): PlSource[] => {
    const re = SPEC_NAMES[k];
    if (!spec || !re) return [];
    const r = spec.rows.find((x) => !x.ratio && x.id !== revSpecId && x.id !== ebitdaSpecId && re.test(lineKey(x.label)));
    // A row that is just the standard line is read by the standard rule (cost of materials with the change in
    // inventories), not on its own.
    if (r?.line && !r.sum && byLine.get(r.line)?.std === STD_CODE[k]) return [];
    return r ? [{ spec: r.id }] : [];
  };
  // A layout's own cost blocks between revenue and EBITDA (not its subtotals, not the rows read as materials or
  // employee cost) are the other expenses, less an employee or materials line that sits inside them.
  const SUBTOTAL = /(gross (profit|margin)|contribution|\bcm ?\d?\b|ebitda|\bebit\b|operating profit|margin)/;
  const under = (r: PnlSpecRow | undefined): string[] => (r ? [...(r.line ? [r.line, ...(r.alt ?? [])] : []), ...specRows(r.children ?? []).flatMap((x) => (x.line ? [x.line, ...(x.alt ?? [])] : []))] : []);
  const specCost = (): PlSource[] => {
    if (!spec || !revSpecId || !ebitdaSpecId) return [];
    const i0 = spec.rows.findIndex((r) => r.id === revSpecId), i1 = spec.rows.findIndex((r) => r.id === ebitdaSpecId);
    if (i0 < 0 || i1 <= i0 + 1) return [];
    // Not a cost block: income, the totals (total expenses holds interest and depreciation), what is read elsewhere.
    const taken = ["COGS", "GROSS_PROFIT", "EMPLOYEE", "REV_OPS", "OTHER_INC", "TOTAL_INC", "TOTAL_EXP", "EXCEPTIONAL", "FIN_COST", "DEP"];
    const rows = spec.rows.slice(i0 + 1, i1).filter((r) => {
      const key = lineKey(r.label);
      return !r.ratio && !SUBTOTAL.test(key) && !/\bincome\b|^total (income|expenses)$/.test(key) && !SPEC_NAMES.cogs?.test(key) && !SPEC_NAMES.emp?.test(key) && !(r.line && taken.includes(byLine.get(r.line)?.std ?? ""));
    });
    if (!rows.length) return [];
    const inside = (code: string): PlSource[] => {
      const l = stdLine(code);
      return l && rows.some((r) => under(byRow.get(r.id)).includes(l.id)) ? [{ std: code, sign: -1, ref: true }] : [];
    };
    return [{ all: [...rows.map((r) => ({ spec: r.id })), ...inside("EMPLOYEE"), ...inside("COGS")] }];
  };
  const sourcesOf = (k: Exclude<PlKey, "sales" | "op" | "exp">): PlSource[] => [...(recipe?.rows?.[k] ?? []), ...specAuto(k), ...(recipe?.exclusive ? [] : DEFAULTS[k]), ...(k === "oexp" ? specCost() : [])];

  // alts: per period, each source's figure in order (the first is shown unless another ties the proofs, see below)
  type Filled = { cells: (Got | null)[]; feeds: boolean[]; reasons: (string | null)[]; claim: string | null; alts?: Got[][] };
  const fill = (srcs: PlSource[]): Filled => {
    const cells: (Got | null)[] = [];
    const feeds: boolean[] = [];
    const reasons: (string | null)[] = [];
    const alts: Got[][] = [];
    for (const p of periods) {
      const all = srcs.map((s) => get(s, p)).filter((g): g is Got => g !== null);
      // The same figure twice (a sum of one part) is one choice.
      alts.push(all.filter((g, i) => all.findIndex((h) => Math.abs(h.value - g.value) < 1e-9) === i));
      const got = all[0] ?? null;
      cells.push(got);
      const fed = srcs.some((s) => srcLines(s).some((id) => { const l = byLine.get(id); return !!l && figure(l, p) !== null; }));
      feeds.push(fed);
      let why: string | null = null;
      if (!got) {
        const gap = srcs.map((s) => ("spec" in s && byRow.has(s.spec) ? specGap(s.spec, p, byRow, byLine) : null)).find((x) => x);
        const lacks = srcs.map((s) => missing(s, p)).find((m) => m.length);
        why = gap ?? (fed && lacks ? `The files for this period don't give ${lacks.join(", ")}` : fed ? "Not all parts are in the files for this period" : "No line in the files for this period");
      }
      reasons.push(why);
    }
    // The layout row whose detail opens under the standard row: the first source that is a single layout row.
    const claim = srcs.map((s) => ("spec" in s ? s.spec : null)).find((x) => x !== null && byRow.has(x)) ?? null;
    return { cells, feeds, reasons, claim, alts };
  };
  const headlineFill = (l: StatementLine | undefined, specId: string | null): Filled => {
    const cells = periods.map((p) => lineGot(l, p));
    const lineIds = specId ? specLines(specId) : l ? [l.id] : [];
    const feeds = periods.map((p) => lineIds.some((id) => { const x = byLine.get(id); return !!x && figure(x, p) !== null; }) || (specId ? specRows(byRow.get(specId)?.children ?? []).some((r) => r.line && byLine.get(r.line) && figure(byLine.get(r.line) as StatementLine, p) !== null) : false));
    const reasons = periods.map((p, i) => (cells[i] ? null : ((specId ? specGap(specId, p, byRow, byLine) : null) ?? "No line in the files for this period")));
    return { cells, feeds, reasons, claim: specId };
  };

  const F: Partial<Record<PlKey, Filled>> = {};
  const sales = headlineFill(headline.revenue, revSpecId);
  // Where the headline revenue line (a layout line) has no figure for a period, the standard Revenue from operations
  // line fills it: a company's months can carry only the standard line (found by the connector check, round 2).
  const revStd = stdLine("REV_OPS");
  const salesStd = periods.map(() => false);
  if (revStd && revStd.id !== headline.revenue?.id) {
    periods.forEach((p, i) => {
      const g = sales.cells[i] ? null : lineGot(revStd, p);
      if (!g) return;
      sales.cells[i] = { ...g, how: `${revStd.label} (the headline revenue line has no figure for this period)${g.how ? `. ${g.how}` : ""}` };
      sales.feeds[i] = true;
      sales.reasons[i] = null;
      salesStd[i] = true;
    });
  }
  F.sales = sales;
  for (const k of ["cogs", "emp", "oexp", "opinc", "oi", "int", "dep", "pbt", "tax", "pat", "oci", "tci"] as const) F[k] = fill(sourcesOf(k));
  // A quarter worked out from its year (G16) fills a blank cell; the checks below then treat it as any other figure.
  const put = (k: PlKey, f: Filled | undefined) => {
    const got = inp.yearFills?.[k];
    if (!f || !got) return;
    periods.forEach((p, i) => {
      const y = got[p];
      if (f.cells[i] || !y) return;
      f.cells[i] = { value: y.value, inputs: [], derived: true, how: y.how, src: "DERIVED" };
      f.reasons[i] = null;
    });
  };
  for (const k of ["sales", "oi", "int", "dep", "pbt", "tax", "pat"] as const) put(k, F[k]);
  // A period's files can name a row two ways (a statement's employee benefit expense, an MIS's direct and indirect
  // employee cost), and a line's shown figure can come from either. For each period the rows take the first choice of
  // lines that ties to the figures the row is checked against (the one EBITDA, PBT, net profit); where no choice ties,
  // the first, and an "Unreconciled" row shows the gap (the company's figures are never changed).
  const choose = (keys: readonly PlKey[], i: number, residual: (v: Partial<Record<PlKey, number>>) => number | null) => {
    const opts = keys.map((k) => F[k]?.alts?.[i] ?? []);
    if (opts.some((o) => !o.length)) return;
    let n = 0;
    const pick: number[] = keys.map(() => 0);
    for (;;) {
      const v: Partial<Record<PlKey, number>> = {};
      keys.forEach((k, j) => (v[k] = (opts[j]?.[pick[j] ?? 0] as Got).value));
      const r = residual(v);
      if (r === null) return;
      if (Math.abs(r) <= TIE) {
        keys.forEach((k, j) => {
          const f = F[k] as Filled;
          f.cells[i] = opts[j]?.[pick[j] ?? 0] ?? null;
        });
        return;
      }
      // the next choice, the first rows' alternatives varying last (so the first choices are kept where they can be)
      let j = keys.length - 1;
      while (j >= 0 && (pick[j] ?? 0) + 1 >= (opts[j]?.length ?? 0)) pick[j--] = 0;
      if (j < 0 || ++n > 400) return;
      pick[j] = (pick[j] ?? 0) + 1;
    }
  };
  const at = (k: PlKey, i: number) => F[k]?.cells[i]?.value ?? null;
  // Operating profit is the page's one EBITDA; where it has none, PBT + interest + depreciation − other income.
  const opH = headlineFill(headline.ebitda, ebitdaSpecId);
  // Exceptional, extraordinary and prior-period items, + where they add to PBT: PBT less the same file's profit before
  // them; else the items' own lines (a "Less:" line or a standard exceptional line is a charge, an adjustment adds),
  // the other sign only where that one ties to the operating profit and this one doesn't.
  {
    const before = lines.filter((l) => money(l) && !l.std && BEFORE_EXC.test(lineKey(l.label)) && !NOT_BEFORE_EXC.test(lineKey(l.label)));
    const items = lines.filter((l) => money(l) && (l.std === "EXCEPTIONAL" || (!l.std && EXC_ITEM.test(lineKey(l.label)))));
    const costParts = (["cogs", "emp", "oexp"] as const).filter((k) => F[k]?.cells.some((c) => c));
    F.exc = {
      cells: periods.map((p, i) => {
        const pbt = F.pbt?.cells[i];
        const pbtFile = pbt?.inputs.length === 1 ? byLine.get(pbt.inputs[0] ?? "")?.files?.[p] : undefined;
        for (const l of pbt ? before : []) {
          const g = lineGot(l, p);
          if (!g || !pbt || (pbtFile && l.files?.[p] && l.files[p] !== pbtFile)) continue;
          return { value: pbt.value - g.value, inputs: [...pbt.inputs, l.id], derived: true, how: `Derived: Profit before tax − ${l.label}`, src: mix(pbt, g) };
        }
        const got = items.flatMap((l) => { const g = lineGot(l, p); return g ? [{ l, g, sign: /^(add|adjust)/.test(lineKey(l.label)) ? 1 : -1 }] : []; });
        if (!got.length) return null;
        const value = got.reduce((a, x) => a + x.sign * x.g.value, 0);
        const op = opH.cells[i]?.value ?? (F.sales?.cells[i] && costParts.length && costParts.every((k) => F[k]?.cells[i]) ? (F.sales.cells[i]?.value ?? 0) - costParts.reduce((a, k) => a + (F[k]?.cells[i]?.value ?? 0), 0) : null);
        const [oi, int, dep, pb] = (["oi", "int", "dep", "pbt"] as const).map((k) => at(k, i));
        const off = (v: number) => (op === null || int === null || dep === null || pb === null ? null : Math.abs(op + (oi ?? 0) - int - dep + v - pb));
        const names = got.map((x) => x.l.label).join(" + ");
        // Already inside the operating profit (an MIS's EBITDA after them): it ties without them, so nothing more here.
        if (value !== 0 && (off(value) ?? 0) > TIE && (off(-value) ?? 0) > TIE && (off(0) ?? Infinity) <= TIE)
          return { value: 0, inputs: got.flatMap((x) => x.g.inputs), derived: true, how: `${names} (${value.toFixed(2)}) is already inside Operating profit: the figures tie without it, so it isn't counted again here`, src: mix(...got.map((x) => x.g)) };
        const flip = value !== 0 && (off(value) ?? 0) > TIE && (off(-value) ?? Infinity) <= TIE;
        const v = flip ? -value : value;
        return { value: v, inputs: got.flatMap((x) => x.g.inputs), derived: got.length > 1 || v !== got[0]?.g.value, how: `${names}${v === got[0]?.g.value && got.length === 1 ? "" : ` (${v < 0 ? "a charge" : "added"} to profit before tax)`}`, src: mix(...got.map((x) => x.g)) };
      }),
      feeds: periods.map((p) => [...before, ...items].some((l) => figure(l, p) !== null)),
      reasons: periods.map(() => "No exceptional, extraordinary or prior-period item in the files for this period"),
      claim: null,
    };
    F.exc.reasons = F.exc.reasons.map((r, i) => (F.exc?.cells[i] ? null : r));
  }
  const exc = (i: number) => at("exc", i) ?? 0;
  // The share of joint ventures and associates (2026-12-14): a row of its own between the exceptional items and PBT,
  // and in the bridge to PBT; the statement's profit before it shows above it.
  const jvLines = lines.filter((l) => money(l) && !l.std && JV_SHARE.test(lineKey(l.label)));
  const preJvLines = lines.filter((l) => money(l) && !l.std && PRE_JV.test(lineKey(l.label)));
  const sumOf = (ls: readonly StatementLine[], p: string): Got | null => {
    const gs = ls.flatMap((l) => { const g = lineGot(l, p); return g ? [g] : []; });
    return gs.length ? { value: gs.reduce((a, g) => a + g.value, 0), inputs: gs.flatMap((g) => g.inputs), derived: gs.length > 1, how: ls.filter((l) => figure(l, p)).map((l) => l.label).join(" + "), src: mix(...gs) } : null;
  };
  const jvF: Filled = { cells: periods.map((p) => sumOf(jvLines, p)), feeds: periods.map((p) => jvLines.some((l) => figure(l, p) !== null)), reasons: periods.map(() => null), claim: null };
  jvF.reasons = jvF.cells.map((c) => (c ? null : "No share of a joint venture or associate for this period"));
  const preJvF: Filled = { cells: periods.map((p) => sumOf(preJvLines, p)), feeds: periods.map((p) => preJvLines.some((l) => figure(l, p) !== null)), reasons: periods.map(() => null), claim: null };
  preJvF.reasons = preJvF.cells.map((c) => (c ? null : "No profit before the share of joint ventures in the files for this period"));
  const hasJv = jvF.cells.some((c) => c && Math.abs(c.value) > TIE);
  const jv = (i: number) => (hasJv ? (jvF.cells[i]?.value ?? 0) : 0);
  periods.forEach((_, i) => {
    const op = opH.cells[i]?.value ?? null;
    const pbt = at("pbt", i);
    if (op !== null && pbt !== null) choose(["oi", "int", "dep"], i, (v) => op + (v.oi ?? 0) - (v.int ?? 0) - (v.dep ?? 0) + exc(i) + jv(i) - pbt);
  });
  // Expenses = the three cost rows; a part the files never give (any period) is nil, so a services company has no COGS.
  const nil = new Set<string>(recipe?.nil ?? []);
  for (const k of ["cogs", "emp", "oexp"] as const) if (!F[k]?.cells.some((c) => c) && !F[k]?.feeds.some(Boolean)) nil.add(k);
  const parts = (["cogs", "emp", "oexp"] as const).filter((k) => !nil.has(k));
  F.op = {
    ...opH,
    cells: opH.cells.map((c, i) => {
      if (c) return c;
      const [pbt, int, dep, oi] = (["pbt", "int", "dep", "oi"] as const).map((k) => F[k]?.cells[i] ?? null);
      const x = F.exc?.cells[i] ?? null;
      const route = pbt && int && dep && oi ? { value: pbt.value + int.value + dep.value - oi.value - (x?.value ?? 0), inputs: [...pbt.inputs, ...int.inputs, ...dep.inputs, ...oi.inputs, ...(x?.inputs ?? [])], derived: true, how: `Derived: Profit before tax + Interest + Depreciation − Other income${x && x.value !== 0 ? ` − ${PL_LABELS.exc}` : ""}`, src: x ? mix(pbt, int, dep, oi, x) : mix(pbt, int, dep, oi) } : null;
      // Sales − Expenses where Sales and every cost part are there (below); PBT's route only where they are not. A
      // column read from one file (G17) takes PBT's route where Sales − Expenses doesn't tie to it: the file's cost
      // lines then leave a cost out, and the gap shows in the Unreconciled row.
      const sales = F.sales?.cells[i];
      if (sales && parts.length && parts.every((k) => F[k]?.cells[i])) {
        const se = sales.value - parts.reduce((a, k) => a + (F[k]?.cells[i]?.value ?? 0), 0) + (F.opinc?.cells[i]?.value ?? 0);
        if (route && inp.opFromPbt?.includes(periods[i] ?? "") && Math.abs(se - route.value) > TIE) return { ...route, how: `${route.how} (Sales − Expenses gives ${se.toFixed(2)}: the file's cost lines don't add up to its profit, see Unreconciled)` };
        return null;
      }
      return route;
    }),
  };
  F.op.reasons = F.op.cells.map((c, i) => (c ? null : opH.reasons[i] ?? null));
  put("op", F.op);
  periods.forEach((_, i) => {
    const sales = at("sales", i), op = at("op", i);
    const opinc = at("opinc", i) ?? 0;
    if (sales !== null && op !== null && parts.length) choose(parts, i, (v) => sales - parts.reduce((a, k) => a + (v[k] ?? 0), 0) + opinc - op);
    const pbt = at("pbt", i), pat = at("pat", i);
    if (pbt !== null && pat !== null) choose(["tax"], i, (v) => pbt - (v.tax ?? 0) - pat);
  });
  // Where a part is missing: a statement's total expenses less interest and depreciation (its own parts).
  const totalExp = recipe?.exclusive ? undefined : stdLine("TOTAL_EXP");
  // An older MIS's one line for employee cost and other expenses together.
  const both = recipe?.together ? labelLine(recipe.together) : undefined;
  const bothAt = (i: number): Got | null => {
    if (!both || F.emp?.cells[i] || F.oexp?.cells[i] || !parts.includes("emp") || !parts.includes("oexp")) return null;
    return lineGot(both, periods[i] ?? "");
  };
  F.exp = {
    cells: periods.map((p, i) => {
      const xs = parts.map((k) => F[k]?.cells[i] ?? null);
      const b = bothAt(i);
      if (b) {
        const rest = parts.filter((k) => k !== "emp" && k !== "oexp").map((k) => F[k]?.cells[i] ?? null);
        if (rest.every((x) => x)) {
          const gs = [...(rest as Got[]), b];
          return { value: gs.reduce((a, x) => a + x.value, 0), inputs: gs.flatMap((x) => x.inputs), derived: true, how: `Derived: ${[...parts.filter((k) => k !== "emp" && k !== "oexp").map((k) => PL_LABELS[k]), b && both ? both.label : ""].join(" + ")}`, src: mix(...gs) };
        }
      }
      if (parts.length && xs.some((x) => !x)) {
        const t = lineGot(totalExp, p), int = F.int?.cells[i] ?? null, dep = F.dep?.cells[i] ?? null;
        // Only where the total holds interest and depreciation: what it leaves for the missing parts is not negative
        // (a results note's "total expenses" can be its cost lines alone).
        const known = xs.reduce((a, x) => a + (x?.value ?? 0), 0);
        // A results note's total of its operating costs alone, where it ties to Sales − Operating profit.
        const sales = at("sales", i), op = at("op", i);
        if (t && sales !== null && op !== null && Math.abs(sales - t.value - op) <= TIE) return { ...t, how: `${totalExp?.label ?? "Total expenses"} (the results note's operating costs; it ties to Sales − Operating profit)` };
        if (t && int && dep && t.value - int.value - dep.value - known < -TIE) return null;
        return t && int && dep ? { value: t.value - int.value - dep.value, inputs: [...t.inputs, ...int.inputs, ...dep.inputs], derived: true, how: `Derived: ${totalExp?.label ?? "Total expenses"} − Interest − Depreciation`, src: mix(t, int, dep) } : null;
      }
      if (!parts.length) return null;
      return { value: xs.reduce((a, x) => a + (x as Got).value, 0), inputs: xs.flatMap((x) => (x as Got).inputs), derived: true, how: `Derived: ${parts.map((k) => PL_LABELS[k]).join(" + ")}`, src: mix(...xs) };
    }),
    feeds: periods.map((_, i) => parts.some((k) => F[k]?.feeds[i])),
    reasons: periods.map((_, i) => {
      // No cost line at all: the files give the profit lines without the costs behind them.
      if (!parts.length) return "The files don't break out costs (cost of materials, employee cost, other expenses)";
      const miss = parts.filter((k) => !F[k]?.cells[i]);
      return miss.length ? `Needs ${miss.map((k) => PL_LABELS[k].toLowerCase()).join(", ")} for this period` : null;
    }),
    claim: null,
  };
  F.exp.reasons = F.exp.reasons.map((r, i) => (F.exp?.cells[i] ? null : r));
  put("exp", F.exp);
  // Employee cost and other expenses given together: each says so, and neither is a part the files lack (G1).
  periods.forEach((_, i) => {
    if (!bothAt(i) || !both) return;
    for (const k of ["emp", "oexp"] as const) {
      const f = F[k];
      if (!f) continue;
      f.reasons[i] = `The files for this period give employee cost and other expenses together: "${both.label}" (in Expenses)`;
      f.feeds[i] = false;
    }
  });
  // Operating profit where the files give none (no EBITDA, no PBT to work back from) and Expenses is its three parts:
  // Sales − Expenses (+ other operating income), G10.
  {
    const opF = F.op as Filled;
    opF.cells = opF.cells.map((c, i) => {
      if (c) return c;
      const sales = F.sales?.cells[i], exp = F.exp?.cells[i], opinc = F.opinc?.cells[i];
      if (!sales || !exp || !parts.length || parts.some((k) => !F[k]?.cells[i])) return null;
      return { value: sales.value - exp.value + (opinc?.value ?? 0), inputs: [...sales.inputs, ...exp.inputs, ...(opinc?.inputs ?? [])], derived: true, how: `Derived: Sales − Expenses${opinc ? " + Other operating income" : ""}`, src: mix(sales, exp, opinc) };
    });
    // A company's own EBITDA line where the layout's has none, taken only where it ties to Sales − Expenses.
    opF.cells = opF.cells.map((c, i) => {
      if (c) return c;
      const sales = F.sales?.cells[i], exp = F.exp?.cells[i];
      if (!sales || !exp) return null;
      for (const s of recipe?.opTies ?? []) {
        const g = get(s, periods[i] ?? "");
        if (g && Math.abs(sales.value - exp.value + (F.opinc?.cells[i]?.value ?? 0) - g.value) <= TIE) return { ...g, how: `${srcName(s)} (the layout's EBITDA has no figure; this ties to Sales − Expenses)` };
      }
      return null;
    });
    opF.reasons = opF.reasons.map((r, i) => (opF.cells[i] ? null : r));
  }
  // Tax = PBT − PAT, and TCI = PAT + OCI, where the files give none.
  const derive = (k: "tax" | "tci", a: PlKey, b: PlKey, sign: 1 | -1, how: string) => {
    const f = F[k] as Filled;
    f.cells = f.cells.map((c, i) => {
      if (c) return c;
      const x = F[a]?.cells[i], y = F[b]?.cells[i];
      return x && y ? { value: x.value + sign * y.value, inputs: [...x.inputs, ...y.inputs], derived: true, how: `Derived: ${how}`, src: mix(x, y) } : null;
    });
    f.reasons = f.reasons.map((r, i) => (f.cells[i] ? null : r));
  };
  derive("tax", "pbt", "pat", -1, "Profit before tax − Net profit");
  derive("tci", "pat", "oci", 1, "Net profit + Other comprehensive income");

  // The rows.
  const out: TableRow[] = [];
  const feeds: PlFeeds = {};
  const srcs: Record<string, (string | null)[]> = {};
  // An issue on a month shows on the quarter and year it falls in too, as in the files' own tables.
  const hasIssue = issueChecker(issues);
  const issueAt = (g: Got | null, p: string) => !!g && g.inputs.some((id) => hasIssue(id, p));
  const cellOf = (g: Got | null, why: string | null, p: string): Cell => {
    if (!g) return { value: null, how: why, issue: false };
    return { value: g.value, how: g.how, issue: issueAt(g, p), ...(g.derived ? { derived: true } : {}) };
  };
  const ttmOf = (cells: (Got | null)[]): number | null => {
    if (!inp.ttm || periods.length < 4) return null;
    const last4 = periods.slice(-4);
    if (!last4.every((p) => /^FY\d{2}-Q[1-4]$/.test(p))) return null;
    const xs = cells.slice(-4);
    return xs.every((x) => x) ? xs.reduce((a, x) => a + (x as Got).value, 0) : null;
  };
  const push = (id: string, label: string, f: Filled | null, o: { depth: number; parent: string | null; key?: boolean; line?: string; note?: string }) => {
    const row: TableRow = {
      id,
      label,
      unit: "INR_CR",
      unitLabel: null,
      kind: "FLOW",
      depth: o.depth,
      key: !!o.key,
      children: [],
      parent: o.parent,
      group: "",
      cells: f ? f.cells.map((g, i) => cellOf(g, f.reasons[i] ?? null, periods[i] ?? "")) : periods.map(() => ({ value: null, how: null, issue: false })),
      ttm: f ? ttmOf(f.cells) : null,
      ...(o.line ? { line: o.line } : {}),
      ...(o.note ? { note: o.note } : {}),
    };
    out.push(row);
    if (f) feeds[id] = f.feeds;
    if (f) srcs[id] = f.cells.map((g) => g?.src ?? null);
    if (o.parent) out.find((r) => r.id === o.parent)?.children.push(id);
    return row;
  };
  // Where the company's own figures don't tie (Sales − Expenses against its EBITDA, say), the gap shows in a row of its
  // own under the row it is checked against: flagged, never corrected.
  // Where the figures checked come from different kinds of file (a quarter's EBITDA from the MIS, its PBT from the
  // audited statement), the gap says so: that is where it comes from.
  const cause = (i: number, keys: readonly PlKey[]): string => {
    const by = new Map<string, string[]>();
    for (const k of keys) {
      const src = F[k]?.cells[i]?.src;
      if (src) by.set(src, [...(by.get(src) ?? []), PL_LABELS[k]]);
    }
    return by.size > 1 ? ` (the figures come from different files: ${[...by].map(([src, ks]) => `${ks.join(", ")} from the ${srcWords(src)}`).join("; ")})` : "";
  };
  const gapRow = (parent: string, label: string, gap: (i: number) => number | null, how: string, keys: readonly PlKey[] = []) => {
    const cells = periods.map((_, i) => {
      const g = gap(i);
      return g !== null && Math.abs(g) > TIE ? { value: g, how: how + cause(i, keys), issue: false } : { value: null, how: null, issue: false };
    });
    if (!cells.some((c) => c.value !== null)) return;
    const id = `${parent}:unrec`;
    out.push({ id, label, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 1, key: false, children: [], parent, group: "", cells, ttm: null, note: how });
    out.find((r) => r.id === parent)?.children.push(id);
  };
  const v3 = (i: number, ...ks: PlKey[]) => {
    const xs = ks.map((k) => at(k, i));
    return xs.some((x) => x === null) ? null : (xs as number[]);
  };
  const pctRow = (id: string, label: string, num: PlKey, den: PlKey, parent: string | null, rule: (n: number, d: number) => number | "nm" | null) => {
    const n = F[num]?.cells ?? [], d = F[den]?.cells ?? [];
    out.push({
      id, label, unit: "PCT", unitLabel: null, kind: "MARGIN", depth: 0, key: false, children: [], parent, group: "", owner: null,
      cells: periods.map((_, i) => {
        const a = n[i], b = d[i];
        if (!a || !b) return { value: null, how: null, issue: false };
        const r = rule(a.value, b.value);
        return r === "nm" ? { value: null, how: `${PL_LABELS[num]} ÷ ${PL_LABELS[den]}`, issue: false, nm: true } : { value: r, how: r === null ? null : `${PL_LABELS[num]} ÷ ${PL_LABELS[den]}`, issue: false };
      }),
      ttm: null,
    });
  };

  // The layout's rows (or the standard table's), each top-level block placed under the standard row it belongs to.
  const detail: TableRow[] = spec
    ? specTableRows(spec, lines, periods, issues, inp.ttm ?? false)
    : buildTable([...lines], "pnl", [...periods], issues, inp.ttm ?? false, { keep: new Set() }, inp.segments ?? [], inp.layout ?? [], inp.links ?? []);
  const blocks: TableRow[][] = [];
  for (const r of detail) {
    if (r.depth === 0) blocks.push([r]);
    else blocks[blocks.length - 1]?.push(r);
  }
  const topId = (b: TableRow[]) => (b[0] as TableRow).id;
  const stdOfBlock = (b: TableRow[]) => {
    const r = b[0] as TableRow;
    return r.line ? byLine.get(r.line)?.std ?? null : byLine.get(r.id)?.std ?? null;
  };
  const isRevenue = (b: TableRow[]) => (revSpecId ? topId(b) === revSpecId : stdOfBlock(b) === "REV_OPS");
  const isEbitda = (b: TableRow[]) => (ebitdaSpecId ? topId(b) === ebitdaSpecId : stdOfBlock(b) === "EBITDA" || topId(b).startsWith("worked-ebitda"));
  const isPbt = (b: TableRow[]) => (F.pbt?.claim ? topId(b) === F.pbt.claim : stdOfBlock(b) === "PBT");
  const claimedBy = new Map<string, PlKey>();
  for (const k of PL_KEYS) {
    const c = F[k]?.claim;
    if (c && spec?.rows.some((r) => r.id === c)) claimedBy.set(c, k);
  }
  // Without a layout, a standard line's row is the standard row itself: its detail opens under it.
  const STD_KEY: Record<string, PlKey> = { COGS: "cogs", EMPLOYEE: "emp", OTHER_EXP: "oexp", OTHER_INC: "oi", FIN_COST: "int", DEP: "dep", PBT: "pbt", TAX: "tax", PAT: "pat" };
  const placeUnder = new Map<PlKey, TableRow[][]>();
  const add = (k: PlKey, b: TableRow[]) => placeUnder.set(k, [...(placeUnder.get(k) ?? []), b]);
  let zone: "before" | "mid" | "after" = "before";
  let lastKey: PlKey | null = null;
  // Without a layout: the standard table's lines go by their code. A standard line is its standard row (its parts open
  // under it); Total income, Total expenses, Exceptional items, Gross profit and the files' own margins sit under the
  // row they belong to, a worked-out margin too (nothing is dropped, G12); the files' other lines stay
  // where the standard table put them, or under "More lines from the files" at the end.
  const more: TableRow[] = [];
  if (!spec) {
    const KEY_OF: Record<string, PlKey> = { REV_OPS: "sales", EBITDA: "op", ...STD_KEY };
    const EXTRA: Record<string, PlKey> = { TOTAL_INC: "oi", EXCEPTIONAL: "exc", TOTAL_EXP: "exp", GROSS_PROFIT: "cogs", GROSS_PCT: "cogs", EBITDA_PCT: "op", PAT_PCT: "pat" };
    const self = new Map<string, PlKey>();
    const blockOf = new Map<string, TableRow[]>();
    const skip = new Set<string>();
    const stdOf = (r: TableRow) => (r.line ? byLine.get(r.line)?.std : byLine.get(r.id)?.std) ?? null;
    const start = (k: PlKey, r: TableRow) => {
      const b = [{ ...r, parent: null }];
      add(k, b);
      blockOf.set(r.id, b);
    };
    for (const r of detail) {
      const std = stdOf(r);
      if (r.parent && skip.has(r.parent)) {
        skip.add(r.id);
        continue;
      }
      if (r.id === "pnl:more" || (r.parent && more.some((x) => x.id === r.parent) && !std)) {
        more.push(r);
        continue;
      }
      const k = std ? KEY_OF[std] : undefined;
      if (k) {
        // A row that adds the line to others (cost of materials with the change in inventories) shows the line too.
        const line = r.line ? byLine.get(r.line) : undefined;
        const sums = line && F[k]?.cells.some((c, i) => c && (c.inputs.length > 1 || !c.inputs.includes(line.id)) && figure(line, periods[i] ?? "") !== null);
        if (sums) start(k, r);
        else self.set(r.id, k);
        if (k === "op") zone = "mid";
        if (k === "pbt") zone = "after";
        continue;
      }
      if (std && EXTRA[std]) {
        start(EXTRA[std] as PlKey, r);
        continue;
      }
      // The items' own lines and a statement's profit before them open under their row.
      if (!std && zone !== "after" && (EXC_ITEM.test(lineKey(r.label)) || (BEFORE_EXC.test(lineKey(r.label)) && !NOT_BEFORE_EXC.test(lineKey(r.label))))) {
        start("exc", r);
        continue;
      }
      const inBlock = r.parent ? blockOf.get(r.parent) : undefined;
      if (inBlock) {
        inBlock.push(r);
        blockOf.set(r.id, inBlock);
        continue;
      }
      const under = r.parent ? self.get(r.parent) : undefined;
      start(under ?? (zone === "before" ? "exp" : zone === "mid" ? "oi" : "pat"), r);
    }
  }
  for (const b of spec ? blocks : []) {
    const head = b[0] as TableRow;
    if (isRevenue(b)) {
      add("sales", b.slice(1).map((r) => (r.parent === head.id ? { ...r, parent: null } : r)));
      lastKey = "sales";
      continue;
    }
    if (isEbitda(b)) {
      zone = "mid";
      if (b.length > 1) add("op", b.slice(1).map((r) => (r.parent === head.id ? { ...r, parent: null } : r)));
      lastKey = "op";
      continue;
    }
    const claimed = claimedBy.get(head.id) ?? (!spec ? STD_KEY[stdOfBlock(b) ?? ""] : undefined);
    if (claimed) {
      if (b.length > 1) add(claimed, b.slice(1).map((r) => (r.parent === head.id ? { ...r, parent: null } : r)));
      lastKey = claimed;
      if (isPbt(b)) zone = "after";
      continue;
    }
    if (isPbt(b)) zone = "after";
    // A margin row follows the row it is a margin of; other rows go by where they sit in the layout.
    if (head.unit === "PCT" || head.kind === "MARGIN") {
      add(lastKey ?? "sales", b);
      continue;
    }
    if (spec && ["REV_OPS", "EBITDA"].includes(stdOfBlock(b) ?? "")) continue;
    if (!spec && stdOfBlock(b)) continue; // a standard line with no standard row (Total income, Total expenses) is shown by its parts
    add(zone === "before" ? "exp" : zone === "mid" ? "oi" : "pat", b);
  }
  for (const [k, ids] of Object.entries(recipe?.under ?? {})) for (const id of ids ?? []) {
    const b = blocks.find((x) => topId(x) === id);
    if (b) add(k as PlKey, b);
  }
  const nest = (k: PlKey, parentId: string, depth: number) => {
    for (const b of placeUnder.get(k) ?? []) {
      const base = Math.min(...b.map((r) => r.depth));
      for (const r of b) {
        const id = `d:${k}:${r.id}`;
        const parent = r.parent && b.some((x) => x.id === r.parent) ? `d:${k}:${r.parent}` : parentId;
        out.push({ ...r, id, parent, depth: depth + (r.depth - base), children: r.children.map((c) => `d:${k}:${c}`) });
        if (parent === parentId) out.find((x) => x.id === parentId)?.children.push(id);
      }
    }
  };

  push("sc:sales", PL_LABELS.sales, F.sales ?? null, { depth: 0, parent: null, key: true, ...(headline.revenue ? { line: headline.revenue.id } : {}) });
  nest("sales", "sc:sales", 1);
  // The rows under Sales that are its parts (a "Less:" row is taken away) should add up to it; where the company's
  // figures don't, the gap shows (G3).
  {
    const kids = out.filter((r) => r.parent === "sc:sales" && r.unit === "INR_CR" && r.kind !== "MARGIN" && r.kind !== "RATIO");
    if (kids.length && !kids.some((r) => /^unreconciled/i.test(r.label)))
      gapRow("sc:sales", "Unreconciled (rows under Sales vs Sales)", (i) => {
        const xs = kids.flatMap((r) => { const v = r.cells[i]?.value ?? null; return v === null ? [] : [(/^less\b/i.test(r.label) ? -1 : 1) * v]; });
        const sales = at("sales", i);
        return sales === null || !xs.length ? null : sales - xs.reduce((a, x) => a + x, 0);
      }, "The company's figures don't tie: Sales − the rows under it", ["sales"]);
  }
  push("sc:exp", PL_LABELS.exp, F.exp ?? null, { depth: 0, parent: null });
  for (const k of ["cogs", "emp", "oexp"] as const) {
    if (nil.has(k)) continue;
    push(`sc:${k}`, PL_LABELS[k], F[k] ?? null, { depth: 1, parent: "sc:exp" });
    nest(k, `sc:${k}`, 2);
  }
  nest("exp", "sc:exp", 1);
  push("sc:op", PL_LABELS.op, F.op ?? null, { depth: 0, parent: null, key: true, ...(headline.ebitda?.id ? { note: "The one EBITDA (as the tiles and the chart)" } : {}) });
  if (F.opinc?.cells.some((c) => c)) push("sc:opinc", PL_LABELS.opinc, F.opinc, { depth: 1, parent: "sc:op" });
  gapRow("sc:op", "Unreconciled (Sales − Expenses vs Operating profit)", (i) => { const x = v3(i, "sales", "exp", "op"); if (!x) return null; const [a = 0, b = 0, c = 0] = x; return a - b + (at("opinc", i) ?? 0) - c; }, "The company's figures don't tie: Sales − Expenses − Operating profit", ["sales", "exp", "op"]);
  nest("op", "sc:op", 1);
  pctRow("sc:opm", PL_LABELS.opm, "op", "sales", null, (n, d) => marginPct(n, d));
  push("sc:oi", PL_LABELS.oi, F.oi ?? null, { depth: 0, parent: null });
  nest("oi", "sc:oi", 1);
  // Exceptional items: a row of their own only where a period has some; else their lines (all nil) open under Other income.
  const hasExc = !!F.exc?.cells.some((c) => c && Math.abs(c.value) > TIE);
  if (!hasExc) nest("exc", "sc:oi", 1);
  push("sc:int", PL_LABELS.int, F.int ?? null, { depth: 0, parent: null });
  nest("int", "sc:int", 1);
  push("sc:dep", PL_LABELS.dep, F.dep ?? null, { depth: 0, parent: null });
  nest("dep", "sc:dep", 1);
  if (hasExc) {
    push("sc:exc", PL_LABELS.exc, F.exc ?? null, { depth: 0, parent: null, note: "Below the operating line: + adds to profit before tax, − is a charge" });
    nest("exc", "sc:exc", 1);
  }
  if (hasJv) {
    if (preJvF.cells.some((c) => c)) push("sc:prejv", "Profit before share of joint ventures", preJvF, { depth: 0, parent: null, note: "The statement's own subtotal, before its share of joint ventures and associates" });
    push("sc:jv", "Share of joint ventures and associates", jvF, { depth: 0, parent: null, note: "Below the operating line, in the bridge to profit before tax" });
  }
  push("sc:pbt", PL_LABELS.pbt, F.pbt ?? null, { depth: 0, parent: null, key: true });
  gapRow("sc:pbt", "Unreconciled (Operating profit to PBT)", (i) => { const x = v3(i, "op", "oi", "int", "dep", "pbt"); if (!x) return null; const [a = 0, b = 0, c = 0, d = 0, e = 0] = x; return a + b - c - d + exc(i) + jv(i) - e; }, `The company's figures don't tie: Operating profit + Other income − Interest − Depreciation${hasExc ? ` + ${PL_LABELS.exc}` : ""}${hasJv ? " + Share of joint ventures" : ""} − Profit before tax`, ["op", "oi", "int", "dep", "exc", "pbt"]);
  nest("pbt", "sc:pbt", 1);
  pctRow("sc:taxpct", PL_LABELS.taxpct, "tax", "pbt", null, (n, d) => (d <= 0 ? "nm" : (n / d) * 100));
  push("sc:tax", PL_LABELS.tax, F.tax ?? null, { depth: 1, parent: "sc:taxpct" });
  out.find((r) => r.id === "sc:taxpct")?.children.push("sc:tax");
  nest("tax", "sc:tax", 2);
  push("sc:pat", PL_LABELS.pat, F.pat ?? null, { depth: 0, parent: null, key: true });
  gapRow("sc:pat", "Unreconciled (PBT − Tax vs Net profit)", (i) => { const x = v3(i, "pbt", "tax", "pat"); if (!x) return null; const [a = 0, b = 0, c = 0] = x; return a - b - c; }, "The company's figures don't tie: Profit before tax − Tax − Net profit", ["pbt", "tax", "pat"]);
  nest("pat", "sc:pat", 1);
  push("sc:oci", PL_LABELS.oci, F.oci ?? null, { depth: 0, parent: null });
  nest("oci", "sc:oci", 1);
  push("sc:tci", PL_LABELS.tci, F.tci ?? null, { depth: 0, parent: null });
  if (more.length > 1)
    for (const r of more) {
      const id = `d:more:${r.id}`;
      out.push({ ...r, id, parent: r.parent ? `d:more:${r.parent}` : null, children: r.children.filter((c) => more.some((x) => x.id === c)).map((c) => `d:more:${c}`) });
    }
  gapRow("sc:tci", "Unreconciled (Net profit + OCI vs TCI)", (i) => { const x = v3(i, "pat", "oci", "tci"); if (!x) return null; const [a = 0, b = 0, c = 0] = x; return a + b - c; }, "The company's figures don't tie: Net profit + Other comprehensive income − Total comprehensive income", ["pat", "oci", "tci"]);
  nest("tci", "sc:tci", 1);
  const claims: Record<string, string> = {};
  if (revSpecId) claims[revSpecId] = "sc:sales";
  if (ebitdaSpecId) claims[ebitdaSpecId] = "sc:op";
  for (const [id, k] of claimedBy) claims[id] = `sc:${k}`;
  return { rows: out, feeds, srcs, claims, salesStd };
}

/**
 * The P&L in Screener's layout. Columns another source fills are built from it and put in place, each cell saying
 * whose figures it holds: a group's months and quarters before its second entity's files (the first entity's part of
 * the layout, PlRecipe.part), and a year the group's own lines don't give, from its audited consolidated statement (G11).
 * Then each year is checked against its quarters (G9) and a negative worked-out other income shows as what it is (G13).
 */
export function buildScreenerPnl(inp: ScreenerInput): ScreenerPnl {
  // One source per column (G17): the mixed columns' lines read from their one file, then everything as usual.
  const plan = inp.oneSource;
  if (plan && Object.keys(plan).length) {
    const lines = applyOneSource(inp.lines, plan);
    const byId = new Map(lines.map((l) => [l.id, l] as const));
    const touched = new Set(Object.entries(plan).flatMap(([p, c]) => Object.keys(c.rows).map((id) => `${id}|${p}`)));
    const swap = (l: StatementLine | undefined) => (l ? (byId.get(l.id) ?? l) : undefined);
    const t = buildScreenerPnl({
      ...inp,
      oneSource: null,
      opFromPbt: Object.keys(plan),
      lines,
      // A layout's revenue or EBITDA row is a sum of lines: worked out again from the swapped lines.
      headline: oneSourceHeadline(inp, lines, plan, swap),
      allLines: inp.allLines?.map((l) => byId.get(l.id) ?? l),
      // A row worked out from the column's own file (a margin) says so.
      derivedTips: { ...Object.fromEntries(Object.entries(inp.derivedTips ?? {}).filter(([k]) => !touched.has(k))), ...Object.fromEntries(Object.entries(plan).flatMap(([p, c]) => Object.entries(c.rows).flatMap(([id, r]) => (r?.w ? [[`${id}|${p}`, r.w]] : [])))) },
    });
    oneSourceNotes(t, inp.periods, plan, inp.lines);
    return t;
  }
  const fills = inp.noYearFill ? null : yearFills(inp);
  const main = buildCore(fills ? { ...inp, yearFills: fills.values } : inp);
  const { periods } = inp;
  const recipe = inp.recipe ?? null;
  const subs: Sub[] = [];
  const taken = new Set<number>();
  const part = recipe?.part;
  if (part && inp.spec) {
    const idx = periods.flatMap((p, i) => (grainOf(p) !== "Y" && (endMonth(p) ?? "9999") <= part.until ? [i] : []));
    if (idx.length) {
      const spec = partSpec(inp.spec, part.suffix);
      const t = buildCore({ ...inp, spec, headline: headlineLines(inp.lines, spec, ""), recipe: part.recipe, periods: idx.map((i) => periods[i] ?? "") });
      subs.push({ idx, t, label: part.label });
      idx.forEach((i) => taken.add(i));
    }
  }
  const stat = (inp.allLines ?? []).filter((l) => STATUTORY.test(l.entity));
  const statEntity = stat[0]?.entity;
  const statRev = stat.find((l) => l.std === "REV_OPS" && money(l));
  if (statEntity && statRev) {
    const sales = main.rows.find((r) => r.id === "sc:sales")?.cells ?? [];
    const src = main.srcs["sc:sales"] ?? [];
    // Audited > MIS > results note: the group's year stands where its layout's lines give it from an MIS or a
    // statement; a year Sales took from the standard line alone (the layout's revenue line has none) gives way.
    const idx = periods.flatMap((p, i) => (grainOf(p) === "Y" && !taken.has(i) && figure(statRev, p) && ((sales[i]?.value ?? null) === null || src[i] === "RESULT" || main.salesStd?.[i]) ? [i] : []));
    if (idx.length) {
      const t = buildCore({ lines: stat, spec: null, headline: headlineLines(stat, null, statEntity), periods: idx.map((i) => periods[i] ?? ""), issues: inp.issues, recipe: null, derivedTips: inp.derivedTips, links: inp.links ?? [] });
      subs.push({ idx, t, label: `${statEntity}, audited` });
    }
  }
  // Audited > MIS (round 3): a year whose Sales came from an MIS (or a layout sum, a results note) while the group's own lines hold its audited statement
  // (revenue, a cost line and PBT or PAT, all from the statement) is read from that statement alone, so a year never
  // takes an MIS's revenue and EBITDA with a statement's costs.
  {
    const salesSrc = main.srcs["sc:sales"] ?? [];
    const stmt = (l: StatementLine, p: string) => l.sources?.[p] === "STATEMENT" && l.values[p] !== undefined && l.values[p] !== null;
    const has = (codes: string[], p: string) => inp.lines.some((l) => codes.includes(l.std ?? "") && stmt(l, p));
    const idx = periods.flatMap((p, i) => (grainOf(p) === "Y" && !taken.has(i) && !subs.some((x) => x.idx.includes(i)) && salesSrc[i] !== "STATEMENT" && has(["REV_OPS"], p) && has(["COGS", "EMPLOYEE", "OTHER_EXP"], p) && has(["PBT", "PAT"], p) ? [i] : []));
    if (idx.length) {
      const keep = new Set(idx.map((i) => periods[i] ?? ""));
      const lines = inp.lines.map((l) => ({ ...l, values: Object.fromEntries(Object.entries(l.values).filter(([p]) => keep.has(p) && stmt(l, p))) }));
      const t = buildCore({ lines, spec: null, headline: headlineLines(lines, null, ""), periods: idx.map((i) => periods[i] ?? ""), issues: inp.issues, recipe: inp.recipe ?? null, derivedTips: inp.derivedTips, links: inp.links ?? [] });
      subs.push({ idx, t, label: "Audited statement" });
    }
  }
  const out = subs.length ? mergeColumns(periods, main, subs) : main;
  if (subs.length) salesGap(out, subs.flatMap((x) => x.idx.map((i) => [i, x.label] as const)));
  growthBasis(inp, out);
  if (fills) for (const [k, ps] of Object.entries(fills.whys)) {
    const row = out.rows.find((r) => r.id === `sc:${k}`);
    for (const [p, why] of Object.entries(ps)) {
      const c = row?.cells[inp.periods.indexOf(p)];
      if (c && c.value === null) c.how = c.how ? `${c.how}. ${why}` : why;
    }
  }
  quarterCheck(inp, out);
  otherItems(out);
  return out;
}

/**
 * The page's revenue and EBITDA for a build with one-source columns (G17): a layout row (a sum of lines) is worked out
 * again from the swapped lines, and has no figure of its own for such a column (never its halves' or quarters' sum).
 */
function oneSourceHeadline(inp: ScreenerInput, lines: StatementLine[], plan: OneSourcePlan, swap: (l: StatementLine | undefined) => StatementLine | undefined) {
  if (![inp.headline.revenue, inp.headline.ebitda].some((l) => l?.id.startsWith("spec:"))) return { revenue: swap(inp.headline.revenue), ebitda: swap(inp.headline.ebitda) };
  const h = headlineLines(lines, inp.spec, "");
  const block = (l: StatementLine | undefined) => {
    if (!l?.id.startsWith("spec:")) return l;
    const none: Record<string, true> = { ...(l.none ?? {}) };
    for (const p of Object.keys(plan)) if (l.values[p] === undefined) none[p] = true;
    return { ...l, none };
  };
  return { revenue: block(h.revenue), ebitda: block(h.ebitda) };
}

/** Columns read from one file (G17): another file's figure for a row shows in a note row under it, not in it. */
function oneSourceNotes(t: ScreenerPnl, periods: readonly string[], plan: OneSourcePlan, lines: readonly StatementLine[]) {
  t.oneSource = {};
  for (const [p, c] of Object.entries(plan)) {
    const i = periods.indexOf(p);
    if (i < 0) continue;
    t.oneSource[p] = c.file;
    for (const n of c.notes) {
      // A cost row the column's file has no line for isn't in the table: its note goes under Expenses, named.
      const self = t.rows.find((r) => r.id === `sc:${n.row}`);
      const cost = ["cogs", "emp", "oexp"].includes(n.row);
      const parent = self ?? (cost ? t.rows.find((r) => r.id === "sc:exp") : undefined);
      // The same figure as the row's own (worked out from the file's other lines) needs no note.
      const own = self?.cells[i]?.value;
      if (!parent || (own !== null && own !== undefined && Math.abs(own - n.value) <= 0.005)) continue;
      const id = `sc:${n.row}:note`;
      let row = t.rows.find((r) => r.id === id);
      if (!row) {
        row = { id, label: self ? "Other source (not in this column)" : `${PL_LABELS[n.row as PlKey] ?? n.row}: other source (not in this column)`, unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: parent.depth + 1, key: false, children: [], parent: parent.id, group: "", cells: parent.cells.map(() => ({ value: null, how: null, issue: false })), ttm: null, note: "Another file's figure for this row: each column is read from one file (G17)" };
        let at = t.rows.indexOf(parent) + 1;
        while (at < t.rows.length && (t.rows[at]?.depth ?? 0) > parent.depth) at++;
        t.rows.splice(at, 0, row);
        parent.children.push(id);
      }
      row.cells[i] = { value: n.value, how: `${n.file} (${n.kind}) gives ${n.value.toFixed(2)}; ${c.other ? `this column is the audited statement's (${c.file})` : `this column is read from ${c.file} alone`}, so the two are not mixed`, issue: false };
      // A blank row says why: the column's one file doesn't give it; the other file's figure is the note below.
      const pc = parent.cells[i];
      if (pc && pc.value === null) pc.how = `Not in ${c.file}, the one file this column is read from; ${n.file} gives ${n.value.toFixed(2)}, shown below`;
    }
    // A quarter: one cost row the file doesn't break out, where its Expenses (a total it gives) holds it: Expenses − the
    // other cost rows, all the file's own figures.
    {
      const at = (k: string) => t.rows.find((r) => r.id === `sc:${k}`);
      const exp = at("exp")?.cells[i]?.value ?? null;
      const parts = ["cogs", "emp", "oexp"].map((k) => [k, at(k)] as const).filter(([, r]) => r);
      const blank = parts.filter(([, r]) => r?.cells[i]?.value === null);
      if (/-Q[1-4]$/.test(p) && exp !== null && blank.length === 1 && parts.length >= 2) {
        const [k, r] = blank[0] as readonly [string, TableRow];
        const rest = parts.filter(([x]) => x !== k).reduce((a, [, x]) => a + (x?.cells[i]?.value ?? 0), 0);
        const v = exp - rest;
        if (v > TIE) r.cells[i] = { value: v, how: `Worked out from ${c.file}: Expenses − the other cost rows (the file doesn't break out ${PL_LABELS[k as PlKey].toLowerCase()})`, issue: false, derived: true };
      }
    }
    // A layout's margin % the file can't give (its base is a split the file lacks): the margin over revenue, from the
    // file's own lines, saying so; blank only where the file lacks revenue or cost of materials.
    {
      const of = (code: string) => { const l = lines.find((x) => x.std === code && c.rows[x.id]); return l ? c.rows[l.id]?.v : undefined; };
      const rev = of("REV_OPS"), cogs = of("COGS");
      for (const r of t.rows) {
        const cell = r.cells[i];
        if (!cell || cell.value !== null || r.unit !== "PCT" || !/^(material|gross) margin/i.test(r.label.trim()) || rev === undefined || cogs === undefined || !rev) continue;
        r.cells[i] = { value: ((rev - cogs) / rev) * 100, how: `Worked out from ${c.file}: (Revenue − Cost of materials) ÷ Revenue`, issue: false, derived: true };
      }
    }
    const s = t.rows.find((r) => r.id === "sc:sales")?.cells[i];
    if (s) s.how = `${s.how ? `${s.how}. ` : ""}${c.other ? `Audited statement for this column: ${c.file}; ${c.other.file} (MIS) figures show as notes` : `One source for this column: ${c.file}`}`;
  }
}

/**
 * In a column another source filled: the rows under Sales that are the group's own lines (an entity's segments) against
 * that source's Sales; the gap shows in the Unreconciled row (G3), saying whose figures each side is.
 */
function salesGap(t: ScreenerPnl, cols: readonly (readonly [number, string])[]) {
  const sales = t.rows.find((r) => r.id === "sc:sales");
  if (!sales) return;
  const kids = t.rows.filter((r) => r.parent === "sc:sales" && !r.id.startsWith("sc:") && r.unit === "INR_CR" && r.kind !== "MARGIN" && r.kind !== "RATIO");
  if (!kids.length) return;
  const id = "sc:sales:unrec";
  let row = t.rows.find((r) => r.id === id);
  for (const [i, label] of cols) {
    const s = sales.cells[i]?.value ?? null;
    const xs = kids.flatMap((r) => { const v = r.cells[i]?.value ?? null; return v === null ? [] : [(/^less\b/i.test(r.label) ? -1 : 1) * v]; });
    if (s === null || !xs.length) continue;
    const gap = s - xs.reduce((a, x) => a + x, 0);
    if (Math.abs(gap) <= TIE) continue;
    if (!row) {
      row = { id, label: "Unreconciled (rows under Sales vs Sales)", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 1, key: false, children: [], parent: "sc:sales", group: "", cells: sales.cells.map(() => ({ value: null, how: null, issue: false })), ttm: null, note: "Sales − the rows under it" };
      let at = t.rows.indexOf(sales) + 1;
      while (at < t.rows.length && (t.rows[at]?.depth ?? 0) > sales.depth) at++;
      t.rows.splice(at, 0, row);
      sales.children.push(id);
    }
    row.cells[i] = { value: gap, how: `Sales − the rows under it: Sales is ${label}; the rows under it are the group's own lines`, issue: false };
  }
}

/** A growth row (YoY) across a change of basis: n.m., never a figure (no growth from one basis into another). */
function growthBasis(inp: ScreenerInput, t: ScreenerPnl) {
  if (!inp.basis) return;
  const { periods } = inp;
  for (const r of t.rows) {
    if (r.unit !== "PCT" || !/\b(yoy|growth)\b/i.test(r.label)) continue;
    r.cells = r.cells.map((c, i) => {
      const p = periods[i] ?? "";
      const g = grainOf(p);
      const back = g === "Q" ? 4 : g === "M" ? 12 : g === "H" ? 2 : 1;
      const prev = periodBefore(p, back);
      return prev && basisOf(inp.basis ?? null, p) !== basisOf(inp.basis ?? null, prev) ? { value: null, how: "n.m.: the basis changes", issue: false, nm: true } : c;
    });
  }
}

interface Sub {
  idx: number[];
  t: ScreenerPnl;
  label: string;
}

/** A group layout read for one entity: each row that sums the entities takes its part's line, sum and detail. */
export function partSpec(spec: PnlSpec, suffix: string): PnlSpec {
  const byId = new Map(specRows(spec.rows).map((r) => [r.id, r] as const));
  const tx = (r: PnlSpecRow): PnlSpecRow => {
    const pid = r.sum?.find((x) => x.id === r.id + suffix)?.id;
    const p = pid ? byId.get(pid) : undefined;
    let base = r;
    if (p) {
      const others = new Set((r.sum ?? []).map((x) => x.id));
      // The group row's gap note ("needs the second entity") is not the part's.
      const rest: PnlSpecRow = { ...r };
      delete rest.gapNote;
      base = {
        ...rest,
        line: p.line ?? null,
        sum: p.sum ?? null,
        children: [...(p.children ?? []), ...(r.children ?? []).filter((c) => !others.has(c.id))],
        other: [...(p.other ?? []), ...(r.other ?? []).filter((c) => !others.has(c.id))],
      };
    }
    return { ...base, ...(base.children ? { children: base.children.map(tx) } : {}), ...(base.other ? { other: base.other.map(tx) } : {}) };
  };
  return { ...spec, rows: spec.rows.map(tx) };
}

/** Puts the columns other sources built in place: their rows join (after the row before them), their cells fill. */
function mergeColumns(periods: readonly string[], main: ScreenerPnl, subs: readonly Sub[]): ScreenerPnl {
  const owner = periods.map((_, i) => {
    const s = subs.find((x) => x.idx.includes(i));
    return s ? { s, j: s.idx.indexOf(i) } : null;
  });
  const rows: TableRow[] = main.rows.map((r) => ({ ...r, children: [...r.children] }));
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  for (const { t } of subs) {
    let prev: TableRow | null = null;
    for (const r of t.rows) {
      let row = byId.get(r.id);
      if (!row) {
        row = { ...r, children: [...r.children] };
        let at = prev ? rows.indexOf(prev) + 1 : rows.length;
        // After the row before it and that row's own rows, unless it is the first of them.
        if (prev && r.parent !== prev.id) while (at < rows.length && (rows[at]?.depth ?? 0) > prev.depth) at++;
        rows.splice(at, 0, row);
        byId.set(r.id, row);
        const parent = r.parent ? byId.get(r.parent) : undefined;
        if (parent && !parent.children.includes(r.id)) parent.children.push(r.id);
      } else for (const c of r.children) if (!row.children.includes(c)) row.children.push(c);
      prev = row;
    }
  }
  const mainRows = new Map(main.rows.map((r) => [r.id, r] as const));
  const subRows = subs.map((x) => new Map(x.t.rows.map((r) => [r.id, r] as const)));
  const lastFour = owner.slice(-4).some(Boolean);
  const merged = rows.map((r) => {
    const std = r.id.startsWith("sc:") && !r.id.slice(3).includes(":");
    const blank: Cell = { value: null, how: std ? "Not in this column's files" : null, issue: false };
    const cells = periods.map((_, i): Cell => {
      const o = owner[i];
      if (!o) return mainRows.get(r.id)?.cells[i] ?? blank;
      const c = subRows[subs.indexOf(o.s)]?.get(r.id)?.cells[o.j];
      // A detail row the other source doesn't have keeps the group's figure (nothing is dropped, G12).
      if (!c) return std || r.id.startsWith("sc:") ? blank : (mainRows.get(r.id)?.cells[i] ?? blank);
      // Whose figures the cell holds, always said.
      return r.id.startsWith("sc:") && (c.how || c.value !== null) ? { ...c, how: c.how ? `${o.s.label}: ${c.how}` : o.s.label } : c;
    });
    return { ...r, cells, ttm: lastFour ? null : r.ttm };
  });
  const per = <T,>(pick: (t: ScreenerPnl) => Record<string, T[]>, fill: T) => {
    const out: Record<string, T[]> = {};
    for (const id of new Set([...Object.keys(pick(main)), ...subs.flatMap((x) => Object.keys(pick(x.t)))]))
      out[id] = periods.map((_, i) => {
        const o = owner[i];
        return o ? (pick(o.s.t)[id]?.[o.j] ?? fill) : (pick(main)[id]?.[i] ?? fill);
      });
    return out;
  };
  return { rows: merged, feeds: per<boolean>((t) => t.feeds, false), srcs: per<string | null>((t) => t.srcs, null), claims: Object.assign({}, ...subs.map((x) => x.t.claims), main.claims), salesStd: per<boolean>((t) => ({ s: t.salesStd ?? [] }), false).s };
}

/**
 * G9: a year against its four quarters, row by row (sales to net profit). Where they don't add up (by more than
 * ₹0.5 Cr), an "Unreconciled (quarters vs year)" row under the row shows the gap and where it comes from: the kinds of
 * file and the basis of each quarter and of the year. The figures are never changed.
 */
/**
 * No holes (G16): a quarter blank in Sales, Expenses, Operating profit or Net profit is the year less its other three (Q4 = the year − Q1–Q3),
 * where all five are on one basis. Built from the
 * same rows with every quarter of those years (the period set decides which cost parts a company has, so the inner
 * tables use the table's own periods too). Where a quarter can't be worked out, why: the quarters the files don't give,
 * a basis change. Returns the fills (which go into the table's own build, so its checks see them) and the reasons.
 */
function yearFills(inp: ScreenerInput): { values: Record<string, Record<string, { value: number; how: string }>>; whys: Record<string, Record<string, string>> } | null {
  const qp = inp.periods.filter((p) => /^FY\d\d-Q[1-4]$/.test(p));
  if (!qp.length) return null;
  const fys = [...new Set(qp.map((p) => p.slice(0, 4)))];
  const allQ = [...new Set([...inp.periods, ...fys.flatMap((fy) => [1, 2, 3, 4].map((n) => `${fy}-Q${n}`))])].sort((a, b) => (endMonth(a) ?? "").localeCompare(endMonth(b) ?? ""));
  const q = buildScreenerPnl({ ...inp, periods: allQ, noYearFill: true });
  const y = buildScreenerPnl({ ...inp, periods: fys, noYearFill: true });
  const val = (t: ScreenerPnl, ps: readonly string[], k: string, p: string) => t.rows.find((r) => r.id === `sc:${k}`)?.cells[ps.indexOf(p)]?.value ?? null;
  const values: Record<string, Record<string, { value: number; how: string }>> = {};
  const whys: Record<string, Record<string, string>> = {};
  for (const p of qp) {
    const fy = p.slice(0, 4);
    const qs = [1, 2, 3, 4].map((n) => `${fy}-Q${n}`);
    const me = qs.indexOf(p);
    const one = new Set([fy, ...qs].map((x) => basisOf(inp.basis ?? null, x))).size === 1;
    // The rows a hole is checked on (Sales, Operating profit, Net profit) and Expenses, which ties Sales to OP; never the
    // lines between OP and Net profit, where a year less its quarters runs into the quarter's own figures.
    for (const k of ["sales", "exp", "op", "pat"] as const) {
      const qv = qs.map((x) => val(q, allQ, k, x));
      const yv = val(y, fys, k, fy);
      if (qv[me] !== null || yv === null) continue;
      const word = srcWords(y.srcs[`sc:${k}`]?.[fys.indexOf(fy)]);
      const gone = qs.filter((_, j) => j !== me && qv[j] === null);
      const why = (w: string) => ((whys[k] ??= {})[p] = w);
      if (!one) why(`Not worked out from ${periodLabel(fy)}: the year and its quarters are on different bases`);
      else if (gone.length) why(`Not worked out from ${periodLabel(fy)} (${word}): ${[p, ...gone].sort().map(periodLabel).join(" and ")} are not in the files, so the year less the other quarters gives only their sum`);
      else {
        const rest = qs.filter((_, j) => j !== me);
        const sum = rest.reduce<number>((a, x) => a + (qv[qs.indexOf(x)] ?? 0), 0);
        const kinds = rest.map((x) => srcWords(q.srcs[`sc:${k}`]?.[allQ.indexOf(x)]));
        (values[k] ??= {})[p] = { value: yv - sum, how: `Derived: ${periodLabel(fy)} (${word}) − ${rest.map((x) => x.slice(5)).join(", ")} (${[...new Set(kinds)].join(", ")}): ${yv.toFixed(2)} − ${sum.toFixed(2)}` };
      }
    }
  }
  return { values, whys };
}

function quarterCheck(inp: ScreenerInput, t: ScreenerPnl) {
  const years = inp.periods.flatMap((p, i) => (grainOf(p) === "Y" ? [[p, i] as const] : []));
  if (!years.length) return;
  const qs = years.flatMap(([p]) => [1, 2, 3, 4].map((n) => `${p}-Q${n}`));
  const q = buildScreenerPnl({ ...inp, periods: qs });
  const desc = (p: string, src: string | null | undefined) => {
    const b = basisOf(inp.basis ?? null, p);
    return `${srcWords(src)}${b ? ` (${b})` : ""}`;
  };
  for (const k of FLOW_KEYS) {
    const id = `sc:${k}`;
    const row = t.rows.find((r) => r.id === id);
    const qrow = q.rows.find((r) => r.id === id);
    if (!row || !qrow) continue;
    const cells: Cell[] = inp.periods.map(() => ({ value: null, how: null, issue: false }));
    let any = false;
    years.forEach(([p, i], n) => {
      const fy = row.cells[i]?.value ?? null;
      const qv = [0, 1, 2, 3].map((j) => qrow.cells[n * 4 + j]?.value ?? null);
      if (fy === null || qv.some((x) => x === null)) return;
      const sum = qv.reduce((a: number, x) => a + (x ?? 0), 0);
      if (Math.abs(fy - sum) <= 0.5) return;
      const qd = [0, 1, 2, 3].map((j) => desc(`${p}-Q${j + 1}`, q.srcs[id]?.[n * 4 + j]));
      const yd = desc(p, t.srcs[id]?.[i]);
      const runs: string[] = [];
      for (let j = 0; j < 4; ) {
        let e = j;
        while (e + 1 < 4 && qd[e + 1] === qd[j]) e++;
        runs.push(`${j === e ? `Q${j + 1}` : `Q${j + 1}–Q${e + 1}`} ${qd[j]}`);
        j = e + 1;
      }
      const same = qd.every((x) => x === yd);
      const why = same ? "Same kind of file and basis: the company's quarters don't add up to its year" : `Quarters: ${runs.join(", ")}; year: ${yd}`;
      cells[i] = { value: fy - sum, how: `Year − the four quarters (${sum.toFixed(2)}). ${why}`, issue: false };
      any = true;
    });
    if (!any) continue;
    const qid = `${id}:qsum`;
    t.rows.splice(t.rows.indexOf(row) + 1, 0, { id: qid, label: "Unreconciled (quarters vs year)", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: row.depth + 1, key: false, children: [], parent: id, group: "", cells, ttm: null, note: "The year less its four quarters, and where the gap comes from" });
    row.children.push(qid);
  }
}

/**
 * G13: other income worked out from other lines that comes out negative is no income the files name: it shows in a row
 * of its own, "Other items (derived, unexplained)", with its inputs, and Other income stays blank for that period.
 */
function otherItems(t: ScreenerPnl) {
  const oi = t.rows.find((r) => r.id === "sc:oi");
  if (!oi) return;
  const bad = oi.cells.map((c) => !!c.derived && c.value !== null && c.value < 0);
  if (!bad.some(Boolean)) return;
  const cells = oi.cells.map((c, i): Cell => (bad[i] ? { ...c, how: `Not explained by the files. ${c.how ?? ""}`.trim() } : { value: null, how: null, issue: false }));
  oi.cells = oi.cells.map((c, i) => (bad[i] ? { value: null, how: "Worked out negative: shown in Other items (derived, unexplained)", issue: false } : c));
  const fed = t.feeds["sc:oi"];
  if (fed) t.feeds["sc:oi"] = fed.map((f, i) => f && !bad[i]);
  let at = t.rows.indexOf(oi) + 1;
  while (at < t.rows.length && (t.rows[at]?.depth ?? 0) > oi.depth) at++;
  t.rows.splice(at, 0, { id: "sc:oi:other", label: "Other items (derived, unexplained)", unit: "INR_CR", unitLabel: null, kind: "FLOW", depth: 0, key: false, children: [], parent: null, group: "", cells, ttm: null, note: "Worked out from other lines; negative, so not other income" });
  t.srcs["sc:oi:other"] = (t.srcs["sc:oi"] ?? []).map((x, i) => (bad[i] ? x : null));
}

/** The standard rows' figures for a period, by key (the gate script's and the connector's view of the table). */
export function plFigures(rows: readonly TableRow[], i: number): Partial<Record<PlKey | "opm" | "taxpct", number | null>> {
  const o: Partial<Record<PlKey | "opm" | "taxpct", number | null>> = {};
  for (const r of rows) if (r.id.startsWith("sc:")) o[r.id.slice(3) as PlKey] = r.cells[i]?.value ?? null;
  return o;
}

export type { PnlSpecRow };
