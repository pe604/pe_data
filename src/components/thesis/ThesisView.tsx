"use client";

import { useEffect, useMemo, useState } from "react";
import { getThesis, type ThesisData } from "@/actions/thesis";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { fmtCr } from "@/lib/domain/money";
import {
  isStale,
  sortThemes,
  THEME_STATUS_LABELS,
  type StoredThesisRow,
  type ThemeRow,
  type ThemeStatus,
  type ThesisRow,
} from "@/lib/domain/thesis";
import type { CompanyRow } from "@/lib/domain/types";
import { STAGE_LABELS } from "@/lib/domain/constants";
import { daysFor } from "@/lib/domain/dates";
import {
  REASON_KIND_LABELS,
  REASON_KIND_MEANINGS,
  REASON_KINDS,
  SECOND_LOOK_LABELS,
  secondLook,
  VIEW_STAGE_MEANINGS,
  VIEW_STAGES,
  waitingReason,
  WAITING_LABELS,
  type SecondLook,
  type WaitingReason,
} from "@/lib/domain/read";
import { StageChip } from "../read/AiView";
import { LoadRead } from "../drawer/ReadTab";
import { useStore } from "../store";
import { ThemePage } from "./ThemePage";

type Sub = "themes" | "principles" | "aiview" | "flags" | "waiting" | "second";
const SUBS: [Sub, string][] = [
  ["themes", "Themes"],
  ["principles", "Principles"],
  ["aiview", "How the AI view works"],
  ["flags", "Flags and highlights"],
  ["waiting", "Waiting for a read"],
  ["second", "Second look"],
];

export function StatusBadge({ status }: { status: ThemeStatus }) {
  return <span className={`th-badge th-${status.toLowerCase().replace("_", "-")}`}>{THEME_STATUS_LABELS[status]}</span>;
}

export function Evidence({ row }: { row: Pick<ThesisRow, "evidence" | "decision"> }) {
  if (!row.evidence && !row.decision) return null;
  return (
    <div className="ev-meta th-evidence">
      {row.evidence}
      {row.decision && <span className="th-open">Open: {row.decision}</span>}
    </div>
  );
}

/** Holdings, pipeline and rejected counts per theme, from the dashboard's own rows. */
export function themeCounts(companies: CompanyRow[], code: string) {
  const mine = companies.filter((c) => c.themeCode === code);
  const holdings = mine.filter((c) => c.status === "INVESTED");
  return {
    holdings: holdings.length,
    invested: holdings.reduce((a, c) => a + (c.holding?.invested ?? 0), 0),
    pipeline: mine.filter((c) => c.status === "PIPELINE").length,
    rejected: mine.filter((c) => c.status === "REJECTED").length,
  };
}

/** Thesis tab (SPEC §17.3): the thesis as data, with the evidence behind every line. Read only. */
export function ThesisView({ theme, setTheme }: { theme: string | null; setTheme: (code: string | null) => void }) {
  const { toast, companies } = useStore();
  const [version, setVersion] = useState<number | null>(null);
  const [data, setData] = useState<ThesisData | null>(null);
  const [sub, setSub] = useState<Sub>("themes");
  const waiting = useMemo(() => waitingList(companies), [companies]);
  const second = useMemo(() => secondLookList(companies), [companies]);

  useEffect(() => {
    let live = true;
    void getThesis(version).then((r) => {
      if (!live) return;
      if (r.ok) setData(r.data);
      else toast(r.error);
    });
    return () => {
      live = false;
    };
  }, [version, toast]);

  if (!data) return <p className="muted pview-pad">Loading…</p>;
  if (!data.version) {
    return (
      <div className="empty">
        <h3>No thesis yet</h3>
        <p>Load the thesis with scripts/thesis-import.mts to see it here.</p>
      </div>
    );
  }

  if (theme) return <ThemePage code={theme} rows={data.rows} current={data.current} onBack={() => setTheme(null)} />;

  return (
    <div className="pview">
      <div className="pview-head th-head">
        <div>
          <h2 className="th-title">Thesis, version {data.version.label}</h2>
          <div className="ev-meta">
            {data.version.note ? `${data.version.note} · ` : ""}
            {fmtDate(data.version.createdAt.slice(0, 10))}
            {!data.current && " · An older version, read only"}
          </div>
        </div>
        <span className="tb-spacer" />
        {data.versions.length > 1 && (
          <label className="sortwrap">
            Version
            <select className="sel" aria-label="Thesis version" value={data.version.version} onChange={(e) => setVersion(Number(e.target.value))}>
              {data.versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.label} ({fmtDate(v.createdAt.slice(0, 10))})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="seg-switch" role="tablist" aria-label="Thesis sections">
        {SUBS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={sub === k} onClick={() => setSub(k)}>
            {l}
            {k === "waiting" && <span className="th-count"> {waiting.length}</span>}
            {k === "second" && <span className="th-count"> {second.length}</span>}
          </button>
        ))}
      </div>
      <div className="ev-body">
        {sub === "themes" ? (
          <ThemeList rows={data.rows} companies={companies} onOpen={setTheme} />
        ) : sub === "principles" ? (
          <Principles rows={data.rows} />
        ) : sub === "aiview" ? (
          <HowItWorks />
        ) : sub === "waiting" ? (
          <Waiting list={waiting} />
        ) : sub === "second" ? (
          <SecondLookView list={second} />
        ) : (
          <FlagsAndHighlights rows={data.rows} />
        )}
      </div>
    </div>
  );
}

function ThemeList({ rows, companies, onOpen }: { rows: StoredThesisRow[]; companies: CompanyRow[]; onOpen: (code: string) => void }) {
  const today = todayISO();
  const themes = useMemo(() => sortThemes(rows.filter((r): r is StoredThesisRow & ThemeRow => r.kind === "THEME").map((r) => ({ ...r, status: r.data.status }))), [rows]);
  if (!themes.length) return <p className="muted">No themes in this version.</p>;
  return (
    <ul className="ev-list th-list">
      {themes.map((t) => {
        const n = themeCounts(companies, t.code);
        return (
          <li key={t.code} className="ev-row th-row">
            <div className="ev-date">{t.code}</div>
            <div className="ev-main">
              <div className="ev-name">
                <button type="button" className="th-link" onClick={() => onOpen(t.code)}>
                  {t.data.name}
                </button>
                <StatusBadge status={t.data.status} />
                {t.data.priority && <span className="ev-top">Priority</span>}
                {t.data.crossSector && <span className="fd-ours muted">Cross-sector tag</span>}
              </div>
              <div className="ev-meta">
                Latest evidence: {t.data.latestEvidence}
                {isStale(t.data.latestEvidence, today) && <span className="th-stale">Stale</span>}
              </div>
              <Evidence row={t} />
            </div>
            <div className="th-counts">
              <span>
                {n.holdings} {n.holdings === 1 ? "holding" : "holdings"}
                {n.invested > 0 ? ` · ${fmtCr(n.invested)}` : ""}
              </span>
              <span>{n.pipeline} in the pipeline</span>
              <span>{n.rejected} rejected</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Principles({ rows }: { rows: StoredThesisRow[] }) {
  const list = rows.filter((r): r is StoredThesisRow & Extract<ThesisRow, { kind: "PRINCIPLE" }> => r.kind === "PRINCIPLE").sort(byCode);
  if (!list.length) return <p className="muted">No principles in this version.</p>;
  return (
    <ul className="ev-list">
      {list.map((p) => (
        <li key={p.code} className="ev-row th-row">
          <div className="ev-date">{p.code}</div>
          <div className="ev-main">
            <div className="th-text">{p.data.text}</div>
            <Evidence row={p} />
          </div>
          <div />
        </li>
      ))}
    </ul>
  );
}

/** "How the AI view works" (SPEC §17.3, §17.10): the stages, the five reason kinds and the rules of §17.6 in short. */
function HowItWorks() {
  return (
    <>
      <section className="ev-group">
        <h3>The AI view</h3>
        <p className="hint">
          A suggestion of how soon a person should look at a deal, in words, with its reasons and sources. It sits beside the team&apos;s own priority and never changes it. It is not a judgement of how good the
          deal is, and it is never a number.
        </p>
        <ul className="ev-list">
          {VIEW_STAGES.filter((s) => s !== "MEDIUM").map((s) => (
            <li key={s} className="ev-row th-row">
              <div className="ev-date">
                <StageChip stage={s} />
              </div>
              <div className="ev-main">
                <div className="ev-why">{VIEW_STAGE_MEANINGS[s]}</div>
              </div>
              <div />
            </li>
          ))}
        </ul>
        <p className="hint">It shows on every deal, whether or not the team has set a priority. A Very high read on a deal with no priority sets it to P1.</p>
      </section>
      <section className="ev-group">
        <h3>Reasons</h3>
        <dl className="fit-flags">
          {REASON_KINDS.map((k) => (
            <div key={k}>
              <dt>{REASON_KIND_LABELS[k]}</dt>
              <dd>{REASON_KIND_MEANINGS[k]}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="ev-group">
        <h3>Research rules</h3>
        <ul className="rd-points">
          <li>Nothing confidential leaves: searches use the company&apos;s name and facts that are already public.</li>
          <li>Five questions are always answered: who else does this, how hard it is, where the company ranks, what the market is doing, and what the public record shows.</li>
          <li>What to find out depends on the kind of business: a consumer brand, an industrial maker, deep tech before revenue, a platform, or services and projects.</li>
          <li>A measure the deck does not give becomes a question for the founder, never a reason for a lower stage.</li>
          <li>Figures a company reports about itself are taken as given and marked as from the deck; the deck&apos;s claims about the outside world are tested against the public record.</li>
          <li>A spike needs proof from outside the company. Every reader says what was not checked.</li>
          <li>A past deal is never the reason for a stage, and judgement text carries no verdict.</li>
          <li>A read is out of date after a new deck, a new thesis version, or 90 days. Nothing is re-read automatically.</li>
          <li>No AI view hides a deal or changes the order you chose.</li>
        </ul>
      </section>
    </>
  );
}

/** The Second look list (SPEC §17.9, §17.10): where a person should check the AI's view against the team's. */
function secondLookList(companies: CompanyRow[]): { c: CompanyRow; why: SecondLook; days: number | null }[] {
  return companies
    .flatMap((c) => {
      const why = secondLook({ status: c.status, priority: c.priority, stage: c.read?.stage ?? null });
      return why ? [{ c, why, days: daysFor(c) }] : [];
    })
    .sort((a, b) => (a.c.priority ?? 9) - (b.c.priority ?? 9) || (b.days ?? -1) - (a.days ?? -1) || a.c.name.localeCompare(b.c.name));
}

function SecondLookView({ list }: { list: { c: CompanyRow; why: SecondLook; days: number | null }[] }) {
  const { openDrawer } = useStore();
  return (
    <section className="ev-group" aria-label="Second look">
      <p className="hint">Deals where a person should check the AI&apos;s view against the team&apos;s priority. The list never changes a priority.</p>
      {list.length ? (
        <div className="rd-scroll">
          <table className="th-table">
            <thead>
              <tr>
                <th>Company</th>
                <th className="num">Team priority</th>
                <th>AI view</th>
                <th>Why it is listed</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ c, why }) => (
                <tr key={c.id}>
                  <td>
                    <button type="button" className="th-link" onClick={() => openDrawer(c.id, "read")}>
                      {c.name}
                    </button>
                  </td>
                  <td className="num">{c.priority ? `P${c.priority}` : "Not set"}</td>
                  <td>
                    {c.read?.stage && <StageChip stage={c.read.stage} />}
                    {c.read?.reason && <div className="av-reason">{c.read.reason}</div>}
                  </td>
                  <td>{SECOND_LOOK_LABELS[why]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Nothing to check: no AI view is far above the team&apos;s priority, unsure, on hold at P1 or P2, or high with no priority set.</p>
      )}
    </section>
  );
}
/** Pipeline deals with a deck and no read, or an out of date one (SPEC §17.3): by priority, then days waiting. */
function waitingList(companies: CompanyRow[]): { c: CompanyRow; why: WaitingReason; days: number | null }[] {
  return companies
    .flatMap((c) => {
      const why = waitingReason(c);
      return why ? [{ c, why, days: daysFor(c) }] : [];
    })
    .sort((a, b) => (a.c.priority ?? 9) - (b.c.priority ?? 9) || (b.days ?? -1) - (a.days ?? -1) || a.c.name.localeCompare(b.c.name));
}

function Waiting({ list }: { list: { c: CompanyRow; why: WaitingReason; days: number | null }[] }) {
  const { openDrawer } = useStore();
  return (
    <section className="ev-group" aria-label="Waiting for a read">
      <div className="th-wait-head">
        <p className="hint">Pipeline deals with a deck that have no read, or whose read is out of date.</p>
        <LoadRead />
      </div>
      {list.length ? (
        <div className="rd-scroll">
          <table className="th-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Stage</th>
                <th className="num">Priority</th>
                <th className="num">Days</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ c, why, days }) => (
                <tr key={c.id}>
                  <td>
                    <button type="button" className="th-link" onClick={() => openDrawer(c.id, "read")}>
                      {c.name}
                    </button>
                  </td>
                  <td>{STAGE_LABELS[c.stage]}</td>
                  <td className="num">{c.priority ? `P${c.priority}` : "–"}</td>
                  <td className="num">{days ?? "–"}</td>
                  <td>{WAITING_LABELS[why]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Every pipeline deal with a deck has a current read.</p>
      )}
    </section>
  );
}

function FlagsAndHighlights({ rows }: { rows: StoredThesisRow[] }) {
  const flags = rows.filter((r): r is StoredThesisRow & Extract<ThesisRow, { kind: "FLAG" }> => r.kind === "FLAG").sort(byCode);
  const highlights = rows.filter((r): r is StoredThesisRow & Extract<ThesisRow, { kind: "HIGHLIGHT" }> => r.kind === "HIGHLIGHT").sort(byCode);
  return (
    <>
      <section className="ev-group">
        <h3>Flags</h3>
        <p className="hint">What a reader should look for. A read lists what it found under Things to know. None sets an AI view by itself.</p>
        <ul className="ev-list">
          {flags.map((f) => (
            <li key={f.code} className="ev-row th-row">
              <div className="ev-date">{f.code}</div>
              <div className="ev-main">
                <div className="ev-name">{f.data.name}</div>
                <div className="ev-why">{f.data.fact}</div>
                <div className="ev-meta">Why: {f.data.why}</div>
                <Evidence row={f} />
              </div>
              <div />
            </li>
          ))}
        </ul>
      </section>
      <section className="ev-group">
        <h3>Highlights</h3>
        <ul className="ev-list">
          {highlights.map((h) => (
            <li key={h.code} className="ev-row th-row">
              <div className="ev-date">{h.code}</div>
              <div className="ev-main">
                <div className="ev-name">{h.data.name}</div>
                <div className="ev-why">Shown when: {h.data.firesWhen}</div>
                <div className="ev-meta">Shown as: {h.data.shownAs}</div>
                <Evidence row={h} />
              </div>
              <div />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, undefined, { numeric: true });
