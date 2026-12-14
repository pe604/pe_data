"use client";

// The Today screen (mobile Phase 6, SPEC §15.26): the phone's landing screen, one view per person. Personal: your
// pipeline by stage and your portfolio, the team's lists folded below. Founder: decisions due, this week, your deals.
// Shared (the common login): the team's lists. Founders and the shared login can view any person's personal view.
// Every row opens the company sheet.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { listEvents } from "@/actions/events";
import { todayMoves } from "@/actions/home";
import { STAGE_LABELS } from "@/lib/domain/constants";
import { daysBetween, fmtDate, todayISO } from "@/lib/domain/dates";
import { eventDateLabel, type EventItem } from "@/lib/domain/events";
import type { HomeInfo } from "@/lib/domain/home";
import { founderSections, IDLE_DAYS, personalSections, todaySections, type StageMoves, type TodayRow } from "@/lib/domain/today";
import type { CompanyRow } from "@/lib/domain/types";
import { useStore } from "../store";

/** "View as" survives a reload and a fold (the Today screen can remount); it is per tab. */
const VIEW_AS_KEY = "pe-viewas";

function Row({ c, sub }: { c: CompanyRow; sub: ReactNode }) {
  const { openDrawer } = useStore();
  return (
    <li>
      <button type="button" className="td-row" onClick={() => openDrawer(c.id)}>
        <span className="td-name">{c.name || "Untitled"}</span>
        <span className={"dr-pri p" + (c.priority ?? 0)}>{c.priority ? `P${c.priority}` : "–"}</span>
        <span className="td-sub">{sub}</span>
      </button>
    </li>
  );
}

const waiting = (days: number | null) => (days !== null ? ` · ${days} d waiting` : "");

function Rows({ rows, empty }: { rows: TodayRow[]; empty: string }) {
  if (!rows.length) return <p className="muted td-empty">{empty}</p>;
  return (
    <ul className="td-list">
      {rows.map(({ c, days }) => (
        <Row key={c.id} c={c} sub={STAGE_LABELS[c.stage] + waiting(days)} />
      ))}
    </ul>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="td-sec" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/** P1, waiting longest and new this week: the whole team's lists. */
function TeamLists({ s }: { s: ReturnType<typeof todaySections> }) {
  return (
    <>
      <Section id="td-p1" title="Priority 1">
        <Rows rows={s.p1} empty="No P1 deals right now." />
      </Section>
      <Section id="td-wait" title="Waiting longest">
        <Rows rows={s.waiting} empty="Nothing has waited more than 30 days." />
      </Section>
      <Section id="td-new" title="New this week">
        <Rows rows={s.fresh} empty="No new decks this week." />
      </Section>
    </>
  );
}

function EventsSection({ onEvents }: { onEvents: () => void }) {
  const today = todayISO();
  const [events, setEvents] = useState<EventItem[] | null>(null);
  useEffect(() => {
    let live = true;
    void listEvents()
      .then((r) => {
        if (!live) return;
        setEvents(
          r.ok
            ? r.data.list
                .filter((e) => e.startDate && e.status !== "SKIPPED" && e.startDate >= today && daysBetween(today, e.startDate) <= 14)
                .sort((a, b) => ((a.startDate ?? "") < (b.startDate ?? "") ? -1 : 1))
            : [],
        );
      })
      .catch(() => live && setEvents([]));
    return () => {
      live = false;
    };
  }, [today]);
  return (
    <Section id="td-ev" title="Events in the next two weeks">
      {events === null ? (
        <div className="skel-list" aria-hidden="true">
          <span className="skel" />
          <span className="skel" />
        </div>
      ) : !events.length ? (
        <p className="muted td-empty">No events in the next two weeks.</p>
      ) : (
        <ul className="td-list">
          {events.map((e) => (
            <li key={e.id}>
              <button type="button" className="td-row" onClick={onEvents}>
                <span className="td-name">{e.name}</span>
                <span className="td-sub">
                  {eventDateLabel(e)}
                  {e.city ? ` · ${e.city}` : ""}
                  {e.status === "GOING" ? " · Going" : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Your pipeline by stage and your portfolio; `whose` names the person when a founder or the shared login views as them. */
function PersonalBody({ home, loginName, whose }: { home: HomeInfo; loginName: string; whose: string | null }) {
  const { companies } = useStore();
  const today = todayISO();
  const p = useMemo(() => personalSections(companies, home, loginName, today), [companies, home, loginName, today]);
  const s = useMemo(() => todaySections(companies, home, loginName, today), [companies, home, loginName, today]);
  const pre = whose ? `${whose}'s` : "Your";
  return (
    <>
      <Section id="td-mine" title={`${pre} pipeline`}>
        {!p.pipeline.length ? (
          <p className="muted td-empty">No pipeline deals with {whose ? `${whose}'s` : "your"} name on them.</p>
        ) : (
          p.pipeline.map((g) => (
            <div key={g.stage} className="td-group">
              <h4 className="td-stage">{STAGE_LABELS[g.stage]}</h4>
              <ul className="td-list">
                {g.rows.map(({ c, days, idle }) => (
                  <Row
                    key={c.id}
                    c={c}
                    sub={
                      <>
                        {days !== null ? `${days} d waiting` : "No date received"}
                        {idle && <span className="td-idle"> · No comment in {IDLE_DAYS}+ days</span>}
                      </>
                    }
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </Section>
      <Section id="td-port" title={`${pre} portfolio`}>
        {!p.portfolio.length ? (
          <p className="muted td-empty">No portfolio companies with {whose ? `${whose}'s` : "your"} name on them.</p>
        ) : (
          <ul className="td-list">
            {p.portfolio.map(({ c, lastUpdate }) => (
              <Row key={c.id} c={c} sub={`${c.sector ?? "No sector"} · ${lastUpdate ? `Last update ${fmtDate(lastUpdate)}` : "No updates yet"}`} />
            ))}
          </ul>
        )}
      </Section>
      {!whose && (
        <details className="td-team">
          <summary>Team: priority 1, waiting longest, new this week</summary>
          <TeamLists s={s} />
        </details>
      )}
    </>
  );
}

/** Kept very simple (SPEC §15.26): decisions due, this week, your deals. */
function FounderBody({ home, loginName }: { home: HomeInfo; loginName: string }) {
  const { companies } = useStore();
  const today = todayISO();
  const [moves, setMoves] = useState<StageMoves | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void todayMoves()
      .then((r) => live && setMoves(r.ok ? r.data : null))
      .catch(() => undefined)
      .finally(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, []);
  const f = useMemo(() => founderSections(companies, home, loginName, today, moves), [companies, home, loginName, today, moves]);
  return (
    <>
      <Section id="td-dec" title="Decisions due">
        {!f.decisions.length ? (
          <p className="muted td-empty">No P1 deals, and nothing at Allocation or Due Diligence.</p>
        ) : (
          <ul className="td-list">
            {f.decisions.map(({ c, inStage }) => (
              <Row key={c.id} c={c} sub={STAGE_LABELS[c.stage] + (inStage !== null ? ` · ${inStage} d at this stage` : "")} />
            ))}
          </ul>
        )}
      </Section>
      <Section id="td-week" title="This week">
        {!f.fresh.length && !f.moved.length && !f.rejected.length ? (
          loaded ? (
            <p className="muted td-empty">No new deals, stage moves or rejections this week.</p>
          ) : (
            <div className="skel-list" aria-hidden="true">
              <span className="skel" />
            </div>
          )
        ) : (
          <ul className="td-list">
            {f.fresh.map(({ c }) => (
              <Row key={"n" + c.id} c={c} sub={`New · received ${fmtDate(c.dateReceived)}`} />
            ))}
            {f.moved.map(({ c, to, at }) => (
              <Row key={"m" + c.id + at + to} c={c} sub={`Moved to ${to} · ${fmtDate(at)}`} />
            ))}
            {f.rejected.map(({ c }) => (
              <Row key={"r" + c.id} c={c} sub={`Rejected · ${fmtDate(c.exitAt)}`} />
            ))}
          </ul>
        )}
      </Section>
      <Section id="td-mine" title="Your deals">
        <Rows rows={f.mine} empty="No pipeline deals with your name on them." />
      </Section>
    </>
  );
}

/** Founders and the shared login: open any person's personal view. */
function ViewAs({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { team } = useStore();
  const people = useMemo(() => team.filter((t) => t.inPe || t.inResearch).map((t) => t.name).sort((a, b) => a.localeCompare(b)), [team]);
  return (
    <label className="td-viewas">
      <span>View as</span>
      <select className="sel" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a person</option>
        {people.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TodayView({ onPipeline, onEvents }: { onPipeline: () => void; onEvents: () => void }) {
  const { companies, me, home } = useStore();
  const today = todayISO();
  const s = useMemo(() => todaySections(companies, home, me.name, today), [companies, home, me.name, today]);
  const canViewAs = home.view === "founder" || home.view === "shared";
  // Today renders only once the phone layout is known, in the browser, so sessionStorage is there.
  const [viewAs, setViewAsState] = useState(() => (canViewAs && typeof window !== "undefined" ? (sessionStorage.getItem(VIEW_AS_KEY) ?? "") : ""));
  const setViewAs = (v: string) => {
    setViewAsState(v);
    if (v) sessionStorage.setItem(VIEW_AS_KEY, v);
    else sessionStorage.removeItem(VIEW_AS_KEY);
  };
  const asHome = useMemo<HomeInfo>(() => ({ view: "personal", person: viewAs || null }), [viewAs]);

  return (
    <div className="td" aria-label="Today">
      <header className="td-head">
        <h2 className="td-title">Today</h2>
        <p className="td-date">{fmtDate(today)}</p>
      </header>
      {home.view !== "shared" && !home.person && !viewAs && (
        <p className="muted td-note">Your login isn&apos;t linked to a team name yet, so Your deals matches your first name.</p>
      )}

      {canViewAs && viewAs ? (
        <>
          <div className="td-asbar" role="status">
            <span>Viewing as {viewAs}</span>
            <button className="btn sm" type="button" onClick={() => setViewAs("")}>
              Back to your view
            </button>
          </div>
          <PersonalBody home={asHome} loginName={viewAs} whose={viewAs} />
        </>
      ) : home.view === "founder" ? (
        <FounderBody home={home} loginName={me.name} />
      ) : home.view === "shared" ? (
        <>
          <TeamLists s={s} />
          <EventsSection onEvents={onEvents} />
        </>
      ) : (
        <>
          <PersonalBody home={home} loginName={me.name} whose={null} />
          <EventsSection onEvents={onEvents} />
        </>
      )}

      {canViewAs && !viewAs && <ViewAs value={viewAs} onChange={setViewAs} />}
      <div className="td-foot">
        <button className="btn" type="button" onClick={onPipeline}>
          Open the pipeline
        </button>
      </div>
    </div>
  );
}
