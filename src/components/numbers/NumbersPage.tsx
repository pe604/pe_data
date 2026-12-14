"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getStatements, planDashboard, type StatementsData } from "@/actions/figures";
import { listCompanyFiles } from "@/actions/files";
import { linkLine, unlinkLine } from "@/actions/links";
import { businessKpis, kpiRows, kpiUsable } from "@/lib/domain/dashPlan";
import { type BasisSetting } from "@/lib/domain/basis";
import { todayISO } from "@/lib/domain/dates";
import { buildCashFlow, cashFlowEntity, cashFlowNote, ebitdaForCashFlow, hasCashFlow } from "@/lib/domain/cashFlow";
import { balanceSheetNote, buildBalanceSheet, withBalanceMemo } from "@/lib/domain/balanceSheet";
import { isContribution, unitRows } from "@/lib/domain/lineLinks";
import { buildScreenerPnl, partSpec, plFigures, type ScreenerPnl } from "@/lib/domain/screenerPnl";
import { applyOneSource } from "@/lib/domain/oneSource";
import { alignHeadline, companyLevels, pickSegments, pnlViewModel, type GrowthBox } from "@/lib/domain/numbersView";
import type { OneSourceColumns } from "@/lib/domain/moneyFlow";
import { recipeFor } from "@/lib/domain/plRecipes";
import { headlineLines } from "@/lib/domain/headline";
import { dropEmptyColumns, dropEmptyRows, markDerived, startAtFirstData } from "@/lib/domain/numbersRules";
import { periodLabel } from "@/lib/domain/misHistory";
import {
  buildRatios,
  buildTable,
  defaultGrain,
  defaultRange,
  figure,
  foldAll,
  GRAIN_LABELS,
  inRange,
  partialQuarter,
  periodsFor,
  profitAt,
  TAB_LABELS,
  TABS,
  trimColumns,
  type Grain,
  type StatementLine,
  type Tab,
  type TableRow,
} from "@/lib/domain/statements";
import type { FileItem } from "@/lib/domain/types";
import { DataIssues } from "../drawer/DataIssues";
import { MisSection } from "../drawer/MisSection";
import { useStore } from "../store";
import { KeyFigures } from "./Charts";
import { Compare } from "./Compare";
import { MoneyFlow } from "./MoneyFlow";
import { AnalyseTab } from "../analyse/AnalyseTab";
import { NamesProvider, NamesSwitch } from "./names";
import { StatementTable } from "./StatementTable";
import { useLayout } from "../phone/useLayout";

/** The view's state, kept in the address (SPEC §15.17) so a link opens the same view. `tab` is the section to open at. */
export interface NumbersState {
  companyId: string;
  entity: string;
  grain: Grain;
  /** The grain was chosen (switch, link or drill-down); otherwise the page opens on the one the company's files cover */
  picked?: boolean;
  from: string | null;
  to: string | null;
  tab: Tab;
  /** The company's Analyse view in place of the Numbers sections ("?view=analyse&co=…"); absent: Numbers */
  mode?: "analyse";
}

export function numbersQuery(s: NumbersState): string {
  if (s.mode === "analyse") {
    const a = new URLSearchParams({ view: "analyse", co: s.companyId });
    if (s.entity) a.set("e", s.entity);
    return `?${a.toString()}`;
  }
  const p = new URLSearchParams({ view: "numbers", co: s.companyId });
  if (s.entity) p.set("e", s.entity);
  if (s.picked) p.set("g", s.grain);
  if (s.from) p.set("from", s.from);
  if (s.to) p.set("to", s.to);
  if (s.tab !== "summary") p.set("t", s.tab);
  return `?${p.toString()}`;
}

/** Old addresses named tabs that are now sections: overview → key figures. */
// charts: the Charts section was removed on 2026-12-14 (Analyse has the charts); an old link opens Compare
const OLD_TABS: Record<string, Tab> = { overview: "summary", asmis: "pnl", charts: "compare" };

export function numbersFromQuery(search: string): NumbersState | null {
  const p = new URLSearchParams(search);
  const co = p.get("co");
  const view = p.get("view");
  if ((view !== "numbers" && view !== "analyse") || !co || !/^[A-Za-z0-9_-]{1,40}$/.test(co)) return null;
  const g = p.get("g");
  const t = p.get("t") ?? "";
  const tab = (TABS as readonly string[]).includes(t) ? (t as Tab) : (OLD_TABS[t] ?? "summary");
  return {
    companyId: co,
    entity: (p.get("e") ?? "").slice(0, 40),
    grain: g === "M" || g === "Y" ? g : "Q",
    picked: g === "M" || g === "Y" || g === "Q",
    from: p.get("from"),
    to: p.get("to"),
    tab,
    ...(view === "analyse" ? { mode: "analyse" as const } : {}),
  };
}



/** The P&L rows in Screener's layout for the entity on view (SPEC §15.20): the layout and plan inputs are the group's. */
function screenerRows(
  companyId: string,
  d: StatementsData,
  entity: string,
  lines: StatementLine[],
  headlines: { revenue?: StatementLine; ebitda?: StatementLine } | null,
  periods: string[],
  issues: ReadonlySet<string>,
  ttm: boolean,
): TableRow[] {
  return screenerTable(companyId, d, entity, lines, headlines, periods, issues, ttm).rows;
}

function screenerTable(
  companyId: string,
  d: StatementsData,
  entity: string,
  lines: StatementLine[],
  headlines: { revenue?: StatementLine; ebitda?: StatementLine } | null,
  periods: string[],
  issues: ReadonlySet<string>,
  ttm: boolean,
): ScreenerPnl {
  const group = entity === "";
  return buildScreenerPnl({
    lines,
    spec: group ? d.pnlSpec : null,
    headline: headlines ?? {},
    periods,
    issues,
    ttm,
    recipe: group ? recipeFor(companyId) : null,
    derivedTips: d.derived,
    segments: group && d.plan ? d.plan.plan.segments : [],
    layout: group && d.plan ? (d.plan.plan.pnl ?? []) : [],
    links: d.links ?? [],
    allLines: d.lines,
    basis: d.basis,
    oneSource: group ? d.oneSource : null,
  });
}

/**
 * Company numbers, full page (SPEC §15.17, 2026-12-01): one scroll in the manner of Screener's company page. Key
 * figures, then the tables (P&L, balance sheet, cash flow, ratios, business KPIs) with drill-down, then Compare,
 * the few data issues that need a person, and the files. Monthly, quarterly (the default) or annual, for a range.
 */
const NO_LINES: StatementLine[] = [];
const NO_IDS: string[] = [];

export function NumbersPage({ state, setState, onBack }: { state: NumbersState; setState: (s: NumbersState) => void; onBack: () => void }) {
  const { toast, openResults, me } = useStore();
  // Phones (mobile Phase 2): data issues are reviewed on a computer.
  const compact = useLayout().layout === "compact";
  const [data, setData] = useState<{ id: string; d: StatementsData } | null>(null);
  const [version, setVersion] = useState(0);
  const [active, setActive] = useState<Tab>("summary");
  const [planning, setPlanning] = useState(false);

  const load = useCallback(async () => {
    const r = await getStatements(state.companyId).catch(() => null);
    if (r?.ok) setData({ id: state.companyId, d: r.data });
    else toast(r && !r.ok ? r.error : "Couldn't load the figures. Check your connection and try again.");
  }, [state.companyId, toast]);
  useEffect(() => {
    // load() only sets state after its fetch resolves (async), not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  const d = data?.id === state.companyId ? data.d : null;
  const entity = d?.entities.includes(state.entity) ? state.entity : "";
  // The basis setting describes the group's columns, so it shows on the group view only.
  const basis: BasisSetting | null = entity === "" ? (d?.basis ?? null) : null;
  const lines = useMemo(() => (d ? d.lines.filter((l) => l.entity === entity) : []), [d, entity]);
  // Nothing after this month: a projection a file carried is not a figure (Asia/Kolkata calendar).
  // Quarterly when the files cover most quarters, else Annual, until someone picks (2026-12-02).
  const grain: Grain = useMemo(() => (state.picked ? state.grain : defaultGrain(lines, todayISO().slice(0, 7))), [state.picked, state.grain, lines]);
  const periods = useMemo(() => periodsFor(grain, lines, todayISO().slice(0, 7)), [grain, lines]);
  // The one revenue and EBITDA of the page: the tiles, the chip, the charts, Compare and the P&L read these (SPEC §15.20).
  const headlines = useMemo(() => (d ? headlineLines(lines, d.pnlSpec, entity) : null), [d, entity, lines]);
  const inView = useMemo(() => inRange(periods, state.from, state.to, grain), [periods, state.from, state.to, grain]);
  // The money flow reads a year or quarter Numbers takes from one file from that file too, and ties it to Numbers'
  // Operating profit for the column (2026-12-12).
  const flowOneFile = useMemo((): OneSourceColumns | null => {
    if (!d?.oneSource || entity !== "") return null;
    const plan = Object.fromEntries(Object.entries(d.oneSource).filter(([p]) => /^FY\d{2}(-Q[1-4])?$/.test(p)));
    const op: Record<string, number | null> = {};
    const sales: Record<string, number | null> = {};
    // Years and quarters each in a table of their own grain
    for (const ps of [Object.keys(plan).filter((p) => !p.includes("-Q")).sort(), Object.keys(plan).filter((p) => p.includes("-Q")).sort()]) {
      if (!ps.length) continue;
      const rows = screenerRows(state.companyId, d, entity, lines, headlines, ps, new Set(), false);
      ps.forEach((p, i) => {
        const f = plFigures(rows, i);
        op[p] = f.op ?? null;
        sales[p] = f.sales ?? null;
      });
    }
    return Object.keys(plan).length ? { plan, op, sales } : null;
  }, [d, entity, lines, headlines, state.companyId]);
  // The tiles, the header chip, Compare, the money flow and CFO / EBITDA read the P&L's own Sales and Operating profit
  // for the columns read from one file (G20, 2026-12-14).
  // Every year and quarter takes the P&L's figure where it has one (an audited year read from its statement too).
  const plCols = useMemo(() => {
    if (!d) return null;
    const out: Record<string, { op: number | null; sales: number | null; strict?: boolean }> = {};
    const upTo = todayISO().slice(0, 7);
    for (const g of ["Y", "Q"] as const) {
      const ps = periodsFor(g, lines, upTo);
      if (!ps.length) continue;
      const rows = screenerRows(state.companyId, d, entity, lines, headlines, ps, new Set(), false);
      ps.forEach((p, i) => {
        const f = plFigures(rows, i);
        // Strict (2026-12-14): chip = tile = the P&L's Operating profit for every period, a blank one too.
        out[p] = { op: f.op ?? null, sales: f.sales ?? null, strict: true };
      });
    }
    if (flowOneFile) for (const p of Object.keys(flowOneFile.plan)) out[p] = { op: flowOneFile.op[p] ?? null, sales: flowOneFile.sales?.[p] ?? null, strict: true };
    return out;
  }, [d, entity, lines, headlines, state.companyId, flowOneFile]);
  const shownHeadlines = useMemo(() => alignHeadline(headlines, plCols), [headlines, plCols]);
  // The quarterly view starts at the first quarter where revenue or any of its parts in the P&L has a figure (2026-12-11).
  const shown = useMemo(() => {
    if (grain !== "Q" || !d) return inView;
    const rows = screenerRows(state.companyId, d, entity, lines, headlines, inView, new Set(), false);
    return startAtFirstData(inView, rows, headlines?.revenue, profitAt(lines));
  }, [inView, grain, d, entity, lines, headlines, state.companyId]);
  // The months after the last whole quarter: one column of their own after the quarters in the tables, never a quarter,
  // and never in the key figures, charts or TTM (2026-12-09, StayVista's Jul-26).
  const partial = useMemo(
    () => (grain === "Q" && shown.length > 0 && shown[shown.length - 1] === periods[periods.length - 1] ? partialQuarter(lines, todayISO().slice(0, 7)) : null),
    [grain, shown, periods, lines],
  );
  const cols = useMemo(() => (partial ? [...shown, partial.key] : shown), [shown, partial]);
  const colLabel = useCallback((p: string) => (partial && p === partial.key ? partial.label : periodLabel(p)), [partial]);
  const issues = useMemo(() => new Set(d?.issueKeys ?? []), [d]);
  const allKpis = useMemo(() => (d?.plan && entity === "" ? businessKpis(d.plan.plan, lines) : []), [d, entity, lines]);
  // On top and in the charts only the KPIs whose figures hold up; all stay in the Business KPIs table.
  const kpis = useMemo(() => {
    const byId = new Map(lines.map((l) => [l.id, l]));
    return allKpis.filter((m) => !m.under && kpiUsable(m, byId, shown));
  }, [allKpis, lines, shown]);
  const set = (patch: Partial<NumbersState>) => setState({ ...state, ...patch });
  const analyse = state.mode === "analyse";
  const range = defaultRange(grain, periods);
  // The Company view (the company's own margin levels) or Screener's standard rows (2026-12-14): the Company view by
  // default where the company's P&L setting has levels of its own beyond gross profit.
  const levels = useMemo(() => (d && entity === "" ? companyLevels(d.pnlSpec, lines) : null), [d, entity, lines]);
  const [viewPick, setViewPick] = useState<{ id: string; v: "company" | "standard" } | null>(null);
  const pview: "company" | "standard" = levels ? (viewPick?.id === state.companyId ? viewPick.v : levels.ownLevels ? "company" : "standard") : "standard";
  // The P&L as Screener's page works it: built over the columns and the same periods a year before (for growth), then
  // cut to the columns; segments, each column's file, the annual TTM and growth boxes.
  const pnlView = useMemo(() => {
    if (!d) return null;
    const recipe = recipeFor(state.companyId);
    const flow = d.flowMap && d.flowMap !== "unreadable" ? d.flowMap : null;
    return pnlViewModel({
      build: (ps, withTtm) => screenerTable(state.companyId, d, entity, lines, headlines, ps, issues, withTtm),
      cols,
      periods,
      partialKey: partial?.key ?? null,
      grain,
      basis,
      quarters: grain === "Y" ? periodsFor("Q", lines, todayISO().slice(0, 7)) : [],
      view: pview,
      company:
        levels && d.pnlSpec && entity === ""
          ? {
              spec: d.pnlSpec,
              lines: d.oneSource && Object.keys(d.oneSource).length ? applyOneSource(lines, d.oneSource) : lines,
              part: recipe?.part ? { spec: partSpec(d.pnlSpec, recipe.part.suffix), until: recipe.part.until } : null,
              steps: flow?.steps ?? [],
            }
          : null,
      issues,
      lines,
      oneSource: entity === "" ? d.oneSource : null,
      fileNames: d.fileNames ?? {},
      splits: flow?.splits ?? [],
    });
  }, [d, cols, periods, partial, state.companyId, entity, lines, headlines, issues, grain, basis, pview, levels]);

  const segments = useMemo(() => (d?.plan && entity === "" ? d.plan.plan.segments : []), [d, entity]);
  const layout = useMemo(() => (d?.plan && entity === "" ? (d.plan.plan.pnl ?? []) : []), [d, entity]);
  const plan = d?.plan && entity === "" ? d.plan.plan : null;
  const placed = useMemo(() => new Set([...segments, ...layout.flatMap((i) => [i.line, i.pct]).filter((x): x is string => !!x)]), [segments, layout]);
  const links = useMemo(() => d?.links ?? [], [d]);
  const units = useMemo(() => (d && entity === "" ? d.units : []), [d, entity]);
  const years = useMemo(() => periodsFor("Y", lines, todayISO().slice(0, 7)), [lines]);
  const derivedTips = d?.derived;
  // The cash flow as Screener sets it out (SPEC §15.17, 2026-12-10): years and one current YTD column, with the one EBITDA.
  // The group's cash flow is the statement of the entity the balance sheet setting names as the group's, where it has one
  // (2026-12-11: a consolidated statutory statement beside a main entity of MIS figures).
  const cfEntity = useMemo(() => (d ? cashFlowEntity(d.lines, d.bsSetting?.entity) : ""), [d]);
  // The entity whose cash flow is on screen: the group's in the group view, else the entity picked. CFO / EBITDA uses
  // that entity's own EBITDA (the tile's only for the main entity), never one on another basis.
  const cfShown = entity === "" ? cfEntity : entity;
  const cashFlow = useMemo(
    () => (d ? buildCashFlow(d.lines, ebitdaForCashFlow(entity === "" ? shownHeadlines?.ebitda : null, d.lines, cfShown), issues, { entity: cfShown, upTo: todayISO().slice(0, 7) }) : null),
    [entity, d, shownHeadlines, issues, cfShown],
  );
  const cfNote = useMemo(() => (d ? cashFlowNote(d.lines, cfShown) : ""), [d, cfShown]);
  // Cash flow lines that are not a full statement (a lone capex line): shown as they are, by year, under the note.
  const cfYears = useMemo(() => (d ? periodsFor("Y", d.lines.filter((l) => l.entity === cfShown), todayISO().slice(0, 7)) : []), [d, cfShown]);
  // The balance sheet as Screener sets it out (SPEC §15.17, 2026-12-11), from the stored setting or, where none is
  // stored, the proposed one (which switches no tile). The group view reads the entity the setting names; its columns
  // are the dates where a file's balance sheet ties, while the memo block, at every date, feeds the balance tiles,
  // charts and ratios for the tiles a stored setting switches.
  const bsSetting = d?.bsSetting ?? null;
  const balance = useMemo(
    () => (d && bsSetting ? buildBalanceSheet(d.lines, bsSetting, { entity: entity === "" ? bsSetting.entity : entity, upTo: todayISO().slice(0, 7), issues }) : null),
    [d, bsSetting, entity, issues],
  );
  const figLines = useMemo(() => (entity === "" ? withBalanceMemo(lines, balance, bsSetting) : lines), [entity, lines, balance, bsSetting]);
  const tables = useMemo(() => {
    // As Screener: standard lines on view, the company's own folded under one row, revenue opening to its segments.
    // Business KPIs (SPEC §15.18, layout of 2026-12-03): the plan's KPIs (North Star first), one block per business
    // unit (its trees live only there), then every other line with a figure on view, one click away. CM1 and CM2 are
    // P&L subtotals and never show here.
    const none = { keep: new Set<string>() };
    const cellsOf = (l: StatementLine) =>
      cols.map((p) => {
        const f = figure(l, p);
        return { value: f?.value ?? null, how: f?.how ?? null, issue: issues.has(`${l.id}|${p}`) };
      });
    const kpiLines = lines.filter((l) => !isContribution(l.label));
    const blocks = unitRows(units, kpiLines, links, shown, cellsOf, issues);
    const inBlocks = new Set(blocks.flatMap((r) => (r.line ? [r.line] : [])));
    const rest = kpiLines.filter((l) => !placed.has(l.id) && !inBlocks.has(l.id) && cols.some((p) => figure(l, p) !== null));
    const kpiMetrics = allKpis.filter((m) => ![m.line, m.num, m.den].some((id) => id && lines.some((l) => l.id === id && isContribution(l.label))));
    const planned = kpiRows(kpiMetrics, lines, cols, issues);
    // Rows the files give nothing for in any period are not shown; the basis of a worked-out line is its tooltip; a
    // derived figure carries its provenance (SPEC §15.20).
    const notes = new Map(lines.flatMap((l) => (l.note ? [[l.id, l.note] as const] : [])));
    const tidy = (rows: TableRow[]) =>
      markDerived(
        dropEmptyRows(rows).map((r) => (!r.note && r.line && notes.has(r.line) ? { ...r, note: notes.get(r.line) } : r)),
        cols,
        derivedTips ?? {},
      );
    // The Business KPIs: the plan's KPIs and the proved breakdowns; the other raw lines sit behind a count (nothing is
    // deleted). Without a plan or a breakdown the files' lines stay listed.
    const curated = planned.length > 0 || blocks.length > 0;
    return {
      hiddenRaw: curated ? rest.length : 0,
      // The P&L as the latest MIS sets it out (SPEC §15.18, 2026-12-04): the team's, else the one read from the latest
      // Excel MIS; the standard P&L where neither can be used. "As in the MIS" is no longer a section of its own.
      // The P&L in Screener's layout for every company (SPEC §15.20, 2026-12-12): the standard rows, each filled from
      // whichever line that period's files carry, with the MIS detail under each row's +.
      pnl: tidy(pnlView?.rows ?? []),
      bs: bsSetting ? (balance?.rows ?? []) : tidy(buildTable(lines, "bs", cols, issues, false, none, [], [], links)),
      cf: cashFlow?.rows ?? (d && hasCashFlow(d.lines, cfShown) ? [] : tidy(buildTable(d ? d.lines.filter((l) => l.entity === cfShown) : [], "cf", cfYears, issues, false, none, [], [], links))),
      // The ratios this business is read by: the standard ones the plan kept, then its own; all of them without a plan.
      ratios: dropEmptyRows(plan ? [...buildRatios(figLines, shown, plan.stdRatios), ...kpiRows(plan.ratios, lines, shown, issues, false)] : buildRatios(figLines, shown)),
      // Lines the P&L already shows (its rows and segments) are not repeated among the files' other lines.
      // Memo lines from the P&L file (advances received, capital deployed, …): not P&L rows, listed here (2026-12-14).
      ops: tidy([...planned, ...blocks, ...(pnlView?.memos ?? []), ...(curated ? [] : foldAll(buildTable(rest, "ops", cols, issues, false), "ops:all", (n) => `All lines from the files (${n})`))]),
    };
  }, [d, lines, shown, cols, issues, allKpis, placed, plan, links, units, derivedTips, cashFlow, cfShown, cfYears, bsSetting, balance, figLines, pnlView]);
  const onLink = async (input: Parameters<typeof linkLine>[1]) => {
    const r = await linkLine(state.companyId, input).catch(() => null);
    if (!r?.ok) return toast(r && !r.ok ? r.error : "Couldn't save that. Check your connection and try again.");
    toast("Linked.");
    setVersion((n) => n + 1);
  };
  const onUnlink = async (lineId: string) => {
    const r = await unlinkLine(state.companyId, lineId).catch(() => null);
    if (!r?.ok) return toast(r && !r.ok ? r.error : "Couldn't save that. Check your connection and try again.");
    toast("Unlinked.");
    setVersion((n) => n + 1);
  };
  // The sections this company has (an empty table is not shown, nor its link).
  const sections = TABS.filter((t) => {
    if (t === "cf") return periods.length > 0; // always, with a note (cashFlowNote) when there is no full statement
    if (t === "bs" && bsSetting) return periods.length > 0; // likewise, with a note (balanceSheetNote) when no column ties
    if (t === "pnl" || t === "bs" || t === "ratios" || t === "ops") return tables[t].length > 0;
    if (t === "issues") return (d?.openIssues ?? 0) > 0;
    if (t === "compare" || t === "flow") return periods.length > 0;
    return true;
  });

  // Open at the section the address names (a link to the files, or to the issues).
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!d || opened.current === state.companyId) return;
    opened.current = state.companyId;
    if (state.tab !== "summary") document.getElementById(`np-${state.tab}`)?.scrollIntoView({ block: "start" });
  }, [d, state.companyId, state.tab]);
  // Which section is on screen, for the bar.
  useEffect(() => {
    if (!d) return;
    const els = sections.map((t) => document.getElementById(`np-${t}`)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (vis) setActive(vis.target.id.replace("np-", "") as Tab);
      },
      { rootMargin: "-120px 0px -60% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
    // sections is derived from d and the tables
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, tables]);
  const go = (t: Tab) => {
    if (t === "issues" && state.tab !== "issues") set({ tab: "issues" }); // the list opens
    document.getElementById(`np-${t}`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    window.history.replaceState(null, "", numbersQuery({ ...state, tab: t }));
  };
  const drill = (r: { from: string; to: string }) => set({ grain: "M", picked: true, from: r.from, to: r.to });
  const planKpis = async () => {
    setPlanning(true);
    const r = await planDashboard(state.companyId).catch(() => null);
    setPlanning(false);
    if (!r?.ok) toast(r && !r.ok ? r.error : "The KPIs could not be picked. Check your connection and try again.");
    else setVersion((n) => n + 1);
  };
  // No KPIs picked yet, or new lines since: the server re-plans in the background (performance audit, 2026-12-03); the
  // page shows the stored plan and never waits on the AI. The button stays for picking again now.

  return (
    <NamesProvider userId={me.id} lines={d?.lines ?? NO_LINES} revenue={headlines?.revenue ? [headlines.revenue.id] : NO_IDS}>
    <div className="pview np">
      <div className="np-head">
        <button className="linkbtn" type="button" onClick={onBack}>
          Back to Invested
        </button>
        <h2 className="np-title">{d?.company ?? "Numbers"}</h2>
        <div className="seg-switch" role="radiogroup" aria-label="View">
          <button type="button" role="radio" aria-checked={!analyse} onClick={() => analyse && setState({ ...state, mode: undefined })}>
            Numbers
          </button>
          <button type="button" role="radio" aria-checked={analyse} onClick={() => !analyse && setState({ ...state, mode: "analyse" })}>
            Analyse
          </button>
        </div>
        {d && d.entities.length > 1 && (
          <select className="sel sm" aria-label="Entity" value={entity} onChange={(e) => set({ entity: e.target.value, from: null, to: null })}>
            {d.entities.map((e) => (
              <option key={e} value={e}>
                {e || "Consolidated"}
              </option>
            ))}
          </select>
        )}
        <span className="tb-spacer" />
        <NamesSwitch />
        <button className="btn sm" type="button" onClick={() => openResults(state.companyId)}>
          Make result
        </button>
      </div>
      {!analyse && (
        <div className="np-bar">
          <div className="np-tools" role="group" aria-label="How to see the figures">
            <div className="seg-switch" role="radiogroup" aria-label="Period">
              {(["Q", "Y", "M"] as const).map((g) => (
                <button key={g} type="button" role="radio" aria-checked={grain === g} onClick={() => set({ grain: g, picked: true, from: null, to: null })}>
                  {GRAIN_LABELS[g]}
                </button>
              ))}
            </div>
            {periods.length > 1 && (
              <>
                <label className="np-range">
                  From
                  <select className="sel sm" aria-label="From" value={shown[0] ?? ""} onChange={(e) => set({ from: e.target.value, to: shown[shown.length - 1] ?? null })}>
                    {periods.map((p) => (
                      <option key={p} value={p}>
                        {periodLabel(p)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="np-range">
                  To
                  <select className="sel sm" aria-label="To" value={shown[shown.length - 1] ?? ""} onChange={(e) => set({ to: e.target.value, from: shown[0] ?? null })}>
                    {periods.map((p) => (
                      <option key={p} value={p}>
                        {periodLabel(p)}
                      </option>
                    ))}
                  </select>
                </label>
                {range && (shown[0] !== range.from || shown[shown.length - 1] !== range.to) && (
                  <button className="linkbtn" type="button" onClick={() => set({ from: null, to: null })}>
                    Reset
                  </button>
                )}
              </>
            )}
          </div>
          <nav className="np-nav" aria-label="Sections">
            {sections.map((t) => (
              <a
                key={t}
                href={`#np-${t}`}
                aria-current={active === t ? "true" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(t);
                }}
              >
                {TAB_LABELS[t]}
                {t === "issues" && d && <span className="np-count"> {d.openIssues}</span>}
              </a>
            ))}
            <a
              href={numbersQuery({ ...state, mode: "analyse" })}
              onClick={(e) => {
                e.preventDefault();
                setState({ ...state, mode: "analyse" });
              }}
            >
              Open Analyse
            </a>
          </nav>
        </div>
      )}

      {analyse ? (
        <div className="pview-pad">
          <AnalyseTab companyId={state.companyId} page />
        </div>
      ) : !d ? (
        <p className="muted pview-pad">Loading…</p>
      ) : (
        <>
          <section id="np-summary" className="np-sec" aria-labelledby="np-summary-h">
            <h3 id="np-summary-h" className="np-h">
              {TAB_LABELS.summary}
              {shown.length > 0 && <span className="np-h-sub">{GRAIN_LABELS[grain].toLowerCase()}, latest in range</span>}
            </h3>
            {!periods.length ? (
              <div className="empty">
                <h3>No figures yet</h3>
                <p>Upload an MIS, statements or a result note under Files. They are read and saved automatically.</p>
              </div>
            ) : (
              <KeyFigures lines={figLines} periods={shown} grain={grain} kpis={kpis} headline={shownHeadlines ?? undefined} years={years} basis={basis} />
            )}
          </section>

          {periods.length > 0 && (
            <section id="np-flow" className="np-sec" aria-labelledby="np-flow-h">
              <h3 id="np-flow-h" className="np-h">
                {TAB_LABELS.flow}
                <span className="np-h-sub">revenue to EBITDA, checked against the EBITDA line</span>
              </h3>
              <MoneyFlow company={d.company} ownMap={entity === "" ? d.flowMap : null} lines={lines} spec={entity === "" ? d.pnlSpec : null} headline={shownHeadlines} grain={grain} shown={shown} oneFile={flowOneFile} />
            </section>
          )}

          {(["pnl", "bs", "cf", "ratios", "ops"] as const).map((t) =>
            t === "bs" && bsSetting ? (
              periods.length > 0 ? (
                <section key={t} id="np-bs" className="np-sec" aria-labelledby="np-bs-h">
                  {balance && balance.columns.length > 0 ? (
                    <>
                      <StatementTable
                        key={`bs:${balance.entity}:${balance.columns.map((c) => c.key).join(",")}`}
                        id="bs"
                        title={TAB_LABELS.bs}
                        basis={basis}
                        rows={balance.rows}
                        periods={balance.columns.map((c) => c.key)}
                        colLabel={(p) => balance.columns.find((c) => c.key === p)?.label ?? p}
                        grain="Y"
                        ttm={false}
                        grouped={false}
                        onIssue={() => go("issues")}
                        toast={toast}
                        extra={
                          entity === "" && balance.entity ? (
                            <span className="muted np-src" title="The entity whose statements are the group's balance sheet">
                              {balance.entity}
                            </span>
                          ) : null
                        }
                      />
                      {balance.hidden.length > 0 && (
                        <p className="muted np-note" role="note">
                          {balance.hidden.map((h) => h.note).join(". ")}.
                        </p>
                      )}
                      {balance.memo.length > 0 && (
                        <StatementTable
                          key={`bs-memo:${balance.columns.map((c) => c.key).join(",")}`}
                          id="bs-memo"
                          title="Memo, not in the totals"
                          rows={balance.memo}
                          periods={balance.columns.map((c) => c.key)}
                          colLabel={(p) => balance.columns.find((c) => c.key === p)?.label ?? p}
                          grain="Y"
                          ttm={false}
                          grouped={false}
                          onIssue={() => go("issues")}
                          toast={toast}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <h3 id="np-bs-h" className="np-h">
                        {TAB_LABELS.bs}
                      </h3>
                      <p className="muted pview-pad">
                        {balance && balance.hidden.length > 0 ? `No balance sheet that ties yet. ${balance.hidden.map((h) => h.note).join(". ")}.` : balanceSheetNote(d.lines, balance?.entity ?? (entity === "" ? bsSetting.entity : entity))}
                      </p>
                    </>
                  )}
                </section>
              ) : null
            ) : t === "cf" && !tables.cf.length && periods.length > 0 ? (
              <section key={t} id="np-cf" className="np-sec" aria-labelledby="np-cf-h">
                <h3 id="np-cf-h" className="np-h">
                  {TAB_LABELS.cf}
                </h3>
                <p className="muted pview-pad">{cfNote}</p>
              </section>
            ) : t === "cf" && cashFlow ? (
              <section key={t} id="np-cf" className="np-sec" aria-labelledby="np-cf-h">
                <StatementTable
                  key={`cf:${cashFlow.columns.map((c) => c.key).join(",")}`}
                  id="cf"
                  title={TAB_LABELS.cf}
                  basis={basis}
                  rows={cashFlow.rows}
                  periods={cashFlow.columns.map((c) => c.key)}
                  colLabel={(p) => cashFlow.columns.find((c) => c.key === p)?.label ?? p}
                  grain="Y"
                  ttm={false}
                  grouped={false}
                  onIssue={() => go("issues")}
                  toast={toast}
                  extra={
                    entity === "" && cfEntity ? (
                      <span className="muted np-src" title="The entity whose statement is the group's cash flow">
                        {cfEntity}
                      </span>
                    ) : null
                  }
                />
                {cashFlow.flags.length > 0 && (
                  <p className="muted np-note" role="note">
                    {cashFlow.flags.map((f) => `${f.label} ${f.proof === "sum" ? "doesn't add up: operating + investing + financing differs from net cash flow" : "doesn't roll: opening cash + net cash flow differs from closing cash"} by ${Math.abs(f.gap).toFixed(2)}`).join(". ")}.
                  </p>
                )}
              </section>
            ) : t === "cf" && !cashFlow ? (
              <section key={t} id="np-cf" className="np-sec" aria-labelledby="np-cf-h">
                <StatementTable
                  key={`cf-lines:${cfShown}:${cfYears.join(",")}`}
                  id="cf"
                  title={TAB_LABELS.cf}
                  basis={basis}
                  {...dropEmptyColumns(tables.cf, cfYears)}
                  colLabel={periodLabel}
                  grain="Y"
                  ttm={false}
                  grouped={false}
                  onIssue={() => go("issues")}
                  toast={toast}
                />
                <p className="muted np-note" role="note">
                  {cfNote}
                </p>
              </section>
            ) : t === "cf" ? null : tables[t].length ? (
              <section key={t} id={`np-${t}`} className="np-sec" aria-labelledby={`np-${t}-h`}>
                {(() => {
                  const t1 = trimColumns(tables[t], t === "ratios" ? shown : cols);
                  const fit = dropEmptyColumns(t1.rows, t1.periods);
                  const pnl = t === "pnl" && pnlView;
                  return (
                <>
                <StatementTable
                  key={`${t}:${grain}:${shown[0] ?? ""}:${shown.length}:${t === "pnl" ? pview : ""}`}
                  id={t}
                  title={t === "pnl" && pview === "company" ? `${TAB_LABELS[t]}, company view` : TAB_LABELS[t]}
                  basis={basis}
                  {...fit}
                  sources={pnl ? fit.periods.map((p) => pnl.sources[cols.indexOf(p)] ?? { label: "", fileId: null, title: "" }) : undefined}
                  segments={pnl ? pickSegments(pnl.segments, cols, fit.periods) : undefined}
                  tools={
                    t === "pnl" && levels ? (
                      <span className="seg-switch sm" role="radiogroup" aria-label="P&L view">
                        <button type="button" role="radio" aria-checked={pview === "company"} onClick={() => setViewPick({ id: state.companyId, v: "company" })}>
                          Company view
                        </button>
                        <button type="button" role="radio" aria-checked={pview === "standard"} onClick={() => setViewPick({ id: state.companyId, v: "standard" })}>
                          Standard (Screener)
                        </button>
                      </span>
                    ) : null
                  }
                  colLabel={colLabel}
                  plainNames={t === "pnl" && pview === "standard"}
                  grain={grain}
                  ttm={t === "pnl" && !!pnlView?.ttm}
                  grouped={false}
                  onIssue={() => go("issues")}
                  onDrill={grain === "M" ? undefined : drill}
                  toast={toast}
                  menu={t === "ratios" ? undefined : { lines, links, onLink, onUnlink }}
                  extra={
                    t === "pnl" && entity === "" && d.pnlSpec ? (
                      <span className="muted np-src" title="Rows, order and nesting as this MIS sets them out; older periods are filled from every file read">
                        As in {d.pnlSpec.fileName}
                      </span>
                    ) : t === "ops" && entity === "" ? (
                      <>
                        {tables.hiddenRaw > 0 && (
                          <span className="muted np-src" title="Lines the files give that are not a KPI of the plan or a proved breakdown; nothing is deleted">
                            {tables.hiddenRaw} raw lines hidden
                          </span>
                        )}
                        {d.canPlan && (
                          <button className="linkbtn" type="button" onClick={() => void planKpis()} disabled={planning}>
                            {planning ? "Picking the KPIs that matter…" : d.plan ? "Pick KPIs again" : "Pick KPIs"}
                          </button>
                        )}
                      </>
                    ) : null
                  }
                />
                {pnl && grain === "Y" && pnl.boxes.length > 0 && <GrowthBoxes boxes={pnl.boxes} />}
                </>
                  );
                })()}
              </section>
            ) : null,
          )}

          {periods.length > 0 && (
            <section id="np-compare" className="np-sec" aria-labelledby="np-compare-h">
              <h3 id="np-compare-h" className="np-h">
                {TAB_LABELS.compare}
                <span className="np-h-sub">pick up to five metrics, or a ratio of two, over the periods on view</span>
              </h3>
              <Compare key={`${state.companyId}:${entity}`} lines={lines} links={links} periods={shown} headline={shownHeadlines ?? undefined} />
            </section>
          )}

          {d.openIssues > 0 && (
            <section id="np-issues" className="np-sec" aria-labelledby="np-issues-h">
              <h3 id="np-issues-h" className="np-h">
                {TAB_LABELS.issues}
                <span className="np-h-sub">only what needs a person; the rest is settled by the rules</span>
              </h3>
              {compact ? <p className="mis-phone-note">Open PE Desk on a computer to upload or review MIS.</p> : <DataIssues key={state.tab === "issues" ? "open" : "shut"} companyId={state.companyId} version={version} onFixed={() => setVersion((n) => n + 1)} startOpen={state.tab === "issues"} />}
            </section>
          )}

          <section id="np-files" className="np-sec" aria-labelledby="np-files-h">
            <h3 id="np-files-h" className="np-h">
              {TAB_LABELS.files}
            </h3>
            <FilesTab companyId={state.companyId} onChanged={() => setVersion((n) => n + 1)} />
          </section>
        </>
      )}
    </div>
    </NamesProvider>
  );
}

/** Files: the company's MIS, statements and result notes by quarter, their reads, and the editable grid. */
function FilesTab({ companyId, onChanged }: { companyId: string; onChanged: () => void }) {
  const [files, setFiles] = useState<FileItem[] | null>(null);
  const reload = useCallback(async () => {
    const r = await listCompanyFiles(companyId).catch(() => null);
    if (r?.ok) setFiles(r.data);
    onChanged();
  }, [companyId, onChanged]);
  useEffect(() => {
    let live = true;
    void listCompanyFiles(companyId).then((r) => {
      if (live && r.ok) setFiles(r.data);
    });
    return () => {
      live = false;
    };
  }, [companyId]);
  if (!files) return <p className="muted">Loading…</p>;
  return <MisSection companyId={companyId} files={files} reload={reload} onFiguresChanged={onChanged} />;
}

/** Screener's compounded growth boxes under the annual P&L: Revenue, EBITDA and PAT over 3 years, 2 years and TTM. */
function GrowthBoxes({ boxes }: { boxes: GrowthBox[] }) {
  return (
    <div className="np-boxes" role="group" aria-label="Compounded growth">
      {boxes.map((b) => (
        <div key={b.label} className="np-box">
          <h4>{b.label === "Revenue" ? "Compounded sales growth" : b.label === "EBITDA" ? "Compounded EBITDA growth" : "Compounded profit growth"}</h4>
          <table>
            <tbody>
              {b.items.map((x) => (
                <tr key={x.k} title={x.how}>
                  <th scope="row">{x.k === "TTM" ? "TTM" : `${x.k.replace("Y", "")} years`}</th>
                  <td>{x.nm || x.value === null ? "n.m." : `${x.value.toFixed(0)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
