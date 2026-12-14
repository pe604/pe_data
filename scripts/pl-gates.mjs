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
// G19 every subtotal is its children within 0.02, every period, else a named Unreconciled row shows the gap (Company
//    view levels and cost blocks; the standard Expenses and its three rows).
// G20 one EBITDA: the Company view's EBITDA = the standard Operating profit = the header chip, every period.
// G21 no margin level the company's own P&L setting doesn't have.
// G22 segment parts add up to revenue (or an Unreconciled row shows the gap); growth rows are n.m. across a basis break;
//    TTM only on one basis.
// G23 every cost row and drill-down row has its % of revenue; % rows are ratios of the sums.
// G24 extras only with their inputs: free cash flow only with a cash flow; working capital days and ROCE only where the
//    balance sheet has the period; growth boxes only where the years exist.
// G25 no split or cost line in a column's file missing from that column's view (P&L, cost +, Segments, Business KPIs).
// G26 no Unreconciled row equal (within 0.05) to a stored money line of that period that shows nowhere in the column.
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
import { keyFigures } from "../src/lib/domain/dashPlan";
import { todayISO } from "../src/lib/domain/dates";
import { headlineLines } from "../src/lib/domain/headline";
import { startAtFirstData } from "../src/lib/domain/numbersRules";
import { recipeFor } from "../src/lib/domain/plRecipes";
import { buildScreenerPnl, FLOW_KEYS, PL_LABELS } from "../src/lib/domain/screenerPnl";
import { defaultGrain, endMonth, figure, partialQuarter, periodBefore, periodsFor, profitAt } from "../src/lib/domain/statements";
import { loadStatements } from "../src/lib/numbers/statementsData";
import { applyOneSource, mixedColumns } from "../src/lib/domain/oneSource";
import { alignHeadline, companyLevels, pnlViewModel, VIEW_TIE } from "../src/lib/domain/numbersView";
import { buildRatios } from "../src/lib/domain/statements";
import { withBalanceMemo } from "../src/lib/domain/balanceSheet";
import { partSpec } from "../src/lib/domain/screenerPnl";
const SPEC_OVERRIDE = (() => {
  const k = process.argv.indexOf("--spec-override");
  return k > 0 && process.argv[k + 1] ? JSON.parse(readFileSync(process.argv[k + 1], "utf8")) : {};
})();

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = arg("--company");
const skipTests = process.argv.includes("--skip-tests");
const baseFile = arg("--bscf-base") ?? "thesis/bscf-base.json";
const FROM = "0000-00"; // every period shown (2026-12-14: no longer from FY25 only)
const TOL = 0.02;
const month = todayISO().slice(0, 7);
const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
const blocked = existsSync("thesis/pl-blocked.json") ? JSON.parse(readFileSync("thesis/pl-blocked.json", "utf8")) : [];
const isBlocked = (cid, row, period) => blocked.find((b) => b.company === cid && b.row === row && b.period === period);
const base = existsSync(baseFile) ? JSON.parse(readFileSync(baseFile, "utf8")) : null;
const pnlBase = existsSync("thesis/pnl-base.json") ? JSON.parse(readFileSync("thesis/pnl-base.json", "utf8")) : null;

/** Whether a row sits under another (by parents). */
function isUnder(rows, r, id) {
  const byId = new Map(rows.map((x) => [x.id, x]));
  for (let cur = r, k = 0; cur && k < 20; k++) {
    if (cur.parent === id) return true;
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return false;
}
/** Whether a row sits under a margin level (a level's own parts, as Stay and F&B under gross margin). */
function isUnderKey(rows, r) {
  const byId = new Map(rows.map((x) => [x.id, x]));
  for (let cur = r.parent ? byId.get(r.parent) : undefined, k = 0; cur && k < 20; k++) {
    if (cur.key) return true;
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return false;
}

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
  // A dry run of P&L setting changes before they are written: --spec-override <file> ({ companyId: spec }).
  if (SPEC_OVERRIDE[c.id]) d = { ...d, pnlSpec: SPEC_OVERRIDE[c.id] };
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
  // The page's headline series (tiles, chip): the P&L's own Sales and Operating profit for one-source columns (G20).
  const shownHead = (() => {
    const plan = Object.keys(d.oneSource ?? {}).filter((p) => /^FY\d{2}(-Q[1-4])?$/.test(p));
    const cols1 = {};
    for (const g of ["Y", "Q"]) {
      const ps = periodsFor(g, lines, month);
      if (!ps.length) continue;
      const t = build(ps);
      ps.forEach((p, i) => (cols1[p] = { op: val(t, "op", i), sales: val(t, "sales", i), strict: true }));
    }
    for (const ps of [plan.filter((p) => !p.includes("-Q")).sort(), plan.filter((p) => p.includes("-Q")).sort()]) {
      if (!ps.length) continue;
      const t = build(ps);
      ps.forEach((p, i) => (cols1[p] = { op: val(t, "op", i), sales: val(t, "sales", i), strict: true }));
    }
    return alignHeadline(headline, cols1) ?? headline;
  })();
  const inRange = (p) => (endMonth(p) ?? "") >= FROM;

  const T = {};
  for (const grain of ["Q", "Y"]) {
    const every = periodsFor(grain, lines, month).filter(inRange);
    // As the page: the quarterly view starts at the first quarter with revenue (startAtFirstData).
    const periods = grain === "Q" && every.length ? startAtFirstData(every, build(every).rows, headline.revenue, profitAt(lines)) : every;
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
      // The share of joint ventures and associates (its own row) counts too (2026-12-14).
      proof("OP + Other income − Interest − Depreciation (+ exceptional items, + share of joint ventures) = PBT", b ? b[0] + b[1] - b[2] - b[3] + (v("exc") ?? 0) + (v("jv") ?? 0) : null, v("pbt"), "pbt");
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
    const shown = grain === "Q" ? startAtFirstData(all, build(all).rows, headline.revenue, profitAt(lines)) : all;
    const latest = shown[shown.length - 1];
    if (latest) {
      const op = val(build([latest]), "op", 0);
      const kf = keyFigures(lines, shown, grain, [], shownHead, d.basis);
      const tileF = kf.find((f) => (shownHead.ebitda && f.id === shownHead.ebitda.id) || /ebitda/i.test(f.label));
      const tile = tileF ? (tileF.period === latest ? tileF.value : null) : null;
      // The header chip (the page's one EBITDA series, SPEC §15.20 D1; the Charts section moved to Analyse on 2026-12-14).
      const chip = shownHead.ebitda ? (figure(shownHead.ebitda, latest)?.value ?? null) : null;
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
          const bl = isBlocked(c.id, `g12:${label}`, p);
          if (bl) return void out.blocked.push({ gate: "G12", period: p, row: label, why: bl.why });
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
      // The growth chart moved to Analyse (2026-12-14); the P&L's growth rows are checked under G22.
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
  // G19–G24: the P&L as the page shows it (numbersView.pnlViewModel), both views, quarterly and annual.
  {
    const lv = companyLevels(d.pnlSpec, lines);
    const recipe = recipeFor(c.id);
    const flow = d.flowMap && d.flowMap !== "unreadable" ? d.flowMap : null;
    const company = lv && d.pnlSpec ? { spec: d.pnlSpec, lines: d.oneSource && Object.keys(d.oneSource).length ? applyOneSource(lines, d.oneSource) : lines, part: recipe?.part ? { spec: partSpec(d.pnlSpec, recipe.part.suffix), until: recipe.part.until } : null, steps: flow?.steps ?? [] } : null;
    const specIds = new Set(d.pnlSpec ? (function ids(rs) { return rs.flatMap((r) => [r.id, ...ids(r.children ?? []), ...ids(r.other ?? [])]); })(d.pnlSpec.rows) : []);
    const quartersAll = periodsFor("Q", lines, month);
    out.views = {};
    const qViews = {};
    for (const grain of ["Q", "Y"]) {
      if (!T[grain]) continue;
      const allP = periodsFor(grain, lines, month);
      // The partial quarter's column, as the page shows it (its label stays; no growth, never in TTM)
      const pq = grain === "Q" ? partialQuarter(lines, month) : null;
      const cols = [...T[grain].periods, ...(pq ? [pq.key] : [])];
      const gViews = [];
      for (const view of company ? ["company", "standard"] : ["standard"]) {
        const m = pnlViewModel({ build: (ps, ttm) => build(ps, ttm), cols, periods: allP, partialKey: pq?.key ?? null, grain, basis: d.basis, quarters: grain === "Y" ? quartersAll : [], view, company, issues, lines, oneSource: d.oneSource, fileNames: d.fileNames ?? {}, splits: flow?.splits ?? [] });
        const tag = `${view}-${grain}`;
        if (grain === "Q") qViews[view] = { m, cols };
        out.views[tag] = { rows: m.rows.length, segments: m.segments.map((x) => x.label), ttm: m.ttm, boxes: m.boxes.length };
        renderJobs.push({ company: c.id, table: `pnl-${tag}`, grain, periods: cols, rows: m.rows, ttm: m.ttm, sources: m.sources, segments: m.segments, memos: m.memos });
        const R = (id) => m.rows.find((r) => r.id === id);
        const v = (r, i) => { const x = r?.cells[i]?.value; return x === null || x === undefined ? null : x; };
        const sales = m.std.find((r) => r.id === "sc:sales");
        // G19
        if (view === "company") {
          const top = m.rows.filter((r) => r.depth === 0 && r.kind !== "MARGIN");
          const firstBelow = top.findIndex((r) => r.id === "sc:oi" || r.id.startsWith("sc:"));
          const walk = firstBelow < 0 ? top : top.slice(0, firstBelow);
          cols.forEach((p, i) => {
            let level = walk[0];
            let costs = [];
            // A level that is one part of revenue (":base") starts the walk again; a block "(its own block, added)" is
            // another business's EBITDA, added on the way to EBITDA.
            const ADDED = /\(its own block, added\)$/;
            for (const r of walk.slice(1)) {
              if (r.key && r.id.endsWith(":base")) {
                level = r;
                costs = [];
              } else if (r.key) {
                const L = v(r, i), P = v(level, i);
                if (L !== null && P !== null) {
                  const g = P - costs.reduce((a, x) => a + (ADDED.test(x.label) ? -1 : 1) * (v(x, i) ?? 0), 0) - L;
                  if (Math.abs(g) > VIEW_TIE) fail("G19", p, `${view}: ${level.label} less costs vs ${r.label} off by ${r2(g)} with no Unreconciled row`);
                }
                level = r;
                costs = [];
              } else costs.push(r);
            }
            for (const b of walk.filter((r) => !r.key && r.children.length && !ADDED.test(r.label))) {
              const kids = b.children.map((id) => R(id)).filter((k) => k && k.label !== "Other breakdowns" && k.unit === "INR_CR");
              const B = v(b, i);
              if (B === null || kids.every((k) => v(k, i) === null)) continue;
              const g = B - kids.reduce((a, k) => a + (v(k, i) ?? 0), 0);
              if (Math.abs(g) > VIEW_TIE) fail("G19", p, `${view}: ${b.label} vs its lines off by ${r2(g)} with no Unreconciled row`);
            }
          });
        }
        {
          const exp = m.std.find((r) => r.id === "sc:exp");
          const parts = ["sc:cogs", "sc:emp", "sc:oexp"].map((id) => m.std.find((r) => r.id === id));
          cols.forEach((p, i) => {
            const E = v(exp, i);
            const vs = parts.map((x) => v(x, i));
            if (E === null || vs.some((x) => x === null)) return;
            const g = E - vs.reduce((a, x) => a + x, 0);
            const noted = m.std.some((r) => r.parent === "sc:exp" && /unreconciled|other source|note/i.test(r.label + r.id) && v(r, i) !== null);
            if (Math.abs(g) > VIEW_TIE && !noted) fail("G19", p, `standard: Expenses vs its three rows off by ${r2(g)}`);
          });
        }
        // G20: the standard Operating profit is the header chip's figure, every period (every company).
        if (view === "standard") {
          const op = m.std.find((r) => r.id === "sc:op");
          cols.forEach((p, i) => {
            const o = v(op, i);
            const chip = shownHead.ebitda ? (figure(shownHead.ebitda, p)?.value ?? null) : null;
            if (o !== null && chip !== null && Math.abs(o - chip) > VIEW_TIE) fail("G20", p, `Operating profit ${r2(o)} vs header chip ${r2(chip)}`);
          });
        }
        if (view === "company") {
          const ebitdaRow = [...m.rows].reverse().find((r) => r.key && r.depth === 0 && r.id.startsWith("co:") && r.kind !== "MARGIN");
          const op = m.std.find((r) => r.id === "sc:op");
          cols.forEach((p, i) => {
            const e = v(ebitdaRow, i), o = v(op, i);
            if ((e === null) !== (o === null)) fail("G20", p, `Company view EBITDA ${r2(e)} vs Operating profit ${r2(o)}: one is missing`);
            else if (e !== null && Math.abs(e - o) > VIEW_TIE) fail("G20", p, `Company view EBITDA ${r2(e)} vs Operating profit ${r2(o)}`);
          });
          // G21
          for (const r of m.rows.filter((x) => x.key && x.id.startsWith("co:")))
            if (!specIds.has(r.id.slice(3).replace(/:base$/, ""))) fail("G21", null, `${r.label}: a level the company's P&L setting doesn't have`);
        }
        // G22
        // Every segment menu: the parts plus the Unallocated row are the base (revenue, or the line they split) in every
        // period; the Unallocated row is the base less the parts (never a stored balancing line among the parts).
        for (const sm of m.segments) {
          for (const x of sm.parts) if (/^unallocated\b|^unreconciled|\bbalancing\b/i.test(x.label)) fail("G22", null, `segments by ${sm.label}: "${x.label}" is a balancing line shown as a part`);
          cols.forEach((p, i) => {
            const s = sm.base.cells[i]?.value ?? null;
            const ps = sm.parts.map((x) => x.cells[i]?.value ?? null);
            if (s === null || ps.every((x) => x === null)) return;
            const gap = s - ps.reduce((a, x) => a + (x ?? 0), 0);
            const u = sm.unrec?.[i]?.value ?? null;
            if (Math.abs(gap) > VIEW_TIE && u === null) fail("G22", p, `${sm.base.label} by ${sm.label}: parts off by ${r2(gap)} with no Unallocated row`);
            else if (u !== null && Math.abs(gap - u) > VIEW_TIE) fail("G22", p, `${sm.base.label} by ${sm.label}: Unallocated ${r2(u)} but ${sm.base.label.toLowerCase()} less the parts is ${r2(gap)}`);
          });
        }
        if (pq) {
          const pi = cols.indexOf(pq.key);
          for (const r of m.rows.filter((x) => /:growth$/.test(x.id))) if (v(r, pi) !== null) fail("G22", pq.key, `${r.label}: growth shown for the part quarter`);
          for (const sm of m.segments) for (const x of sm.parts) if ((x.growth?.[pi]?.value ?? null) !== null) fail("G22", pq.key, `${sm.label} ${x.label}: growth shown for the part quarter`);
        }
        const growthRows = [...m.rows.filter((r) => /:growth$/.test(r.id)).map((r) => [r.label, r.cells]), ...m.segments.flatMap((sm) => sm.parts.map((x) => [`${sm.label} ${x.label}`, x.growth ?? []]))];
        for (const [label, cells] of growthRows)
          cols.forEach((p, i) => {
            const prev = periodBefore(p, grain === "Q" ? 4 : 1);
            const c0 = cells[i];
            if (prev && basisOf(d.basis, p) !== basisOf(d.basis, prev) && c0?.value !== null && c0?.value !== undefined) fail("G22", p, `${label}: growth ${r2(c0.value)}% across a basis break`);
          });
        // TTM: the annual view's only; there, Sales, Operating profit and the view's revenue and EBITDA rows have it,
        // and OPM and each level's % are ratios of the TTM sums.
        if (grain !== "Y" && (m.ttm || m.rows.some((r) => r.ttm !== null && r.ttm !== undefined))) fail("G22", null, `TTM shown in the ${grain === "Q" ? "quarterly" : "monthly"} view`);
        if (m.ttm && grain === "Y") {
          const T = (id) => m.rows.find((r) => r.id === id)?.ttm ?? m.std.find((r) => r.id === id)?.ttm ?? null;
          if (T("sc:sales") === null) fail("G22", null, "annual TTM shown with no Sales");
          // Each money row: where the quarterly view has all four of the TTM's quarters, TTM is their sum.
          const qv = qViews[view];
          const qsTtm = qv ? (() => { const full = qv.cols.filter((p) => /^FY\d{2}-Q[1-4]$/.test(p)); const S = qv.m.std.find((r) => r.id === "sc:sales"); let e = full.length - 1; while (e >= 0 && v(S, qv.cols.indexOf(full[e])) === null) e--; return e >= 3 ? full.slice(e - 3, e + 1) : null; })() : null;
          if (qv && qsTtm) {
            for (const r of m.rows.filter((x) => x.unit === "INR_CR" && (x.kind === "FLOW" || x.kind === "MARGIN") && !/:(growth|note|unrec|qsum)$/.test(x.id))) {
              const qr = qv.m.rows.find((x) => x.id === r.id);
              if (!qr) continue;
              const vs = qsTtm.map((q) => v(qr, qv.cols.indexOf(q)));
              if (vs.some((x) => x === null)) continue;
              const sum = vs.reduce((a, x) => a + x, 0);
              if (r.ttm === null || r.ttm === undefined) fail("G22", null, `annual TTM blank for ${r.label} (its four quarters add to ${r2(sum)})`);
              else if (Math.abs(r.ttm - sum) > VIEW_TIE) fail("G22", null, `annual TTM for ${r.label} ${r2(r.ttm)} vs its four quarters ${r2(sum)}`);
            }
          }
          const opm = T("sc:opm"), so = T("sc:op"), ss = T("sc:sales");
          if (opm !== null && so !== null && ss) { if (Math.abs(opm - (so / ss) * 100) > 0.05) fail("G23", null, `TTM OPM ${r2(opm)} is not Operating profit ÷ Sales (${r2((so / ss) * 100)})`); }
          const rev0 = m.rows[0];
          for (const r of m.rows.filter((x) => x.owner && x.unit === "PCT" && x.ttm !== null && x.ttm !== undefined)) {
            const o2 = m.rows.find((x) => x.id === r.owner)?.ttm;
            if (o2 !== null && o2 !== undefined && rev0?.ttm && Math.abs(r.ttm - (o2 / rev0.ttm) * 100) > 0.05) fail("G23", null, `TTM ${r.label} is not a ratio of the sums`);
          }
        }
        // G23
        const costRow = (r) => r.unit === "INR_CR" && r.kind === "FLOW" && !r.key && !/:(note|unrec|qsum|growth|before)$/.test(r.id) && r.label !== "Other breakdowns" && r.id !== "sc:exp:own" &&
          (view === "standard" ? r.id === "sc:exp" || ["sc:cogs", "sc:emp", "sc:oexp"].includes(r.id) || isUnder(m.rows, r, "sc:exp") : r.id.startsWith("co:") && !isUnderKey(m.rows, r));
        for (const r of m.rows.filter(costRow))
          cols.forEach((p, i) => {
            const x = v(r, i), s = v(sales, i);
            if (x === null || s === null || s <= 0) return;
            const sh = r.cells[i]?.share;
            if (sh === null || sh === undefined) fail("G23", p, `${view}: ${r.label} has no % of revenue`);
          });
        if (view === "company") {
          const rev = m.rows.find((r) => r.depth === 0 && r.key);
          for (const r of m.rows.filter((x) => x.kind === "MARGIN" && x.owner))
            cols.forEach((p, i) => {
              // A % "(of <part>)" is over the level that part of revenue is.
              const den = / \(of .+\)$/.test(r.label) ? m.rows.find((y) => y.id.endsWith(":base")) ?? rev : rev;
              const o = R(r.owner), a = v(o, i), b = v(den, i), x = v(r, i);
              if (x === null || a === null || b === null || b <= 0) return;
              if (Math.abs(x - (a / b) * 100) > 0.05) fail("G23", p, `${r.label}: ${r2(x)} is not ${o.label} ÷ revenue`);
            });
        }
        // G24
        for (const bx of m.boxes) for (const it of bx.items) {
          const n = it.k === "TTM" ? 0 : Number(it.k.replace("Y", ""));
          if (n && cols.length <= n) fail("G24", null, `${bx.label} ${it.k} growth box with only ${cols.length} years`);
        }
        gViews.push(m);
      }
      // G25: no split or cost line of a column's file missing from that column's view: a P&L row (either view), a
      // cost +, a Segments menu or Business KPIs. A figure shown anywhere in the column counts (a line the standard row
      // already is). Lines the team keeps out (A, D, E, I of 2026-12-14) are listed in BLOCKED as g25:<label>, period "*".
      {
        const raw = build(cols).rows;
        const shownAt = (i) => {
          const vals = [], labels = new Set(), unsplit = new Set();
          for (const mm of gViews) {
            for (const r of [...mm.rows, ...mm.std, ...mm.memos]) {
              const x = r.cells[i]?.value;
              if (x !== null && x !== undefined) { vals.push(x); labels.add(r.label); }
              else if (r.cells[i]?.how === "The statement doesn't split it") unsplit.add(r.label);
            }
            for (const sg of mm.segments) for (const pr of [...sg.parts, sg.base]) {
              const x = pr.cells[i]?.value;
              if (x !== null && x !== undefined) { vals.push(x); labels.add(pr.label); }
            }
          }
          return { vals, labels, unsplit };
        };
        const at = cols.map((_, i) => shownAt(i));
        for (const r of raw) {
          // Gap rows (Unreconciled, Unallocated) are not splits: the view works its own out (G3, G22).
          if (r.id.startsWith("sc:") || r.unit !== "INR_CR" || r.kind !== "FLOW" || /:(note|unrec|qsum)$/.test(r.id) || /^other breakdowns$/i.test(r.label.trim()) || /^unreconciled|^unallocated\b|\bbalancing\b/i.test(r.label.trim())) continue;
          cols.forEach((p, i) => {
            const x = r.cells[i]?.value;
            if (x === null || x === undefined) return;
            const { vals, labels, unsplit } = at[i];
            // The same figure shown (a "Less:" line shown as a charge counts), or an audited year the Company view
            // says doesn't split it (the team's rule, 2026-12-14).
            if (labels.has(r.label) || vals.some((y) => Math.abs(Math.abs(y) - Math.abs(x)) <= 0.011) || unsplit.has(r.label)) return;
            const bl = blocked.find((b) => b.company === c.id && b.row === `g25:${r.label}` && (b.period === p || b.period === "*"));
            if (bl) return void out.blocked.push({ gate: "G25", period: p, row: r.label, why: bl.why });
            fail("G25", p, `${r.label} (${r2(x)}) is in the column's file but not on view [under ${raw.find((y) => y.id === r.parent)?.label ?? "top"}${r.key ? ", a level" : ""}]`);
          });
        }
      }
      // G26: an Unreconciled row is never a stored line the view leaves out: a gap within 0.05 of a money line of that
      // period that shows nowhere in the column means the line isn't mapped (2026-12-14).
      {
        const GAP = /^unreconciled\b/i;
        const shownAt = (i) => {
          const vals = [], labels = new Set();
          for (const mm of gViews) {
            for (const r of [...mm.rows, ...mm.std, ...mm.memos]) {
              if (GAP.test(r.label.trim()) || /:unrec$/.test(r.id)) continue;
              const x = r.cells[i]?.value;
              if (x !== null && x !== undefined) { vals.push(x); labels.add(r.label); if (r.line) labels.add(`#${r.line}`); }
            }
            for (const sg of mm.segments) for (const pr of [...sg.parts, sg.base]) {
              const x = pr.cells[i]?.value;
              if (x !== null && x !== undefined) { vals.push(x); labels.add(pr.label); }
            }
          }
          return { vals, labels };
        };
        const gaps = [];
        for (const mm of gViews) {
          // Gaps from revenue to EBITDA (levels, cost blocks, revenue splits); not a stored gap line, not the bridge below
          // EBITDA or quarters against the year.
          for (const r of [...mm.rows, ...mm.std]) if ((GAP.test(r.label.trim()) || /:unrec$/.test(r.id)) && !r.line && !/quarters vs year|to PBT|PBT − Tax|vs Net profit/i.test(r.label)) gaps.push({ label: r.label, cells: r.cells });
          for (const sg of mm.segments) if (sg.unrec) gaps.push({ label: `${sg.label}: Unreconciled`, cells: sg.unrec });
        }
        // Revenue parts, segments and cost lines: not cash flow, balances, other income, tax or profit lines.
        const NOT_POOL = /\b(interest|gains?|dividends?|tax|deferred|provisions?|proceeds|change in (trade|other|short|long)|share based|esop|depreciation|amortisation|finance cost|profit|loss|ebitda|ebit|pat|pbt|margin|cash|investments?|borrowings?|loans?|payables?|receivables?|unbilled|unearned)\b/i;
        // The column's own lines (one file per column, as the views read them).
        const pool = (d.oneSource && Object.keys(d.oneSource).length ? applyOneSource(lines, d.oneSource) : lines).filter((l) => l.unit === "INR_CR" && l.kind === "FLOW" && !/cash|balance|debt|fund|capex|bank|working capital/i.test(l.section) && !NOT_POOL.test(l.label) && !/^unreconciled|^unallocated\b|\bbalancing\b/i.test(l.label.trim()));
        cols.forEach((p, i) => {
          const at = shownAt(i);
          const seen = new Set();
          for (const gp of gaps) {
            const g = gp.cells[i]?.value;
            if (g === null || g === undefined || Math.abs(g) < 0.1) continue;
            for (const l of pool) {
              const f = figure(l, p);
              // Signed: a missing part moves the gap its own way (a "Less:" line, stored positive, the other way).
              if (!f || Math.abs(f.value) < 0.1) continue;
              const want = /^less\b/i.test(l.label.trim()) ? -f.value : f.value;
              if (Math.abs(want - g) > 0.05) continue;
              if (at.labels.has(l.label) || at.labels.has(`#${l.id}`) || at.vals.some((y) => Math.abs(Math.abs(y) - Math.abs(f.value)) <= 0.011)) continue;
              const k = `${gp.label}|${l.id}`;
              if (seen.has(k)) continue;
              seen.add(k);
              const bl = blocked.find((b) => b.company === c.id && b.row === `g26:${l.label}` && (b.period === p || b.period === "*"));
              if (bl) { out.blocked.push({ gate: "G26", period: p, row: l.label, why: bl.why }); continue; }
              fail("G26", p, `${gp.label} ${r2(g)} = "${l.label}" ${r2(f.value)}, a stored line not on view: map it`);
            }
          }
        });
      }
    }
    // G24: ratios only where the balance sheet has the period; FCF only with a cash flow.
    const setting = d.bsSetting;
    const bal = setting ? buildBalanceSheet(d.lines, setting, { entity: setting.entity, upTo: month, issues }) : null;
    const fig = withBalanceMemo(lines, bal, setting);
    const qv = T.Q?.periods ?? T.Y?.periods ?? [];
    const ratios = buildRatios(fig, qv, d.plan ? d.plan.plan.stdRatios : undefined);
    const bsHas = (codes, p) => fig.some((l) => codes.includes(l.std) && l.kind !== "RATIO" && figure(l, p) !== null);
    for (const r of ratios) {
      const need = { "ratio:debtor": ["RECEIVABLES"], "ratio:inventory": ["INVENTORY"], "ratio:payable": ["PAYABLES"], "ratio:ccc": ["RECEIVABLES"], "ratio:wc": ["RECEIVABLES"], "ratio:roce": ["NET_WORTH"], "ratio:roe": ["NET_WORTH"] }[r.id];
      if (!need) continue;
      qv.forEach((p, i) => { if (r.cells[i]?.value !== null && !bsHas(need, p)) fail("G24", p, `${r.label} shown without a balance sheet for the period`); });
    }
    if (snap.cf && snap.cf.rows.some((x) => x[0] === "cf:fcf") && !snap.cf.rows.some((x) => x[0] === "cf:op")) fail("G24", null, "free cash flow without cash from operations");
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

const GATES = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9", "G10", "G11", "G12", "G13", "G14", "G15", "G16", "G17", "G19", "G20", "G21", "G22", "G23", "G24", "G25", "G26"];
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
