// One source per column (SPEC §15.20, G17, 2026-12-12): a year or quarter of the standard P&L never mixes an audited
// statement with a provisional one (or an MIS, a results note), or a consolidated file with a standalone one, across
// Sales and the costs. Where the shown figures do, the column is read from the one file that gives the most of the
// period's P&L lines; another file's figure for a row shows as a note under that row, not in it. A year's audited
// statement that gives revenue and a cost wins even where an MIS gives more lines (2026-12-12); every line of the column
// is that statement's or worked out from its lines (Operating profit from PBT), and the MIS's figures show as notes. Pure: no React, no
// Prisma. The loader plans (planOneSource, with every file's readings for the mixed columns); the builder applies it.

import type { StatementLine } from "./statements";

const ANNUAL = /^FY\d{2}$/;
const QUARTER = /^FY\d{2}-Q[1-4]$/;
// The rows Sales and the costs are read from: the standard lines, and a statement's other material and direct lines.
const SALES_COST = new Set(["REV_OPS", "COGS", "EMPLOYEE", "OTHER_EXP"]);
const COST_LABEL = /^(purchases?\b|(\(?increase\)?\s*\/?\s*)?(decrease|increase|changes?)\b.*\binventor|direct (project )?(costs?|expenses?)$)/i;
/** A company's own line that is a standard row by name (other comprehensive income, total comprehensive income). */
export const noteRowOf = (label: string): string | undefined => (/^(tci|total comprehensive income)/i.test(label.trim()) ? "tci" : /^(oci|other comprehensive income)/i.test(label.trim()) ? "oci" : undefined);
/** Standard code → the standard P&L row a note goes under */
export const NOTE_ROW: Record<string, string> = { EBITDA: "op", REV_OPS: "sales", COGS: "cogs", EMPLOYEE: "emp", OTHER_EXP: "oexp", OTHER_INC: "oi", FIN_COST: "int", DEP: "dep", PBT: "pbt", TAX: "tax", PAT: "pat" };
const RANK: Record<string, number> = { STATEMENT: 3, MIS: 2, RESULT: 1 };

export interface FileClass {
  audit: "audited" | "provisional";
  scope: "consolidated" | "standalone" | null;
}
/** A file's kind for a period: audited only for a year's statement not named provisional, draft or unaudited. */
export function fileClass(name: string, source: string, period: string): FileClass {
  const audited = source === "STATEMENT" && ANNUAL.test(period) && !/provisional|draft|un-?audited|limited review/i.test(name);
  return { audit: audited ? "audited" : "provisional", scope: /standalone/i.test(name) ? "standalone" : /consolidated/i.test(name) ? "consolidated" : null };
}
export const classWords = (c: FileClass) => [c.audit, c.scope].filter(Boolean).join(", ");

const plMoney = (l: StatementLine) => l.entity === "" && l.section === "P&L" && l.unit === "INR_CR";
const salesCost = (l: StatementLine) => plMoney(l) && l.kind !== "RATIO" && (SALES_COST.has(l.std ?? "") || (!l.std && COST_LABEL.test(l.label.trim())));
const stored = (l: StatementLine, p: string) => l.values[p] !== undefined && l.values[p] !== null;

/**
 * The year and quarter columns whose Sales and costs mix audited with provisional, or consolidated with standalone; and
 * every quarter whose P&L lines come from more than one file.
 * skip: figures left out of the test (an audited year's lines taken from the MIS on purpose, labelled).
 */
export function mixedColumns(lines: readonly StatementLine[], names: Readonly<Record<string, string>>, skip?: (lineId: string, period: string) => boolean): string[] {
  const out = new Set<string>();
  const periods = new Set(lines.filter(salesCost).flatMap((l) => Object.keys(l.values)).filter((p) => ANNUAL.test(p) || QUARTER.test(p)));
  // A quarter (2026-12-12): read from one file wherever its P&L lines come from more than one (results working, results
  // snapshot, MIS), not only where audited and provisional mix. Figures worked out from other periods don't count.
  const qp = new Set(lines.filter((l) => plMoney(l) && l.kind !== "RATIO").flatMap((l) => Object.keys(l.values)).filter((p) => QUARTER.test(p)));
  for (const p of qp) {
    const fs = new Set(lines.filter((l) => plMoney(l) && l.kind !== "RATIO" && stored(l, p) && !skip?.(l.id, p) && l.sources?.[p] !== "DERIVED" && l.files?.[p]).map((l) => l.files?.[p] as string));
    if (fs.size > 1) out.add(p);
    // Where an MIS covers a quarter (its three months), the quarter is never read from a results note or snapshot
    // (2026-12-14): a quarter shown from a RESULT file while P&L lines have all three months is planned too.
    const ms = quarterMonths(p);
    const fromResult = lines.some((l) => plMoney(l) && l.kind !== "RATIO" && stored(l, p) && l.sources?.[p] === "RESULT" && !skip?.(l.id, p));
    if (fromResult && lines.some((l) => plMoney(l) && l.std === "REV_OPS" && ms.every((m) => stored(l, m) && l.sources?.[m] === "MIS"))) out.add(p);
  }
  for (const p of periods) {
    const cs = lines.filter((l) => salesCost(l) && stored(l, p) && !skip?.(l.id, p) && l.files?.[p] && names[l.files[p] as string]).map((l) => fileClass(names[l.files?.[p] as string] as string, l.sources?.[p] ?? "", p));
    const audits = new Set(cs.map((c) => c.audit));
    const scopes = new Set(cs.flatMap((c) => (c.scope ? [c.scope] : [])));
    if (audits.size > 1 || scopes.size > 1) out.add(p);
  }
  return [...out].sort();
}

/**
 * Quarters shown from a results file (working, note or snapshot), also where all their lines come from that one file
 * (2026-12-14): planned too, so an MIS that covers the quarter is read instead (the plan leaves them as they are where
 * none does).
 */
export function resultQuarters(lines: readonly StatementLine[]): string[] {
  const qs = new Set(lines.filter((l) => plMoney(l) && l.kind !== "RATIO").flatMap((l) => Object.keys(l.values).filter((p) => QUARTER.test(p) && stored(l, p) && l.sources?.[p] === "RESULT")));
  return [...qs].sort();
}

/** A quarter's three months ("FY25-Q1" → 2024-04, 2024-05, 2024-06); [] for any other period. */
export function quarterMonths(p: string): string[] {
  const m = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (!m) return [];
  const fy = 2000 + Number(m[1]), q = Number(m[2]);
  return [0, 1, 2].map((k) => {
    const n = 3 + (q - 1) * 3 + k; // months from January of the year before the FY ends: April is 3
    const y = fy - 1 + Math.floor(n / 12);
    return `${y}-${String((n % 12) + 1).padStart(2, "0")}`;
  });
}

/**
 * A file gives a quarter's figure for a line also where it gives all three of its months (an MIS read by month): the
 * months' sum is added as that file's quarter reading (adding up lines only, never a ratio or a balance).
 */
export function withMonths(lines: readonly StatementLine[], readings: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, Reading>>>>>>, quarters: readonly string[]): Record<string, Record<string, Record<string, Reading>>> {
  const out: Record<string, Record<string, Record<string, Reading>>> = {};
  for (const [lid, ps] of Object.entries(readings)) out[lid] = Object.fromEntries(Object.entries(ps).map(([p, fs]) => [p, { ...fs }]));
  for (const l of lines) {
    if (l.kind !== "FLOW" || !readings[l.id]) continue;
    for (const q of quarters) {
      const ms = quarterMonths(q);
      if (!ms.length) continue;
      const files = new Set(ms.flatMap((m) => Object.keys(readings[l.id]?.[m] ?? {})));
      for (const f of files) {
        if (out[l.id]?.[q]?.[f]) continue;
        const rs = ms.map((m) => readings[l.id]?.[m]?.[f]);
        if (rs.some((r) => !r)) continue;
        ((out[l.id] ??= {})[q] ??= {})[f] = { v: rs.reduce((a, r) => a + (r as Reading).v, 0), s: (rs[0] as Reading).s };
      }
    }
  }
  return out;
}

/** A quarter of a year whose other quarters leave a standard row the year gives (so one is worked out from the rest). */
function workedFrom(lines: readonly StatementLine[], p: string): boolean {
  const m = /^FY(\d{2})-Q([1-4])$/.exec(p);
  if (!m) return false;
  const year = `FY${m[1]}`;
  const others = [1, 2, 3, 4].filter((n) => String(n) !== m[2]).map((n) => `${year}-Q${n}`);
  // A quarter added up from its three months is there (not worked out from the year).
  const has = (l: StatementLine, o: string) => stored(l, o) || quarterMonths(o).every((mm) => stored(l, mm));
  return lines.some((l) => plMoney(l) && l.std && NOTE_ROW[l.std] && stored(l, year) && others.some((o) => !has(l, o) && !l.none?.[o]) && others.some((o) => has(l, o)));
}

/** A file named for a quarter ("Results Working_Q4FY25", "Q4 FY25"): that quarter's own results. */
export function namedFor(name: string, p: string): boolean {
  const m = /^FY(\d{2})-Q([1-4])$/.exec(p);
  return !!m && new RegExp(`\\bQ${m[2]}\\s*[-_ ]?\\s*FY\\s*'?${m[1]}(?!\\d)`, "i").test(name.replace(/_/g, " "));
}

/** A file's figure for one line: value and kind of source; w: how it was worked out from that file's own lines. */
export type Reading = { v: number; s: string; w?: string };
export interface OneSourceColumn {
  fileId: string;
  file: string;
  /** line id → the chosen file's figure, or null (the line has no figure in this column) */
  rows: Record<string, Reading | null>;
  /** Another file's figure for a standard row, shown under it */
  notes: { row: string; file: string; kind: string; value: number }[];
  /** An audited year's MIS: its figures show as notes */
  other?: { fileId: string; file: string };
}
export type OneSourcePlan = Record<string, OneSourceColumn>;

/**
 * The plan for the mixed columns. readings: line id → period → file id → that file's figure (the group's P&L lines,
 * the mixed periods). A column no file gives Sales for is left as it is (the gate reports it).
 */
export function planOneSource(
  lines: readonly StatementLine[],
  names: Readonly<Record<string, string>>,
  readings: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, Reading>>>>>>,
  /** misRule: an MIS that covers a quarter beats a results file (off for a group built from two entities' files) */
  opts: { misRule?: boolean } = {},
): OneSourcePlan {
  const misRule = opts.misRule ?? true;
  const plan: OneSourcePlan = {};
  const pl = lines.filter(plMoney);
  const all = lines.filter((l) => l.entity === "" && l.section === "P&L");
  for (const p of [...new Set([...mixedColumns(lines, names), ...(misRule ? resultQuarters(lines) : [])])].sort()) {
    const q = QUARTER.test(p);
    // A quarter another quarter of its year is worked out from (the year less the other quarters, G16) stays as it is,
    // so the worked-out quarter stays on one basis (the gate lists it as mixed).
    if (q && workedFrom(lines, p)) continue;
    const score = new Map<string, { n: number; std: number; ties: number; rank: number; sales: boolean; cost: boolean; src: string }>();
    for (const l of pl) {
      if (l.kind === "RATIO") continue;
      for (const [fid, r] of Object.entries(readings[l.id]?.[p] ?? {})) {
        const s = score.get(fid) ?? { n: 0, std: 0, ties: 0, rank: RANK[r.s] ?? 0, sales: false, cost: false, src: r.s };
        s.n++;
        if (l.std && NOTE_ROW[l.std]) s.std++;
        if (l.std === "REV_OPS") s.sales = true;
        else if (salesCost(l)) s.cost = true;
        score.set(fid, s);
      }
    }
    // Whether a file's own figures add up (PBT − tax = net profit; EBITDA + other income − interest − depreciation = PBT).
    const by = (fid: string, code: string) => { const l = pl.find((x) => x.std === code && readings[x.id]?.[p]?.[fid]); return l ? readings[l.id]?.[p]?.[fid]?.v : undefined; };
    for (const [fid, s] of score) {
      const [ebitda, oi, int, dep, pbt, tax, pat] = ["EBITDA", "OTHER_INC", "FIN_COST", "DEP", "PBT", "TAX", "PAT"].map((c) => by(fid, c));
      if (pbt !== undefined && tax !== undefined && pat !== undefined && Math.abs(pbt - tax - pat) <= 0.05) s.ties++;
      if (ebitda !== undefined && int !== undefined && dep !== undefined && pbt !== undefined && Math.abs(ebitda + (oi ?? 0) - int - dep - pbt) <= 0.05) s.ties++;
    }
    // The file that gives the most standard P&L rows, then the most lines, then whose figures add up.
    type S = { n: number; std: number; ties: number; rank: number };
    const named = (f: string) => (q && namedFor(names[f] ?? "", p) ? 1 : 0);
    const most = (a: [string, S], b: [string, S]) => b[1].n - a[1].n || named(b[0]) - named(a[0]) || (q ? b[1].ties - a[1].ties : 0) || (q ? b[1].std - a[1].std : 0) || b[1].rank - a[1].rank || a[0].localeCompare(b[0]);
    // A quarter is read from one of the files it shows now (each won its lines by the usual order: the latest MIS,
    // then results notes), never a superseded file that still has a reading for it.
    // And only from a file that gives the whole quarter: Sales, an operating profit (EBITDA, or two of the three cost
    // rows), PBT or net profit, and every standard row the quarter shows now. Where none does, the quarter stays as it
    // is (the gate lists it).
    if (q) {
      const shown = new Set(pl.flatMap((l) => (stored(l, p) && l.sources?.[p] !== "DERIVED" && l.files?.[p] ? [l.files[p] as string] : [])));
      const has = (fid: string, code: string) => by(fid, code) !== undefined;
      // Every standard row the quarter shows now (never a row left blank for want of the file).
      const need = [...new Set(pl.flatMap((l) => (l.std && NOTE_ROW[l.std] && stored(l, p) && l.sources?.[p] !== "DERIVED" ? [l.std] : [])))];
      const operating = (fid: string) => has(fid, "REV_OPS") && (has(fid, "EBITDA") || ["COGS", "EMPLOYEE", "OTHER_EXP"].filter((c) => has(fid, c)).length >= 2);
      const whole = (fid: string) => operating(fid) && (has(fid, "PBT") || has(fid, "PAT")) && need.every((c) => has(fid, c));
      // Where an MIS covers the quarter (revenue and an operating profit, from the quarter or its three months), a
      // results note or snapshot is never the pick (2026-12-14): the MIS is, even where it stops at EBITDA (the rows it
      // lacks stay blank, the other file's figure as a note under them).
      // Same scope only: the MIS's revenue within 2% of the quarter's Sales shown now (an India MIS is not a group's).
      // Same scope only: the MIS's revenue within 2% of every results file's (an India MIS is not a group's quarter).
      // A results file whose year disagrees with the audited year by more than 2% is no scope reference (2026-12-14: a
      // results working with an assumed tax rate, its year 12% off the audited one, kept the MIS out).
      const yr = p.slice(0, 4);
      const revLine = pl.find((x) => x.std === "REV_OPS");
      const auditedYear = revLine ? Object.entries(readings[revLine.id]?.[yr] ?? {}).find(([f, r]) => fileClass(names[f] ?? "", r.s, yr).audit === "audited")?.[1].v : undefined;
      const agrees = (f: string) => {
        const fy = revLine ? readings[revLine.id]?.[yr]?.[f]?.v : undefined;
        return auditedYear === undefined || fy === undefined || Math.abs(fy - auditedYear) <= Math.max(0.05, Math.abs(auditedYear) * 0.02);
      };
      const resultRevs = [...score.entries()].filter(([f, s]) => s.src === "RESULT" && agrees(f)).map(([f]) => by(f, "REV_OPS")).filter((v): v is number => v !== undefined);
      const sameScope = (fid: string) => {
        const v = by(fid, "REV_OPS");
        return v !== undefined && resultRevs.every((r) => Math.abs(v - r) <= Math.max(0.05, Math.abs(r) * 0.02));
      };
      // Only where a results file is shown in the quarter now.
      // Or where a results file could be the pick (2026-12-14: a working named for the quarter, with every row, won
      // over the quarter's MIS when no results figure was shown in the column).
      const resultShown = pl.some((l) => stored(l, p) && l.sources?.[p] === "RESULT") || [...score.values()].some((s) => s.src === "RESULT");
      const misCovers = misRule && resultShown ? [...score.entries()].filter(([fid, s]) => s.src === "MIS" && operating(fid) && sameScope(fid)).map(([fid]) => fid) : [];
      // A whole one (shown now, or named for the quarter) first.
      const wholeMis = misCovers.filter((f) => whole(f) && (shown.has(f) || namedFor(names[f] ?? "", p)));
      // Before that, where no MIS gives the quarter by its three months, the quarter's own MIS (named for it), so a later
      // file's restated quarter doesn't break the year's basis (2026-12-14).
      const byMonths = (f: string) => !!revLine && quarterMonths(p).every((m) => readings[revLine.id]?.[m]?.[f] !== undefined);
      const ownMis = misCovers.some(byMonths) ? [] : misCovers.filter((f) => namedFor(names[f] ?? "", p));
      if (misCovers.length) {
        const keep = ownMis.length ? ownMis : wholeMis.length ? wholeMis : misCovers;
        for (const fid of [...score.keys()]) if (!keep.includes(fid)) score.delete(fid);
      } else if (shown.size <= 1) continue; // planned only for the MIS rule, and no MIS gives it: left as it is
      else for (const fid of [...score.keys()]) if (!whole(fid) || !(shown.has(fid) || namedFor(names[fid] ?? "", p))) score.delete(fid);
    }
    // A year's audited statement that gives revenue and a cost wins; else the file that gives the most lines.
    const audited = [...score.entries()].filter(([fid, s]) => s.sales && s.cost && fileClass(names[fid] ?? "", s.src, p).audit === "audited").sort(most)[0];
    const pick = audited ?? [...score.entries()].filter(([, s]) => s.sales).sort(most)[0];
    if (!pick) continue;
    const [fid] = pick;
    // An audited year's MIS (the one that gives the most lines): its figures show as notes.
    const mis = audited ? [...score.entries()].filter(([f, s]) => f !== fid && s.src === "MIS").sort(most)[0]?.[0] : undefined;
    const col: OneSourceColumn = { fileId: fid, file: names[fid] ?? "a file", rows: {}, notes: [], ...(mis ? { other: { fileId: mis, file: names[mis] ?? "the MIS" } } : {}) };
    for (const l of all) {
      // Every line (margins too) is the file's own figure or none: a line it doesn't give is worked out from its other
      // lines by the builder (Operating profit from PBT, say), never taken from another file or period.
      const mine = readings[l.id]?.[p]?.[fid] ?? null;
      col.rows[l.id] = mine;
      const row = l.std ? NOTE_ROW[l.std] : noteRowOf(l.label);
      if (!row) continue;
      const kindOf = (f: string, s: string) => classWords(fileClass(names[f] ?? "", s, p));
      // An audited year: the MIS's figure, where it gives one the statement doesn't, or a different one.
      const alt = mis ? readings[l.id]?.[p]?.[mis] : undefined;
      if (alt && mis) {
        if (!mine || Math.abs(alt.v - mine.v) > 0.005) col.notes.push({ row, file: names[mis] ?? "the MIS", kind: kindOf(mis, alt.s), value: alt.v });
        continue;
      }
      // Else the figure shown before, where another file gave it (never one worked out: a derived EBITDA, a sum).
      if (l.sources?.[p] === "DERIVED") continue;
      const was = stored(l, p) ? (l.values[p] as number) : null;
      const wasFile = l.files?.[p];
      if (was !== null && wasFile && wasFile !== fid && (!mine || Math.abs(mine.v - was) > 0.005)) col.notes.push({ row, file: names[wasFile] ?? "another file", kind: kindOf(wasFile, l.sources?.[p] ?? ""), value: was });
    }
    // Margin rows the file doesn't give, worked out from its own lines (as Operating profit is): gross profit = revenue −
    // cost of materials; a margin % = its line ÷ revenue. Blank only where the file lacks those lines.
    const rev = by(fid, "REV_OPS"), cogs = by(fid, "COGS"), gp = by(fid, "GROSS_PROFIT");
    const pct = (n: number | undefined) => (n !== undefined && rev ? (n / rev) * 100 : undefined);
    const fname = names[fid] ?? "the file";
    for (const l of all) {
      if (col.rows[l.id]) continue;
      // A company's own material or gross margin line (an amount): revenue − cost of materials, the way the team reads it.
      if (!l.std && l.unit === "INR_CR" && /^(material|gross) (margin|profit)\b/i.test(l.label.trim()) && rev !== undefined && cogs !== undefined) {
        col.rows[l.id] = { v: rev - cogs, s: "DERIVED", w: `Worked out from ${fname}: Revenue − Cost of materials (the file gives no split of its own)` };
        continue;
      }
      if (!l.std) continue;
      const g = gp ?? (rev !== undefined && cogs !== undefined ? rev - cogs : undefined);
      const w: Record<string, [number | undefined, string]> = {
        GROSS_PROFIT: [rev !== undefined && cogs !== undefined ? rev - cogs : undefined, "Revenue − Cost of materials"],
        GROSS_PCT: [pct(g), gp !== undefined ? "Gross profit ÷ Revenue" : "(Revenue − Cost of materials) ÷ Revenue"],
        EBITDA_PCT: [pct(by(fid, "EBITDA")), "EBITDA ÷ Revenue"],
        PAT_PCT: [pct(by(fid, "PAT")), "Net profit ÷ Revenue"],
      };
      const x = w[l.std];
      if (x && x[0] !== undefined && Number.isFinite(x[0])) col.rows[l.id] = { v: x[0], s: "DERIVED", w: `Worked out from ${fname}: ${x[1]}` };
    }
    // One standard cost row the file lacks, where it gives revenue, EBITDA and the other two: revenue − EBITDA − those
    // two, from the file's own lines (2026-12-14: an MIS read over a results note gives no split for one row).
    const COSTS = ["COGS", "EMPLOYEE", "OTHER_EXP"];
    const stdLine = (code: string) => all.find((l) => l.std === code && l.unit === "INR_CR" && l.kind !== "RATIO");
    // The file's own people line under another name ("People", "Manpower") stands for employee cost.
    const emp = stdLine("EMPLOYEE");
    if (q && emp && !col.rows[emp.id]) {
      const own = pl.filter((l) => !l.std && /^(people|manpower|staff costs?|salar(y|ies)( (and|&) wages)?|employee (costs?|expenses?))$/i.test(l.label.trim()) && readings[l.id]?.[p]?.[fid]);
      if (own.length === 1) col.rows[emp.id] = { ...(readings[own[0]?.id ?? ""]?.[p]?.[fid] as Reading), w: `From ${fname}: its "${own[0]?.label}" line` };
    }
    const got = (c: string) => { const l = stdLine(c); const r = l ? col.rows[l.id] : null; return r ? r.v : undefined; };
    const eb = by(fid, "EBITDA");
    // Cost of materials the file doesn't give, where it gives Gross profit: its revenue less its gross profit.
    const cogsL = stdLine("COGS");
    if (q && cogsL && !col.rows[cogsL.id] && rev !== undefined && gp !== undefined) col.rows[cogsL.id] = { v: rev - gp, s: "DERIVED", w: `Worked out from ${fname}: Revenue − Gross profit` };
    const missing = COSTS.filter((c) => got(c) === undefined);
    if (q && rev !== undefined && eb !== undefined && missing.length > 0 && missing.length < 3) {
      // One row missing: revenue − EBITDA − the other two. Two missing: the rest goes in other expenses, which then
      // includes the other one (the file gives one line for both, as "Selling & general admin").
      const lack = (missing.includes("OTHER_EXP") ? "OTHER_EXP" : missing[0]) as string;
      const line = stdLine(lack);
      const rest = COSTS.filter((c) => got(c) !== undefined).map((c) => got(c) as number);
      const also = missing.filter((c) => c !== lack).map((c) => ({ COGS: "cost of materials", EMPLOYEE: "employee cost", OTHER_EXP: "other expenses" })[c as "COGS"]);
      // Safe only where the file's other cost lines (not a standard row) are that same piece, or there are none: the
      // builder may read them into a row too.
      const lump = rev - eb - rest.reduce((a, v) => a + v, 0);
      const others = pl.filter((l) => !l.std && l.kind !== "RATIO" && !/revenue|income|sales|profit|margin|ebitda|%|gross|contribution|\bcm ?\d|gmv|\bnet\b|extraordinary|exceptional|prior.period|\btax|interest|depreciation|amorti|finance/i.test(l.label) && readings[l.id]?.[p]?.[fid]);
      const otherSum = others.reduce((a, l) => a + (readings[l.id]?.[p]?.[fid]?.v ?? 0), 0);
      const safe = !others.length || Math.abs(otherSum - lump) <= 0.05;
      if (safe && line && !col.rows[line.id]) col.rows[line.id] = { v: lump, s: "DERIVED", w: `Worked out from ${fname}: Revenue − EBITDA − the other cost rows${also.length ? `; includes ${also.join(", ")} (the file doesn't split it out)` : " (the file gives no line of its own)"}` };
      // Else Expenses as a whole: the file's revenue less its EBITDA (its cost rows it doesn't split stay blank).
      const tot = stdLine("TOTAL_EXP");
      if (!safe && tot && !col.rows[tot.id]) col.rows[tot.id] = { v: rev - eb, s: "DERIVED", w: `Worked out from ${fname}: Revenue − EBITDA (its costs as a whole)` };
    }
    // Gross profit and its margin from a cost of materials worked out just above.
    const gpLine = stdLine("GROSS_PROFIT"), gpPct = all.find((l) => l.std === "GROSS_PCT");
    const cogsNow = got("COGS");
    if (q && rev && cogsNow !== undefined && gp === undefined) {
      if (gpLine && !col.rows[gpLine.id]) col.rows[gpLine.id] = { v: rev - cogsNow, s: "DERIVED", w: `Worked out from ${fname}: Revenue − Cost of materials` };
      if (gpPct && !col.rows[gpPct.id]) col.rows[gpPct.id] = { v: ((rev - cogsNow) / rev) * 100, s: "DERIVED", w: `Worked out from ${fname}: (Revenue − Cost of materials) ÷ Revenue` };
    }
    plan[p] = col;
  }
  return plan;
}

/** The lines with each planned column read from its one file (a line that file lacks has no figure there, not even one
 * worked out from its quarters or months). */
export function applyOneSource<T extends StatementLine>(lines: readonly T[], plan: OneSourcePlan): T[] {
  const ps = Object.entries(plan);
  if (!ps.length) return [...lines];
  return lines.map((l) => {
    if (!ps.some(([, c]) => l.id in c.rows)) return l;
    const values = { ...l.values };
    const sources = { ...(l.sources ?? {}) };
    const files = { ...(l.files ?? {}) };
    const displaced = l.displaced ? { ...l.displaced } : undefined;
    const none = { ...(l.none ?? {}) };
    for (const [p, c] of ps) {
      if (!(l.id in c.rows)) continue;
      const r = c.rows[l.id];
      if (displaced) delete displaced[p];
      delete none[p];
      if (r) {
        values[p] = r.v;
        sources[p] = r.s;
        files[p] = c.fileId;
      } else {
        delete values[p];
        delete sources[p];
        delete files[p];
        none[p] = true;
      }
    }
    return { ...l, values, sources, files, ...(displaced ? { displaced } : {}), ...(Object.keys(none).length ? { none } : {}) };
  });
}
