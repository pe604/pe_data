"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { getStatements, type StatementsData } from "@/actions/figures";
import { periodLabel } from "@/lib/domain/misHistory";
import {
  buildTable,
  defaultRange,
  GRAIN_LABELS,
  inRange,
  periodsFor,
  TAB_LABELS,
  TABS,
  visibleRows,
  type Grain,
  type Tab,
  type TableRow,
} from "@/lib/domain/statements";
import { getCompanyDetail } from "@/actions/companies";
import type { FileItem } from "@/lib/domain/types";
import { DataIssues } from "../drawer/DataIssues";
import { MisSection } from "../drawer/MisSection";
import { useStore } from "../store";
import { Dashboard } from "./Dashboard";

/** The view's state, kept in the address (SPEC §15.17) so a link opens the same view. */
export interface NumbersState {
  companyId: string;
  entity: string;
  grain: Grain;
  from: string | null;
  to: string | null;
  tab: Tab;
}

export function numbersQuery(s: NumbersState): string {
  const p = new URLSearchParams({ view: "numbers", co: s.companyId });
  if (s.entity) p.set("e", s.entity);
  if (s.grain !== "Q") p.set("g", s.grain);
  if (s.from) p.set("from", s.from);
  if (s.to) p.set("to", s.to);
  if (s.tab !== "pnl") p.set("t", s.tab);
  return `?${p.toString()}`;
}

export function numbersFromQuery(search: string): NumbersState | null {
  const p = new URLSearchParams(search);
  const co = p.get("co");
  if (p.get("view") !== "numbers" || !co || !/^[A-Za-z0-9_-]{1,40}$/.test(co)) return null;
  const g = p.get("g");
  const t = p.get("t");
  return {
    companyId: co,
    entity: (p.get("e") ?? "").slice(0, 40),
    grain: g === "M" || g === "Y" ? g : "Q",
    from: p.get("from"),
    to: p.get("to"),
    tab: (TABS as readonly string[]).includes(t ?? "") ? (t as Tab) : "pnl",
  };
}

/** ₹ Cr with Indian grouping and 2 decimals, negatives in brackets; percentages to 1 decimal; counts grouped. */
function fmt(v: number | null, unit: TableRow["unit"]): string {
  if (v === null || !Number.isFinite(v)) return "";
  if (Math.abs(v) < 0.005) v = 0; // a rounding speck, not "(0.00)"
  if (unit === "PCT") return `${v < 0 ? "(" : ""}${Math.abs(v).toFixed(1)}%${v < 0 ? ")" : ""}`;
  const digits = unit === "INR_CR" ? 2 : Math.abs(v) >= 100 ? 0 : 2;
  const s = Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return v < 0 ? `(${s})` : s;
}

/** Company numbers, full page (SPEC §15.17 phase 2): Screener-style tables by month, quarter or year, with drill-down. */
export function NumbersPage({ state, setState, onBack }: { state: NumbersState; setState: (s: NumbersState) => void; onBack: () => void }) {
  const { toast, openResults } = useStore();
  const [data, setData] = useState<{ id: string; d: StatementsData } | null>(null);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());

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
  const lines = useMemo(() => (d ? d.lines.filter((l) => l.entity === entity) : []), [d, entity]);
  const periods = useMemo(() => periodsFor(state.grain, lines), [state.grain, lines]);
  const shown = useMemo(() => inRange(periods, state.from, state.to, state.grain), [periods, state.from, state.to, state.grain]);
  const issues = useMemo(() => new Set(d?.issueKeys ?? []), [d]);
  const set = (patch: Partial<NumbersState>) => setState({ ...state, ...patch });

  const tableTab = state.tab === "overview" || state.tab === "issues" || state.tab === "files" ? null : state.tab;
  const rows = useMemo(() => (tableTab ? buildTable(lines, tableTab, shown, issues, state.grain === "Q") : []), [lines, tableTab, shown, issues, state.grain]);
  const range = defaultRange(state.grain, periods);

  const copy = async (list: TableRow[]) => {
    const head = ["", ...shown.map(periodLabel)].join("\t");
    const body = list.map((r) => [`${"  ".repeat(r.depth)}${r.label}`, ...r.cells.map((c) => (c.value === null ? "" : String(Math.round(c.value * 100) / 100)))].join("\t"));
    try {
      await navigator.clipboard.writeText([head, ...body].join("\n"));
      toast("Table copied. Paste it into Excel.");
    } catch {
      toast("Couldn't copy. Your browser blocked the clipboard.");
    }
  };

  const visible = visibleRows(rows, open);
  return (
    <div className="pview np">
      <div className="np-head">
        <button className="linkbtn" type="button" onClick={onBack}>
          Back to Invested
        </button>
        <h2 className="np-title">{d?.company ?? "Numbers"}</h2>
        {d && d.entities.length > 1 && (
          <select className="sel sm" aria-label="Entity" value={entity} onChange={(e) => set({ entity: e.target.value, from: null, to: null })}>
            {d.entities.map((e) => (
              <option key={e} value={e}>
                {e || "Consolidated"}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="np-tools" role="group" aria-label="How to see the figures">
        <div className="seg-switch" role="radiogroup" aria-label="Period">
          {(["M", "Q", "Y"] as const).map((g) => (
            <button key={g} type="button" role="radio" aria-checked={state.grain === g} onClick={() => set({ grain: g, from: null, to: null })}>
              {GRAIN_LABELS[g]}
            </button>
          ))}
        </div>
        {periods.length > 1 && (
          <>
            <label className="np-range">
              From
              <select className="sel sm" value={shown[0] ?? ""} onChange={(e) => set({ from: e.target.value, to: shown[shown.length - 1] ?? null })}>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {periodLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="np-range">
              To
              <select className="sel sm" value={shown[shown.length - 1] ?? ""} onChange={(e) => set({ to: e.target.value, from: shown[0] ?? null })}>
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
        <span className="tb-spacer" />
        <button className="btn sm" type="button" onClick={() => openResults(state.companyId)}>
          Make result
        </button>
        {tableTab && rows.length > 0 && (
          <button className="btn sm" type="button" onClick={() => void copy(visible)}>
            Copy table
          </button>
        )}
      </div>
      <div className="seg-switch np-tabs" role="tablist" aria-label="Statements">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={state.tab === t} onClick={() => set({ tab: t })}>
            {TAB_LABELS[t]}
            {t === "issues" && d && d.openIssues > 0 && <span className="np-count"> {d.openIssues}</span>}
          </button>
        ))}
      </div>

      {!d ? (
        <p className="muted pview-pad">Loading…</p>
      ) : state.tab === "issues" ? (
        <div className="np-body">
          <DataIssues companyId={state.companyId} version={version} onFixed={() => setVersion((n) => n + 1)} startOpen />
        </div>
      ) : state.tab === "files" ? (
        <div className="np-body">
          <FilesTab companyId={state.companyId} onChanged={() => setVersion((n) => n + 1)} />
        </div>
      ) : !periods.length ? (
        <div className="empty">
          <h3>No figures yet</h3>
          <p>Upload an MIS, statements or a result note under Files and figures. They are read and saved automatically.</p>
          <button className="btn" type="button" onClick={() => set({ tab: "files" })}>
            Files and figures
          </button>
        </div>
      ) : state.tab === "overview" ? (
        <div className="np-body">
          <Dashboard
            companyId={state.companyId}
            lines={lines}
            entity={entity}
            periods={shown}
            grain={state.grain}
            stored={d.plan}
            canPlan={d.canPlan}
            openIssues={d.openIssues}
            onIssues={() => set({ tab: "issues" })}
            onDrill={(r) => set({ grain: "M", from: r.from, to: r.to })}
            onChanged={() => setVersion((n) => n + 1)}
          />
        </div>
      ) : rows.length ? (
        <div className="np-body">
          <StatementTable rows={visible} all={rows} periods={shown} ttm={state.grain === "Q"} open={open} setOpen={setOpen} onIssue={() => set({ tab: "issues" })} grouped={state.tab === "ops"} />
          <p className="hint">
            ₹ Cr unless marked. Figures in grey italics were worked out (a quarter from its months, a year from its quarters); hover to see how. A dot marks a figure with a data issue. Rows with + open to their parts.
          </p>
        </div>
      ) : (
        <p className="muted pview-pad">No {TAB_LABELS[state.tab].toLowerCase()} figures in this range.</p>
      )}
    </div>
  );
}

function StatementTable({
  rows,
  all,
  periods,
  ttm,
  open,
  setOpen,
  onIssue,
  grouped = false,
}: {
  rows: TableRow[];
  all?: TableRow[];
  periods: string[];
  ttm: boolean;
  open: Set<string>;
  setOpen: (s: Set<string>) => void;
  onIssue: () => void;
  grouped?: boolean;
}) {
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };
  const expandable = (all ?? rows).filter((r) => r.children.length);
  const showTtm = ttm && rows.some((r) => r.ttm !== null);
  // Operating metrics: a group header before the first top-level row of each table.
  const heads: (string | null)[] = [];
  let prev: string | null = null;
  for (const r of rows) {
    const starts = grouped && r.depth === 0 && r.group !== prev;
    heads.push(starts ? r.group : null);
    if (grouped && r.depth === 0) prev = r.group;
  }
  return (
    <>
      {expandable.length > 0 && (
        <div className="np-expand">
          <button className="linkbtn" type="button" onClick={() => setOpen(new Set(expandable.map((r) => r.id)))}>
            Open all
          </button>
          <button className="linkbtn" type="button" onClick={() => setOpen(new Set())}>
            Close all
          </button>
        </div>
      )}
      <div className="np-scroll">
        <table className="np-table">
          <thead>
            <tr>
              <th scope="col" className="np-label">
                <span className="sr-only">Line</span>
              </th>
              {periods.map((p) => (
                <th key={p} scope="col">
                  {periodLabel(p)}
                </th>
              ))}
              {showTtm && <th scope="col">TTM</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => {
              const head = heads[ri] ?? null;
              return (
                <Fragment key={r.id}>
                  {head !== null && (
                    <tr className="np-group">
                      <th scope="rowgroup" colSpan={periods.length + 1 + (showTtm ? 1 : 0)}>
                        {head || "Other"}
                      </th>
                    </tr>
                  )}
                  <tr className={`${r.key ? "np-key" : ""}${r.kind === "MARGIN" ? " np-margin" : ""}`}>
                    <th scope="row" className="np-label" style={{ paddingLeft: `${12 + r.depth * 16}px` }}>
                      {r.children.length > 0 ? (
                        <button type="button" className="np-toggle" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)}>
                          <span aria-hidden="true">{open.has(r.id) ? "−" : "+"}</span> {r.label}
                        </button>
                      ) : (
                        r.label
                      )}
                      {r.unit === "NUM" && r.unitLabel ? <span className="muted np-unit"> {r.unitLabel}</span> : null}
                    </th>
                    {r.cells.map((c, i) => (
                      <td key={i} className={c.how ? "np-derived" : undefined} title={c.how ?? undefined}>
                        {fmt(c.value, r.unit)}
                        {c.issue && (
                          <button type="button" className="np-dot" aria-label="This figure has a data issue" onClick={onIssue}>
                            •
                          </button>
                        )}
                      </td>
                    ))}
                    {showTtm && <td>{fmt(r.ttm, r.unit)}</td>}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Files and figures: the company's MIS, statements and result notes by quarter, their reads, and the editable grid. */
function FilesTab({ companyId, onChanged }: { companyId: string; onChanged: () => void }) {
  const [files, setFiles] = useState<FileItem[] | null>(null);
  const reload = useCallback(async () => {
    const r = await getCompanyDetail(companyId).catch(() => null);
    if (r?.ok) setFiles(r.data.files);
    onChanged();
  }, [companyId, onChanged]);
  useEffect(() => {
    let live = true;
    void getCompanyDetail(companyId).then((r) => {
      if (live && r.ok) setFiles(r.data.files);
    });
    return () => {
      live = false;
    };
  }, [companyId]);
  if (!files) return <p className="muted">Loading…</p>;
  return <MisSection companyId={companyId} files={files} reload={reload} onFiguresChanged={onChanged} />;
}