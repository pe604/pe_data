"use client";

// Pipeline → Bankers (SPEC §15.23): firms that send us deals, their people, and how those deals went.
import { useEffect, useState } from "react";
import { confirmBankerCheck, dismissBankerCheck, getBankers, getFirm, getPerson, listBankerChecks, updateFirmContact, updatePersonContact } from "@/actions/bankers";
import {
  FIRM_SORTS,
  OUTCOME_LABELS,
  outcomeOf,
  sortFirms,
  stageToday,
  type BankerCheckItem,
  type BankerDeal,
  type BankerStats,
  type BankerTarget,
  type ContactFields,
  type FirmSort,
} from "@/lib/domain/bankers";
import { fmtDate } from "@/lib/domain/dates";
import type { ActionResult } from "@/lib/domain/types";
import { useStore } from "../store";

interface Props {
  page: BankerTarget | null;
  setPage: (p: BankerTarget | null) => void;
  sort: FirmSort;
  setSort: (s: FirmSort) => void;
}

export function BankersView({ page, setPage, sort, setSort }: Props) {
  if (page?.kind === "firm") return <FirmView key={page.id} id={page.id} setPage={setPage} />;
  if (page?.kind === "person") return <PersonView key={page.id} id={page.id} setPage={setPage} />;
  return <FirmList setPage={setPage} sort={sort} setSort={setSort} />;
}

/** Loads one action's result; null while loading, an error message on failure. */
function useLoad<T>(load: () => Promise<ActionResult<T>>): [T | null, string | null, (v: T) => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    load()
      .then((r) => {
        if (!live) return;
        if (r.ok) setData(r.data);
        else setError(r.error);
      })
      .catch(() => live && setError("Could not load bankers. Check your connection and try again."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per mount; the views are keyed by id
  }, []);
  return [data, error, setData];
}

function FirmList({ setPage, sort, setSort }: Omit<Props, "page">) {
  const [firms, error, setFirms] = useLoad(getBankers);
  const refresh = () => void getBankers().then((r) => r.ok && setFirms(r.data)).catch(() => undefined);
  if (error) return <Notice text={error} />;
  if (!firms) return <Notice text="Loading…" />;
  const sent = firms.reduce((n, f) => n + f.stats.sent, 0);
  return (
    <section className="fd bk" aria-label="Bankers">
      <div className="fd-head">
        <div>
          <h1>Bankers</h1>
          <p className="fd-sub">
            {firms.length
              ? `${firms.length} firm${firms.length === 1 ? "" : "s"} · ${sent} deal${sent === 1 ? "" : "s"} sent`
              : "Banks and advisers that send us deals"}
          </p>
        </div>
        {firms.length > 1 && (
          <div className="fd-chips" role="group" aria-label="Sort firms">
            <span className="bk-sort-l">Sort</span>
            {FIRM_SORTS.map(([k, l]) => (
              <button key={k} type="button" className={"fd-chip" + (sort === k ? " on" : "")} aria-pressed={sort === k} onClick={() => setSort(k)}>
                {l}
              </button>
            ))}
          </div>
        )}
      </div>
      {!firms.length ? (
        <div className="fd-card bk-empty">
          <h2 className="fd-empty-h">No bankers yet</h2>
          <p>Firms and their people appear here once they are read from decks. Each firm&apos;s page shows the deals it sent us and how they went.</p>
        </div>
      ) : (
        <ul className="bk-grid">
          {sortFirms(firms, sort).map((f) => (
            <li key={f.id}>
              <button type="button" className="fd-card bk-firm" onClick={() => setPage({ kind: "firm", id: f.id })}>
                <span className="bk-firm-name">{f.name}</span>
                <span className="bk-firm-sub">
                  {f.people} {f.people === 1 ? "person" : "people"}
                  {f.stats.lastDeal && ` · last deal ${fmtDate(f.stats.lastDeal)}`}
                </span>
                <span className="bk-firm-nums">
                  <span>
                    <strong>{f.stats.sent}</strong> sent
                  </span>
                  <span>
                    <strong>{f.stats.invested}</strong> invested
                  </span>
                  <span>
                    <strong>{f.stats.reachedId}</strong> reached ID
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ToConfirm onDone={refresh} />
    </section>
  );
}

function FirmView({ id, setPage }: { id: string; setPage: Props["setPage"] }) {
  const [firm, error, setFirm] = useLoad(() => getFirm(id));
  if (error) return <Notice text={error} back={() => setPage(null)} />;
  if (!firm) return <Notice text="Loading…" />;
  const current = firm.people.filter((p) => p.current).length;
  return (
    <section className="fd bk" aria-label={`Firm: ${firm.name}`}>
      <BackLink onClick={() => setPage(null)} />
      <div className="fd-head">
        <div>
          <p className="bk-kind">Firm</p>
          <h1>{firm.name}</h1>
          <p className="fd-sub">
            {current} {current === 1 ? "person" : "people"} · {firm.stats.lastDeal ? `last deal ${fmtDate(firm.stats.lastDeal)}` : "no deal date yet"}
          </p>
        </div>
      </div>
      <Kpis stats={firm.stats} />
      <div className="bk-cols">
        <div className="bk-main">
          <Deals deals={firm.deals} />
        </div>
        <div className="bk-side">
          <Contact value={firm} save={(p) => updateFirmContact(firm.id, p)} onSaved={setFirm} />
          <div className="fd-card bk-box">
            <h2 className="bk-h">People</h2>
            {!firm.people.length ? (
              <p className="muted bk-none">No people stored for this firm yet.</p>
            ) : (
              <ul className="bk-people">
                {firm.people.map((p) => (
                  <li key={p.id}>
                    <span className="bk-pname">
                      <button type="button" className="bk-link" onClick={() => setPage({ kind: "person", id: p.id })}>
                        {p.name}
                      </button>
                      <LinkedInIcon url={p.linkedinUrl} name={p.name} />
                    </span>
                    <span className="bk-ptitle">{[p.title, p.current ? null : "moved on"].filter(Boolean).join(" · ")}</span>
                    <span className="bk-pn">
                      {p.deals} deal{p.deals === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function PersonView({ id, setPage }: { id: string; setPage: Props["setPage"] }) {
  const [person, error, setPerson] = useLoad(() => getPerson(id));
  if (error) return <Notice text={error} back={() => setPage(null)} />;
  if (!person) return <Notice text="Loading…" />;
  const firm = person.firm;
  return (
    <section className="fd bk" aria-label={`Banker: ${person.name}`}>
      <BackLink onClick={() => setPage(firm ? { kind: "firm", id: firm.id } : null)} label={firm?.name} />
      <div className="fd-head">
        <div>
          <p className="bk-kind">Banker</p>
          <h1 className="bk-h1">
            {person.name}
            <LinkedInIcon url={person.linkedinUrl} name={person.name} />
          </h1>
          <p className="fd-sub">
            {person.title && `${person.title} · `}
            {firm ? (
              <button type="button" className="bk-link" onClick={() => setPage({ kind: "firm", id: firm.id })}>
                {firm.name}
              </button>
            ) : (
              "No firm stored"
            )}
            {" · "}
            {person.stats.lastDeal ? `last deal ${fmtDate(person.stats.lastDeal)}` : "no deal date yet"}
          </p>
        </div>
      </div>
      <Kpis stats={person.stats} />
      <div className="bk-cols">
        <div className="bk-main">
          <Deals deals={person.deals} person setPage={setPage} />
        </div>
        <div className="bk-side">
          <Contact value={person} save={(p) => updatePersonContact(person.id, p)} onSaved={setPerson} />
        </div>
      </div>
    </section>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="back-btn bk-back" onClick={onClick}>
      <span className="back-arrow" aria-hidden="true">←</span> {label ?? "All bankers"}
    </button>
  );
}

function Notice({ text, back }: { text: string; back?: () => void }) {
  return (
    <section className="fd bk">
      {back && <BackLink onClick={back} />}
      <p className="muted">{text}</p>
    </section>
  );
}

function Kpis({ stats }: { stats: BankerStats }) {
  const tiles: [string, number][] = [
    ["Deals sent", stats.sent],
    ["Passed", stats.passed],
    ["Rejected", stats.rejected],
    ["Invested", stats.invested],
    ["Reached Internal Discussion", stats.reachedId],
  ];
  return (
    <div className="fd-kpis bk-kpis">
      {tiles.map(([l, n], i) => (
        <div key={l} className={"fd-card fd-kpi" + (i === 0 ? " fd-kpi-hero" : "")}>
          <div className="fd-kl">{l}</div>
          <div className="fd-kv">{n}</div>
        </div>
      ))}
    </div>
  );
}

function Deals({ deals, person, setPage }: { deals: BankerDeal[]; person?: boolean; setPage?: Props["setPage"] }) {
  const { openDrawer, getRow } = useStore();
  return (
    <div className="fd-card bk-box">
      <h2 className="bk-h">
        Deals sent <span className="n">{deals.length}</span>
      </h2>
      {!deals.length ? (
        <p className="muted bk-none">No deals linked yet.</p>
      ) : (
        <ul className="bk-deals">
          {deals.map((d) => {
            const o = outcomeOf(d);
            const then = person ? d.firmThen : null;
            return (
              <li key={d.companyId}>
                <span className="bk-co">
                  {getRow(d.companyId) ? (
                    <button type="button" className="bk-link" onClick={() => openDrawer(d.companyId)}>
                      {d.company}
                    </button>
                  ) : (
                    d.company
                  )}
                  {then && setPage && (
                    <span className="bk-then">
                      {" "}
                      at{" "}
                      <button type="button" className="bk-link" onClick={() => setPage({ kind: "firm", id: then.id })}>
                        {then.name}
                      </button>
                    </span>
                  )}
                </span>
                <span className="bk-date">{d.dateReceived ? fmtDate(d.dateReceived) : "–"}</span>
                <span className="bk-stage">{stageToday(d)}</span>
                <span className={"bk-out " + o}>{OUTCOME_LABELS[o]}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type Patch = { [K in keyof ContactFields]?: string | null };

function Contact<T extends ContactFields>({ value, save, onSaved }: { value: T; save: (p: Patch) => Promise<ActionResult<T>>; onSaved: (v: T) => void }) {
  const { toast } = useStore();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<keyof ContactFields, string>>({ email: "", phone: "", linkedinUrl: "", notes: "" });
  const start = () => {
    setForm({ email: value.email ?? "", phone: value.phone ?? "", linkedinUrl: value.linkedinUrl ?? "", notes: value.notes ?? "" });
    setEdit(true);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await save(form);
      if (r.ok) {
        onSaved(r.data);
        setEdit(false);
      } else toast(r.error);
    } catch {
      toast("Could not save that change. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const safeLinkedIn = value.linkedinUrl && /^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//i.test(value.linkedinUrl) ? value.linkedinUrl : null;
  return (
    <div className="fd-card bk-box">
      <div className="bk-h-row">
        <h2 className="bk-h">Contact</h2>
        {!edit && (
          <button type="button" className="btn-ghost bk-edit" onClick={start}>
            Edit
          </button>
        )}
      </div>
      {edit ? (
        <form className="bk-form" onSubmit={submit}>
          <label>
            <span>Email</span>
            <input type="email" value={form.email} maxLength={200} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </label>
          <label>
            <span>Phone</span>
            <input type="tel" value={form.phone} maxLength={40} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </label>
          <label>
            <span>LinkedIn</span>
            <input type="text" inputMode="url" autoComplete="url" value={form.linkedinUrl} maxLength={300} placeholder="https://www.linkedin.com/in/…" onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} />
          </label>
          <label>
            <span>Notes</span>
            <textarea value={form.notes} maxLength={1000} rows={3} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <div className="bk-form-foot">
            <button type="button" className="btn" onClick={() => setEdit(false)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        <dl className="bk-contact">
          <div>
            <dt>Email</dt>
            <dd>{value.email ? <a href={`mailto:${value.email}`}>{value.email}</a> : <span className="ph">Not stored</span>}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd className="num">{value.phone ? <a href={`tel:${value.phone.replace(/[^\d+]/g, "")}`}>{value.phone}</a> : <span className="ph">Not stored</span>}</dd>
          </div>
          <div>
            <dt>LinkedIn</dt>
            <dd>
              {safeLinkedIn ? (
                <a href={safeLinkedIn} target="_blank" rel="noopener noreferrer">
                  Profile
                </a>
              ) : (
                <span className="ph">Not added</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Notes</dt>
            <dd className="bk-notes">{value.notes || <span className="ph">None</span>}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}


/**
 * To confirm (SPEC §15.23): people, firms and LinkedIn profiles not stored yet. Nothing is stored until a person adds
 * it. Below the firm cards, closed to one line until opened; hidden when there is nothing to confirm.
 */
function ToConfirm({ onDone }: { onDone: () => void }) {
  const [items, , setItems] = useLoad(listBankerChecks);
  const [open, setOpen] = useState(false);
  if (!items?.length) return null;
  const drop = (id: string) => {
    setItems(items.filter((i) => i.id !== id));
    onDone();
  };
  return (
    <div className="fd-card bk-box bk-check-box">
      <h2 className="bk-h">
        <button type="button" className="bk-check-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          To confirm <span className="n">{items.length}</span>
          <span className="muted bk-check-show">{open ? "Hide" : "Show"}</span>
        </button>
      </h2>
      {open && (
        <>
          <p className="hint bk-check-hint">From new decks and LinkedIn searches. Check each one, then add it, or close it if it is wrong.</p>
          <ul className="bk-checks">
            {items.map((i) => (
              <CheckRow key={i.id} item={i} onDone={() => drop(i.id)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function CheckRow({ item, onDone }: { item: BankerCheckItem; onDone: () => void }) {
  const { toast, openDrawer, getRow } = useStore();
  const [name, setName] = useState(item.name ?? "");
  const [title, setTitle] = useState(item.title ?? "");
  const [firm, setFirm] = useState(item.firmName ?? "");
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<ActionResult<{ id: string }>>, done: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.ok) {
        toast(done);
        onDone();
      } else toast(r.error);
    } catch {
      toast("Could not save that change. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void act(() => confirmBankerCheck(item.id, { name, title, firmName: firm }), name.trim() ? "Banker added." : "Firm added.");
  };
  const where = [item.fileName, item.page ? `page ${item.page}` : null].filter(Boolean).join(", ");
  if (item.banker) return <LinkCheckRow item={item} banker={item.banker} name={name} setName={setName} title={title} setTitle={setTitle} busy={busy} act={act} />;
  return (
    <li className="bk-check">
      <div className="bk-check-meta">
        {item.companyId && getRow(item.companyId) ? (
          <button type="button" className="bk-link" onClick={() => item.companyId && openDrawer(item.companyId)}>
            {item.company}
          </button>
        ) : (
          <span>{item.company}</span>
        )}
        {where && <span className="muted"> · {where}</span>}
        {item.reason !== "new banker" && <span className="bk-check-why">{item.reason}</span>}
      </div>
      <form className="bk-check-form" onSubmit={add}>
        <label>
          <span>Name</span>
          <input value={name} maxLength={120} placeholder="Leave empty to add the firm alone" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>Title</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span>Firm</span>
          <input value={firm} maxLength={160} required onChange={(e) => setFirm(e.target.value)} />
        </label>
        <div className="bk-check-contact">
          {item.email && <span>{item.email}</span>}
          {item.phone && <span className="num">{item.phone}</span>}
        </div>
        <div className="bk-form-foot">
          <button type="button" className="btn-ghost sm" disabled={busy} onClick={() => void act(() => dismissBankerCheck(item.id), "Marked as not a banker.")}>
            Not a banker
          </button>
          <button type="submit" className="btn primary sm" disabled={busy || firm.trim().length < 2}>
            Add
          </button>
        </div>
      </form>
    </li>
  );
}

const LINKEDIN_OK = /^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//i;

/** A small LinkedIn mark beside a person's name; opens the profile in a new tab. Nothing when there is no checked link. */
export function LinkedInIcon({ url, name, label }: { url: string | null | undefined; name: string; label?: string }) {
  if (!url || !LINKEDIN_OK.test(url)) return null;
  return (
    <a className="bk-li" href={url} target="_blank" rel="noopener noreferrer" aria-label={label ?? `${name} on LinkedIn (opens in a new tab)`} title={label ?? "LinkedIn profile"} onClick={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
        <path
          fill="currentColor"
          d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"
        />
      </svg>
    </a>
  );
}

/** A LinkedIn profile to confirm for a stored person: Add stores the link (and any name or title fix); Wrong profile closes it. */
function LinkCheckRow(props: {
  item: BankerCheckItem;
  banker: NonNullable<BankerCheckItem["banker"]>;
  name: string;
  setName: (v: string) => void;
  title: string;
  setTitle: (v: string) => void;
  busy: boolean;
  act: (fn: () => Promise<ActionResult<{ id: string }>>, done: string) => Promise<void>;
}) {
  const { item, banker, name, setName, title, setTitle, busy, act } = props;
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void act(() => confirmBankerCheck(item.id, { name, title, firmName: "" }), "LinkedIn added.");
  };
  return (
    <li className="bk-check">
      <div className="bk-check-meta">
        <span>LinkedIn for {banker.name}</span>
        {banker.firm && <span className="muted"> · {banker.firm.name}</span>}
        {item.reason && <span className="bk-check-why">{item.reason}</span>}
      </div>
      <form className="bk-check-form" onSubmit={add}>
        <label>
          <span>Name</span>
          <input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>Title</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="bk-check-profile">
          {item.linkedinUrl ? (
            <a className="bk-link" href={item.linkedinUrl} target="_blank" rel="noopener noreferrer">
              Open candidate profile
            </a>
          ) : (
            <span className="muted">No valid link</span>
          )}
        </div>
        <div className="bk-check-contact">{item.email && <span>{item.email}</span>}</div>
        <div className="bk-form-foot">
          <button type="button" className="btn-ghost sm" disabled={busy} onClick={() => void act(() => dismissBankerCheck(item.id), "Closed: wrong profile.")}>
            Wrong profile
          </button>
          <button type="submit" className="btn primary sm" disabled={busy || name.trim().length < 2 || !item.linkedinUrl}>
            Add
          </button>
        </div>
      </form>
    </li>
  );
}
