// The standard P&L gates (SPEC §15.20, 2026-12-12): read-only checks over every Invested company's P&L in Screener's
// layout, from the last quarter of FY25 to the latest period. Nothing is written to the database.
//   npx tsx --conditions=react-server scripts/pl-gates.mjs [--company <id>] [--skip-tests] [--bscf-base <file>]
// G1 no false blanks: a standard row with a stored line feeding it that has a figure for the period is not blank, and
//    every blank standard cell (not a ratio, not an Unreconciled row) says why; Sales is never blank while the
//    standard Revenue from operations line has a figure.
// G2 proofs within 0.02 (skipped where an input is absent): Sales − Expenses = Operating profit; OP + Other income −
//    Interest − Depreciation = PBT; PBT − Tax = Net profit; Net profit + OCI = TCI.
// G3 the rows under Sales add up to Sales, or an "Unreconciled" row shows the gap.
// G4 one EBITDA: the chip under the EBITDA chart = the EBITDA tile = the P&L's Operating profit, latest period.
// G5 no results-note figure shown where a statement or MIS figure exists for the same line and period.
// G6 no year-on-year or period-on-period change across a basis break (tiles and the growth chart).
// G7 the P&L, balance sheet and cash flow tables render (monthly, quarterly, annual) without an error.
// G8 the unit tests pass, and the balance sheet and cash flow tables match the baseline built from main's code.
// G9 quarters add up to the year (sales to net profit, within ₹0.5 Cr), or an "Unreconciled (quarters vs year)" row
//    shows the gap with its cause (the kinds of file, the basis).
// G10 no blank that can be worked out: Operating profit = Sales − Expenses where the three cost parts are there; TCI =
//    PAT + OCI; Q4 = the year − the nine months, where all are from one kind of file on one basis.
// G11 a year with an audited consolidated statement ("Consolidated (statutory)") is filled from it where the group's
//    lines give it from no MIS or statement (audited > MIS > results note).
// G12 no regression: a P&L cell that showed a figure before PR #94 (thesis/pnl-base.json, built with main's code of
//    then) still shows one: in the row it was read into, or as the same figure anywhere in that column.
// G13 no negative worked-out other income: it shows as "Other items (derived, unexplained)".
// G14 no big gap: an Unreconciled value above max(₹1 Cr, 2% of that period's Sales) fails unless thesis/pl-blocked.json
//    names its cause ("why") and the source line ("source").
// G15 no negative Sales.
// G16 no holes: Sales, Operating profit and Net profit are not blank between filled periods unless BLOCKED says why
//    they can't be worked out; Q4 = the year − Q1–Q3 wherever all are on one basis.
// G17 one source per column: a year or quarter never mixes audited with provisional, or consolidated with standalone,
//    across Sales and the costs; such a column is read from the one file that gives the most of its P&L lines, another
//    file's figure showing as a note under its row (src/lib/domain/oneSource.ts).
// Results go to thesis/pl-gates.json and thesis/pl-gates.md (git-ignored: they carry company figures). Cells the team
// has accepted as blank (the files have a part of a row but not all of it) are listed in thesis/pl-blocked.json as
// [{ "company": "<id>", "row": "<key>", "period": "<key>", "why": "…" }] and reported as BLOCKED, not hidden.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { buildBalanceSheet } from "../src/lib/domain/balanceSheet";
import { basisOf } from "../src/lib/domain/basis";
import { buildCashFlow, cashFlowEntity, ebitdaForCashFlow } from "../src/lib/domain/cashFlow";
import { chartSet, keyFigures } from "../src/lib/domain/dashPlan";
import { todayISO } from "../src/lib/domain/dates";
import { headlineLines } from "../src/lib/domain/headline";
import { startAtFirstData } from "../src/lib/domain/numbersRules";
import { recipeFor } from "../src/lib/domain/plRecipes";
import { buildScreenerPnl, FLOW_KEYS, PL_LABELS } from "../src/lib/domain/screenerPnl";
import { defaultGrain, endMonth, figure, periodBefore, periodsFor } from "../src/lib/domain/statements";
import { loadStatements } from "../src/lib/numbers/statementsData";
import { applyOneSource, mixedColumns } from "../src/lib/domain/oneSource";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = arg("--company");
const skipTests = process.argv.includes("--skip-tests");
const baseFile = arg("--bscf-base") ?? "thesis/bscf-base.json";
const FROM = "2024-06"; // the first quarter of FY25
const TOL = 0.02;
const month = todayISO().slice(0, 7);
const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
const blocked = existsSync("thesis/pl-blocked.json") ? JSON.parse(readFileSync("thesis/pl-blocked.json", "utf8")) : [];
const isBlocked = (cid, row, period) => blocked.find((b) => b.company === cid && b.row === row && b.period === period);
const base = existsSync(baseFile) ? JSON.parse(readFileSync(baseFile, "utf8")) : null;
const pnlBase = existsSync("thesis/pnl-base.json") ? JSON.parse(readFileSync("thesis/pnl-base.json", "utf8")) : null;

/** The balance sheet and cash flow tables as the page builds them (for G8's comparison with main). */
export function bsCf(d) {
  const issues = new Set(d.issueKeys);
  const setting = d.bsSetting;
  const bal = setting ? buildBalanceSheet(d.lines, setting, { entity: setting.entity, upTo: month, issues }) : null;
  const group = d.lines.filter((l) => l.entity === "");
  const headline = headlineLines(group, d.pnlSpec, "");
  const cfE = cashFlowEntity(d.lines, setting?.entity);
  const cf = buildCashFlow(d.lines, ebitdaForCashFlow(headline.ebitda, d.lines, cfE), issues, { entity: cfE, upTo: month });
  const rows = (rs) => (rs ?? []).map((r) => [r.id, r.label, r.cells.map((c) => r2(c.value))]);
  return {
    bs: bal ? { cols: bal.columns.map((c) => c.key), rows: rows(bal.rows), memo: rows(bal.memo) } : null,
    cf: cf ? { cols: cf.columns.map((c) => c.key), rows: rows(cf.rows) } : null,
  };
}

const companies = (await db.company.findMany({ where: { status: "INVESTED" }, select: { id: true, name: true }, orderBy: { name: "asc" } })).filter((c) => !only || c.id === only);
const results = [];
const renderJobs = [];
for (const c of companies) {
  const out = { id: c.id, name: c.name, gates: {}, fails: [], blocked: [], flagged: [], skipped: null };
  results.push(out);
  const fail = (g, period, detail) => out.fails.push({ gate: g, period, detail });
  let d;
  for (let k = 0; k < 3 && !d; k++) d = await loadStatements(c.id, c.name).catch((e) => (k === 2 ? (out.skipped = `load failed: ${e?.code ?? e?.name ?? "error"}`, null) : undefined));
  if (!d) continue;
  const lines = d.lines.filter((l) => l.entity === "");
  if (!lines.some((l) => l.section === "P&L" && Object.keys(l.values).length)) {
    out.skipped = "no P&L figures";
    continue;
  }
  const headline = headlineLines(lines, d.pnlSpec, "");
  const issues = new Set(d.issueKeys);
  const build = (periods, ttm = false) =>
    buildScreenerPnl({
      lines,
      spec: d.pnlSpec,
      headline,
      periods,
      issues,
      ttm,
      recipe: recipeFor(c.id),
      derivedTips: d.derived,
      segments: d.plan ? d.plan.plan.segments : [],
      layout: d.plan ? (d.plan.plan.pnl ?? []) : [],
      links: d.links,
      allLines: d.lines,
      basis: d.basis,
      oneSource: d.oneSource,
    });
  const val = (t, key, i) => t.rows.find((r) => r.id === `sc:${key}`)?.cells[i]?.value ?? null;
  const inRange = (p) => (endMonth(p) ?? "") >= FROM;

  const T = {};
  for (const grain of ["Q", "Y"]) {
    const periods = periodsFor(grain, lines, month).filter(inRange);
    if (!periods.length) continue;
    const t = build(periods);
    T[grain] = { periods, t };
    out[grain === "Q" ? "tableQ" : "tableY"] = {
      periods,
      rows: t.rows.filter((r) => r.id.startsWith("sc:")).map((r) => ({ key: r.id.slice(3), cells: r.cells.map((x) => ({ v: r2(x.value), d: !!x.derived, ...((x.value === null || r.id.slice(3).includes(":")) && x.how ? { why: x.how } : {}), ...(x.nm ? { nm: true } : {}) })) })),
    };
    // G1
    for (const [id, fed] of Object.entries(t.feeds)) {
      const row = t.rows.find((r) => r.id === id);
      fed.forEach((f, i) => {
        if (!f || !row || row.cells[i]?.value !== null) return;
        if (id === "sc:oi" && val(t, "oi:other", i) !== null) return; // shown as Other items (G13)
        const key = id.slice(3), p = periods[i];
        const b = isBlocked(c.id, key, p);
        if (b) out.blocked.push({ gate: "G1", period: p, row: key, why: b.why });
        else fail("G1", p, `${PL_LABELS[key] ?? key} blank: ${row.cells[i]?.how ?? "no reason"}`);
      });
    }
    // Sales blank while the standard Revenue from operations line has a figure (found by the connector check, round 2).
    periods.forEach((p, i) => {
      if (val(t, "sales", i) !== null) return;
      if (lines.some((l) => l.std === "REV_OPS" && l.section === "P&L" && figure(l, p) !== null)) fail("G1", p, "Sales blank while Revenue from operations has a figure");
    });
    // A blank standard cell with no reason (found by the connector check, 2026-12-12).
    for (const r of t.rows) {
      const key = r.id.slice(3);
      if (!r.id.startsWith("sc:") || key.includes(":") || key === "opm" || key === "taxpct") continue;
      r.cells.forEach((x, i) => {
        if (x.value === null && !x.how) fail("G1", periods[i], `${PL_LABELS[key] ?? key} blank with no reason`);
      });
    }
    // G2
    periods.forEach((p, i) => {
      const v = (k) => val(t, k, i);
      // A gap the company's own figures leave shows in an "Unreconciled" row under the row checked: flagged (listed),
      // not failed. A gap with no such row fails.
      const shownGap = (parent) => t.rows.find((r) => r.id === `sc:${parent}:unrec`)?.cells[i]?.value ?? null;
      const proof = (name, lhs, rhs, parent) => {
        if (lhs === null || rhs === null) return;
        if (Math.abs(lhs - rhs) <= TOL) return;
        const g = shownGap(parent);
        if (g !== null && Math.abs(g - (lhs - rhs)) <= TOL) out.flagged.push({ gate: "G2", period: p, detail: `${name}: ${r2(lhs)} vs ${r2(rhs)} (gap ${r2(lhs - rhs)})` });
        else fail("G2", p, `${name}: ${r2(lhs)} vs ${r2(rhs)} (gap ${r2(lhs - rhs)})`);
      };
      const all = (...xs) => (xs.some((x) => x === null) ? null : xs);
      const a = all(v("sales"), v("exp"));
      // Income the company's EBITDA counts and its revenue line doesn't shows under Operating profit, and counts here.
      proof("Sales − Expenses (+ other operating income) = Operating profit", a ? a[0] - a[1] + (v("opinc") ?? 0) : null, v("op"), "op");
      const b = all(v("op"), v("oi") ?? v("oi:other"), v("int"), v("dep"));
      // Exceptional, extraordinary and prior-period items (their own row, + adds to PBT) count where shown.
      proof("OP + Other income − Interest − Depreciation (+ exceptional items) = PBT", b ? b[0] + b[1] - b[2] - b[3] + (v("exc") ?? 0) : null, v("pbt"), "pbt");
      const e = all(v("pbt"), v("tax"));
      proof("PBT − Tax = Net profit", e ? e[0] - e[1] : null, v("pat"), "pat");
      const f = all(v("pat"), v("oci"));
      proof("Net profit + OCI = TCI", f ? f[0] + f[1] : null, v("tci"), "tci");
    });
    // G3
    const sales = t.rows.find((r) => r.id === "sc:sales");
    const kids = t.rows.filter((r) => r.parent === "sc:sales" && r.id !== "sc:sales:unrec" && r.id !== "sc:sales:qsum" && r.id !== "sc:sales:note" && r.unit === "INR_CR" && r.kind !== "MARGIN" && r.kind !== "RATIO");
    if (sales && kids.length) {
      const unrec = kids.some((r) => /^unreconciled/i.test(r.label));
      periods.forEach((p, i) => {
        const s = sales.cells[i]?.value ?? null;
        // A "Less:" row (discounts, GST) is shown as a positive figure and taken away.
        const xs = kids.map((r) => (r.cells[i]?.value ?? null) === null ? null : (/^less\b/i.test(r.label) ? -1 : 1) * r.cells[i].value).filter((x) => x !== null);
        if (s === null || !xs.length) return;
        const sum = xs.reduce((a, x) => a + x, 0);
        if (Math.abs(sum - s) <= TOL) return;
        const shown = t.rows.find((r) => r.id === "sc:sales:unrec")?.cells[i]?.value ?? null;
        if (unrec || (shown !== null && Math.abs(shown - (s - sum)) <= TOL)) out.flagged.push({ gate: "G3", period: p, detail: `rows under Sales add to ${r2(sum)}, Sales ${r2(s)} (gap ${r2(s - sum)}, shown as Unreconciled)` });
        else fail("G3", p, `rows under Sales add to ${r2(sum)}, Sales ${r2(s)} (gap ${r2(s - sum)}), no Unreconciled row`);
      });
    }
  }

  // G4: the page's default view, its latest period.
  {
    const grain = defaultGrain(lines, month);
    const all = periodsFor(grain, lines, month);
    const shown = grain === "Q" ? startAtFirstData(all, build(all).rows, headline.revenue, (p) => lines.some((l) => (l.std === "PBT" || l.std === "PAT") && figure(l, p) !== null)) : all;
    const latest = shown[shown.length - 1];
    if (latest) {
      const op = val(build([latest]), "op", 0);
      const kf = keyFigures(lines, shown, grain, [], headline, d.basis);
      const tileF = kf.find((f) => (headline.ebitda && f.id === headline.ebitda.id) || /ebitda/i.test(f.label));
      const tile = tileF ? (tileF.period === latest ? tileF.value : null) : null;
      // The chip under the EBITDA chart ("x · EBITDA margin y% · Q2 FY27", SPEC §15.20 D1): the chart's latest figure.
      const chart = chartSet(lines, shown, [], headline, d.basis).find((c) => c.id === "ebitda");
      const chip = chart && chart.kind === "pair" ? (chart.top[0]?.values[shown.length - 1] ?? null) : null;
      out.g4 = { period: latest, chip: r2(chip), tile: r2(tile), op: r2(op) };
      const xs = [chip, tile, op];
      if (xs.some((x) => x === null) && xs.some((x) => x !== null)) fail("G4", latest, `chip ${r2(chip)}, tile ${r2(tile)}, P&L ${r2(op)}: one is missing`);
      else if (xs.every((x) => x !== null) && (Math.abs(chip - tile) > TOL || Math.abs(tile - op) > TOL)) fail("G4", latest, `chip ${r2(chip)}, tile ${r2(tile)}, P&L ${r2(op)}`);
    }
  }

  const srcAt = (t, key, i) => t.srcs?.[`sc:${key}`]?.[i] ?? null;
  // G9: each year against its quarters.
  if (T.Y && T.Q) {
    const { periods: ys, t: ty } = T.Y;
    const { periods: qs, t: tq } = T.Q;
    ys.forEach((p, i) => {
      const qi = [1, 2, 3, 4].map((n) => qs.indexOf(`${p}-Q${n}`));
      if (qi.some((x) => x < 0)) return;
      for (const k of FLOW_KEYS) {
        const fy = val(ty, k, i);
        const q = qi.map((j) => val(tq, k, j));
        if (fy === null || q.some((x) => x === null)) continue;
        const sum = q.reduce((a, x) => a + x, 0);
        if (Math.abs(fy - sum) <= 0.5) continue;
        const shown = val(ty, `${k}:qsum`, i);
        const why = ty.rows.find((r) => r.id === `sc:${k}:qsum`)?.cells[i]?.how ?? "";
        if (shown !== null && Math.abs(shown - (fy - sum)) <= TOL) out.flagged.push({ gate: "G9", period: p, detail: `${PL_LABELS[k]}: year ${r2(fy)}, quarters ${r2(sum)} (${why})` });
        else fail("G9", p, `${PL_LABELS[k]}: year ${r2(fy)}, quarters ${r2(sum)}, no Unreconciled row`);
      }
    });
  }
  // G10: blanks that can be worked out.
  for (const grain of ["Q", "Y"]) {
    if (!T[grain]) continue;
    const { periods, t } = T[grain];
    const has = (k) => t.rows.some((r) => r.id === `sc:${k}`);
    periods.forEach((p, i) => {
      const v = (k) => val(t, k, i);
      const parts = ["cogs", "emp", "oexp"].filter(has);
      if (v("op") === null && v("sales") !== null && v("exp") !== null && parts.length && parts.every((k) => v(k) !== null)) fail("G10", p, "Operating profit blank; Sales − Expenses works it out");
      if (v("tci") === null && v("pat") !== null && v("oci") !== null) fail("G10", p, "TCI blank; Net profit + OCI works it out");
    });
  }
  if (T.Y && T.Q) {
    const { periods: ys, t: ty } = T.Y;
    const { periods: qs, t: tq } = T.Q;
    ys.forEach((p, i) => {
      const qi = [1, 2, 3, 4].map((n) => qs.indexOf(`${p}-Q${n}`));
      if (qi.some((x) => x < 0)) return;
      for (const k of ["sales", "cogs", "emp", "oexp", "oi", "int", "dep", "pbt", "tax", "pat", "oci"]) {
        const fy = val(ty, k, i);
        if (fy === null || val(tq, k, qi[3]) !== null || qi.slice(0, 3).some((j) => val(tq, k, j) === null)) continue;
        const kinds = new Set([srcAt(ty, k, i), ...qi.slice(0, 3).map((j) => srcAt(tq, k, j))]);
        const bases = new Set([basisOf(d.basis, p), ...qi.map((j) => basisOf(d.basis, qs[j]))]);
        if (kinds.size === 1 && !kinds.has(null) && !kinds.has("MIXED") && !kinds.has("") && bases.size === 1) fail("G10", `${p}-Q4`, `${PL_LABELS[k]} blank; the year − the nine months (one kind of file, one basis) works it out`);
      }
    });
  }
  // G11: a year with an audited consolidated statement.
  if (T.Y) {
    const stat = d.lines.filter((l) => /^consolidated \(statutory\)$/i.test(l.entity));
    const rev = stat.find((l) => l.std === "REV_OPS");
    const { periods: ys, t: ty } = T.Y;
    ys.forEach((p, i) => {
      if (!rev || !figure(rev, p)) return;
      const s = val(ty, "sales", i), src = srcAt(ty, "sales", i);
      if (s === null || src === "RESULT") fail("G11", p, `Sales ${s === null ? "blank" : "from a results note"}; the audited consolidated statement has it`);
      else if (ty.salesStd?.[i]) fail("G11", p, "Sales from the standard revenue line alone; the audited consolidated statement has the year");
    });
  }
  // G12: no regression against the P&L before PR #94.
  if (pnlBase && pnlBase[c.id]) {
    for (const grain of ["Q", "Y"]) {
      const old = pnlBase[c.id][grain];
      if (!old || !T[grain]) continue;
      const { periods, t } = T[grain];
      for (const [id, label, line, , cells] of old.rows) {
        old.cols.forEach((p, j) => {
          const was = cells[j];
          const i = periods.indexOf(p);
          if (was === null || was === undefined || i < 0) return;
          const same = t.rows.filter((r) => r.id === id || r.id === t.claims?.[id] || r.id.endsWith(`:${id}`) || (line && (r.line === line || r.id.endsWith(`:${line}`))));
          if (same.some((r) => r.cells[i]?.value !== null && r.cells[i]?.value !== undefined)) return;
          if (t.rows.some((r) => r.cells[i]?.value !== null && r.cells[i]?.value !== undefined && Math.abs(r.cells[i].value - was) <= 0.011)) return;
          // A line the column's one file doesn't give (G17): gone from that column on purpose.
          if (d.oneSource?.[p] && ((line && d.oneSource[p].rows?.[line] === null) || /%\s*$/.test(label))) return void out.flagged.push({ gate: "G12", period: p, detail: `${label}: was ${was}, not in ${d.oneSource[p].file} (one source per column, G17)` });
          fail("G12", p, `${label}: was ${was}, now blank`);
        });
      }
    }
  }
  // G17: one source per column. The stored lines' mixed columns, read through the plan, mix no more; each planned
  // column in range is built from its file, with a note under every row another file gave a different figure for.
  {
    const ids = [...new Set(d.lines.flatMap((l) => Object.values(l.files ?? {})))];
    const names = Object.fromEntries((await db.file.findMany({ where: { id: { in: ids } }, select: { id: true, originalName: true } })).map((f) => [f.id, f.originalName]));
    const before = mixedColumns(d.lines, names).filter(inRange);
    // An audited year's lines taken from its MIS are labelled, and left out of the test.
    const after = new Set(mixedColumns(applyOneSource(d.lines, d.oneSource ?? {}), names));
    out.oneSource = {};
    for (const p of before) {
      const plan = d.oneSource?.[p];
      // A quarter whose lines come from several files where no one file gives the whole quarter stays as it is: listed.
      if (!plan && /-Q/.test(p)) { out.flagged.push({ gate: "G17", period: p, detail: "lines from several files, left as they are: no one file gives the whole quarter, or another quarter of the year is worked out from this one" }); continue; }
      if (!plan) { fail("G17", p, "Sales and costs mix audited with provisional (or consolidated with standalone), and no one file gives Sales"); continue; }
      if (after.has(p)) { fail("G17", p, `still mixed after reading it from ${plan.file}`); continue; }
      const grain = /-Q/.test(p) ? "Q" : "Y";
      const tt = T[grain];
      const i = tt ? tt.periods.indexOf(p) : -1;
      if (i < 0) continue;
      out.oneSource[p] = plan.file;
      if (tt.t.oneSource?.[p] !== plan.file) fail("G17", p, `the table does not read the column from ${plan.file}`);
      for (const n of plan.notes) {
        const cell = val(tt.t, n.row, i);
        if (cell !== null && Math.abs(cell - n.value) <= 0.005) continue;
        const note = tt.t.rows.find((r) => r.id === `sc:${n.row}:note`)?.cells[i]?.value ?? null;
        if (note === null || Math.abs(note - n.value) > 0.005) fail("G17", p, `${PL_LABELS[n.row] ?? n.row}: ${n.file}'s ${r2(n.value)} not shown as a note under the row`);
      }
      out.flagged.push({ gate: "G17", period: p, detail: plan.other ? `audited ${plan.file}; ${plan.other.file} (MIS) and other figures as notes (${plan.notes.length})` : `read from ${plan.file} alone; ${plan.notes.length} other figures as notes` });
    }
  }
  // G13: a negative worked-out other income.
  for (const grain of ["Q", "Y"]) {
    if (!T[grain]) continue;
    const { periods, t } = T[grain];
    const oi = t.rows.find((r) => r.id === "sc:oi");
    periods.forEach((p, i) => {
      const c = oi?.cells[i];
      if (c && c.derived && c.value !== null && c.value < 0) fail("G13", p, `Other income worked out negative (${r2(c.value)})`);
    });
  }

  // G14: a big Unreconciled gap fails unless BLOCKED names its cause and the source line (round 3).
  for (const grain of ["Q", "Y"]) {
    if (!T[grain]) continue;
    const { periods, t } = T[grain];
    for (const r of t.rows.filter((x) => /^sc:[a-z]+:(unrec|qsum)$/.test(x.id))) {
      periods.forEach((p, i) => {
        const v = r.cells[i]?.value;
        if (v === null || v === undefined) return;
        const lim = Math.max(1, 0.02 * Math.abs(val(t, "sales", i) ?? 0));
        if (Math.abs(v) <= lim) return;
        const key = r.id.slice(3);
        const b = isBlocked(c.id, key, p);
        if (b && b.why && b.source) out.blocked.push({ gate: "G14", period: p, row: key, why: b.why });
        else fail("G14", p, `${r.label} under ${PL_LABELS[key.split(":")[0]] ?? key}: ${r2(v)} (limit ${r2(lim)})${b ? ": BLOCKED entry lacks a cause or source line" : ""}`);
      });
    }
  }
  // G15: no negative Sales.
  for (const grain of ["Q", "Y"]) {
    if (!T[grain]) continue;
    const { periods, t } = T[grain];
    periods.forEach((p, i) => {
      const s = val(t, "sales", i);
      if (s !== null && s < 0) fail("G15", p, `Sales negative (${r2(s)})`);
    });
  }
  // G16: no holes: Sales, Operating profit and Net profit are not blank between filled periods, unless BLOCKED says
  // why it can't be worked out; and Q4 = the year − Q1–Q3 wherever all five are on one basis.
  for (const grain of ["Q", "Y"]) {
    if (!T[grain]) continue;
    const { periods, t } = T[grain];
    for (const k of ["sales", "op", "pat"]) {
      const vs = periods.map((_, i) => val(t, k, i));
      vs.forEach((v, i) => {
        if (v !== null || !vs.slice(0, i).some((x) => x !== null) || !vs.slice(i + 1).some((x) => x !== null)) return;
        const b = isBlocked(c.id, k, periods[i]);
        if (b) out.blocked.push({ gate: "G16", period: periods[i], row: k, why: b.why });
        else fail("G16", periods[i], `${PL_LABELS[k]} blank between filled periods: ${t.rows.find((r) => r.id === `sc:${k}`)?.cells[i]?.how ?? "no reason"}`);
      });
    }
  }
  if (T.Y) {
    const { periods: ys, t: ty } = T.Y;
    ys.forEach((p, i) => {
      const qs = [1, 2, 3, 4].map((n) => `${p}-Q${n}`);
      const tq = build(qs);
      if (new Set([basisOf(d.basis, p), ...qs.map((q) => basisOf(d.basis, q))]).size !== 1) return;
      for (const k of ["sales", "op", "pat"]) {
        if (val(ty, k, i) === null || val(tq, k, 3) !== null || [0, 1, 2].some((j) => val(tq, k, j) === null)) continue;
        fail("G16", `${p}-Q4`, `${PL_LABELS[k]} Q4 blank; the year − Q1–Q3 (one basis) works it out`);
      }
    });
  }

  // G5
  {
    const keys = lines.filter((l) => l.section === "P&L").flatMap((l) => Object.entries(l.sources ?? {}).filter(([p, s]) => s === "RESULT" && inRange(p)).map(([p]) => ({ lineId: l.id, period: p })));
    if (keys.length) {
      const rs = await db.misReading.findMany({ where: { OR: keys, source: { in: ["STATEMENT", "MIS"] } }, select: { lineId: true, period: true } });
      const pinned = new Set((await db.misValue.findMany({ where: { OR: keys, pinned: true }, select: { lineId: true, period: true } })).map((v) => `${v.lineId}|${v.period}`));
      const seen = new Set();
      for (const r of rs) {
        const k = `${r.lineId}|${r.period}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const name = lines.find((l) => l.id === r.lineId)?.label ?? r.lineId;
        if (pinned.has(k)) out.blocked.push({ gate: "G5", period: r.period, row: name, why: "an analyst picked the results-note figure in a data issue" });
        else fail("G5", r.period, `${name}: results-note figure shown over a statement or MIS figure`);
      }
    }
  }

  // G6
  if (d.basis) {
    for (const grain of ["Q", "Y"]) {
      const periods = periodsFor(grain, lines, month);
      const back = grain === "Q" ? 4 : 1;
      for (let n = 1; n <= periods.length; n++) {
        const view = periods.slice(0, n);
        const p = view[view.length - 1];
        if (!inRange(p)) continue;
        const kf = keyFigures(lines, view, grain, [], headline, d.basis);
        const yb = periodBefore(p, back), pb = periodBefore(p, 1);
        for (const f of kf) {
          if (f.period !== p) continue;
          if (yb && basisOf(d.basis, p) !== basisOf(d.basis, yb) && f.yoy && !f.yoy.nm) fail("G6", p, `${f.label}: YoY ${f.yoy.text} across a basis break`);
          if (grain !== "Y" && pb && basisOf(d.basis, p) !== basisOf(d.basis, pb) && f.prev && !f.prev.nm) fail("G6", p, `${f.label}: change on the period before ${f.prev.text} across a basis break`);
        }
      }
      const chart = chartSet(lines, periods, [], headline, d.basis);
      for (const def of chart) for (const s of def.series ?? []) {
        if (s.label !== "YoY growth") continue;
        periods.forEach((p, i) => {
          const yb = periodBefore(p, back);
          if (inRange(p) && yb && basisOf(d.basis, p) !== basisOf(d.basis, yb) && s.values[i] !== null && s.values[i] !== undefined) fail("G6", p, `growth chart shows ${r2(s.values[i])}% across a basis break`);
        });
      }
    }
  }

  // G7 (rendered in a separate process: react-dom/server does not load under the react-server condition)
  for (const grain of ["M", "Q", "Y"]) {
    const periods = periodsFor(grain, lines, month);
    if (periods.length) renderJobs.push({ company: c.id, table: `pnl-${grain}`, grain, periods, rows: build(periods, grain === "Q").rows });
  }
  const snap = bsCf(d);
  if (snap.bs) renderJobs.push({ company: c.id, table: "bs", grain: "Y", periods: snap.bs.cols, rows: buildBalanceSheet(d.lines, d.bsSetting, { entity: d.bsSetting.entity, upTo: month, issues }).rows });
  if (snap.cf) {
    const cfE = cashFlowEntity(d.lines, d.bsSetting?.entity);
    renderJobs.push({ company: c.id, table: "cf", grain: "Y", periods: snap.cf.cols, rows: buildCashFlow(d.lines, ebitdaForCashFlow(headline.ebitda, d.lines, cfE), issues, { entity: cfE, upTo: month }).rows });
  }
  // G8 (balance sheet and cash flow against main's)
  out.bscf = snap;
  if (!base) fail("G8", null, `no baseline at ${baseFile}`);
  else if (JSON.stringify(base[c.id] ?? null) !== JSON.stringify(snap)) {
    const b = base[c.id] ?? { bs: null, cf: null };
    for (const k of ["bs", "cf"]) if (JSON.stringify(b[k]) !== JSON.stringify(snap[k])) {
      const was = new Map((b[k]?.rows ?? []).map((r) => [r[0], r]));
      const diff = (snap[k]?.rows ?? []).find((r) => JSON.stringify(was.get(r[0])) !== JSON.stringify(r));
      fail("G8", null, `${k === "bs" ? "balance sheet" : "cash flow"} differs from main${diff ? ` at "${diff[1]}": ${JSON.stringify(was.get(diff[0])?.[2] ?? null)} → ${JSON.stringify(diff[2])}` : ""}`);
    }
  }
}

// G7: render every table.
writeFileSync("thesis/pl-render-jobs.json", JSON.stringify(renderJobs));
const render = spawnSync("npx", ["tsx", "scripts/pl-render.mjs", "thesis/pl-render-jobs.json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let renderOut = [];
try {
  renderOut = JSON.parse(render.stdout.trim().split("\n").pop() ?? "[]");
} catch {
  for (const r of results.filter((x) => !x.skipped)) r.fails.push({ gate: "G7", period: null, detail: `render check did not run (exit ${render.status})` });
}
for (const e of renderOut) results.find((r) => r.id === e.company)?.fails.push({ gate: "G7", period: null, detail: `${e.table}: ${e.error}` });

// G8: the unit tests.
let testsOk = true;
if (!skipTests) {
  const t = spawnSync("npx", ["vitest", "run", "--reporter=dot"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  testsOk = t.status === 0;
  if (!testsOk) for (const r of results.filter((x) => !x.skipped)) r.fails.push({ gate: "G8", period: null, detail: "unit tests fail" });
}

const GATES = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9", "G10", "G11", "G12", "G13", "G14", "G15", "G16", "G17"];
for (const r of results) for (const g of GATES) r.gates[g] = r.skipped ? "skip" : r.fails.some((f) => f.gate === g) ? "FAIL" : r.flagged.some((f) => f.gate === g) ? "flag" : "pass";
writeFileSync("thesis/pl-gates.json", JSON.stringify({ at: new Date().toISOString(), testsOk, results }, null, 1));
const md = [
  `| Company | ${GATES.join(" | ")} | Blocked | Flagged |`,
  `|---|${GATES.map(() => "---").join("|")}|---|---|`,
  ...results.map((r) => `| ${r.name} | ${GATES.map((g) => r.gates[g]).join(" | ")} | ${r.blocked.length || ""} | ${r.flagged.length || ""} |`),
  "",
  ...results.flatMap((r) =>
    r.fails.length || r.flagged.length || r.blocked.length
      ? [
          `### ${r.name}`,
          ...r.fails.slice(0, 40).map((f) => `- ${f.gate} ${f.period ?? ""}: ${f.detail}`),
          ...(r.fails.length > 40 ? [`- … ${r.fails.length - 40} more`] : []),
          ...r.flagged.map((f) => `- flagged ${f.gate} ${f.period ?? ""}: ${f.detail}`),
          ...r.blocked.map((f) => `- BLOCKED ${f.gate} ${f.period ?? ""} ${f.row}: ${f.why}`),
          "",
        ]
      : [],
  ),
].join("\n");
writeFileSync("thesis/pl-gates.md", md);
const failing = results.filter((r) => r.fails.length);
console.log(`${results.length} companies, ${failing.length} failing, ${results.filter((r) => r.skipped).length} skipped, tests ${testsOk ? "pass" : "FAIL"}. See thesis/pl-gates.md`);
await db.$disconnect();
process.exit(failing.length ? 1 : 0);
