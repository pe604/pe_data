"use client";

import { useEffect, useMemo, useState } from "react";
import { loadFail, loadWithRetry, type LoadFail, failedSave } from "@/lib/domain/retry";
import { LoadFailed } from "../ui/LoadFailed";
import { confirmEventDates, deleteEvent, listEvents, saveEvent, setEventAssignee, setEventStatus, setSectorEnabled, setSectorPriority } from "@/actions/events";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import {
  EVENT_KIND_LABELS,
  EVENT_KINDS,
  EVENT_STATUS_LABELS,
  EVENT_STATUSES,
  EVENT_TIER_LABELS,
  EVENT_TIERS,
  eventDateLabel,
  groupEvents,
  newTopSoon,
  safeEventUrl,
  type EventItem,
  type EventsView as Data,
} from "@/lib/domain/events";
import { useStore } from "../store";
import { ChipPicker } from "../ui/ChipPicker";
import { usePhone } from "../phone/useLayout";
import { Sheet, SheetOnPhone } from "../ui/sheet";
import { FundTags, NewTopSoon, RadarStatsPanel, SourceLine, Watchlist } from "./RadarPanels";

type Input = Parameters<typeof saveEvent>[1];

const BLANK: Input = {
  name: "",
  kind: "NETWORKING",
  sector: null,
  organiser: null,
  city: null,
  venue: null,
  description: null,
  startDate: null,
  endDate: null,
  dateNote: null,
  datesConfirmed: true,
  url: null,
  tier: "WORTH_A_LOOK",
  why: null,
  status: "INTERESTED",
  attendees: [],
  notes: null,
  assignee: null,
};

function EventForm({ initial, sectors, pe, onDone, onCancel }: { initial: EventItem | null; sectors: string[]; pe: Data["pe"]; onDone: (d: Data) => void; onCancel: () => void }) {
  const { pools, toast } = useStore();
  const [f, setF] = useState<Input>(() => (initial ? { ...BLANK, ...initial, sector: initial.sector as Input["sector"] } : BLANK));
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<Input>) => setF((s) => ({ ...s, ...p }));
  const str = (v: string) => v || null;
  const badUrl = !!f.url && !safeEventUrl(f.url);
  const badEnd = !!f.endDate && (!f.startDate || f.endDate < f.startDate);
  const valid = !!f.name.trim() && !badUrl && !badEnd;

  return (
    <form
      className="inv-form"
      aria-label={initial ? "Edit event" : "Add event"}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setSaving(true);
        const r = await saveEvent(initial?.id ?? null, f);
        setSaving(false);
        if (!r.ok) return toast(r.error);
        toast(initial ? "Event updated." : "Event added.");
        onDone(r.data);
      }}
    >
      <div className="grid3">
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>Event name</span>
          <input className="inp" value={f.name} onChange={(e) => set({ name: e.target.value })} required />
        </label>
        <label className="field">
          <span>Type</span>
          <select className="sel" value={f.kind} onChange={(e) => set({ kind: e.target.value as Input["kind"] })}>
            {EVENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {EVENT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Sector</span>
          <select className="sel" value={f.sector ?? ""} onChange={(e) => set({ sector: (e.target.value || null) as Input["sector"] })}>
            <option value="">Choose…</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Tier</span>
          <select className="sel" value={f.tier} onChange={(e) => set({ tier: e.target.value as Input["tier"] })}>
            {EVENT_TIERS.map((t) => (
              <option key={t} value={t}>
                {EVENT_TIER_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Start date</span>
          <input className="inp" type="date" value={f.startDate ?? ""} onChange={(e) => set({ startDate: str(e.target.value) })} />
        </label>
        <label className="field">
          <span>End date</span>
          <input className="inp" type="date" value={f.endDate ?? ""} onChange={(e) => set({ endDate: str(e.target.value) })} />
        </label>
        <label className="field">
          <span>City</span>
          <input className="inp" value={f.city ?? ""} onChange={(e) => set({ city: str(e.target.value) })} />
        </label>
        <label className="field">
          <span>Venue</span>
          <input className="inp" value={f.venue ?? ""} onChange={(e) => set({ venue: str(e.target.value) })} />
        </label>
        <label className="field">
          <span>Organiser</span>
          <input className="inp" value={f.organiser ?? ""} onChange={(e) => set({ organiser: str(e.target.value) })} />
        </label>
        <label className="field">
          <span>Link</span>
          <input className="inp" value={f.url ?? ""} onChange={(e) => set({ url: str(e.target.value) })} placeholder="https://" />
        </label>
        <label className="field">
          <span>Assigned to</span>
          <select className="sel" value={f.assignee ?? ""} onChange={(e) => set({ assignee: e.target.value || null })}>
            <option value="">Nobody</option>
            {pe.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Status</span>
          <select className="sel" value={f.status} onChange={(e) => set({ status: e.target.value as Input["status"] })}>
            {EVENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {EVENT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        {!f.startDate && (
          <label className="field" style={{ gridColumn: "1 / -1" }}>
            <span>Date hint</span>
            <input className="inp" value={f.dateNote ?? ""} onChange={(e) => set({ dateNote: str(e.target.value) })} placeholder="Last held in March" />
          </label>
        )}
        <label className="ev-check" style={{ gridColumn: "1 / -1" }}>
          <input type="checkbox" checked={f.datesConfirmed} onChange={(e) => set({ datesConfirmed: e.target.checked })} />
          Dates checked with the organiser
        </label>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <span>Who is going</span>
          <ChipPicker value={f.attendees} onChange={(v) => set({ attendees: v })} pool={pools.PE} label="Who is going" />
        </div>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>What it is</span>
          <input className="inp" value={f.description ?? ""} onChange={(e) => set({ description: str(e.target.value) })} />
        </label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>Why it matters</span>
          <input className="inp" value={f.why ?? ""} onChange={(e) => set({ why: str(e.target.value) })} />
        </label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span>Notes</span>
          <textarea className="ta" style={{ minHeight: 70 }} value={f.notes ?? ""} onChange={(e) => set({ notes: str(e.target.value) })} />
        </label>
      </div>
      {badUrl && <p className="hint err">Enter a link starting with http:// or https://.</p>}
      {badEnd && <p className="hint err">The end date can&apos;t be before the start date.</p>}
      <div className="foot">
        <button className="btn-ghost sm" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn sm primary" type="submit" disabled={!valid || saving}>
          {saving ? "Saving…" : initial ? "Save event" : "Add event"}
        </button>
      </div>
    </form>
  );
}

function EventRow({ e, pe, onStatus, onAssign, onConfirm, onEdit, onDelete }: { e: EventItem; pe: Data["pe"]; onStatus: (s: EventItem["status"]) => void; onAssign: (name: string | null) => void; onConfirm: () => void; onEdit: () => void; onDelete: () => void }) {
  const url = safeEventUrl(e.url);
  const owner = e.assignee ? pe.find((m) => m.name === e.assignee) : null;
  // Phones and tablets (mobile Phase 5): status and owner are buttons that open a sheet, so going is two taps.
  const phone = usePhone();
  const [pick, setPick] = useState<"status" | "owner" | null>(null);
  const phoneActs = (
    <div className="ev-acts ev-acts-phone">
      <button className={"btn sm ev-rsvp s-" + e.status.toLowerCase()} type="button" aria-label={`Status of ${e.name}: ${EVENT_STATUS_LABELS[e.status]}`} onClick={() => setPick("status")}>
        {EVENT_STATUS_LABELS[e.status]} ▾
      </button>
      <button className={"btn sm" + (e.assignee ? " ev-owner set" : "")} type="button" aria-label={`Assigned to, ${e.name}: ${e.assignee ?? "nobody"}`} onClick={() => setPick("owner")}>
        {e.assignee ?? "Assign"} ▾
      </button>
      <button className="btn-ghost sm" type="button" onClick={onEdit}>
        Edit
      </button>
      <button className="btn-ghost sm" type="button" aria-label={`Delete ${e.name}`} onClick={onDelete}>
        Delete
      </button>
      {pick === "status" && (
        <Sheet onClose={() => setPick(null)} label={`Status of ${e.name}`}>
          <p className="quick-h">{e.name}</p>
          <ul className="menu-list" role="list">
            {EVENT_STATUSES.map((st) => (
              <li key={st}>
                <button
                  type="button"
                  aria-pressed={e.status === st}
                  onClick={() => {
                    setPick(null);
                    if (st !== e.status) onStatus(st);
                  }}
                >
                  {EVENT_STATUS_LABELS[st]}
                  {e.status === st && <span className="menu-n">✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {pick === "owner" && (
        <Sheet onClose={() => setPick(null)} label={`Assign ${e.name}`}>
          <p className="quick-h">Who owns {e.name}</p>
          <p className="menu-head">Reminded on WhatsApp 7 days and 2 days before.</p>
          <ul className="menu-list" role="list">
            {[...pe.map((m) => m.name), null].map((n) => (
              <li key={n ?? "none"}>
                <button
                  type="button"
                  aria-pressed={e.assignee === n}
                  onClick={() => {
                    setPick(null);
                    if (n !== e.assignee) onAssign(n);
                  }}
                >
                  {n ?? "Nobody"}
                  {e.assignee === n && <span className="menu-n">✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </div>
  );
  return (
    <li className={`ev-row${e.status === "SKIPPED" ? " off" : ""}`}>
      <div className="ev-date">{eventDateLabel(e)}</div>
      <div className="ev-main">
        <div className="ev-name">
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              {e.name}
            </a>
          ) : (
            e.name
          )}
          {e.tier === "TOP" && <span className="ev-top">Top</span>}
          {!e.datesConfirmed &&
            e.kind !== "OWN" &&
            (e.startDate ? (
              <button
                className="ev-check-tag"
                type="button"
                title={`${e.checkNote ?? "Not yet checked on the organiser's site."} Only dates from the organiser go to WhatsApp. Click once you've checked them with the organiser.`}
                onClick={onConfirm}
              >
                Not verified
              </button>
            ) : (
              <span className="ev-check-tag">No date yet</span>
            ))}
        </div>
        <div className="ev-meta">{[EVENT_KIND_LABELS[e.kind], e.sector, e.city, e.venue, e.organiser].filter(Boolean).join(" · ")}</div>
        {e.dateNote && !e.startDate && <div className="ev-meta">{e.dateNote}</div>}
        {e.kind !== "OWN" && !e.datesConfirmed && e.checkNote && e.checkNote !== e.dateNote && <div className="ev-meta">{e.checkNote}</div>}
        {e.datesConfirmed && e.checkedAt && !e.checkNote && <div className="ev-meta">Dates from the organiser&apos;s site</div>}
        <FundTags funds={e.funds ?? []} />
        {e.logosNotRead && <div className="ev-meta">Logos not read: this month&apos;s image cap was reached.</div>}
        {e.description && <div className="ev-why">{e.description}</div>}
        {e.why && <div className="ev-why">{e.why}</div>}
        {e.attendees.length > 0 && <div className="ev-meta">Going: {e.attendees.join(", ")}</div>}
        {e.assignee && <div className="ev-meta">Owner: {e.assignee}</div>}
        {e.notes && <div className="ev-why">{e.notes}</div>}
        {e.assignee && owner && !owner.hasNumber && <div className="ev-meta ev-warn">No WhatsApp number for {e.assignee}, so no reminders. Add it in Manage team.</div>}
        <SourceLine sources={e.sources ?? []} />
      </div>
      {phone ? phoneActs : (
      <div className="ev-acts">
        <select className={`sel sm ev-owner${e.assignee ? " set" : ""}`} aria-label={`Assigned to, ${e.name}`} title="Reminded on WhatsApp 7 days and 2 days before" value={e.assignee ?? ""} onChange={(x) => onAssign(x.target.value || null)}>
          <option value="">Assign…</option>
          {pe.map((m) => (
            <option key={m.name} value={m.name}>
              {m.name}
            </option>
          ))}
        </select>
        <select className="sel sm" aria-label={`Status of ${e.name}`} value={e.status} onChange={(x) => onStatus(x.target.value as EventItem["status"])}>
          {EVENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {EVENT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <button className="btn-ghost sm" type="button" onClick={onEdit}>
          Edit
        </button>
        <button className="btn-ghost sm" type="button" aria-label={`Delete ${e.name}`} onClick={onDelete}>
          Delete
        </button>
      </div>
      )}
    </li>
  );
}

/** Events tab: what's coming up and who is going (SPEC §15.14). */
export function EventsView() {
  const { toast } = useStore();
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState<EventItem | "new" | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [sector, setSector] = useState("");
  const [status, setStatus] = useState("");
  const [topOnly, setTopOnly] = useState(false);
  const phone = usePhone();
  const [showPast, setShowPast] = useState(false);
  const [showSectors, setShowSectors] = useState(false);
  const [showWatch, setShowWatch] = useState(false);
  const [showRadar, setShowRadar] = useState(false);

  // One silent retry, then the failure where the list would be (Retry, or Reload after a deploy): never a page stuck
  // on "Loading…" (a phone keeps its tab open across deploys).
  const [fail, setFail] = useState<LoadFail | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void loadWithRetry(listEvents, () => live).then((r) => {
      if (!r) return;
      if (r.ok) setData(r.data);
      setFail(loadFail(r));
    });
    return () => {
      live = false;
    };
  }, [attempt]);

  const list = data?.list;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list ?? []).filter(
      (e) =>
        (!kind || e.kind === kind) &&
        (!sector || e.sector === sector) &&
        (status ? e.status === status : e.status !== "SKIPPED") &&
        (!topOnly || e.tier === "TOP") &&
        (!s || [e.name, e.organiser, e.city, e.venue, e.sector, ...(e.funds ?? []).map((f) => f.name)].some((v) => v?.toLowerCase().includes(s))),
    );
  }, [list, q, kind, sector, status, topOnly]);
  const g = groupEvents(shown, todayISO());
  const soonTop = useMemo(() => newTopSoon(list ?? [], todayISO()), [list]);
  const sectorNames = (data?.sectors ?? []).map((s) => s.name);

  const changeStatus = async (e: EventItem, next: EventItem["status"]) => {
    const before = data;
    if (!before) return;
    setData({ ...before, list: before.list.map((x) => (x.id === e.id ? { ...x, status: next } : x)) });
    const r = await setEventStatus(e.id, next).catch(failedSave);
    if (r?.ok) return setData(r.data);
    setData(before);
    toast(r && !r.ok ? r.error : "Could not save that change. Check your connection and try again.");
  };
  const toggleSector = async (name: string, field: "enabled" | "priority", on: boolean) => {
    const before = data;
    if (!before) return;
    setData({ ...before, sectors: before.sectors.map((s) => (s.name === name ? { ...s, [field]: on } : s)) });
    const r = await (field === "enabled" ? setSectorEnabled(name, on) : setSectorPriority(name, on)).catch(failedSave);
    if (r?.ok) return setData(r.data);
    setData(before);
    toast(r && !r.ok ? r.error : "Could not save that change. Check your connection and try again.");
  };
  const assign = async (e: EventItem, name: string | null) => {
    const before = data;
    if (!before) return;
    setData({ ...before, list: before.list.map((x) => (x.id === e.id ? { ...x, assignee: name } : x)) });
    const r = await setEventAssignee(e.id, name).catch(failedSave);
    if (r?.ok) {
      if (name) toast(`${name} will be reminded 7 days and 2 days before.`);
      return setData(r.data);
    }
    setData(before);
    toast(r && !r.ok ? r.error : "Could not save that change. Check your connection and try again.");
  };
  const confirmDates = async (e: EventItem) => {
    if (!window.confirm(`Are the dates for ${e.name} (${eventDateLabel(e)}) right? Confirmed events are posted to the events group on WhatsApp.`)) return;
    const before = data;
    if (!before) return;
    setData({ ...before, list: before.list.map((x) => (x.id === e.id ? { ...x, datesConfirmed: true } : x)) });
    const r = await confirmEventDates(e.id).catch(failedSave);
    if (r?.ok) return setData(r.data);
    setData(before);
    toast(r && !r.ok ? r.error : "Could not save that change. Check your connection and try again.");
  };
  const remove = async (e: EventItem) => {
    if (!window.confirm(`Delete ${e.name}? This can't be undone.`)) return;
    const r = await deleteEvent(e.id);
    if (!r.ok) return toast(r.error);
    setData(r.data);
    toast("Event deleted.");
  };
  const rows = (items: EventItem[]) => (
    <ul className="ev-list">
      {items.map((e) => (
        <EventRow key={e.id} e={e} pe={data?.pe ?? []} onStatus={(s) => void changeStatus(e, s)} onAssign={(n) => void assign(e, n)} onConfirm={() => void confirmDates(e)} onEdit={() => setEditing(e)} onDelete={() => void remove(e)} />
      ))}
    </ul>
  );

  return (
    <div className="pview">
      <div className="pview-head">
        <input className="inp ev-search" type="search" placeholder="Search events" aria-label="Search events" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sel" aria-label="Filter by type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All types</option>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {EVENT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select className="sel" aria-label="Filter by sector" value={sector} onChange={(e) => setSector(e.target.value)}>
          <option value="">All sectors</option>
          {sectorNames.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {phone ? (
          // Phones and tablets (mobile Phase 5): the common views as one segmented control; type and sector stay above.
          <div className="seg-switch ev-seg" role="tablist" aria-label="Show">
            {(
              [
                ["all", "Upcoming"],
                ["GOING", "Going"],
                ["INTERESTED", "Interested"],
                ["top", "Top"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={k === "top" ? topOnly : !topOnly && (k === "all" ? status === "" : status === k)}
                onClick={() => {
                  setTopOnly(k === "top");
                  setStatus(k === "all" || k === "top" ? "" : k);
                }}
              >
                {l}
              </button>
            ))}
          </div>
        ) : (
        <select className="sel" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Not skipped</option>
          {EVENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {EVENT_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        )}
        {!phone && (
        <label className="ev-check">
          <input type="checkbox" checked={topOnly} onChange={(e) => setTopOnly(e.target.checked)} />
          Top events only
        </label>
        )}
        <span className="tb-spacer" />
        {editing === null && (
          <button className="btn primary" type="button" onClick={() => setEditing("new")}>
            Add event
          </button>
        )}
      </div>
      {editing !== null && (
        <SheetOnPhone onClose={() => setEditing(null)} label="Event" className="mtg-sheet">
        <EventForm
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          sectors={sectorNames}
          pe={data?.pe ?? []}
          onDone={(d) => {
            setData(d);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
        </SheetOnPhone>
      )}
      {data && editing === null && soonTop.length > 0 && (
        <div className="ev-body">
          <NewTopSoon items={soonTop} />
        </div>
      )}
      {!data && fail ? (
        <LoadFailed
          text="The events couldn't load."
          kind={fail}
          onRetry={() => {
            setFail(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : !data ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {!shown.length ? (
            <div className="empty">
              <h3>No events here</h3>
              <p>Change the filters, or add an event.</p>
            </div>
          ) : (
        <div className="ev-body">
          {g.months.map((m) => (
            <section key={m.label} className="ev-group">
              <h3>{m.label}</h3>
              {rows(m.items)}
            </section>
          ))}
          {g.undated.length > 0 && (
            <section className="ev-group">
              <h3>Dates to be confirmed</h3>
              {rows(g.undated)}
            </section>
          )}
          {g.past.length > 0 && (
            <section className="ev-group">
              <button className="linkbtn" type="button" onClick={() => setShowPast((v) => !v)}>
                {showPast ? "Hide past events" : `Show past events (${g.past.length})`}
              </button>
              {showPast && rows(g.past)}
            </section>
          )}
        </div>
          )}
        {/* Settings stay below the list even when the filters leave it empty. */}
        <div className="ev-body">
          <p className="hint ev-foot">
            New events are looked for every day.
            {data.lastScan ? ` Last checked ${fmtDate(data.lastScan.at.slice(0, 10))}: ${data.lastScan.added} added.` : ""}
          </p>
          <section className="ev-group">
            <button className="linkbtn" type="button" aria-expanded={showSectors} onClick={() => setShowSectors((v) => !v)}>
              {showSectors ? "Hide sectors we track" : `Sectors we track (${data.sectors.filter((s) => s.enabled).length})`}
            </button>
            {showSectors && (
              <div className="ev-sectors">
                {data.funding ? (
                  <div className="ev-why">
                    <strong>Where the money went, checked {fmtDate(data.funding.at.slice(0, 10))}:</strong> {data.funding.summary}
                    {data.funding.top.length > 0 && <div className="ev-meta">{data.funding.top.map((t) => `${t.name}: ${t.deals}`).join(" · ")}</div>}
                  </div>
                ) : (
                  <p className="hint">Funding headlines are checked once a month. New sectors with money behind them are added here.</p>
                )}
                <p className="hint">Top priority sectors: every major show, summit and convention. Other sectors: only their flagship event.</p>
                <ul className="ev-sector-list">
                  {data.sectors.map((s) => (
                    <li key={s.name} title={s.why ?? undefined}>
                      <label className="ev-check">
                        <input type="checkbox" checked={s.enabled} onChange={(e) => void toggleSector(s.name, "enabled", e.target.checked)} />
                        {s.name}
                        {s.source === "FUNDING" && <span className="ev-top">Added by funding check</span>}
                      </label>
                      {s.enabled && s.name !== "Multi-sector" && (
                        <label className="ev-check ev-prio">
                          <input type="checkbox" checked={s.priority} aria-label={`${s.name}: top priority`} onChange={(e) => void toggleSector(s.name, "priority", e.target.checked)} />
                          Top priority
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
          <section className="ev-group">
            <button className="linkbtn" type="button" aria-expanded={showWatch} onClick={() => setShowWatch((v) => !v)}>
              {showWatch ? "Hide fund watchlist" : `Fund watchlist (${data.watchlist?.length ?? 0})`}
            </button>
            {showWatch && <Watchlist data={data} setData={setData} />}
          </section>
          {data.radar && (
            <section className="ev-group">
              <button className="linkbtn" type="button" aria-expanded={showRadar} onClick={() => setShowRadar((v) => !v)}>
                {showRadar ? "Hide radar" : "Radar this month"}
              </button>
              {showRadar && <RadarStatsPanel radar={data.radar} lastScan={data.lastScan} />}
            </section>
          )}
        </div>
        </>
      )}
    </div>
  );
}
