"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  deleteCompany,
  getCompanyDetail,
  investCompany,
  listCompany,
  rejectCompany,
  restoreCompany,
  unlistCompany,
  updateCompany,
} from "@/actions/companies";
import { getJob } from "@/actions/files";
import { STAGE_LABELS } from "@/lib/domain/constants";
import { daysFor, fmtDate, todayISO } from "@/lib/domain/dates";
import { loadFail, loadWithRetry, type LoadFail } from "@/lib/domain/retry";
import type { CompanyDetail, CompanyRow } from "@/lib/domain/types";
import { DatePopover, OneDrivePopover, PeoplePopover, SectorPopover } from "../cells/popovers";
import { normaliseTab, useStore, type DrawerTab } from "../store";
import { Popover, ReasonModal } from "../ui/overlay";
import { LoadFailed } from "../ui/LoadFailed";
import { fmtCr } from "@/lib/domain/money";
import { CommentsTab, HistoryTab } from "./CommentsHistory";
import { InvestmentTab } from "./InvestmentTab";
import { UpdatesTab } from "./UpdatesTab";
import { CompanyMeetings } from "../portfolio/MeetingsView";
import { MaterialsTab } from "./MaterialsTab";
import { SummaryTab } from "./SummaryTab";
import { prefetchRead, ReadTab } from "./ReadTab";
import { AnalyseTab } from "../analyse/AnalyseTab";
import { ThemePopover, themeLabel } from "../thesis/ThemePicker";
import { BankerNames } from "../bankers/ViaLinks";
import { useLayout } from "../phone/useLayout";
import { twoPanes } from "../phone/panes";
import { useBackClose } from "../ui/sheet";
import { PhoneDrawer, type PhonePop } from "./PhoneDrawer";
import { ListModal } from "./ListModal";
import { TAB_LABELS, tabOf } from "@/lib/domain/view";

type Props = {
  openId: string | null;
  tab: DrawerTab;
  setTab: (t: DrawerTab) => void;
  onClose: () => void;
  /** What lies underneath, for the back button: "Pipeline", "Thesis". */
  backTo: string;
};

/** On a tablet a read takes the whole screen; the file's other tabs sit beside the list. */
export const readFills = (tab: DrawerTab, row: CompanyRow | undefined) => tab === "read" && !!row?.read && row.status !== "INVESTED";

/**
 * The company file (SPEC §10). On a computer it fills the window, over the list, which stays as it was underneath: the
 * same filters, sort and scroll when it closes. Every tab, the read included, switches inside it.
 */
export function Drawer({ openId, tab, setTab, onClose, backTo }: Props) {
  const { getRow, detailVersion, syncRow, toast } = useStore();
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  // The company whose file failed to load twice (one silent retry), or since a deploy: a Retry or Reload state for it.
  const [failedLoad, setFailedLoad] = useState<{ id: string; kind: LoadFail } | null>(null);
  const [busyEditing, setBusyEditing] = useState(false);
  const row = openId ? getRow(openId) : undefined;
  const closeBtn = useRef<HTMLButtonElement>(null);
  const reqId = useRef(0);
  // Phones and tablets (mobile Phase 2): the file fills the screen and Back closes it. The same element on every
  // layout, so a fold or rotation keeps the open company and tab.
  const { layout, short } = useLayout();
  const phone = layout !== "desk";
  // Unfolded foldables and tablets (mobile Phase 3): the file sits beside the list instead of covering it.
  const pane = twoPanes(layout, short) && !readFills(tab, row);

  const reload = useCallback(async () => {
    if (!openId) return;
    const my = ++reqId.current;
    setFailedLoad(null);
    // One silent retry after 1.5 s (a busy moment on the server); a newer company opened meanwhile wins.
    const r = await loadWithRetry(() => getCompanyDetail(openId), () => my === reqId.current);
    if (!r) return;
    if (r.ok) {
      setDetail(r.data);
      syncRow(r.data.row);
    } else {
      setFailedLoad({ id: openId, kind: loadFail(r) ?? "failed" });
    }
  }, [openId, syncRow]);

  // Stale detail for another company is ignored below (`d`), so no need to clear it here.
  useEffect(() => {
    // reload() only sets state after its fetch resolves (async), not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (openId) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, detailVersion]);

  useEffect(() => {
    if (openId) setTimeout(() => closeBtn.current?.focus(), 50);
  }, [openId]);

  // Poll a running summary job; refresh when it finishes.
  const jobId = detail?.activeJob?.id;
  useEffect(() => {
    if (!jobId) return;
    const t = setInterval(async () => {
      const r = await getJob(jobId);
      if (!r.ok) return;
      if (r.data.status === "DONE") {
        clearInterval(t);
        toast("Summary ready.");
        void reload();
      } else if (r.data.status === "FAILED" || r.data.status === "CANCELLED") {
        clearInterval(t);
        if (r.data.status === "FAILED") toast(r.data.error ?? "The summary could not be written.");
        void reload();
      } else {
        setDetail((d) => (d && d.activeJob ? { ...d, activeJob: { ...d.activeJob, step: r.data.step } } : d));
      }
    }, 2500);
    return () => clearInterval(t);
  }, [jobId, reload, toast]);

  // Escape closes the drawer (unless a popover, modal or edit is open).
  useEffect(() => {
    if (!openId) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busyEditing) return;
      if (document.querySelector(".pop, .modal-root, .sheet-root")) return;
      onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [openId, onClose, busyEditing]);

  const open = !!openId && !!row;
  useBackClose(open, onClose, busyEditing);
  const d = detail && row && detail.row.id === row.id ? detail : null;
  const failed = row && failedLoad?.id === row.id ? failedLoad.kind : null;

  return (
    <>
      <div className={"scrim" + (open && phone && !pane ? " open" : "")} onClick={() => !busyEditing && onClose()} />
      <aside
        className={"drawer" + (open ? " open" : "") + (phone ? " drawer-phone" : " drawer-full") + (pane ? " drawer-pane" + (layout === "medium" ? " pane-bar" : "") : "")} aria-hidden={!open} aria-label="Company file">
        {open && row && (
          <DrawerBody
            key={row.id}
            row={row}
            backTo={backTo}
            closeBtn={closeBtn}
            detail={d}
            failed={failed}
            tab={tab}
            setTab={setTab}
            onClose={onClose}
            reload={reload}
            setBusyEditing={setBusyEditing}
          />
        )}
      </aside>
    </>
  );
}

function DrawerBody({
  row,
  backTo,
  closeBtn,
  detail,
  failed,
  tab,
  setTab,
  onClose,
  reload,
  setBusyEditing,
}: {
  row: CompanyRow;
  backTo: string;
  closeBtn: React.RefObject<HTMLButtonElement | null>;
  detail: CompanyDetail | null;
  /** The last load failed twice (Retry) or hit a deploy (Reload): shown instead of "Loading…", or as a bar above a file already shown. */
  failed: LoadFail | null;
  tab: DrawerTab;
  setTab: (t: DrawerTab) => void;
  onClose: () => void;
  reload: () => Promise<void>;
  setBusyEditing: (b: boolean) => void;
}) {
  const store = useStore();
  const phone = useLayout().layout !== "desk";
  const { mutate, putRow, removeRow, toast, openNumbers } = store;
  // A Research login (SPEC §3.2) reads the whole file and can comment and upload, but changes nothing else.
  const ro = !store.access.edit;
  const [editName, setEditName] = useState(false);
  const [modal, setModal] = useState<"reject" | "delete" | "list" | null>(null);
  const [pop, setPop] = useState<{ kind: PhonePop | "more"; el: HTMLElement } | null>(null);
  const c = row;
  const current = normaliseTab(tab, c.status === "INVESTED");

  useEffect(() => setBusyEditing(editName), [editName, setBusyEditing]);

  // Each tab keeps its place, so going from the summary to the read and back loses nothing.
  const body = useRef<HTMLDivElement>(null);
  const places = useRef<Partial<Record<DrawerTab, number>>>({});
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = places.current[current] ?? 0;
  }, [current]);
  // Scrolled down, the header folds to one row (Back, the name, the actions, the tabs) to leave room for reading;
  // back at the top it opens again (SPEC §10, 2026-12-21). The gap between 4 and 56 px keeps it from flickering.
  // Kept per company: another company opens unfolded.
  const [foldedFor, setFoldedFor] = useState<string | null>(null);
  const folded = foldedFor === c.id;
  // The read is fetched once the file is in, so its tab opens at once.
  const loaded = !!detail;
  const hasRead = !!c.read && c.status !== "INVESTED";
  useEffect(() => {
    if (loaded && hasRead) prefetchRead(c.id);
  }, [loaded, hasRead, c.id]);

  const st = c.status;
  const days = daysFor(c);

  const invest = async () => {
    const r = await mutate(c.id, { status: "INVESTED", exitAt: todayISO(), exitStage: c.stage }, () => investCompany(c.id));
    if (r)
      toast(`${c.name} moved to Invested.`, {
        label: "Undo",
        run: () =>
          void mutate(c.id, { status: "PIPELINE", exitAt: null, exitStage: null }, () => restoreCompany(c.id, true)),
      });
  };
  const unlist = async () => {
    const r = await mutate(c.id, { listedAt: null }, () => unlistCompany(c.id));
    if (r) toast(`${c.name} is back in Invested.`);
  };
  const restore = async () => {
    const r = await mutate(
      c.id,
      { status: "PIPELINE", exitAt: null, exitStage: null, listedAt: null, rejectReason: null, rejectedBy: null, directInvested: false, dateReceived: c.dateReceived ?? todayISO() },
      () => restoreCompany(c.id),
    );
    if (r) toast(`${c.name} is back in the pipeline.`);
  };
  const saveName = (v: string) => {
    setEditName(false);
    const n = v.trim();
    if (n && n !== c.name) void mutate(c.id, { name: n }, () => updateCompany(c.id, { name: n }));
  };

  const invested = st === "INVESTED";
  const tabs: [DrawerTab, string, number | null][] = invested
    ? [
        ["overview", "Overview", null],
        ["numbers", "Numbers", null],
        ["analyse", "Analyse", null],
        ["updates", "Updates", c.updateCount || null],
        ["files", "Files", detail?.files.length ?? c.fileCount],
      ]
    : [
        ["summary", "Summary", null],
        ["read", "Read", null],
        ["materials", "Materials", detail?.files.length ?? c.fileCount],
        ["comments", "Comments", detail?.comments.length ?? c.commentCount],
        ["history", "History", null],
      ];
  const h = c.holding;
  const popups = (
    <>
      {pop?.kind === "sector" && <SectorPopover c={c} anchor={pop.el} onClose={() => setPop(null)} />}
      {pop?.kind === "theme" && <ThemePopover c={c} anchor={pop.el} onClose={() => setPop(null)} />}
      {pop?.kind === "od" && <OneDrivePopover c={c} anchor={pop.el} onClose={() => setPop(null)} />}
      {pop?.kind === "date" && <DatePopover c={c} anchor={pop.el} onClose={() => setPop(null)} />}
      {(pop?.kind === "PE" || pop?.kind === "RESEARCH") && <PeoplePopover c={c} role={pop.kind} anchor={pop.el} onClose={() => setPop(null)} />}
    </>
  );
  const modals = (
    <>
      {modal === "reject" && (
        <ReasonModal
          title={`Reject ${c.name}`}
          sub="The company moves to Rejected with this reason. You can restore it later."
          label="Reason for rejecting"
          placeholder="e.g. Valuation too rich at ₹400 Cr pre-money on ₹55 Cr revenue"
          okLabel="Reject company"
          onCancel={() => setModal(null)}
          onSubmit={async (reason) => {
            const r = await rejectCompany(c.id, reason);
            if (!r.ok) {
              toast(r.error);
              return false;
            }
            putRow(r.data);
            setModal(null);
            toast(`${c.name} moved to Rejected.`);
            return true;
          }}
        />
      )}
      {modal === "list" && (
        <ListModal
          c={c}
          onCancel={() => setModal(null)}
          onSubmit={async (on) => {
            const before = c.listedAt;
            const r = await listCompany(c.id, on);
            if (!r.ok) {
              toast(r.error);
              return false;
            }
            putRow(r.data);
            setModal(null);
            if (before) toast("Listing date changed.");
            else
              toast(`${c.name} moved to IPO.`, {
                label: "Undo",
                run: () =>
                  void (r.data.status === "INVESTED"
                    ? mutate(c.id, { listedAt: null }, () => unlistCompany(c.id))
                    : mutate(c.id, { status: "PIPELINE", exitAt: null, exitStage: null, listedAt: null }, () => restoreCompany(c.id, true))),
              });
            return true;
          }}
        />
      )}
      {modal === "delete" && (
        <ReasonModal
          title={`Delete ${c.name} permanently?`}
          sub="This removes the company, its files and its history for everyone. Use Reject instead to keep a record."
          label="Reason for deleting"
          placeholder="e.g. Duplicate entry"
          okLabel="Delete permanently"
          onCancel={() => setModal(null)}
          onSubmit={async (reason) => {
            const r = await deleteCompany(c.id, reason);
            if (!r.ok) {
              toast(r.error);
              return false;
            }
            setModal(null);
            onClose();
            removeRow(c.id);
            toast(`${c.name} was deleted.`);
            return true;
          }}
        />
      )}
    </>
  );
  if (phone)
    return (
      <>
        <PhoneDrawer
          c={c}
          detail={detail}
          failed={failed}
          tab={tab}
          setTab={setTab}
          onClose={onClose}
          reload={reload}
          setBusyEditing={setBusyEditing}
          closeBtn={closeBtn}
          act={{
            invest: () => void invest(),
            list: () => setModal("list"),
            unlist: () => void unlist(),
            restore: () => void restore(),
            reject: () => setModal("reject"),
            remove: () => setModal("delete"),
            rename: saveName,
            pop: (kind, el) => setPop({ kind, el }),
          }}
        />
        {popups}
        {modals}
      </>
    );
  return (
    <>
      <div className={"dh" + (folded && !editName ? " folded" : "")}>
        <div className="dh-top">
          <button ref={closeBtn} className="back-btn dh-back" type="button" onClick={onClose}>
            <span className="back-arrow" aria-hidden="true">←</span> Back to {backTo}
          </button>
          <span className="dh-mini" aria-hidden="true">
            {c.name || "Untitled"}
          </span>
          {!ro && (
          <div className="dh-actions">
            {st === "PIPELINE" ? (
              <>
                <button className="btn" type="button" onClick={invest}>
                  Invest
                </button>
                <button className="btn" type="button" onClick={() => setModal("list")}>
                  Move to IPO
                </button>
                <button className="btn danger" type="button" onClick={() => setModal("reject")}>
                  Reject
                </button>
              </>
            ) : invested ? (
              !c.listedAt && (
                <button className="btn" type="button" onClick={() => setModal("list")}>
                  Move to IPO
                </button>
              )
            ) : (
              <button className="btn" type="button" onClick={restore}>
                Restore to pipeline
              </button>
            )}
            {(invested || st === "LISTED") && (
              <button className="btn-ghost" type="button" aria-haspopup="menu" onClick={(e) => setPop({ kind: "more", el: e.currentTarget })}>
                More
              </button>
            )}
            <button className="btn-ghost danger-text" type="button" onClick={() => setModal("delete")}>
              Delete
            </button>
          </div>
          )}
        </div>
        {editName ? (
          <input
            className="dh-name-input"
            defaultValue={c.name}
            aria-label="Company name"
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName(e.currentTarget.value);
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditName(false);
              }
            }}
            onBlur={(e) => saveName(e.currentTarget.value)}
          />
        ) : ro ? (
          <h2 className="dh-name">{c.name || "Untitled"}</h2>
        ) : (
          <h2 className="dh-name">
            <button type="button" title="Rename" onClick={() => setEditName(true)}>
              {c.name || "Untitled"}
            </button>
          </h2>
        )}
        <div className="dh-meta">
          <span className={"badge " + tabOf(c)}>{TAB_LABELS[tabOf(c)]}</span>
          {ro ? (
            (c.sector || c.subSector) && <span>{[c.sector, c.subSector].filter(Boolean).join(", ")}</span>
          ) : (
            <button className="meta-btn" type="button" onClick={(e) => setPop({ kind: "sector", el: e.currentTarget })}>
              {c.sector || c.subSector ? [c.sector, c.subSector].filter(Boolean).join(", ") : "Add sector"}
            </button>
          )}
          {store.access.thesis && (
            <button className="meta-btn" type="button" title="The thesis theme this company sits in" onClick={(e) => setPop({ kind: "theme", el: e.currentTarget })}>
              {themeLabel(c, store.themes)}
            </button>
          )}
          {c.oneDriveUrl ? (
            <>
              <a className="meta-btn" href={c.oneDriveUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 500 }}>
                OneDrive folder
              </a>
              {!ro && (
                <button className="meta-btn" type="button" style={{ color: "var(--muted)" }} onClick={(e) => setPop({ kind: "od", el: e.currentTarget })}>
                  Edit link
                </button>
              )}
            </>
          ) : ro ? null : (
            <button className="meta-btn" type="button" onClick={(e) => setPop({ kind: "od", el: e.currentTarget })}>
              Add OneDrive link
            </button>
          )}
          {!invested && ro && c.dateReceived && <span>Received {fmtDate(c.dateReceived)}</span>}
          {!invested && !ro && (
            <button
              className="meta-btn"
              type="button"
              title="Change the date received"
              onClick={(e) => setPop({ kind: "date", el: e.currentTarget })}
            >
              {c.dateReceived ? `Received ${fmtDate(c.dateReceived)}` : "Set date received"}
            </button>
          )}
          {c.dateReceived && !invested && (
            <span>
              {days} days{st !== "PIPELINE" ? " in pipeline" : ""}
            </span>
          )}
          {st === "PIPELINE" && <span>{STAGE_LABELS[c.stage]}</span>}
          <BankerNames companyId={c.id} />
        </div>
        {st === "REJECTED" && (
          <div className="reject-note">
            <strong>Rejected on {fmtDate(c.exitAt)}{c.rejectedBy && ` by ${c.rejectedBy}`}.</strong> {c.rejectReason}
          </div>
        )}
        {st === "LISTED" && (
          <div className="reject-note note-ipo">
            <strong>Listed on {fmtDate(c.listedAt)}.</strong> We don&apos;t hold it. It left the pipeline at {STAGE_LABELS[c.exitStage ?? c.stage]}.
          </div>
        )}
        {st === "INVESTED" && (
          <div className="reject-note" style={{ background: "var(--gold-soft)" }}>
            <strong style={{ color: "var(--gold)" }}>
              {h?.invested && h.firstDate
                ? `First invested ${fmtDate(h.firstDate)} · ${fmtCr(h.invested)} in ${h.rounds} round${h.rounds === 1 ? "" : "s"}`
                : "Portfolio company. Add the first round on Overview."}
            </strong>
            {c.listedAt && ` Listed on ${fmtDate(c.listedAt)}, still held.`}
          </div>
        )}
        <nav className="dtabs" role="tablist" aria-label="Company file sections">
          {tabs.map(([k, l, n]) => (
            <button key={k} className="dtab" role="tab" type="button" aria-selected={current === k} onClick={() => (k === "numbers" ? openNumbers(c.id) : setTab(k))}>
              {l}
              {n ? <span className="n">{n}</span> : null}
            </button>
          ))}
        </nav>
      </div>
      <div
        className="dbody"
        ref={body}
        onScroll={(e) => {
          if (e.target !== e.currentTarget) return;
          const top = e.currentTarget.scrollTop;
          places.current[current] = top;
          setFoldedFor(top > (folded ? 4 : 56) ? c.id : null);
        }}
      >
        {failed && detail && <LoadFailed bar kind={failed} text="Couldn't load this company." onRetry={() => void reload()} />}
        {current === "read" ? (
          <ReadTab c={c} />
        ) : !detail ? (
          failed ? (
            <LoadFailed kind={failed} text="Couldn't load this company." onRetry={() => void reload()} />
          ) : (
            <p className="muted">Loading…</p>
          )
        ) : current === "overview" ? (
          <InvestmentTab detail={detail} reload={reload} goUpdates={() => setTab("updates")} goNumbers={() => openNumbers(c.id)} />
        ) : current === "numbers" ? (
          // Numbers open full page (SPEC §15.17); this shows only if the tab was reached some other way.
          <div className="empty">
            <p>The numbers open in the full view.</p>
            <button className="btn" type="button" onClick={() => openNumbers(c.id)}>
              Open numbers
            </button>
          </div>
        ) : current === "analyse" ? (
          <AnalyseTab companyId={c.id} />
        ) : current === "files" ? (
          <>
            <MaterialsTab detail={detail} reload={reload} />
            <details className="deck-summary">
              <summary>Deck summary (from when the deal was in the pipeline)</summary>
              <SummaryTab detail={detail} reload={reload} goMaterials={() => setTab("files")} setBusyEditing={setBusyEditing} />
            </details>
            <h3 className="sec-title">Comments{detail.comments.length ? ` (${detail.comments.length})` : ""}</h3>
            <CommentsTab detail={detail} reload={reload} setBusyEditing={setBusyEditing} />
            <h3 className="sec-title">History</h3>
            <HistoryTab detail={detail} />
          </>
        ) : current === "updates" ? (
          <>
            <UpdatesTab companyId={c.id} />
            <div className="tab-gap" />
            <CompanyMeetings companyId={c.id} />
          </>
        ) : current === "summary" ? (
          <SummaryTab detail={detail} reload={reload} goMaterials={() => setTab("materials")} setBusyEditing={setBusyEditing} />
        ) : current === "materials" ? (
          <MaterialsTab detail={detail} reload={reload} />
        ) : current === "comments" ? (
          <CommentsTab detail={detail} reload={reload} setBusyEditing={setBusyEditing} />
        ) : (
          <HistoryTab detail={detail} />
        )}
      </div>

      {popups}
      {pop?.kind === "more" && (
        <Popover anchor={pop.el} onClose={() => setPop(null)} width={220} label="More actions">
          <div className="menu" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                const el = pop.el;
                e.stopPropagation();
                setPop({ kind: "date", el });
              }}
            >
              {c.dateReceived ? `Change date received (${fmtDate(c.dateReceived)})` : "Set date received"}
            </button>
            {c.listedAt && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPop(null);
                  setModal("list");
                }}
              >
                Change listing date ({fmtDate(c.listedAt)})
              </button>
            )}
            {invested && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setPop(null);
                  void (c.listedAt ? unlist() : restore());
                }}
              >
                {c.listedAt ? "Move back to Invested" : "Restore to pipeline"}
              </button>
            )}
          </div>
        </Popover>
      )}

      {modals}
    </>
  );
}
