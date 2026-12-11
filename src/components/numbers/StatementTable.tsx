"use client";

// The tables of the Numbers page (SPEC §15.17): one statement table with drill-down, the line menu and the figure
// format. Its own file so a script can render it (scripts/pl-gates.mjs, G7) without the page's data loading.
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { linkLine } from "@/actions/links";
import { basisCaptions, type BasisSetting } from "@/lib/domain/basis";
import { monthsOf } from "@/lib/domain/dashPlan";
import { LINK_KINDS, type LinkItem, type LinkKind } from "@/lib/domain/lineLinks";
import { periodLabel } from "@/lib/domain/misHistory";
import { fitColumns, visibleRows, windowOf, WORKED_EBITDA_ID, type Grain, type StatementLine, type TableRow } from "@/lib/domain/statements";

/** ₹ Cr with Indian grouping and 2 decimals, negatives in brackets; percentages to 1 decimal; counts grouped. */
export function fmt(v: number | null, unit: TableRow["unit"]): string {
  if (v === null || !Number.isFinite(v)) return "";
  const n = Math.abs(v) < 0.005 ? 0 : v; // a rounding speck, not "(0.00)"
  if (unit === "PCT") return `${n < 0 ? "(" : ""}${Math.abs(n).toFixed(1)}%${n < 0 ? ")" : ""}`;
  if (unit === "TIMES") return `${n < 0 ? "(" : ""}${Math.abs(n).toFixed(2)}x${n < 0 ? ")" : ""}`;
  if (unit === "INR") {
    const r = Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2 });
    return n < 0 ? `(₹${r})` : `₹${r}`;
  }
  const digits = unit === "INR_CR" ? 2 : Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2;
  const s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: unit === "INR_CR" ? 2 : 0, maximumFractionDigits: digits });
  return n < 0 ? `(${s})` : s;
}

export function StatementTable({
  id,
  title,
  rows: all,
  periods,
  grain,
  ttm,
  grouped,
  onIssue,
  onDrill,
  toast,
  extra,
  menu,
  colLabel = periodLabel,
  basis = null,
}: {
  id: string;
  title: string;
  rows: TableRow[];
  periods: string[];
  grain: Grain;
  ttm: boolean;
  grouped: boolean;
  onIssue: () => void;
  onDrill?: (r: { from: string; to: string }) => void;
  toast: (m: string) => void;
  extra?: ReactNode;
  /** The line menu (Part of…, Driver of…, Unlink), SPEC §15.18 */
  menu?: MenuProps;
  /** A column's heading (a partial quarter's months say so) */
  colLabel?: (p: string) => string;
  /** The accounting basis under the headings, where it starts or changes (SPEC §15.20) */
  basis?: BasisSetting | null;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menuAt, setMenuAt] = useState<{ lineId: string; top: number; left: number } | null>(null);
  // A line worked out on the page (EBITDA from the statements) has nothing stored to link.
  const menuLine = menuAt && menu && !menuAt.lineId.startsWith(WORKED_EBITDA_ID) ? menu.lines.find((l) => l.id === menuAt.lineId) : undefined;
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const rows = visibleRows(all, open);
  const toggle = (rid: string) => {
    const next = new Set(open);
    if (next.has(rid)) next.delete(rid);
    else next.add(rid);
    setOpen(next);
  };
  const expandable = all.filter((r) => r.children.length);
  const hasTtm = ttm && all.some((r) => r.ttm !== null);
  // As many periods as the screen holds (8 quarters at most, as Screener), latest first on the right; the arrows step
  // back through the range. TTM belongs to the latest quarter, so it shows only there.
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const labelW = width && width < 700 ? 140 : width && width < 1100 ? 190 : 230;
  const fit = fitColumns(width, grain, labelW, 88, hasTtm ? 1 : 0);
  const [back, setBack] = useState(0);
  const win = windowOf(periods, fit, back);
  const cols = win.items;
  const cut = <T,>(xs: T[]) => xs.slice(win.start, win.start + cols.length);
  const showTtm = hasTtm && win.back === 0;
  const captions = basisCaptions(basis, cols);
  const heads: (string | null)[] = [];
  let prev: string | null = null;
  for (const r of rows) {
    const starts = grouped && r.depth === 0 && r.group !== prev;
    heads.push(starts ? r.group : null);
    if (grouped && r.depth === 0) prev = r.group;
  }
  const copy = async () => {
    // The whole range goes to Excel, not just the columns on screen.
    const head = ["", ...periods.map(colLabel), ...(hasTtm ? ["TTM"] : [])].join("\t");
    const body = rows.map((r) =>
      [`${"  ".repeat(r.depth)}${r.label}`, ...r.cells.map((c) => (c.value === null ? "" : String(Math.round(c.value * 100) / 100))), ...(hasTtm ? [r.ttm === null ? "" : String(Math.round(r.ttm * 100) / 100)] : [])].join("\t"),
    );
    try {
      await navigator.clipboard.writeText([head, ...body].join("\n"));
      toast("Table copied. Paste it into Excel.");
    } catch {
      toast("Couldn't copy. Your browser blocked the clipboard.");
    }
  };
  return (
    <>
      <div className="np-sec-head">
        <h3 id={`np-${id}-h`} className="np-h">
          {title}
          {id !== "ratios" && id !== "ops" && <span className="np-h-sub">₹ Cr</span>}
        </h3>
        <span className="np-sec-tools">
          {periods.length > cols.length && (
            <span className="np-pager" role="group" aria-label="Periods on view">
              <button className="linkbtn" type="button" onClick={() => setBack(win.back + Math.max(1, cols.length - 1))} disabled={win.start === 0} aria-label="Earlier periods">
                ‹ Earlier
              </button>
              <button className="linkbtn" type="button" onClick={() => setBack(Math.max(0, win.back - Math.max(1, cols.length - 1)))} disabled={win.back === 0} aria-label="Later periods">
                Later ›
              </button>
            </span>
          )}
          {extra}
          {expandable.length > 0 && (
            <>
              <button className="linkbtn" type="button" onClick={() => setOpen(new Set(expandable.map((r) => r.id)))}>
                Open all
              </button>
              <button className="linkbtn" type="button" onClick={() => setOpen(new Set())}>
                Close all
              </button>
            </>
          )}
          <button className="linkbtn" type="button" onClick={() => void copy()}>
            Copy
          </button>
        </span>
      </div>
      <div className="np-scroll" ref={wrap}>
        <table className={`np-table np-fit${cols.length + (showTtm ? 1 : 0) >= 5 ? " np-full" : ""}`}>
          <colgroup>
            <col style={{ width: labelW }} />
            {cols.map((p) => (
              <col key={p} />
            ))}
            {showTtm && <col />}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="np-label">
                <span className="sr-only">Line</span>
              </th>
              {cols.map((p, ci) => {
                const m = onDrill ? monthsOf(p) : null;
                const cap = captions[ci] ?? null;
                return (
                  <th key={p} scope="col">
                    {m && onDrill ? (
                      <button type="button" className="np-colbtn" title="See its months" onClick={() => onDrill(m)}>
                        {colLabel(p)}
                      </button>
                    ) : (
                      colLabel(p)
                    )}
                    {cap && <span className="np-basis">{cap}</span>}
                  </th>
                );
              })}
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
                      <th scope="rowgroup" colSpan={cols.length + 1 + (showTtm ? 1 : 0)}>
                        {head || "Other"}
                      </th>
                    </tr>
                  )}
                  <tr className={`${r.key ? "np-key" : ""}${r.kind === "MARGIN" ? " np-margin" : ""}`}>
                    <th scope="row" className="np-label" style={{ paddingLeft: `${12 + r.depth * 16}px` }} title={r.note}>
                      {r.children.length > 0 ? (
                        <button type="button" className="np-toggle" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)}>
                          {r.label} <span aria-hidden="true">{open.has(r.id) ? "−" : "+"}</span>
                        </button>
                      ) : (
                        r.label
                      )}
                      {(r.unit === "NUM" || r.unit === "INR") && r.unitLabel ? <span className="muted np-unit"> {r.unitLabel}</span> : null}
                      {r.tag ? <span className="np-tag" title="What drives this line (business map)">{r.tag}</span> : null}
                      {menu && r.line && r.kind !== "MARGIN" && (
                        <button
                          type="button"
                          className="np-more"
                          aria-label={`Links for ${r.label}`}
                          aria-haspopup="menu"
                          onClick={(e) => {
                            const b = e.currentTarget.getBoundingClientRect();
                            setMenuAt({ lineId: r.line ?? "", top: b.bottom + 4, left: Math.max(8, Math.min(b.left, window.innerWidth - 300)) });
                          }}
                        >
                          ⋯
                        </button>
                      )}
                    </th>
                    {cut(r.cells).map((c, i) => (
                      <td key={i} className={c.derived ? "np-derived np-dv-cell" : c.how && r.kind !== "MARGIN" && !r.id.startsWith("kpi:") ? "np-derived" : undefined} title={c.how ?? undefined}>
                        {c.nm ? "n.m." : fmt(c.value, r.unit)}
                        {c.derived && (
                          <span className="np-dv" aria-label="Derived figure">
                            d
                          </span>
                        )}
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
      {menu && menuAt && menuLine && <LineMenu key={menuAt.lineId} at={menuAt} line={menuLine} {...menu} onClose={closeMenu} />}
    </>
  );
}

export interface MenuProps {
  lines: StatementLine[];
  links: LinkItem[];
  onLink: (input: Parameters<typeof linkLine>[1]) => Promise<void>;
  onUnlink: (lineId: string) => Promise<void>;
}

const KIND_TEXT: Record<LinkKind, string> = {
  VOLUME: "Volume: orders, amount transacted, disbursed",
  BASE: "Base: assets, loan book, subscribers",
  PRICE: "Price: fee per order, take rate",
  GROSS: "Gross: the revenue before what is passed on",
};

/** A line's links (SPEC §15.18): make it a part or a driver of another line, or unlink it. Saved as the team's own. */
function LineMenu({ at, line, lines, links, onLink, onUnlink, onClose }: MenuProps & { at: { top: number; left: number }; line: StatementLine; onClose: () => void }) {
  const [step, setStep] = useState<"menu" | "part" | "driver">("menu");
  const [target, setTarget] = useState("");
  const [less, setLess] = useState(false);
  const [kind, setKind] = useState<LinkKind>("VOLUME");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button, select")?.focus();
  }, [step]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const click = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && onClose();
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", click);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", click);
    };
  }, [onClose]);
  const parents = links.filter((l) => l.childId === line.id && l.op !== "UNLINK");
  const names = new Map(lines.map((l) => [l.id, l.label]));
  const options = lines.filter((l) => l.id !== line.id && l.entity === line.entity).sort((a, b) => a.label.localeCompare(b.label));
  const save = async (f: () => Promise<void>) => {
    setBusy(true);
    await f();
    setBusy(false);
    onClose();
  };
  return (
    <div className="pop np-linkmenu" ref={box} style={{ top: at.top, left: at.left }} role="dialog" aria-label={`Links for ${line.label}`}>
      <h4>{line.label}</h4>
      {step === "menu" && (
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={() => setStep("part")}>
            Part of…
          </button>
          <button type="button" role="menuitem" onClick={() => setStep("driver")}>
            Driver of…
          </button>
          {parents.length > 0 && (
            <button type="button" role="menuitem" disabled={busy} onClick={() => void save(() => onUnlink(line.id))}>
              Unlink from {[...new Set(parents.map((p) => names.get(p.parentId) ?? "a line"))].join(", ")}
            </button>
          )}
        </div>
      )}
      {step !== "menu" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!target) return;
            void save(() => onLink(step === "part" ? { as: "PART", childId: line.id, parentId: target, sign: less ? -1 : 1 } : { as: "DRIVER", childId: line.id, parentId: target, kind }));
          }}
        >
          <label className="field">
            <span>{step === "part" ? "A part of" : "Drives"}</span>
            <select className="sel" value={target} onChange={(e) => setTarget(e.target.value)} required>
              <option value="">Pick a line</option>
              {options.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                  {l.section ? ` (${l.section})` : ""}
                </option>
              ))}
            </select>
          </label>
          {step === "part" ? (
            <label className="ck">
              <input type="checkbox" checked={less} onChange={(e) => setLess(e.target.checked)} /> Subtracted (a &quot;less&quot; line)
            </label>
          ) : (
            <label className="field">
              <span>As its</span>
              <select className="sel" value={kind} onChange={(e) => setKind(e.target.value as LinkKind)}>
                {LINK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_TEXT[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="foot">
            <button className="btn-ghost sm" type="button" onClick={() => setStep("menu")}>
              Back
            </button>
            <button className="btn sm" type="submit" disabled={busy || !target}>
              Save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
