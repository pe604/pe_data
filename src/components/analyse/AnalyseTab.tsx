"use client";

// Company file → Analyse (2026-12-11): the thesis line, then the story as question tiles (one chart each, the answer
// being the chart's computed headline), "What can't the numbers answer yet?", Build your own and the "Also" links.
// One panel opens below the tiles at a time; all start closed. Ported from the handoff prototype (reference/app.js).

import { useEffect, useMemo, useRef, useState } from "react";
import { getAnalyse, type AnalyseData } from "@/actions/analyse";
import { useNames } from "../numbers/names";
import {
  alluvialView,
  also,
  cohortView,
  engineView,
  changeSince,
  eatView,
  family,
  FAMILY_TOKEN,
  fPct,
  growthView,
  HAS_PERIOD,
  headline,
  howToRead,
  KIND_LABEL,
  leakView,
  movedView,
  ownSeries,
  planView,
  question,
  registry,
  sliceCo,
  slopeView,
  STANDARD,
  story,
  tileAnswer,
  twinView,
  unitView,
  categoryView,
  chmapView,
  bridgeView,
  fCr,
  fU,
  UNIT_LABEL,
  type AnalyseCo,
  type ChartKey,
  type CohortAxis,
  type Family,
  type Fact,
  type MovedBasis,
  type OwnMode,
  type StandardCard,
} from "@/lib/domain/analyse";
import { CONCEPT_NAMES, insights, type Concept } from "@/lib/domain/moneyFlow";
import { useStore } from "../store";
import { Chart, cohortCalWidth, cohortHeight, cohortOpt, cohortSplitOpt, cohortTrendOpt, engineOpt, eatOption, growthOption, movedOption, ownOption, sparkOption, storyHeight, storyOption, unitOption } from "./charts";

const ICON: Record<Family, string> = {
  sell: "M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8",
  grow: "M3 17l6-6 4 4 7-7M14 8h6v6",
  mix: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  chan: "M4 9l2-5h12l2 5M4 9h16v11H4zM9 20v-6h6v6",
  cost: "M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6",
  profit: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  cust: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7.5M22 21v-1a6 6 0 0 0-4-5.6",
  plant: "M3 21V10l6 4v-4l6 4V6h6v15H3zM7 17h2M12 17h2M17 17h2",
  cash: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM3 7l12-4 2 4M16 13h2",
  ask: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01",
  own: "M4 20V10M10 20V4M16 20v-8M2 20h20",
};
const Icon = ({ f }: { f: Family }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICON[f]} />
  </svg>
);
const same = (a: string, b: string) => a.toLowerCase().replace(/[?.]/g, "").trim() === b.toLowerCase().replace(/[?.]/g, "").trim();
const docName = (src: string) => src.replace(/^Niveshaay /, "");

/** Which card is open: a story step ("s:plan"), the asks ("s:ask"), a standard question or Build your own */
type Card = `s:${string}` | StandardCard | "own";

/** `page`: the full Numbers page's Analyse view, where a company without a story gets the standard charts it supports. */
export function AnalyseTab({ companyId, page = false }: { companyId: string; page?: boolean }) {
  const { toast } = useStore();
  const [data, setData] = useState<AnalyseData | null>(null);
  useEffect(() => {
    let live = true;
    void getAnalyse(companyId, page).then((r) => {
      if (!live) return;
      if (r.ok) setData(r.data);
      else {
        toast(r.error);
        setData({ co: null, unreadable: false });
      }
    });
    return () => {
      live = false;
    };
  }, [companyId, page, toast]);
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.co)
    return (
      <div className="empty">
        <p>{data.unreadable ? "This company's Analyse data doesn't read. Load it again." : page ? "No story has been set up for this company yet." : "No Analyse story for this company yet. Its money flow is on Numbers."}</p>
      </div>
    );
  return <ShortNames co={data.co} />;
}

/**
 * Short labels (SPEC §15.20): the cost blocks, their levels and their parts as shown on Numbers (a stored line's name
 * takes its short label; a clash within one block keeps the full names). Revenue parts and KPIs keep their names: the
 * story looks them up by name.
 */
function ShortNames({ co }: { co: AnalyseCo }) {
  const names = useNames();
  const shown = useMemo((): AnalyseCo => {
    if (names.mode !== "short") return co;
    const levels = names.many(co.steps.flatMap((s, i) => [{ key: `c${i}`, label: s.cost }, { key: `s${i}`, label: s.sub }]));
    return {
      ...co,
      steps: co.steps.map((s, i) => {
        const parts = names.many(s.parts.map((p, j) => ({ key: j, label: p[0] })));
        return { ...s, cost: levels.get(`c${i}`)?.shown ?? s.cost, sub: levels.get(`s${i}`)?.shown ?? s.sub, parts: s.parts.map((p, j) => [parts.get(j)?.shown ?? p[0], p[1]] as [string, number[]]) };
      }),
      check: { ...co.check, label: names.one(co.check.label).shown },
    };
  }, [co, names]);
  return <Analyse co={shown} />;
}

function Analyse({ co }: { co: AnalyseCo }) {
  const st = useMemo(() => story(co), [co]);
  const more = useMemo(() => also(co, st), [co, st]);
  const answers = useMemo(() => Object.fromEntries(st.steps.map((s) => [s.k, tileAnswer(co, s.k)])), [co, st]);
  const [card, setCard] = useState<Card | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = (c: Card | null) => {
    setCard((was) => (was === c ? null : c));
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  };
  const N = co.notes;
  const chipsOf = (k: string) => {
    const f = (N?.facts[k] ?? []).length;
    const fl = (N?.flags ?? []).filter((x) => x.on === k).length;
    return (
      <>
        {f > 0 && <span className="chip">{f} {f === 1 ? "line" : "lines"} from the documents</span>}
        {fl > 0 && <span className="chip qt-flag">{fl} {fl === 1 ? "flag" : "flags"}</span>}
      </>
    );
  };
  const all: string[] = [...st.steps.map((s) => s.k as string), ...(st.asks.length ? ["ask"] : [])];
  return (
    <div className="an">
      {N && (
        <p className="an-thesis">
          {N.thesis.t} <Src f={N.thesis} doc={docName(N.src)} />
        </p>
      )}
      <h3 className="an-h">The story for {co.name}</h3>
      <div className="an-grid">
        {st.steps.map((s, i) => (
          <Tile key={s.k} f={family(co, s.k)} n={i + 1} role={s.role} q={question(co, s.k)} a={answers[s.k] ?? ""} pressed={card === `s:${s.k}`} onClick={() => open(`s:${s.k}`)}>
            {chipsOf(s.k)}
          </Tile>
        ))}
        {st.asks.length > 0 && (
          <Tile f="ask" n={st.steps.length + 1} role="What to ask" q={question(co, "ask")} a={st.asks[0] ?? ""} pressed={card === "s:ask"} onClick={() => open("s:ask")}>
            <span className="chip">
              {st.asks.length} {st.asks.length === 1 ? "question" : "questions"} for the company
            </span>
          </Tile>
        )}
        <Tile f="own" n={0} role="" q="Build your own" a="Pick up to four metrics and see them side by side" pressed={card === "own"} onClick={() => open("own")} />
      </div>
      {(more.standard.length > 0 || more.charts.length > 0) && (
        <p className="an-also">
          Also:{" "}
          {more.standard.map((id) => (
            <button key={id} type="button" className="lk" aria-pressed={card === id} onClick={() => open(id)}>
              {STANDARD.find((x) => x.id === id)?.q}
            </button>
          ))}
          {more.charts.map((k) => (
            <button key={k} type="button" className="lk" aria-pressed={card === `s:${k}`} onClick={() => open(`s:${k}`)}>
              {question(co, k)}
            </button>
          ))}
        </p>
      )}
      {co.basisNotes.length > 0 && <p className="an-note">{co.basisNotes.join(". ")}.</p>}
      <div ref={panelRef}>
        {card && (
          <section className="an-panel" aria-label="Open question">
            {card === "s:ask" ? (
              <AskPanel co={co} n={all.length} asks={st.asks} />
            ) : card.startsWith("s:") ? (
              <StoryPanel key={card} co={co} k={card.slice(2) as ChartKey} all={all} onNext={(k) => open(`s:${k}`)} />
            ) : card === "own" ? (
              <OwnPanel co={co} />
            ) : (
              <StandardPanel key={card} co={co} id={card as StandardCard} />
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Tile({ f, n, role, q, a, pressed, onClick, children }: { f: Family; n: number; role: string; q: string; a: string; pressed: boolean; onClick: () => void; children?: React.ReactNode }) {
  return (
    <button type="button" className="qt" style={{ ["--fc" as string]: `var(${FAMILY_TOKEN[f]})` }} aria-pressed={pressed} onClick={onClick}>
      <span className="qt-top">
        <span className="qt-ic">
          <Icon f={f} />
        </span>
        {n > 0 && <span className="qt-n">{n}</span>}
      </span>
      {role && !same(role, q) && <span className="qt-role">{role}</span>}
      <b className="qt-q">{q}</b>
      {a && <span className="qt-a">{a}</span>}
      {children && <span className="qt-chips">{children}</span>}
    </button>
  );
}

function Src({ f, doc }: { f: Fact; doc?: string }) {
  const k = KIND_LABEL[f.k ?? "stated"] ?? "Stated";
  const p = f.p == null || f.p === "" ? "" : typeof f.p === "number" ? ` · ${doc ? doc + ", " : ""}p.${f.p}` : ` · ${f.p}`;
  return <span className="an-src">{k + p}</span>;
}

/** "From the documents": the facts under a chart, each with its source, then the flags */
function FromDocs({ co, k }: { co: AnalyseCo; k: string }) {
  const N = co.notes;
  if (!N) return null;
  const f = N.facts[k] ?? [];
  const fl = N.flags.filter((x) => x.on === k);
  if (!f.length && !fl.length) return null;
  return (
    <div className="an-docs">
      <h4>From the {docName(N.src)}</h4>
      {f.map((x, i) => (
        <p key={i}>
          {x.t} <Src f={x} />
        </p>
      ))}
      {fl.map((x, i) => (
        <p key={"f" + i} className="an-flag">
          <b>{x.two ? "Two sources disagree." : x.data ? "Data check." : "Words and numbers disagree."}</b> {x.t}
          {x.p != null && x.p !== "" && <span className="an-src">{typeof x.p === "string" ? x.p : `p.${x.p}`}</span>}
        </p>
      ))}
    </div>
  );
}

/** "What it means": the money flow's reads between two quarters, of the kinds the view asks for */
function Means({ co, a, b, kinds }: { co: AnalyseCo; a: number; b: number; kinds: Concept[] }) {
  const fa = co.flows[a];
  const fb = co.flows[b];
  if (!fa || !fb || a === b) return null;
  const list = insights(fa, fb, { a: co.quarters[a] ?? "", b: co.quarters[b] ?? "" }, co.name).filter((x) => kinds.includes(x.c));
  if (!list.length) return null;
  return (
    <div className="mf-means">
      <h5>
        What it means, {co.quarters[a]} to {co.quarters[b]}
      </h5>
      {list.map((m, i) => (
        <p key={`${m.c}-${i}`}>
          <span className="chip">{CONCEPT_NAMES[m.c]}</span> {m.t}
        </p>
      ))}
    </div>
  );
}

/** The quarters a panel shows: all, the last four, or a From/To pair */
function PeriodBar({ co, per, setPer }: { co: AnalyseCo; per: [number, number]; setPer: (p: [number, number]) => void }) {
  const q = co.quarters;
  const n = q.length;
  const [a, b] = per;
  return (
    <div className="an-period" role="group" aria-label="Period">
      <span>Period</span>
      <button type="button" className="pp" aria-pressed={a === 0 && b === n - 1} onClick={() => setPer([0, n - 1])}>
        All {n} quarters
      </button>
      {n > 4 && (
        <button type="button" className="pp" aria-pressed={a === n - 4 && b === n - 1} onClick={() => setPer([n - 4, n - 1])}>
          Last 4
        </button>
      )}
      <label>
        From{" "}
        <select className="inp" value={a} onChange={(e) => setPer([+e.target.value, Math.max(b, +e.target.value + 1)])}>
          {q.slice(0, n - 1).map((x, i) => (
            <option key={x} value={i}>
              {x}
            </option>
          ))}
        </select>
      </label>
      <label>
        to{" "}
        <select className="inp" value={b} onChange={(e) => setPer([Math.min(a, +e.target.value - 1), +e.target.value])}>
          {q.map((x, i) =>
            i > 0 ? (
              <option key={x} value={i}>
                {x}
              </option>
            ) : null,
          )}
        </select>
      </label>
    </div>
  );
}

function StoryPanel({ co: full, k, all, onNext }: { co: AnalyseCo; k: ChartKey; all: string[]; onNext: (k: string) => void }) {
  const n = full.quarters.length;
  const [per, setPer] = useState<[number, number]>([0, n - 1]);
  const co = HAS_PERIOD.has(k) && (per[0] > 0 || per[1] < n - 1) ? sliceCo(full, per[0], per[1]) : full;
  const i = all.indexOf(k);
  const nx = all[i + 1];
  const v = howToRead(k);
  const head = headline(co, k);
  return (
    <>
      <h3 className="an-q">{question(full, k)}</h3>
      {i >= 0 && (
        <p className="an-crumb">
          {i + 1} of {all.length} in the story for {full.name}
        </p>
      )}
      {HAS_PERIOD.has(k) && n > 2 && <PeriodBar co={full} per={per} setPer={setPer} />}
      <p className="an-use">
        <b>{v.name}.</b> {v.use}
      </p>
      <h4 className="an-head">{head}</h4>
      <StoryChart co={co} k={k} head={head} />
      <StoryExtra co={co} k={k} />
      <FromDocs co={full} k={k} />
      {nx && (
        <button type="button" className="btn an-next" onClick={() => onNext(nx)}>
          Next: {question(full, nx)}
        </button>
      )}
    </>
  );
}

/** The chart under a story headline; the engine and cohort views draw more than one */
function StoryChart({ co, k, head }: { co: AnalyseCo; k: ChartKey; head: string }) {
  if (k === "engine") return <EnginePanels co={co} />;
  if (k === "cohort") return <Cohort co={co} head={head} />;
  return <Chart label={head} build={(t, nar) => storyOption(co, k, t, nar)} deps={[co, k]} height={storyHeight(co, k)} />;
}

/** One panel per revenue engine: its base now, how fast it grew, the base by quarter, what it earned */
function EnginePanels({ co }: { co: AnalyseCo }) {
  const V = engineView(co);
  if (!V) return null;
  const { q, rows, grPct } = V;
  const n = q.length;
  return (
    <div className="an-eng">
      {rows.map((x) => (
        <section key={x.name} className="an-eg">
          <h5>{x.name}</h5>
          <p className="an-how">{x.how}</p>
          <div className="an-egv">
            <b>{fU(x.base.v[n - 1], x.base.unit)}</b> <span className={x.g >= 0 ? "an-up" : "an-dn"}>{grPct(x.g)}</span>
          </div>
          <p className="an-egl">
            {x.base.name}, {q[n - 1]} against {q[0]}
            {x.base.src && <span className="an-src"> {x.base.src}</span>}
          </p>
          <div className="an-egc">
            <Chart label={`${x.base.name} by quarter`} build={(t) => engineOpt(q, x.base.v, x.base.unit, t)} deps={[x.base.v, q]} height={84} />
          </div>
          <p className="an-egr">
            {x.rev && x.share != null ? (
              <>
                Earned <b>{fCr(x.rev[n - 1])}</b> in {q[n - 1]} · {x.share.toFixed(0)}% of revenue · {grPct(x.rg ?? 0)}
              </>
            ) : (
              "No separate revenue line"
            )}
          </p>
          {(x.extra.length > 0 || x.bps != null) && (
            <p className="an-egx">
              {x.extra.map((e) => (
                <span key={e.name}>
                  {e.name}: <b>{e.value}</b> ({e.g})
                </span>
              ))}
              {x.bps != null && (
                <span>
                  Fee earned on assets: <b>{x.bps.toFixed(0)} bps</b> a year <span className="an-src">Worked out</span>
                </span>
              )}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

/** Repeat buying: the heatmap (customers or revenue, months since first buy or calendar month), newer against older
 *  cohorts, the two first-purchase groups, and what the data says */
function Cohort({ co, head }: { co: AnalyseCo; head: string }) {
  const [mode, setMode] = useState<"c" | "r">("c");
  const [axis, setAxis] = useState<CohortAxis>("since");
  const V = cohortView(co, mode);
  if (!V) return null;
  const isCal = axis === "cal" && V.calOk;
  const hasSplit = V.split.length > 0;
  const T = V.newer;
  return (
    <>
      <div className="an-ctl an-cohort-ctl">
        {V.calOk && (
          <div className="an-seg" role="group" aria-label="Across">
            <button
              type="button"
              aria-pressed={axis === "since"}
              onClick={() => setAxis("since")}
            >
              Months since first buy
            </button>
            <button
              type="button"
              aria-pressed={axis === "cal"}
              onClick={() => setAxis("cal")}
            >
              Calendar month
            </button>
          </div>
        )}
        <div className="an-seg" role="group" aria-label="Show">
          <button
            type="button"
            aria-pressed={mode === "c"}
            onClick={() => setMode("c")}
          >
            Customers
          </button>
          <button
            type="button"
            aria-pressed={mode === "r"}
            onClick={() => setMode("r")}
          >
            Revenue
          </button>
        </div>
      </div>
      <div className={isCal ? "an-hscroll" : undefined}>
        <div style={isCal ? { minWidth: cohortCalWidth(co) } : undefined}>
          <Chart
            key={axis}
            label={head}
            build={(t, nar) => cohortOpt(co, mode, axis, t, nar)}
            deps={[co, mode, axis]}
            height={cohortHeight(co, false)}
          />
        </div>
      </div>
      <p className="an-use">
        {V.use[0]} <span className="an-lt">Darker</span>
        <span className="an-dk">Brighter</span> means more came back. {V.use[1]}
      </p>
      {V.trend && T.ok && (
        <details className="an-fold">
          <summary>
            <span className="an-fold-q">Are newer cohorts better?</span>{" "}
            <span className="an-fold-a">{T.line}</span>
          </summary>
          <Chart
            label="Are newer cohorts better?"
            build={(t, nar) => cohortTrendOpt(co, t, nar)}
            deps={[co]}
            height={260}
          />
          <p className="an-use">
            Each point is one cohort. A cohort gets a month-3 point only once it
            is three months old, and so on, so the newest cohorts have no
            month-6 point yet. The dotted line is month 3 of the cohort from
            the same month a year earlier. {V.trendNote}
          </p>
        </details>
      )}
      {hasSplit && (
        <details className="an-fold">
          <summary>
            <span className="an-fold-q">
              {V.names[0]}-first against {V.names[1].toLowerCase()}-first buyers
            </span>{" "}
            {V.splitSay && <span className="an-fold-a">{V.splitSay}</span>}
          </summary>
          <Chart
            label={`${V.names[0]}-first against ${V.names[1].toLowerCase()}-first buyers`}
            build={(t, nar) => cohortSplitOpt(co, t, nar)}
            deps={[co]}
            height={240}
          />
          <p className="an-use">
            Share of each group who have bought again so far. Both lines in a
            cohort have had the same time to come back, so the gap is fair
            within a month; recent cohorts are lower on both lines because they
            are younger.
          </p>
        </details>
      )}
      {V.says.length > 0 && (
        <div className="an-docs an-tells">
          <h4>What this tells us</h4>
          {V.says.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </div>
      )}
    </>
  );
}

/** What a view says under its chart: how its numbers were read, its source, tables */
function StoryExtra({ co, k }: { co: AnalyseCo; k: ChartKey }) {
  const n = co.quarters.length;
  if (k === "path0" || k === "path1") {
    const sea = co.period !== "year" && (co.model === "d2c_brand" || co.model === "villa_operator") && n >= 5;
    const o = k === "path0" ? { xn: "Revenue", yn: "EBITDA margin" } : { xn: co.paths?.[0]?.x ?? "", yn: co.paths?.[0]?.y ?? "" };
    return (
      <p className="an-use">
        Quarters run left to right. Top: {o.xn}. Bottom: {o.yn}.{sea ? " Bars are each quarter; the gold line is the trailing four quarters, which smooths out the season and carries the headline." : ""}
      </p>
    );
  }
  if (k === "slope") {
    const { i0 } = slopeView(co);
    return (
      <>
        <p className="an-use">
          Each bar is the change in that cost&apos;s share of revenue, {co.quarters[i0]} to {co.quarters[n - 1]}, in percentage points.{i0 ? " Sales are seasonal, so the comparison is with the same quarter a year earlier." : ""}
        </p>
        <Means co={co} a={i0} b={n - 1} kinds={["variable", "acquisition", "fixed"]} />
      </>
    );
  }
  if (k === "leak") return <p className="an-use">{leakView(co).use}</p>;
  if (k === "alluvial") {
    const V = alluvialView(co);
    return V?.flag ? (
      <div className="an-flagbox">
        <b>Data check.</b> {V.flag}
      </div>
    ) : null;
  }
  if (k === "twin" || k === "twin2" || k === "twin3") return <p className="an-use">{twinView(co, k)?.use}</p>;
  if (k === "chmap") return <p className="an-use">{chmapView(co)?.use}</p>;
  if (k === "category") {
    const V = categoryView(co);
    const M = co.cats?.margins;
    return (
      <>
        {V.use.map((u) => (
          <p key={u} className="an-use">
            {u}
          </p>
        ))}
        {M && (
          <>
            <h4 className="an-sub">Gross margin by category</h4>
            <div className="fscroll">
              <table className="an-table">
                <thead>
                  <tr>
                    <th />
                    {M.quarters.map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {M.rows.map((r) => (
                    <tr key={r[0]}>
                      <td>{r[0]}</td>
                      {r[1].map((v, i) => (
                        <td key={i}>{fPct(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="an-use">From the result notes, before returns, which aren&apos;t split by category.</p>
          </>
        )}
      </>
    );
  }
  if (k === "plan") {
    const V = planView(co);
    const E = V?.P.ebitda;
    return (
      <>
        <p className="an-use">{V?.use}</p>
        {E && (
          <div className="fscroll">
            <table className="an-table">
              <thead>
                <tr>
                  <th>EBITDA</th>
                  {E.years.map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Actual</td>
                  {E.actual.map((v, i) => (
                    <td key={i}>{v == null ? "–" : fCr(v)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Note&apos;s plan</td>
                  {E.plan.map((v, i) => (
                    <td key={i}>{v == null ? "–" : fCr(v)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Actual margin</td>
                  {E.actual.map((v, i) => (
                    <td key={i}>{v == null || !E.rev[i] ? "–" : fPct((v / (E.rev[i] ?? 1)) * 100)}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }
  if (k === "bridge") {
    const B = bridgeView(co);
    if (!B) return null;
    return (
      <>
        <p className="an-use">
          &quot;More units&quot; is the extra units sold at last year&apos;s price per unit. &quot;Price per unit&quot; is the change in price on this year&apos;s units, which includes the shift towards cheaper items within a category.
          {B.src ? ` Source: ${B.src}.` : ""}
        </p>
        <div className="fscroll">
          <table className="an-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>{B.a}</th>
                <th>{B.b}</th>
                <th>Units</th>
                <th>Revenue per unit</th>
                <th>From more units</th>
                <th>From price</th>
              </tr>
            </thead>
            <tbody>
              {[...B.rows]
                .sort((x, y) => y.rb - x.rb)
                .map((r) => (
                  <tr key={r.nm}>
                    <td>{r.nm}</td>
                    <td>{r.ra > 0.005 ? fCr(r.ra) : "–"}</td>
                    <td>{fCr(r.rb)}</td>
                    <td>{r.qa ? `${(r.qb / r.qa - 1) * 100 >= 0 ? "+" : "−"}${Math.abs((r.qb / r.qa - 1) * 100).toFixed(0)}%` : "new"}</td>
                    <td>{r.qa ? `₹${Math.round(r.pa).toLocaleString("en-IN")} → ₹${Math.round(r.pb).toLocaleString("en-IN")}` : `₹${Math.round(r.pb).toLocaleString("en-IN")}`}</td>
                    <td className={r.vol >= 0 ? "up" : "dn"}>
                      {r.vol >= 0 ? "+" : "−"}
                      {fCr(Math.abs(r.vol))}
                    </td>
                    <td className={r.price >= 0 ? "up" : "dn"}>
                      {r.price >= 0 ? "+" : "−"}
                      {fCr(Math.abs(r.price))}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }
  return null;
}

function AskPanel({ co, n, asks }: { co: AnalyseCo; n: number; asks: string[] }) {
  return (
    <>
      <h3 className="an-q">What can&apos;t the numbers answer yet?</h3>
      <p className="an-crumb">
        {n} of {n} in the story for {co.name}
      </p>
      <div className="an-asks">
        {asks.map((x) => (
          <p key={x}>{x}</p>
        ))}
      </div>
    </>
  );
}

function StandardPanel({ co, id }: { co: AnalyseCo; id: StandardCard }) {
  const [basis, setBasis] = useState<MovedBasis | null>(null);
  const n = co.quarters.length;
  const q = STANDARD.find((x) => x.id === id)?.q ?? "";
  if (id === "eat") {
    const V = eatView(co);
    return (
      <>
        <h3 className="an-q">{q}</h3>
        <h4 className="an-head">{V.head}</h4>
        <p className="an-use">Cost as % of revenue. The cost that moved most is in colour, the rest in grey.</p>
        <Chart label={V.head} build={(t, nar) => eatOption(co, t, nar)} deps={[co]} height={360} />
        {V.inside.length > 1 && (
          <div className="an-inside">
            <h4 className="an-sub">Inside {V.insideOf}</h4>
            {V.inside.map((p) => (
              <div key={p.name} className="an-mr">
                <span>{p.name}</span>
                <span>
                  {fPct(p.a)} → <b>{fPct(p.b)}</b>
                </span>
                <span className={p.b - p.a > 0.3 ? "dn" : p.b - p.a < -0.3 ? "up" : ""}>
                  {p.b - p.a >= 0 ? "+" : "−"}
                  {Math.abs(p.b - p.a).toFixed(1)} pts
                </span>
              </div>
            ))}
          </div>
        )}
        <Means co={co} a={0} b={n - 1} kinds={["variable", "acquisition", "fixed", "margin_pct"]} />
      </>
    );
  }
  if (id === "moved") {
    const V = movedView(co, basis);
    return (
      <>
        <h3 className="an-q">{q}</h3>
        <h4 className="an-head">{V.head}</h4>
        <div className="an-seg" role="group" aria-label="Compare">
          {V.opts.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={V.basis === k} onClick={() => setBasis(k)}>
              {l}
            </button>
          ))}
        </div>
        <p className="an-use">Green helped EBITDA, coral hurt it.</p>
        <Chart label={V.head} build={(t, nar) => movedOption(co, V.basis, t, nar)} deps={[co, V.basis]} height={Math.max(300, V.steps.length * 40 + 40)} />
        <Means co={co} a={V.a} b={V.b} kinds={["acquisition", "variable", "fixed", "revenue_share", "margin_pct"]} />
      </>
    );
  }
  if (id === "unit") {
    const V = unitView(co);
    return (
      <>
        <h3 className="an-q">{q}</h3>
        <h4 className="an-head">{V.head}</h4>
        <p className="an-use">Each margin level as % of revenue. The gap between two lines is the cost in between.</p>
        <Chart label={V.head} build={(t, nar) => unitOption(co, t, nar)} deps={[co]} height={360} />
        <Means co={co} a={0} b={n - 1} kinds={["fixed", "variable", "revenue_share", "margin_pct", "ebitda"]} />
      </>
    );
  }
  const V = growthView(co);
  return (
    <>
      <h3 className="an-q">{q}</h3>
      <h4 className="an-head">{V.head}</h4>
      <p className="an-use">Revenue, then the volume and price numbers behind it.</p>
      <Chart label={V.head} build={(t, nar) => growthOption(co, t, nar)} deps={[co]} height={320} />
      {V.drivers.length > 0 && (
        <>
          <h4 className="an-sub">Behind the revenue</h4>
          <div className="an-sm-grid">
            {V.drivers.map((k) => (
              <div key={k[0]} className="an-smc">
                <div className="an-smh">
                  <span>{k[0]}</span>
                  <b>{fU(k[3][n - 1], k[2])}</b>
                  <em>{changeSince(co, k[3], k[2])}</em>
                </div>
                <Chart label={k[0]} build={(t) => sparkOption(co, k[3], k[2], t)} deps={[co, k[0]]} height={110} />
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function OwnPanel({ co }: { co: AnalyseCo }) {
  const reg = useMemo(() => registry(co), [co]);
  const groups = useMemo(() => [...new Set(reg.map((r) => r.group))], [reg]);
  const [pick, setPick] = useState<string[]>([]);
  const [mode, setMode] = useState<OwnMode>("values");
  const sel = pick.map((id) => reg.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r);
  const S = ownSeries(co, sel, mode);
  const toggle = (id: string, on: boolean) => setPick((p) => (on ? [...p, id].slice(0, 4) : p.filter((x) => x !== id)));
  return (
    <>
      <h3 className="an-q">Build your own</h3>
      <p className="an-crumb">Pick up to four. {reg.length} metrics, grouped; the other lines from the files stay in Compare on Numbers.</p>
      <div className="an-own">
        <div className="an-picker">
          {groups.map((g, gi) => (
            <details key={g} open={gi < 2 || reg.some((r) => r.group === g && pick.includes(r.id))}>
              <summary>
                {g}
                <span>{reg.filter((r) => r.group === g).length}</span>
              </summary>
              {reg
                .filter((r) => r.group === g)
                .map((r) => (
                  <label key={r.id} className={r.sub ? "ind" : ""}>
                    <input type="checkbox" checked={pick.includes(r.id)} disabled={!pick.includes(r.id) && pick.length >= 4} onChange={(e) => toggle(r.id, e.target.checked)} />
                    <span>{r.label}</span>
                    <em>{UNIT_LABEL[r.unit] ?? ""}</em>
                  </label>
                ))}
            </details>
          ))}
        </div>
        <div className="an-canvas">
          <div className="an-ctl">
            <div className="an-seg" role="group" aria-label="Show as">
              {S.modes.map(([k, l]) => (
                <button key={k} type="button" aria-pressed={S.mode === k} onClick={() => setMode(k)}>
                  {l}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost" onClick={() => setPick([])} disabled={!pick.length}>
              Clear
            </button>
          </div>
          {!sel.length ? (
            <p className="an-use">Start with a group on the left. Try Revenue lines with Costs, then switch to % of revenue.</p>
          ) : (
            <>
              {S.hint && <p className="an-use">{S.hint}</p>}
              {S.units.map((u) => {
                const list = S.series.filter((s) => s.unit === u);
                return <Chart key={u + list.map((s) => s.label).join()} label={list.map((s) => s.label).join(", ")} build={(t, nar) => ownOption(co, list, (i) => Math.max(0, S.series.findIndex((x) => x === list[i])), t, nar)} deps={[co, list, S.mode]} height={S.units.length > 1 ? 220 : 340} />;
              })}
            </>
          )}
        </div>
      </div>
    </>
  );
}
