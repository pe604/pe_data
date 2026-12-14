"use client";

// The Today screen (mobile Phase 6): the phone's landing screen. What needs a look today, from the rows the
// dashboard already holds, plus the events of the next two weeks. Every row opens the company sheet.
import { useEffect, useMemo, useState } from "react";
import { listEvents } from "@/actions/events";
import { STAGE_LABELS } from "@/lib/domain/constants";
import { daysBetween, fmtDate, todayISO } from "@/lib/domain/dates";
import { eventDateLabel, type EventItem } from "@/lib/domain/events";
import { todaySections, type TodayRow } from "@/lib/domain/today";
import { useStore } from "../store";

function Rows({ rows, empty }: { rows: TodayRow[]; empty: string }) {
  const { openDrawer } = useStore();
  if (!rows.length) return <p className="muted td-empty">{empty}</p>;
  return (
    <ul className="td-list">
      {rows.map(({ c, days }) => (
        <li key={c.id}>
          <button type="button" className="td-row" onClick={() => openDrawer(c.id)}>
            <span className="td-name">{c.name || "Untitled"}</span>
            <span className={"dr-pri p" + (c.priority ?? 0)}>{c.priority ? `P${c.priority}` : "–"}</span>
            <span className="td-sub">
              {STAGE_LABELS[c.stage]}
              {days !== null ? ` · ${days} d waiting` : ""}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TodayView({ onPipeline, onEvents }: { onPipeline: () => void; onEvents: () => void }) {
  const { companies, me, home } = useStore();
  const today = todayISO();
  const s = useMemo(() => todaySections(companies, home, me.name, today), [companies, home, me.name, today]);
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
    <div className="td" aria-label="Today">
      <header className="td-head">
        <h2 className="td-title">Today</h2>
        <p className="td-date">{fmtDate(today)}</p>
      </header>
      {home.view !== "shared" && !home.person && (
        <p className="muted td-note">Your login isn&apos;t linked to a team name yet, so Your deals matches your first name.</p>
      )}

      {s.mine.length > 0 && (
        <section className="td-sec" aria-labelledby="td-mine">
          <h3 id="td-mine">Your deals</h3>
          <Rows rows={s.mine} empty="" />
        </section>
      )}
      <section className="td-sec" aria-labelledby="td-p1">
        <h3 id="td-p1">Priority 1</h3>
        <Rows rows={s.p1} empty="No P1 deals right now." />
      </section>
      <section className="td-sec" aria-labelledby="td-wait">
        <h3 id="td-wait">Waiting longest</h3>
        <Rows rows={s.waiting} empty="Nothing has waited more than 30 days." />
      </section>
      <section className="td-sec" aria-labelledby="td-new">
        <h3 id="td-new">New this week</h3>
        <Rows rows={s.fresh} empty="No new decks this week." />
      </section>
      <section className="td-sec" aria-labelledby="td-ev">
        <h3 id="td-ev">Events in the next two weeks</h3>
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
      </section>
      <div className="td-foot">
        <button className="btn" type="button" onClick={onPipeline}>
          Open the pipeline
        </button>
      </div>
    </div>
  );
}
