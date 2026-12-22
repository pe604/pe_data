"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { updateCompany } from "@/actions/companies";
import { STAGE_LABELS, STAGES, stageIndex, type PersonRole, type Stage } from "@/lib/domain/constants";
import { ageClass, daysFor, fmtDate, todayISO } from "@/lib/domain/dates";
import type { CompanyRow } from "@/lib/domain/types";
import { applyFilters, emptyFilters, HEADER_SORTS, sortRows, withKept, type ViewState } from "@/lib/domain/view";
import { fmtCr } from "@/lib/domain/money";
import { portfolioSummary, splitParts, type FundSplit } from "@/lib/domain/portfolio";
import { DatePopover, OneDrivePopover, PeoplePopover, SectorPopover } from "../cells/popovers";
import { useStore, type DrawerTab } from "../store";
import { CloudFill, CloudLine } from "../ui/icons";
import { HighlightChips } from "../drawer/ReadTab";
import { AiViewCell } from "../read/AiView";
import { Sheet } from "../ui/sheet";
import { BankerNames, ViaChips } from "../bankers/ViaLinks";

type Props = {
  rows: CompanyRow[];
  view: ViewState;
  setView: React.Dispatch<React.SetStateAction<ViewState>>;
  openId: string | null;
};

type Pop = { kind: "sector" | "date" | "od" | PersonRole; id: string; el: HTMLElement };

const EMPTY = {
  pipeline: ["No companies in the pipeline yet", "Add a deck to start tracking your first deal."],
  rejected: ["No rejected companies", "Companies you reject appear here with the reason."],
  invested: ["No investments yet", "Companies you invest in move here from the pipeline."],
  ipo: ["No listed companies", "When a company lists, open it and choose Move to IPO."],
} as const;

/** A Research login sees only its own companies (SPEC §3.2), so an empty list says so. */
const EMPTY_RESEARCH = {
  pipeline: ["No deals for you yet", "Deals where you're in Assigned Research show here."],
  rejected: EMPTY.rejected,
  invested: ["No portfolio companies for you yet", "Portfolio companies where you're in Assigned Research show here."],
  ipo: ["No listed companies for you yet", "Listed companies where you're in Assigned Research show here."],
} as const;

export function DealTable({ rows, view, setView, openId }: Props) {
  const { mutate, openDrawer, openAdd, getRow, access, kept } = useStore();
  // A Research login (SPEC §3.2) sees the cells but can't change them; the server refuses any change too.
  const ro = !access.edit;
  const [pop, setPop] = useState<Pop | null>(null);
  const today = todayISO();
  const matching = useMemo(() => applyFilters(rows, view.f, null, view.tab), [rows, view.f, view.tab]);
  const list = useMemo(() => sortRows(withKept(rows, matching, kept), view.sort, today), [rows, matching, kept, view.sort, today]);
  // A row kept after an edit moved it out of the filter: shown, marked, until the filter changes.
  const outside = useMemo(() => {
    const m = new Set(matching.map((c) => c.id));
    return new Set(list.filter((c) => !m.has(c.id)).map((c) => c.id));
  }, [list, matching]);
  const exited = view.tab !== "pipeline";
  // Invested: no Priority, Stage at exit or Via; an Amount invested column instead.
  // IPO has the same columns, with the listing date in place of First invested.
  const ipo = view.tab === "ipo";
  const invested = view.tab === "invested" || ipo;
  const colCount = invested ? 8 : 12;
  // Leaving the table (tab change, empty list) brings the stage bar and PE team back.
  useEffect(() => () => document.getElementById("app")?.classList.remove("table-scrolled"), []);

  if (!rows.length) {
    const [h, p] = (ro ? EMPTY_RESEARCH : EMPTY)[view.tab];
    return (
      <div className="table-wrap">
        <div className="empty">
          <h3>{h}</h3>
          <p>{p}</p>
          {view.tab === "pipeline" && !ro && (
            <button className="btn primary" type="button" onClick={openAdd}>
              Add company
            </button>
          )}
        </div>
      </div>
    );
  }

  const th = (cls: string, label: string, key?: string) => {
    if (!key) return <th className={cls}>{label}</th>;
    const [a, b] = HEADER_SORTS[key];
    const arr = view.sort === a ? "↑" : view.sort === b ? "↓" : "";
    return (
      <th
        className={cls + " sortable"}
        aria-sort={arr ? (arr === "↑" ? "ascending" : "descending") : "none"}
        tabIndex={0}
        onClick={() => setView((v) => ({ ...v, sort: v.sort === a ? b : a }))}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setView((v) => ({ ...v, sort: v.sort === a ? b : a }));
          }
        }}
      >
        {label}
        {arr && <span className="arr">{arr}</span>}
      </th>
    );
  };

  const openPop = (kind: Pop["kind"], id: string) => (e: React.MouseEvent<HTMLElement>) => {
    const el = e.currentTarget;
    setPop((p) => (p && p.kind === kind && p.id === id ? null : { kind, id, el }));
  };
  const cellKey = (kind: Pop["kind"], id: string) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const el = e.currentTarget;
      setPop({ kind, id, el });
    }
  };
  const popRow = pop ? getRow(pop.id) : undefined;

  return (
    <>
    <DealCards
      list={list}
      outside={outside}
      today={today}
      openId={openId}
      onClear={() => setView((v) => ({ ...v, f: emptyFilters() }))}
      onStage={(c, s) => mutate(c.id, { stage: s }, () => updateCompany(c.id, { stage: s }))}
      onPriority={(c, p) => mutate(c.id, { priority: p }, () => updateCompany(c.id, { priority: p }))}
    />
    <div className="table-wrap" onScroll={foldTop}>
      <table className="grid">
        <thead>
          <tr>
            {th("c-co", "Company", "co")}
            {th("c-od", "OneDrive")}
            {th("c-sec", "Sector & sub-sector", "sector")}
            {invested && th("c-amt", "Invested", "amount")}
            {!invested && th("c-stage", exited ? "Stage at exit" : "Stage", "stage")}
            {!invested && th("c-pri", "Priority", "pri")}
            {!invested && th("c-read", "AI view")}
            {th("c-pe", "Assigned PE")}
            {th("c-re", "Assigned Research")}
            {th("c-cm", view.tab === "rejected" ? "Rejection reason" : invested ? "Latest update" : "Comment")}
            {!invested && th("c-via", "Via")}
            {ipo ? th("c-date", "Listed on", "listed") : invested ? th("c-date", "First invested", "first") : th("c-date", "Date", "date")}
            {!invested && th("c-days", "Days", "days")}
          </tr>
        </thead>
        <tbody>
          {!list.length && (
            <tr>
              <td colSpan={colCount}>
                <div className="empty" style={{ padding: 40 }}>
                  <p>No companies match these filters.</p>
                  <button className="btn" type="button" onClick={() => setView((v) => ({ ...v, f: emptyFilters() }))}>
                    Clear filters
                  </button>
                </div>
              </td>
            </tr>
          )}
          {list.map((c, i) => {
            const d = daysFor(c, today);
            const editable = (kind: Pop["kind"]) =>
              ro
                ? {}
                : {
                    role: "button",
                    tabIndex: 0,
                    onClick: openPop(kind, c.id),
                    onKeyDown: cellKey(kind, c.id),
                  };
            return (
              <tr key={c.id} className={(c.id === openId ? "open" : "") + (outside.has(c.id) ? " kept" : "") || undefined}>
                <td className="c-co">
                  <div className="co-line">
                    <span className="idx">{i + 1}</span>
                    <button className="co-name" type="button" onClick={() => openDrawer(c.id)}>
                      {c.name || "Untitled"}
                    </button>
                  </div>
                  {outside.has(c.id) && <KeptNote />}
                  {c.fileCount > 0 && (
                    <span className="co-sub">
                      {c.fileCount} file{c.fileCount > 1 ? "s" : ""}
                    </span>
                  )}
                  {!invested && <HighlightChips list={c.highlights} />}
                </td>
                <td className="c-od">
                  {c.oneDriveUrl ? (
                    <span className="od">
                      <a
                        className="od-btn on"
                        href={c.oneDriveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open the OneDrive folder"
                        aria-label={`Open the OneDrive folder for ${c.name}`}
                      >
                        <CloudFill />
                      </a>
                      {!ro && (
                      <button
                        className="od-edit"
                        type="button"
                        title="Edit link"
                        aria-label={`Edit the OneDrive link for ${c.name}`}
                        onClick={openPop("od", c.id)}
                      >
                        ✎
                      </button>
                      )}
                    </span>
                  ) : ro ? null : (
                    <button
                      className="od-btn"
                      type="button"
                      title="Add the OneDrive link"
                      aria-label={`Add the OneDrive link for ${c.name}`}
                      onClick={openPop("od", c.id)}
                    >
                      <CloudLine />
                    </button>
                  )}
                </td>
                <td className={"c-sec" + (ro ? "" : " editable")} {...editable("sector")}>
                  {c.sector || c.subSector ? (
                    <>
                      <div className="sec">{c.sector}</div>
                      <div className="sub">{c.subSector}</div>
                    </>
                  ) : (
                    <span className="ph">Add sector</span>
                  )}
                </td>
                {invested && <HoldingCells c={c} open={() => openDrawer(c.id, c.status === "LISTED" ? undefined : "overview")} />}
                {!invested && (
                <td className="c-stage">
                  <StageCell c={c} onChange={(s) => mutate(c.id, { stage: s }, () => updateCompany(c.id, { stage: s }))} />
                </td>
                )}
                {!invested && (
                <td className="c-pri">
                  <select
                    className={"pri-sel p" + (c.priority ?? 0)}
                    aria-label={`Priority for ${c.name}`}
                    value={c.priority ?? ""}
                    disabled={ro}
                    onChange={(e) => {
                      const p = e.target.value ? Number(e.target.value) : null;
                      void mutate(c.id, { priority: p }, () => updateCompany(c.id, { priority: p }));
                    }}
                  >
                    <option value="">Set</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        P{n}
                      </option>
                    ))}
                  </select>
                </td>
                )}
                {!invested && (
                  <td className="c-read">
                    <AiViewCell c={c} open={() => openDrawer(c.id, "read")} />
                  </td>
                )}
                <td className={"c-pe" + (ro ? "" : " editable")} {...editable("PE")}>
                  <Chips names={c.pe} />
                </td>
                <td className={"c-re" + (ro ? "" : " editable")} {...editable("RESEARCH")}>
                  <Chips names={c.research} />
                </td>
                <td
                  className="c-cm editable"
                  role="button"
                  tabIndex={0}
                  onClick={() => openDrawer(c.id, cmTab(c))}
                  onKeyDown={(e) => e.key === "Enter" && openDrawer(c.id, cmTab(c))}
                >
                  <CommentCell c={c} />
                </td>
                {!invested && (
                  <td className={"c-via" + (ro ? "" : " editable")} {...editable("VIA")}>
                    <ViaChips c={c} />
                  </td>
                )}
                {ipo ? (
                  <td className="c-date">{fmtDate(c.listedAt)}</td>
                ) : invested ? (
                  <td className="c-date editable" role="button" tabIndex={0} title="Date of the first round" onClick={() => openDrawer(c.id, "overview")} onKeyDown={(e) => e.key === "Enter" && openDrawer(c.id, "overview")}>
                    {c.holding?.firstDate ? fmtDate(c.holding.firstDate) : <span className="ph">–</span>}
                  </td>
                ) : (
                <td className={"c-date" + (ro ? "" : " editable")} {...editable("date")}>
                  {c.dateReceived ? fmtDate(c.dateReceived) : <span className="ph">Set date</span>}
                </td>
                )}
                {!invested && (
                <td className="c-days">
                  {d === null ? (
                    <span className="ph">–</span>
                  ) : (
                    <span
                      className={"days " + ageClass(d, c.status)}
                      title={c.status !== "PIPELINE" ? "Stopped when the company left the pipeline" : "Days since the deck was received"}
                    >
                      {d}
                      <small>d</small>
                    </span>
                  )}
                </td>
                )}
              </tr>
            );
          })}
        </tbody>
        {invested && list.length > 0 && <TotalRow rows={list} colCount={colCount} />}
      </table>
      {pop && popRow && (
        <>
          {pop.kind === "sector" && <SectorPopover c={popRow} anchor={pop.el} onClose={() => setPop(null)} />}
          {pop.kind === "date" && <DatePopover c={popRow} anchor={pop.el} onClose={() => setPop(null)} />}
          {pop.kind === "od" && <OneDrivePopover c={popRow} anchor={pop.el} onClose={() => setPop(null)} />}
          {(pop.kind === "PE" || pop.kind === "RESEARCH" || pop.kind === "VIA") && (
            <PeoplePopover key={pop.kind + pop.id} c={popRow} role={pop.kind} anchor={pop.el} onClose={() => setPop(null)} />
          )}
        </>
      )}
    </div>
    </>
  );
}

/**
 * Phones, foldables and tablets (mobile Phase 1): dense two-line rows instead of the wide table, about eight to a
 * screen. Line 1: name and priority pill; line 2: AI view, stage rail and stage; line 3: the next step; then days
 * waiting, owners and files. The pill and the rail open small sheets; anywhere else opens the company. CSS shows either
 * these rows or the table, never both. Rejected shows 50 rows at a time.
 */
const PAGE = 50;

function DealCards({
  list,
  outside,
  today,
  openId,
  onClear,
  onStage,
  onPriority,
}: {
  list: CompanyRow[];
  outside: ReadonlySet<string>;
  today: string;
  openId: string | null;
  onClear: () => void;
  onStage: (c: CompanyRow, s: Stage) => void;
  onPriority: (c: CompanyRow, p: number | null) => void;
}) {
  const { openDrawer, access, getRow } = useStore();
  const ro = !access.edit;
  const [quick, setQuick] = useState<{ kind: "pri" | "stage"; id: string } | null>(null);
  const rejected = list.length > 0 && list[0].status === "REJECTED";
  const [limit, setLimit] = useState(PAGE);
  // A new filter or sort starts again from the top 50.
  const [prevList, setPrevList] = useState(list);
  if (prevList !== list && (prevList.length !== list.length || prevList[0]?.id !== list[0]?.id)) {
    setPrevList(list);
    setLimit(PAGE);
  }
  const shown = rejected ? list.slice(0, limit) : list;
  const more = rejected && list.length > limit;
  const sentinel = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) setLimit((n) => n + PAGE);
    }, { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, limit]);

  if (!list.length)
    return (
      <div className="dcards">
        <div className="empty" style={{ padding: 40 }}>
          <p>No companies match these filters.</p>
          <button className="btn" type="button" onClick={onClear}>
            Clear filters
          </button>
        </div>
      </div>
    );
  const qRow = quick ? getRow(quick.id) : undefined;
  return (
    <>
    <ol className="dcards" aria-label="Companies">
      {shown.map((c) => {
        const d = daysFor(c, today);
        const pipeline = c.status === "PIPELINE";
        const invested = c.status === "INVESTED";
        const people = [...c.pe, ...c.research];
        return (
          <li
            key={c.id}
            data-id={c.id}
            className={"drow dcard" + (c.id === openId ? " open" : "") + (outside.has(c.id) ? " kept" : "")}
            onClick={(e) => {
              if ((e.target as Element).closest("button,a,select,input")) return;
              openDrawer(c.id);
            }}
          >
            <div className="dr-1">
              <button className="co-name dr-name" type="button" onClick={() => openDrawer(c.id)}>
                {c.name || "Untitled"}
              </button>
              {outside.has(c.id) && <KeptNote />}
              {pipeline && (
                <button
                  type="button"
                  className={"dr-pri p" + (c.priority ?? 0)}
                  aria-label={`Priority for ${c.name}: ${c.priority ? "P" + c.priority : "not set"}`}
                  aria-haspopup="dialog"
                  disabled={ro}
                  onClick={() => setQuick({ kind: "pri", id: c.id })}
                >
                  {c.priority ? `P${c.priority}` : "Set"}
                </button>
              )}
            </div>
            <div className="dr-2">
              {/* The AI view sits under the priority (SPEC §17.10). */}
              {!invested && c.status !== "LISTED" && (
                <div className="dc-view">
                  <AiViewCell c={c} open={() => openDrawer(c.id, "read")} />
                </div>
              )}
              {pipeline ? (
                <button
                  type="button"
                  className="dr-stage"
                  aria-label={`Stage for ${c.name}: ${STAGE_LABELS[c.stage]}`}
                  aria-haspopup="dialog"
                  disabled={ro}
                  onClick={() => setQuick({ kind: "stage", id: c.id })}
                >
                  <StageRail stage={c.stage} />
                  <span>{STAGE_LABELS[c.stage]}</span>
                </button>
              ) : invested ? (
                <div className="dr-amt">
                  {c.holding?.invested ? (
                    <>
                      <span className="amt">{fmtCr(c.holding.invested)}</span>
                      <FundSplitLine split={c.holding.byFund} />
                    </>
                  ) : (
                    <span className="ph">No rounds yet</span>
                  )}
                  {c.listedAt && <div className="sub">Held</div>}
                </div>
              ) : c.status === "LISTED" ? (
                <span className="muted">Not held</span>
              ) : (
                <span className="dr-exit">
                  Rejected {fmtDate(c.exitAt)}{c.rejectedBy && ` by ${c.rejectedBy}`}
                  {!c.directInvested && <span className="muted"> · at {STAGE_LABELS[c.exitStage ?? c.stage]}</span>}
                </span>
              )}
            </div>
            {/* The next step: the latest comment, the rejection reason, or the latest update (no line when there is none). */}
            {(c.status === "REJECTED" || (invested ? c.latestUpdate : c.latestComment)) && (
            <button type="button" className="dr-cm" onClick={() => openDrawer(c.id, cmTab(c))}>
              {c.status === "REJECTED" ? (
                <span className="cm-text">{c.rejectReason || <span className="ph">No reason given</span>}</span>
              ) : (
                <CommentCell c={c} />
              )}
            </button>
            )}
            <div className="dr-foot">
              {pipeline && d !== null && (
                <span className={"dr-days " + (d > 30 ? "late" : "")}>
                  {d} d waiting
                </span>
              )}
              {c.listedAt && <span>Listed {fmtDate(c.listedAt)}</span>}
              {invested && !c.listedAt && c.holding?.firstDate && <span>First invested {fmtDate(c.holding.firstDate)}</span>}
              {people.length > 0 && (
                <span className="dr-people" title={people.join(", ")}>
                  {people.map((n) => (
                    <span key={n} className="dr-av" title={n}>
                      {initialsOf(n)}
                    </span>
                  ))}
                </span>
              )}
              {c.fileCount > 0 && (
                <span>
                  {c.fileCount} file{c.fileCount > 1 ? "s" : ""}
                </span>
              )}
              <BankerNames companyId={c.id} className="dc-via" />
            </div>
          </li>
        );
      })}
      {more && (
        <li ref={sentinel} className="dr-more">
          <button className="btn" type="button" onClick={() => setLimit((n) => n + PAGE)}>
            Show more ({list.length - limit} left)
          </button>
        </li>
      )}
    </ol>
    {quick && qRow && quick.kind === "pri" && (
      <Sheet onClose={() => setQuick(null)} label={`Priority for ${qRow.name}`}>
        <p className="quick-h">Priority for {qRow.name}</p>
        <ul className="menu-list" role="list">
          {[1, 2, 3, 4, 5, null].map((p) => (
            <li key={p ?? "none"}>
              <button
                type="button"
                aria-pressed={qRow.priority === p}
                onClick={() => {
                  setQuick(null);
                  if (qRow.priority !== p) onPriority(qRow, p);
                }}
              >
                <span className={"dr-pri p" + (p ?? 0)}>{p ? `P${p}` : "Not set"}</span>
                {qRow.priority === p && <span className="menu-n">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    )}
    {quick && qRow && quick.kind === "stage" && (
      <Sheet onClose={() => setQuick(null)} label={`Stage for ${qRow.name}`}>
        <p className="quick-h">Stage for {qRow.name}</p>
        <ul className="menu-list" role="list">
          {STAGES.map((s) => (
            <li key={s}>
              <button
                type="button"
                aria-pressed={qRow.stage === s}
                onClick={() => {
                  setQuick(null);
                  if (qRow.stage !== s) onStage(qRow, s);
                }}
              >
                <span className="quick-stage">
                  <StageRail stage={s} />
                  {STAGE_LABELS[s]}
                </span>
                {qRow.stage === s && <span className="menu-n">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    )}
    </>
  );
}

/** "Arjun Bhattar" → "AB", "Urvi" → "UR". */
/** On a row an edit moved out of the filter: it stays until the filter changes, so the next field can be filled in. */
function KeptNote() {
  return (
    <span className="kept-note" title="Stays here until you change the filter">
      No longer matches the filter
    </span>
  );
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

/** Invested tab: total invested with the Hedgehogs / Sambhav split underneath. Click opens the Investment tab. */
function HoldingCells({ c, open }: { c: CompanyRow; open: () => void }) {
  const h = c.holding;
  const cell = {
    role: "button",
    tabIndex: 0,
    onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
    title: "Open the investment details",
  } as const;
  return (
    <>
      <td className="c-amt editable" {...cell}>
        {c.status === "LISTED" ? (
          <span className="muted">Not held</span>
        ) : h?.invested ? (
          <>
            <div className="amt">{fmtCr(h.invested)}</div>
            <FundSplitLine split={h.byFund} />
          </>
        ) : (
          <span className="ph">Add rounds</span>
        )}
        {c.status === "INVESTED" && c.listedAt && <div className="sub">Held</div>}
      </td>
    </>
  );
}

/** Total invested for the rows shown, with the fund split. */
function TotalRow({ rows, colCount }: { rows: CompanyRow[]; colCount: number }) {
  const s = portfolioSummary(rows);
  return (
    <tfoot>
      <tr className="total-row">
        <td className="c-co">Total ({rows.length})</td>
        <td />
        <td />
        <td className="c-amt">
          <div className="amt">{fmtCr(s.invested)}</div>
          <FundSplitLine split={s.byFund} />
        </td>
        <td colSpan={colCount - 4} />
      </tr>
    </tfoot>
  );
}

/** "Hedgehogs ₹ 10 Cr · Sambhav ₹ 5 Cr" (rounds without a fund flagged). */
function FundSplitLine({ split }: { split: FundSplit }) {
  const parts = splitParts(split);
  if (!parts.length) return null;
  return (
    <div className="sub fund-split">
      {parts.map(([k, v], i) => (
        <span key={k} className={k === "unset" ? "warn-text" : undefined}>
          {i > 0 && " · "}
          {k === "unset" ? "Fund not set" : k} {fmtCr(v)}
        </span>
      ))}
    </div>
  );
}

function Chips({ names, placeholder = "Assign" }: { names: string[]; placeholder?: string }) {
  if (!names.length) return <span className="ph">{placeholder}</span>;
  return (
    <div className="chips">
      {names.map((n) => (
        <span className="chip" key={n}>
          {n}
        </span>
      ))}
    </div>
  );
}

export function StageRail({ stage }: { stage: Stage }) {
  const si = stageIndex(stage);
  return (
    <div className="rail" aria-hidden="true" style={{ "--rc": `var(--s${Math.max(si, 1)})` } as React.CSSProperties}>
      {STAGES.map((s, i) => (
        <i key={s} className={i <= si && si > 0 ? "on" : ""} />
      ))}
    </div>
  );
}

function StageCell({ c, onChange }: { c: CompanyRow; onChange: (s: Stage) => void }) {
  const { access } = useStore();
  if (c.status !== "PIPELINE") {
    const s = c.exitStage ?? c.stage;
    // Exit stamp (SPEC §11): the deal keeps its place with a stamp instead of vanishing.
    return (
      <>
        <span className={"stamp " + (c.status === "REJECTED" ? "rejected" : "invested")}>{c.status === "REJECTED" ? "Rejected" : "Invested"}</span>
        <span className="stamp-sub">{c.directInvested ? "Added directly" : `at ${STAGE_LABELS[s]}`}</span>
      </>
    );
  }
  return (
    <>
      <StageRail stage={c.stage} />
      <select className="stage-sel" aria-label={`Stage for ${c.name}`} value={c.stage} disabled={!access.edit} onChange={(e) => onChange(e.target.value as Stage)}>
        {STAGES.map((s) => (
          <option key={s} value={s}>
            {STAGE_LABELS[s]}
          </option>
        ))}
      </select>
    </>
  );
}

/**
 * Scrolling down the table folds away the stage bar and the PE team so the list gets the height (desktop; phones
 * scroll the page). They come back at the top of the list. Only when the list is long enough that folding can't
 * snap it back to the top, which would make the bars flicker in and out.
 */
function foldTop(e: React.UIEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  const app = document.getElementById("app");
  if (!app) return;
  const folded = app.classList.contains("table-scrolled");
  if (!folded && el.scrollTop > 40 && el.scrollHeight - el.clientHeight > 320) app.classList.add("table-scrolled");
  else if (folded && el.scrollTop === 0) app.classList.remove("table-scrolled");
}

/** Drawer tab the Comment column opens: Summary (Rejected), Updates (Invested), else Comments. */
const cmTab = (c: CompanyRow): DrawerTab => (c.status === "REJECTED" ? "summary" : c.status === "INVESTED" ? "updates" : "comments");

function CommentCell({ c }: { c: CompanyRow }) {
  if (c.status === "REJECTED")
    return (
      <>
        <div className="cm-text">{c.rejectReason}</div>
        <div className="cm-meta">Rejected {fmtDate(c.exitAt)}{c.rejectedBy && ` by ${c.rejectedBy}`}</div>
      </>
    );
  // Invested: the Comment column shows the latest company update instead (SPEC §15.4).
  if (c.status === "INVESTED") {
    if (!c.latestUpdate) return <span className="ph">Add update</span>;
    return (
      <>
        <div className="cm-text">{c.latestUpdate.text}</div>
        <div className="cm-meta">
          <span className="nw">
            {fmtDate(c.latestUpdate.date)}, {c.latestUpdate.author}
          </span>
          {c.updateCount > 1 && <span className="nw">{` · ${c.updateCount} updates`}</span>}
        </div>
      </>
    );
  }
  if (!c.latestComment) return <span className="ph">Add comment</span>;
  return (
    <>
      <div className="cm-text">{c.latestComment.text}</div>
      <div className="cm-meta">
        <span className="nw">
          {c.latestComment.author}, {fmtDate(todayISO(new Date(c.latestComment.at)))}
        </span>
        {c.commentCount > 1 && <span className="nw">{` · ${c.commentCount} comments`}</span>}
      </div>
    </>
  );
}
