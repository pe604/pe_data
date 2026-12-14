"use client";

// The tables of the Numbers page (SPEC §15.17): one statement table with drill-down, the line menu and the figure
// format. Its own file so a script can render it (scripts/pl-gates.mjs, G7) without the page's data loading.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { linkLine } from "@/actions/links";
import { basisCaptions, type BasisSetting } from "@/lib/domain/basis";
import { monthsOf } from "@/lib/domain/dashPlan";
import { LINK_KINDS, type LinkItem, type LinkKind } from "@/lib/domain/lineLinks";
import { periodLabel } from "@/lib/domain/misHistory";
import { fitColumns, visibleRows, windowOf, WORKED_EBITDA_ID, type Cell, type Grain, type StatementLine, type TableRow } from "@/lib/domain/statements";
import { growthCells, type ColumnSource, type SegmentMenu, type SegmentPart } from "@/lib/domain/numbersView";
import { titleWith, useNames } from "./names";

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
  sources,
  segments,
  tools,
  plainNames = false,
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
  /** The file each column is read from, a row under the table (Numbers, 2026-12-14) */
  sources?: ColumnSource[];
  /** Ways revenue splits: a Segments button (a menu when there are several) replaces the table with blocks */
  segments?: SegmentMenu[];
  /** More controls in the header, before the others (the Company view switch) */
  tools?: ReactNode;
  /** Every name as it is, whatever the Names switch says (the Standard view, SPEC §15.20) */
  plainNames?: boolean;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [seg, setSeg] = useState<string | null>(null);
  const [segPick, setSegPick] = useState(false);
  const segOpen = segments?.find((m) => m.id === seg) ?? null;
  const [menuAt, setMenuAt] = useState<{ lineId: string; top: number; left: number } | null>(null);
  // A line worked out on the page (EBITDA from the statements) has nothing stored to link.
  const menuLine = menuAt && menu && !menuAt.lineId.startsWith(WORKED_EBITDA_ID) ? menu.lines.find((l) => l.id === menuAt.lineId) : undefined;
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const rows = visibleRows(all, open);
  // A clean table by default (2026-12-14): each cell one figure; "% of sales" under the costs and each column's file
  // show on a tap.
  const [showShare, setShowShare] = useState(false);
  const [showSrc, setShowSrc] = useState(false);
  const hasShare = all.some((r) => r.cells.some((c) => c.share !== null && c.share !== undefined));
  const hasSrc = !!sources && sources.length === periods.length;
  // Short labels (SPEC §15.20): over the whole table, so a clash keeps both full names whatever is open.
  const names = useNames();
  const shownNames = useMemo(() => (plainNames ? null : names.many(all.map((r) => ({ key: r.id, label: r.label, line: r.line ?? (r.kind === "MARGIN" ? r.owner : r.id) })))), [plainNames, names, all]);
  const nameOfRow = (r: TableRow) => shownNames?.get(r.id)?.shown ?? r.label;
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
      [`${"  ".repeat(r.depth)}${nameOfRow(r)}`, ...r.cells.map((c) => (c.value === null ? "" : String(Math.round(c.value * 100) / 100))), ...(hasTtm ? [r.ttm === null ? "" : String(Math.round(r.ttm * 100) / 100)] : [])].join("\t"),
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
          {tools}
          {segments && segments.length > 0 && (
            <span className="np-segtool">
              {segOpen ? (
                <button className="linkbtn" type="button" onClick={() => setSeg(null)}>
                  Close segments
                </button>
              ) : segments.length === 1 ? (
                <button className="linkbtn" type="button" onClick={() => setSeg(segments[0]?.id ?? null)}>
                  Segments
                </button>
              ) : (
                <>
                  <button className="linkbtn" type="button" aria-haspopup="menu" aria-expanded={segPick} onClick={() => setSegPick((v) => !v)}>
                    Segments ▾
                  </button>
                  {segPick && (
                    <span className="pop np-segmenu" role="menu">
                      {segments.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setSeg(m.id);
                            setSegPick(false);
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </span>
                  )}
                </>
              )}
            </span>
          )}
          {extra}
          {!segOpen && expandable.length > 0 && (
            <>
              <button className="linkbtn" type="button" onClick={() => setOpen(new Set(expandable.map((r) => r.id)))}>
                Open all
              </button>
              <button className="linkbtn" type="button" onClick={() => setOpen(new Set())}>
                Close all
              </button>
            </>
          )}
          {hasShare && (
            <button className="np-pill" type="button" aria-pressed={showShare} onClick={() => setShowShare(!showShare)} title="Each cost as a % of sales, under its figure">
              % of sales
            </button>
          )}
          {hasSrc && (
            <button className="np-pill" type="button" aria-pressed={showSrc} onClick={() => setShowSrc(!showSrc)} title="The file each column is read from">
              Sources
            </button>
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
          {segOpen ? (
            <SegmentBlocks menu={segOpen} periods={periods} cut={cut} basis={basis} span={cols.length + 1 + (showTtm ? 1 : 0)} plain={plainNames} />
          ) : (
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
                    <th scope="row" className="np-label" style={{ paddingLeft: `${12 + r.depth * 16}px` }} title={titleWith(r.note, shownNames?.get(r.id))}>
                      {r.children.length > 0 ? (
                        <button type="button" className="np-toggle" aria-expanded={open.has(r.id)} onClick={() => toggle(r.id)}>
                          {nameOfRow(r)} <span aria-hidden="true">{open.has(r.id) ? "−" : "+"}</span>
                        </button>
                      ) : (
                        nameOfRow(r)
                      )}
                      {(r.unit === "NUM" || r.unit === "INR") && r.unitLabel ? <span className="muted np-unit"> {r.unitLabel}</span> : null}
                      {r.tag ? <span className="np-tag" title="What drives this line (business map)">{r.tag}</span> : null}
                      {menu && r.line && r.kind !== "MARGIN" && (
                        <button
                          type="button"
                          className="np-more"
                          aria-label={`Links for ${nameOfRow(r)}`}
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
                      <td key={i} className={[c.derived ? "np-derived np-dv-cell" : c.how && r.kind !== "MARGIN" && !r.id.startsWith("kpi:") ? "np-derived" : "", !c.nm && c.value !== null && c.value <= -0.005 ? "np-neg" : ""].filter(Boolean).join(" ") || undefined} title={c.how ?? undefined}>
                        <span className="np-v">{c.nm ? "n.m." : fmt(c.value, r.unit)}</span>
                        {showShare && c.share !== null && c.share !== undefined && c.value !== null && (
                          <span className="np-share" title="% of revenue">
                            {fmt(c.share, "PCT")}
                          </span>
                        )}
                        {c.derived && <span className="sr-only"> (derived)</span>}
                        {c.issue && (
                          <button type="button" className="np-dot" aria-label="This figure has a data issue" onClick={onIssue}>
                            •
                          </button>
                        )}
                      </td>
                    ))}
                    {showTtm && (
                      <td className={r.ttm !== null && r.ttm <= -0.005 ? "np-neg" : undefined}>
                        {fmt(r.ttm, r.unit)}
                        {showShare && r.ttmShare !== null && r.ttmShare !== undefined && r.ttm !== null && (
                          <span className="np-share" title="% of revenue">
                            {fmt(r.ttmShare, "PCT")}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
          )}
          {hasSrc && showSrc && sources && (
            <tfoot>
              <tr className="np-srcrow">
                <th scope="row" className="np-label">
                  Source
                </th>
                {cut(sources).map((x, i) => (
                  <td key={i} title={x.title}>
                    {x.fileId ? (
                      <a href={`/api/files/${encodeURIComponent(x.fileId)}`} target="_blank" rel="noopener noreferrer">
                        {x.label}
                      </a>
                    ) : (
                      x.label
                    )}
                  </td>
                ))}
                {showTtm && <td />}
              </tr>
            </tfoot>
          )}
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

type SegMode = "amount" | "growth" | "margin" | "roce";

/**
 * Screener's segment blocks (2026-12-14): revenue by part (amount or growth), the segment result where the file has it
 * (amount, margin or growth) and capital employed (amount or ROCE). Parts that don't add up to revenue show an
 * Unreconciled row.
 */
function SegmentBlocks({ menu, periods, cut, basis, span, plain }: { menu: SegmentMenu; periods: string[]; cut: <T>(xs: T[]) => T[]; basis: BasisSetting | null; span: number; plain: boolean }) {
  const [rev, setRev] = useState<SegMode>("amount");
  const [res, setRes] = useState<SegMode>("amount");
  const [cap, setCap] = useState<SegMode>("amount");
  const growth = (p: SegmentPart) => p.growth ?? growthCells(p.cells, periods, basis);
  const names = useNames();
  const one = (label: string) => (plain ? { shown: label, full: null, aliases: [] } : names.one(label));
  const ratio = (a: Cell[], b: Cell[], yearly: boolean): Cell[] =>
    a.map((c, i) => {
      const x = c.value;
      const y = b[i]?.value ?? null;
      const months = yearly ? (/^FY\d{2}-Q[1-4]$/.test(periods[i] ?? "") ? 3 : /^\d{4}-\d{2}$/.test(periods[i] ?? "") ? 1 : 12) : 12;
      return x !== null && y !== null && y > 0 ? { value: ((x * (12 / months)) / y) * 100, how: null, issue: false } : { value: null, how: null, issue: false };
    });
  const block = (title: string, modes: [SegMode, string][], mode: SegMode, setMode: (m: SegMode) => void, parts: SegmentPart[], show: (p: SegmentPart, k: number) => Cell[], unit: (m: SegMode) => TableRow["unit"], extra?: ReactNode) => (
    <tbody className="np-segblock">
      <tr className="np-group">
        <th scope="rowgroup" colSpan={span}>
          <span className="np-segtitle">{title}</span>
          <span className="seg-switch sm" role="radiogroup" aria-label={`${title}: show`}>
            {modes.map(([m, l]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
                {l}
              </button>
            ))}
          </span>
        </th>
      </tr>
      {parts.map((p, k) => (
        <tr key={p.label}>
          <th scope="row" className="np-label" style={{ paddingLeft: "28px" }} title={titleWith(null, one(p.label))}>
            {one(p.label).shown}
          </th>
          {cut(show(p, k)).map((c, i) => (
            <td key={i} title={c.how ?? undefined}>
              {c.nm ? "n.m." : fmt(c.value, unit(mode))}
            </td>
          ))}
        </tr>
      ))}
      {extra}
    </tbody>
  );
  const res0 = menu.results;
  const capParts = menu.capital;
  return (
    <>
      {block(
        menu.title,
        [
          ["amount", "Amount"],
          ["growth", "Growth %"],
        ],
        rev,
        setRev,
        menu.parts,
        (p) => (rev === "growth" ? growth(p) : p.cells),
        (m) => (m === "amount" ? "INR_CR" : "PCT"),
        rev === "amount" ? (
          <>
            {menu.unrec ? (
              <tr className="np-unrec">
                <th scope="row" className="np-label" style={{ paddingLeft: "28px" }} title={`${menu.base.label} less the parts: they don't add up to it`}>
                  Unallocated ({menu.base.label.toLowerCase()} less the parts)
                </th>
                {cut(menu.unrec).map((c, i) => (
                  <td key={i} title={c.how ?? undefined}>
                    {fmt(c.value, "INR_CR")}
                  </td>
                ))}
              </tr>
            ) : null}
            <tr className="np-segtotal">
              <th scope="row" className="np-label" title={titleWith(null, one(menu.base.label))}>
                {one(menu.base.label).shown}
              </th>
              {cut(menu.base.cells).map((c, i) => (
                <td key={i} title={c.how ?? undefined}>
                  {fmt(c.value, "INR_CR")}
                </td>
              ))}
            </tr>
          </>
        ) : null,
      )}
      {res0 &&
        block(
          `Segment result (${res0.title})`,
          [
            ["amount", "Amount"],
            ["margin", "Margin %"],
            ["growth", "Growth %"],
          ],
          res,
          setRes,
          res0.parts,
          (p, k) => (res === "growth" ? growth(p) : res === "margin" ? ratio(p.cells, menu.parts[k]?.cells ?? [], false) : p.cells),
          (m) => (m === "amount" ? "INR_CR" : "PCT"),
        )}
      {capParts &&
        block(
          "Capital employed",
          [
            ["amount", "Amount"],
            ["roce", "ROCE %"],
          ],
          cap,
          setCap,
          capParts,
          (p, k) => (cap === "roce" ? ratio(res0?.parts[k]?.cells ?? [], p.cells, true) : p.cells),
          (m) => (m === "amount" ? "INR_CR" : "PCT"),
        )}
    </>
  );
}
