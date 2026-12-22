"use client";

// Events radar (SPEC §15.14.1): new top events in the next 30 days, the funds found at an event, the fund watchlist
// and this month's image step.
import { failedSave } from "@/lib/domain/retry";
import { useMemo, useState } from "react";
import { deleteWatchFund, saveWatchFund, setWatchFundStar } from "@/actions/events";
import { fmtDate } from "@/lib/domain/dates";
import { cacheHitRate, FUND_HOW_LABELS, type FundHow } from "@/lib/domain/eventRadar";
import { eventDateLabel, safeEventUrl, type EventItem, type EventsView as Data, type WatchFundItem } from "@/lib/domain/events";
import { useStore } from "../store";

const howLabel = (h: string) => (h in FUND_HOW_LABELS ? FUND_HOW_LABELS[h as FundHow] : h);

/** The watchlist funds found at an event, starred first. */
export function FundTags({ funds, max = 8 }: { funds: NonNullable<EventItem["funds"]>; max?: number }) {
  if (!funds.length) return null;
  const shown = funds.slice(0, max);
  return (
    <div className="ev-funds" aria-label="Watchlist funds found">
      {shown.map((f) => (
        <span key={f.id} className={"ev-fund" + (f.star ? " star" : "")} title={`Found: ${howLabel(f.how)}`}>
          {f.star ? "★ " : ""}
          {f.name}
        </span>
      ))}
      {funds.length > max && <span className="ev-fund">+{funds.length - max} more</span>}
    </div>
  );
}

const siteName = (s: { url: string; site: string | null }) => {
  if (s.site) return s.site;
  try {
    return new URL(s.url).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
};

/** Where an event was found and when, latest first. */
export function SourceLine({ sources, max = 3 }: { sources: NonNullable<EventItem["sources"]>; max?: number }) {
  const shown = sources.flatMap((s) => {
    const url = safeEventUrl(s.url);
    return url ? [{ ...s, url }] : [];
  });
  if (!shown.length) return null;
  return (
    <div className="ev-src">
      Found in{" "}
      {shown.slice(0, max).map((s, i) => (
        <span key={s.url}>
          {i > 0 && ", "}
          <a href={s.url} target="_blank" rel="noopener noreferrer">
            {siteName(s)}
          </a>{" "}
          ({fmtDate(s.foundAt.slice(0, 10))})
        </span>
      ))}
    </div>
  );
}

/** Heads the Events tab: Top events still New that start in the next 30 days. */
export function NewTopSoon({ items }: { items: EventItem[] }) {
  if (!items.length) return null;
  return (
    <section className="ev-radar" aria-labelledby="ev-radar-h">
      <h3 id="ev-radar-h">New top events in the next 30 days</h3>
      <p className="hint">Top because 3 or more watchlist funds take part, a starred fund does, or it is a capital markets event at NSE or BSE.</p>
      <ul className="ev-radar-list">
        {items.map((e) => {
          const url = safeEventUrl(e.url);
          return (
            <li key={e.id}>
              <div className="ev-date">{eventDateLabel(e)}</div>
              <div>
                <div className="ev-name">
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      {e.name}
                    </a>
                  ) : (
                    e.name
                  )}
                </div>
                <div className="ev-meta">{[e.city, e.organiser].filter(Boolean).join(" · ") || "City and organiser not known yet"}</div>
                <FundTags funds={e.funds ?? []} />
                {e.logosNotRead && <div className="ev-meta">Logos not read: this month&apos;s image cap was reached.</div>}
                <SourceLine sources={e.sources ?? []} max={2} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const money = (n: number) => `US$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;

/** This month's image step against its cap, and the latest scan. */
export function RadarStatsPanel({ radar, lastScan }: { radar: NonNullable<Data["radar"]>; lastScan: Data["lastScan"] }) {
  const rate = cacheHitRate(radar);
  const [y, m] = radar.month.split("-");
  const month = new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="ev-sectors">
      <p className="hint">
        Funds are looked for in text first (pages, articles, speaker bios, logo names, links). Logos are read from images only when the text names no watchlist fund, up to {money(radar.capUsd)} a month.
      </p>
      <div className="ev-stats">
        <div className="ev-stat">
          <b>
            {money(radar.spendUsd)} <span>of {money(radar.capUsd)}</span>
          </b>
          <span>Image spend, {month}</span>
        </div>
        <div className="ev-stat">
          <b>{rate === null ? "–" : `${Math.round(rate * 100)}%`}</b>
          <span>Logo cache hits ({radar.cacheHits} of {radar.cacheHits + radar.imagesSent})</span>
        </div>
        <div className="ev-stat">
          <b>{radar.checked}</b>
          <span>Events checked for funds</span>
        </div>
        <div className="ev-stat">
          <b>{radar.imagesSent}</b>
          <span>Logos sent to the model ({radar.viewed} events)</span>
        </div>
        <div className="ev-stat">
          <b>{radar.notRead}</b>
          <span>Events with logos not read (cap)</span>
        </div>
      </div>
      {lastScan && (
        <p className="hint">
          Last scan {fmtDate(lastScan.at.slice(0, 10))}: {lastScan.items} new links and listings, {lastScan.judged} judged, {lastScan.added} added.
        </p>
      )}
    </div>
  );
}

type FundInput = Parameters<typeof saveWatchFund>[1];
const BLANK_FUND: FundInput = { name: "", aliases: [], group: null, star: false, size: null, sizeDate: null, source: null, stage: null, sectors: null, whyGood: null, flag: null };

function FundForm({ initial, groups, onSaved, onCancel }: { initial: WatchFundItem | null; groups: string[]; onSaved: (d: Data) => void; onCancel: () => void }) {
  const { toast } = useStore();
  const [f, setF] = useState<FundInput>(() => (initial ? { ...BLANK_FUND, ...initial } : BLANK_FUND));
  const [aliases, setAliases] = useState(() => (initial?.aliases ?? []).join("; "));
  const [saving, setSaving] = useState(false);
  const str = (v: string) => v.trim() || null;
  return (
    <form
      className="wl-form"
      aria-label={initial ? `Edit ${initial.name}` : "Add a fund"}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.name.trim()) return;
        setSaving(true);
        const r = await saveWatchFund(initial?.id ?? null, { ...f, aliases: aliases.split(";").map((a) => a.trim()).filter(Boolean) }).catch(failedSave);
        setSaving(false);
        if (!r) return toast("Could not save that change. Check your connection and try again.");
        if (!r.ok) return toast(r.error);
        toast(initial ? "Fund updated." : "Fund added to the watchlist.");
        onSaved(r.data);
      }}
    >
      <label className="field">
        <span>Fund name</span>
        <input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
      </label>
      <label className="field" style={{ gridColumn: "span 2" }}>
        <span>Aliases (separate with ;)</span>
        <input className="inp" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="Short name; former name" />
      </label>
      <label className="field">
        <span>Group</span>
        <input className="inp" list="wl-groups" value={f.group ?? ""} onChange={(e) => setF({ ...f, group: str(e.target.value) })} />
        <datalist id="wl-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <label className="field">
        <span>Size</span>
        <input className="inp" value={f.size ?? ""} onChange={(e) => setF({ ...f, size: str(e.target.value) })} />
      </label>
      <label className="field">
        <span>Website</span>
        <input className="inp" value={f.source ?? ""} onChange={(e) => setF({ ...f, source: str(e.target.value) })} placeholder="example.com" />
      </label>
      <label className="ev-check">
        <input type="checkbox" checked={f.star} onChange={(e) => setF({ ...f, star: e.target.checked })} />
        Starred (makes an event Top)
      </label>
      <div className="foot" style={{ gridColumn: "1 / -1" }}>
        <button className="btn-ghost sm" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn sm primary" type="submit" disabled={!f.name.trim() || saving}>
          {saving ? "Saving…" : initial ? "Save fund" : "Add fund"}
        </button>
      </div>
    </form>
  );
}

/** The fund watchlist by group: add, remove, star, edit aliases. Size is shown, never a cutoff. */
export function Watchlist({ data, setData }: { data: Data; setData: (d: Data) => void }) {
  const { toast } = useStore();
  const list = useMemo(() => data.watchlist ?? [], [data.watchlist]);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<WatchFundItem | "new" | null>(null);
  const groups = useMemo(() => [...new Set(list.map((f) => f.group ?? "No group"))], [list]);
  const s = q.trim().toLowerCase();
  const shown = list.filter((f) => !s || [f.name, ...f.aliases, f.group, f.sectors].some((v) => v?.toLowerCase().includes(s)));
  const star = async (f: WatchFundItem) => {
    const before = data;
    setData({ ...before, watchlist: list.map((x) => (x.id === f.id ? { ...x, star: !f.star } : x)) });
    const r = await setWatchFundStar(f.id, !f.star).catch(failedSave);
    if (r?.ok) return setData(r.data);
    setData(before);
    toast(r && !r.ok ? r.error : "Could not save that change. Check your connection and try again.");
  };
  const saved = (d: Data) => {
    setData(d);
    setEditing(null);
  };
  const remove = async (f: WatchFundItem) => {
    if (!window.confirm(`Remove ${f.name} from the watchlist? Events it was found at keep everything else.`)) return;
    const r = await deleteWatchFund(f.id).catch(failedSave);
    if (!r) return toast("Could not save that change. Check your connection and try again.");
    if (!r.ok) return toast(r.error);
    setData(r.data);
    toast("Fund removed.");
  };
  return (
    <div className="ev-sectors">
      <p className="hint">
        Matched in event pages by name and every alias, ignoring case and words like Capital, Partners, Ventures and Fund. An event is Top with 3 or more of these funds, or any starred one.
      </p>
      <div className="pview-head" style={{ padding: 0 }}>
        <input className="inp ev-search" type="search" placeholder="Search funds" aria-label="Search funds" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="tb-spacer" />
        {editing === null && (
          <button className="btn sm" type="button" onClick={() => setEditing("new")}>
            Add a fund
          </button>
        )}
      </div>
      {editing === "new" && <FundForm initial={null} groups={groups} onSaved={saved} onCancel={() => setEditing(null)} />}
      {!list.length && <p className="hint">No funds yet. Add one, or load the team&apos;s CSV with scripts/watchlist-import.mts.</p>}
      {groups.map((g) => {
        const rows = shown.filter((f) => (f.group ?? "No group") === g);
        if (!rows.length) return null;
        return (
          <div key={g} className="wl-group">
            <h4>
              {g} ({rows.length})
            </h4>
            <ul className="wl-list">
              {rows.map((f) =>
                editing !== "new" && editing?.id === f.id ? (
                  <li key={f.id}>
                    <FundForm initial={f} groups={groups} onSaved={saved} onCancel={() => setEditing(null)} />
                  </li>
                ) : (
                  <li key={f.id} className="wl-row">
                    <button className="wl-star" type="button" aria-pressed={f.star} aria-label={f.star ? `Unstar ${f.name}` : `Star ${f.name}`} title={f.star ? "Starred: any event with it is Top" : "Star"} onClick={() => void star(f)}>
                      {f.star ? "★" : "☆"}
                    </button>
                    <div>
                      <div>{f.name}</div>
                      <div className="wl-aliases">{[f.size && `${f.size}${f.sizeDate ? ` (${f.sizeDate})` : ""}`, f.events ? `${f.events} upcoming event${f.events > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ")}</div>
                    </div>
                    <div className="wl-aliases">{f.aliases.length ? `Also: ${f.aliases.join(", ")}` : "No aliases"}</div>
                    <div className="wl-acts ev-acts">
                      <button className="btn-ghost sm" type="button" onClick={() => setEditing(f)}>
                        Edit
                      </button>
                      <button className="btn-ghost sm" type="button" aria-label={`Remove ${f.name}`} onClick={() => void remove(f)}>
                        Remove
                      </button>
                    </div>
                  </li>
                ),
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
