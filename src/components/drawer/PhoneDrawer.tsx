"use client";

// The company sheet on phones (mobile Phase 2): full screen, a band header with the name and one meta line, four tabs
// and a sticky action bar (Stage, Priority, Comment, More). Desktop keeps DrawerBody's own layout; this is only drawn
// when the layout is compact or medium, so nothing changes for mouse users on a computer.
import { useEffect, useState } from "react";
import { listHistory, updateCompany } from "@/actions/companies";
import { addComment } from "@/actions/misc";
import { FIELD_LABELS, STAGE_LABELS, STAGES } from "@/lib/domain/constants";
import { daysFor, fmtDate, fmtTime } from "@/lib/domain/dates";
import { fmtCr } from "@/lib/domain/money";
import type { CompanyDetail, CompanyRow, HistoryItem } from "@/lib/domain/types";
import { phoneTab, useStore, type DrawerTab } from "../store";
import { IconX } from "../ui/icons";
import { LoadFailed } from "../ui/LoadFailed";
import type { LoadFail } from "@/lib/domain/retry";
import { Sheet } from "../ui/sheet";
import { AiViewCell } from "../read/AiView";
import { readDraft, writeDraft } from "../phone/panes";
import { StageRail } from "../table/DealTable";
import { BankerNames } from "../bankers/ViaLinks";
import { themeLabel } from "../thesis/ThemePicker";
import { CommentsTab, HistoryTab } from "./CommentsHistory";
import { InvestmentTab } from "./InvestmentTab";
import { UpdatesTab } from "./UpdatesTab";
import { CompanyMeetings } from "../portfolio/MeetingsView";
import { MaterialsTab } from "./MaterialsTab";
import { SummaryTab } from "./SummaryTab";
import { ReadTab } from "./ReadTab";
import { TAB_LABELS, tabOf } from "@/lib/domain/view";

export type PhonePop = "sector" | "theme" | "od" | "date" | "PE" | "RESEARCH";

export type PhoneDrawerActions = {
  invest: () => void;
  /** Opens the Move to IPO form (listing date). */
  list: () => void;
  unlist: () => void;
  restore: () => void;
  reject: () => void;
  remove: () => void;
  rename: (name: string) => void;
  /** Opens one of the header popovers (sector, theme, OneDrive link, date received, assigned PE or research), anchored on `el`. */
  pop: (kind: PhonePop, el: HTMLElement) => void;
};

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

export function PhoneDrawer({
  c,
  detail,
  failed,
  tab,
  setTab,
  onClose,
  reload,
  setBusyEditing,
  closeBtn,
  act,
}: {
  c: CompanyRow;
  detail: CompanyDetail | null;
  /** The last load failed twice (Retry) or hit a deploy (Reload): shown instead of the skeleton, or as a bar above a file already shown. */
  failed: LoadFail | null;
  tab: DrawerTab;
  setTab: (t: DrawerTab) => void;
  onClose: () => void;
  reload: () => Promise<void>;
  setBusyEditing: (b: boolean) => void;
  closeBtn: React.RefObject<HTMLButtonElement | null>;
  act: PhoneDrawerActions;
}) {
  const store = useStore();
  const { mutate, toast, openNumbers, syncRow } = store;
  const ro = !store.access.edit;
  const [sheet, setSheet] = useState<"stage" | "priority" | "comment" | "more" | "rename" | null>(null);
  // The comment draft outlives the sheet, a fold and a reload (mobile Phase 3).
  const [draft, setDraftState] = useState(() => readDraft("comment:" + c.id));
  const setDraft = (v: string) => {
    setDraftState(v);
    writeDraft("comment:" + c.id, v);
  };
  const [busy, setBusy] = useState(false);
  const st = c.status;
  const invested = st === "INVESTED";
  const pipeline = st === "PIPELINE";
  const current = phoneTab(tab, invested);
  const days = daysFor(c);
  const owners = [...c.pe, ...c.research];

  useEffect(() => setBusyEditing(busy), [busy, setBusyEditing]);

  const tabs: [DrawerTab, string, number | null][] = invested
    ? [
        ["overview", "Overview", null],
        ["numbers", "Numbers", null],
        ["updates", "Updates", c.updateCount || null],
        ["files", "Files", detail?.files.length ?? c.fileCount],
      ]
    : [
        ["summary", "Overview", null],
        ["read", "Read", null],
        ["activity", "Activity", detail?.comments.length ?? c.commentCount],
        ["materials", "Files", detail?.files.length ?? c.fileCount],
      ];

  const meta = [
    !invested && (c.priority ? `P${c.priority}` : "No priority"),
    pipeline ? STAGE_LABELS[c.stage] : st === "REJECTED" ? `Rejected ${fmtDate(c.exitAt)}` : c.listedAt ? `Listed ${fmtDate(c.listedAt)}${invested ? ", still held" : ", not held"}` : null,
    !invested && c.dateReceived ? `${days} days ${pipeline ? "waiting" : "in pipeline"}` : null,
    owners.length ? owners.map(initials).join(", ") : null,
  ].filter(Boolean);

  const sendComment = async () => {
    const v = draft.trim();
    if (!v) return;
    setBusy(true);
    const r = await addComment(c.id, v);
    setBusy(false);
    if (!r.ok) return toast(r.error);
    setDraft("");
    setSheet(null);
    syncRow(r.data.row);
    toast("Comment added.");
    void reload();
  };

  const link = async () => {
    const url = `${window.location.origin}/?open=${encodeURIComponent(c.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied.");
    } catch {
      toast("Could not copy the link.");
    }
  };

  const menu = (label: string, run: () => void, danger?: boolean) => (
    <li>
      <button
        type="button"
        className={danger ? "danger-text" : undefined}
        onClick={() => {
          setSheet(null);
          run();
        }}
      >
        {label}
      </button>
    </li>
  );

  // The More sheet gives way to the field's own sheet in one step (it takes over the history entry).
  const popItem = (kind: PhonePop, label: string) => (
    <li>
      <button
        type="button"
        onClick={(e) => {
          setSheet(null);
          act.pop(kind, e.currentTarget);
        }}
      >
        {label}
      </button>
    </li>
  );

  return (
    <div className="pd">
      <div className="dh pd-band">
        <div className="pd-top">
          <button ref={closeBtn} className="icon-btn icon-40" type="button" onClick={onClose} aria-label="Close company file">
            <IconX />
          </button>
          <span className={"badge " + tabOf(c)}>{TAB_LABELS[tabOf(c)]}</span>
        </div>
        <h2 className="dh-name pd-name">{c.name || "Untitled"}</h2>
        <p className="pd-meta">{meta.join(" · ")}</p>
        {!invested && c.read && (
          <div className="pd-ai">
            <AiViewCell c={c} open={() => setTab("read")} />
          </div>
        )}
        {invested && c.holding?.invested ? (
          <p className="pd-meta">
            {c.holding.firstDate ? `First invested ${fmtDate(c.holding.firstDate)} · ` : ""}
            {fmtCr(c.holding.invested)} in {c.holding.rounds} round{c.holding.rounds === 1 ? "" : "s"}
          </p>
        ) : null}
        <nav className="dtabs pd-tabs" role="tablist" aria-label="Company file sections">
          {tabs.map(([k, l, n]) => (
            <button key={k} className="dtab" role="tab" type="button" aria-selected={current === k} onClick={() => (k === "numbers" ? openNumbers(c.id) : setTab(k))}>
              {l}
              {n ? <span className="n">{n}</span> : null}
            </button>
          ))}
        </nav>
      </div>

      <div className="dbody pd-body">
        {failed && detail && <LoadFailed bar kind={failed} text="Couldn't load this company." onRetry={() => void reload()} />}
        {!detail ? (
          failed ? (
            <LoadFailed kind={failed} text="Couldn't load this company." onRetry={() => void reload()} />
          ) : (
            <div className="skel-list" aria-label="Loading" role="status">
              <span className="skel" />
              <span className="skel" />
              <span className="skel short" />
            </div>
          )
        ) : current === "overview" ? (
          <InvestmentTab detail={detail} reload={reload} goUpdates={() => setTab("updates")} goNumbers={() => openNumbers(c.id)} />
        ) : current === "numbers" ? (
          <div className="empty">
            <p>The numbers open in the full view.</p>
            <button className="btn" type="button" onClick={() => openNumbers(c.id)}>
              Open numbers
            </button>
          </div>
        ) : current === "updates" ? (
          <>
            <UpdatesTab companyId={c.id} />
            <div className="tab-gap" />
            <CompanyMeetings companyId={c.id} />
          </>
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
        ) : current === "read" ? (
          <ReadTab c={c} />
        ) : current === "activity" ? (
          <ActivityTab detail={detail} />
        ) : current === "materials" ? (
          <MaterialsTab detail={detail} reload={reload} />
        ) : (
          <>
            {st === "REJECTED" && c.rejectReason && (
              <div className="reject-note">
                <strong>Rejected on {fmtDate(c.exitAt)}{c.rejectedBy && ` by ${c.rejectedBy}`}.</strong> {c.rejectReason}
              </div>
            )}
            <dl className="pd-fields">
              <dt>Sector</dt>
              <dd>{[c.sector, c.subSector].filter(Boolean).join(", ") || "–"}</dd>
              {store.access.thesis && (
                <>
                  <dt>Theme</dt>
                  <dd>{themeLabel(c, store.themes)}</dd>
                </>
              )}
              <dt>Via</dt>
              <dd>{c.via.length ? <BankerNames companyId={c.id} /> : "–"}</dd>
              <dt>Received</dt>
              <dd>{c.dateReceived ? fmtDate(c.dateReceived) : "–"}</dd>
              <dt>OneDrive</dt>
              <dd>
                {c.oneDriveUrl ? (
                  <a href={c.oneDriveUrl} target="_blank" rel="noopener noreferrer">
                    Open folder
                  </a>
                ) : (
                  "–"
                )}
              </dd>
            </dl>
            <SummaryTab detail={detail} reload={reload} goMaterials={() => setTab("materials")} setBusyEditing={setBusyEditing} />
          </>
        )}
      </div>

      <div className="pd-bar" role="toolbar" aria-label="Company actions">
        {pipeline && !ro && (
          <>
            <button className="btn pd-act" type="button" onClick={() => setSheet("stage")} aria-label={`Stage: ${STAGE_LABELS[c.stage]}`}>
              <span className="pd-act-l">{STAGE_LABELS[c.stage]}</span> ▾
            </button>
            <button className="btn pd-act pd-pri" type="button" onClick={() => setSheet("priority")} aria-label={`Priority: ${c.priority ? `P${c.priority}` : "not set"}`}>
              {c.priority ? `P${c.priority}` : "P–"} ▾
            </button>
          </>
        )}
        {(st === "REJECTED" || st === "LISTED") && !ro && (
          <button className="btn pd-act" type="button" onClick={act.restore}>
            Restore
          </button>
        )}
        {invested && (
          <button className="btn pd-act" type="button" onClick={() => openNumbers(c.id)}>
            Numbers
          </button>
        )}
        <button className="btn primary pd-act" type="button" onClick={() => setSheet("comment")}>
          Comment
        </button>
        <button className="btn pd-act pd-more" type="button" aria-label="More actions" aria-haspopup="dialog" onClick={() => setSheet("more")}>
          ⋯
        </button>
      </div>

      {sheet === "stage" && (
        <Sheet onClose={() => setSheet(null)} label={`Stage for ${c.name}`}>
          <p className="quick-h">Stage for {c.name}</p>
          <ul className="menu-list" role="list">
            {STAGES.map((s) => (
              <li key={s}>
                <button
                  type="button"
                  aria-pressed={c.stage === s}
                  onClick={() => {
                    setSheet(null);
                    if (c.stage !== s) void mutate(c.id, { stage: s }, () => updateCompany(c.id, { stage: s }));
                  }}
                >
                  <span className="quick-stage">
                    <StageRail stage={s} />
                    {STAGE_LABELS[s]}
                  </span>
                  {c.stage === s && <span className="menu-n">✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {sheet === "priority" && (
        <Sheet onClose={() => setSheet(null)} label={`Priority for ${c.name}`}>
          <p className="quick-h">Priority for {c.name}</p>
          <ul className="menu-list" role="list">
            {[1, 2, 3, 4, 5, null].map((p) => (
              <li key={p ?? "none"}>
                <button
                  type="button"
                  aria-pressed={c.priority === p}
                  onClick={() => {
                    setSheet(null);
                    if (c.priority !== p) void mutate(c.id, { priority: p }, () => updateCompany(c.id, { priority: p }));
                  }}
                >
                  <span className={"dr-pri p" + (p ?? 0)}>{p ? `P${p}` : "Not set"}</span>
                  {c.priority === p && <span className="menu-n">✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {sheet === "comment" && (
        <Sheet
          onClose={() => setSheet(null)}
          label={`Comment on ${c.name}`}
          busy={busy}
          footer={
            <button className="btn primary" type="button" onClick={sendComment} disabled={busy || !draft.trim()}>
              {busy ? "Saving…" : "Add comment"}
            </button>
          }
        >
          <p className="quick-h">Comment on {c.name}</p>
          <textarea
            className="ta pd-ta"
            placeholder="Add a comment for the team"
            aria-label="New comment"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p className="hint pd-hint">Comments are saved with your name and the date.</p>
        </Sheet>
      )}
      {sheet === "rename" && (
        <Sheet onClose={() => setSheet(null)} label="Rename company">
          <form
            className="pd-form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = new FormData(e.currentTarget).get("name");
              setSheet(null);
              if (typeof v === "string") act.rename(v);
            }}
          >
            <p className="quick-h">Rename</p>
            <input className="input" name="name" defaultValue={c.name} aria-label="Company name" autoFocus />
            <div className="pd-form-foot">
              <button className="btn primary" type="submit">
                Save
              </button>
            </div>
          </form>
        </Sheet>
      )}
      {sheet === "more" && (
        <Sheet onClose={() => setSheet(null)} label="More actions">
          <p className="quick-h">{c.name}</p>
          <ul className="menu-list" role="list">
            {pipeline && !ro && menu("Move to invested", act.invest)}
            {pipeline && !ro && menu("Reject", act.reject, true)}
            {(pipeline || invested) && !ro && !c.listedAt && menu("Move to IPO", act.list)}
            {c.listedAt && !ro && menu(`Change listing date (${fmtDate(c.listedAt)})`, act.list)}
            {invested && !ro && (c.listedAt ? menu("Move back to Invested", act.unlist) : menu("Restore to pipeline", act.restore))}
            {c.oneDriveUrl &&
              menu("Open OneDrive", () => {
                // Validated on write; only http(s) links are stored (CLAUDE.md).
                if (c.oneDriveUrl && /^https?:/i.test(c.oneDriveUrl)) window.open(c.oneDriveUrl, "_blank", "noopener,noreferrer");
              })}
            {menu("Copy link", () => void link())}
            {!ro && menu("Rename", () => setSheet("rename"))}
            {!ro && (
              <>
                {popItem("PE", c.pe.length ? "Change assigned PE" : "Assign PE")}
                {popItem("RESEARCH", c.research.length ? "Change assigned research" : "Assign research")}
                {popItem("sector", c.sector || c.subSector ? "Change sector" : "Add sector")}
                {store.access.thesis && popItem("theme", "Change theme")}
                {popItem("od", c.oneDriveUrl ? "Edit OneDrive link" : "Add OneDrive link")}
                {popItem("date", c.dateReceived ? `Change date received (${fmtDate(c.dateReceived)})` : "Set date received")}
              </>
            )}
            {!ro && menu("Delete", act.remove, true)}
          </ul>
        </Sheet>
      )}
    </div>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

type Item = { id: string; at: string; who: string; text: React.ReactNode; comment: boolean };

/** Comments and history in one list, newest first (mobile Phase 2). Older changes load 50 at a time. */
export function ActivityTab({ detail }: { detail: CompanyDetail }) {
  const { toast } = useStore();
  const cid = detail.row.id;
  const [page, setPage] = useState<{ cid: string; items: HistoryItem[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void listHistory(cid).then((r) => {
      if (!live) return;
      if (r.ok) setPage({ cid, ...r.data });
      else toast(r.error);
    });
    return () => {
      live = false;
    };
  }, [cid, detail, toast]);
  const older = async () => {
    if (!page) return;
    setBusy(true);
    const r = await listHistory(cid, page.items[page.items.length - 1]?.id ?? null);
    setBusy(false);
    if (!r.ok) return toast(r.error);
    setPage((p) => (p && p.cid === cid ? { cid, items: [...p.items, ...r.data.items], more: r.data.more } : p));
  };
  const hist = page && page.cid === cid ? page.items : [];
  const items: Item[] = [
    ...detail.comments.map((x) => ({ id: "c" + x.id, at: x.createdAt, who: x.author, text: x.text, comment: true })),
    ...hist.map((e) => ({
      id: "h" + e.id,
      at: e.at,
      who: e.actor,
      comment: false,
      text: e.note ? (
        lowerFirst(e.note)
      ) : (
        <>
          changed {FIELD_LABELS[e.field ?? ""] ?? e.field} from {e.fromValue ?? "empty"} to <b>{e.toValue ?? "empty"}</b>
        </>
      ),
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  if (!page && !detail.comments.length) return <p className="muted">Loading…</p>;
  if (!items.length) return <p className="muted">No comments or changes yet.</p>;
  return (
    <>
      <ul className="pd-act-list" aria-label="Activity">
        {items.map((x) => (
          <li key={x.id} className={x.comment ? "pd-cm" : "pd-hi"}>
            <div className="chead">
              <strong>{x.who}</strong>
              <span>{fmtTime(x.at)}</span>
            </div>
            <div className={x.comment ? "ctext" : "what"}>{x.text}</div>
          </li>
        ))}
      </ul>
      {page?.more && (
        <button className="btn sm" type="button" style={{ marginTop: 12 }} onClick={older} disabled={busy}>
          {busy ? "Loading…" : "Show older changes"}
        </button>
      )}
    </>
  );
}
