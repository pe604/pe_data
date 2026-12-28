"use client";

import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  applyFundingProposal,
  clearFundingHold,
  dismissFundingDuplicate,
  mergeFundingDuplicate,
  dismissFundingProposal,
  getFunding,
  lockFundingItem,
  mergeFundingSubSectors,
  renameFundingSubSector,
  settleFundingSuggestion,
  updateFundingDeal,
  type FundingView as Data,
} from "@/actions/funding";
import { fmtDate, todayISO } from "@/lib/domain/dates";
import { FILED_ROUND } from "@/lib/domain/formD";
import { change, DEAL_KINDS, INR_PER_USD, linkPieces, money, periodStats, sectorInfo, shortDate, weekOf, type FundingDealItem, type PeriodStats, type SectorStat } from "@/lib/domain/funding";
import { nearDuplicates } from "@/lib/domain/fundingChecks";
import { BRIEF_FIELDS, BRIEF_LABELS, briefHasFacts, type FundingBrief } from "@/lib/domain/fundingBrief";
import { briefCoverage, dealFor, fundUses, investorLines, secondariesOut, themeFigures, tractionRows, type LetterTheme, type RoundPick } from "@/lib/domain/fundingLetter";
import { echoLine, largestThemes, radarTiles, SIGNAL_LABEL, themeMomentum, type ThemeRow } from "@/lib/domain/fundingRadar";
import { BUSINESS_MODELS, INDIA_PULL_LABEL, isOtherSub, LEGACY_SECTORS, SORT_LABELS, sortRounds, subKey, type IndiaPull, type Region, type SortMode } from "@/lib/domain/fundingTaxonomy";
import { customKey, customProblem, dayLabel, DEFAULT_RANGE, QUICK_RANGES } from "@/lib/domain/fundingRange";
import { useToast } from "../ui/toast";
import { LetterV3View } from "./LetterV3View";
import { loadFail, loadWithRetry, type LoadFail, failedSave } from "@/lib/domain/retry";
import { LoadFailed } from "../ui/LoadFailed";

/** A share of the money: "<1%" rather than "0%" for a small one. */
const pct = (share: number) => (share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`);

/** "Looks right" on a held round (SPEC §15.16.3), given to every round table without threading a prop through. */
const HoldContext = createContext<(id: string) => void>(() => undefined);
/** Near-duplicate pairs (Prompt 19.1): the other row of a row's pair, and the two answers. */
type Twins = { of: (id: string) => FundingDealItem | null; merge: (keep: string, drop: string) => void; dismiss: (a: string, b: string) => void };
const TwinContext = createContext<Twins>({ of: () => null, merge: () => undefined, dismiss: () => undefined });

const KIND_LABEL = { EQUITY: "Equity round", DEBT: "Debt", ACQUISITION: "Acquisition" } as const;
type Patch = Parameters<typeof updateFundingDeal>[1];
type Looks = Data["sectors"];

/** Text with [[Company]] links to the deal's first source. */
function Linked({ text, urlFor }: { text: string; urlFor: (n: string) => string | null }) {
  return (
    <>
      {linkPieces(text, urlFor).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">
            {p.t}
          </a>
        ) : (
          <Fragment key={i}>{p.t}</Fragment>
        ),
      )}
    </>
  );
}

function Delta({ pct, label }: { pct: number | null; label: string }) {
  if (pct == null) return <span className="fd-kd">{label}</span>;
  return (
    <span className={`fd-kd ${pct >= 0 ? "up" : "down"}`}>
      {pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}% {label}
    </span>
  );
}

// ─── Region toggle (SPEC §15.16.1): a waving flag of the other region. Flag colours are a fixed-brand exception. ───

function UsFlag() {
  return (
    <svg viewBox="0 0 38 20" aria-hidden="true">
      {Array.from({ length: 13 }, (_, i) => (
        <rect key={i} x="0" y={(i * 20) / 13} width="38" height={20 / 13 + 0.05} fill={i % 2 ? "#FFFFFF" : "#B22234"} />
      ))}
      <rect x="0" y="0" width="15.2" height={(20 / 13) * 7} fill="#3C3B6E" />
      {Array.from({ length: 12 }, (_, i) => (
        <circle key={i} cx={1.9 + (i % 4) * 3.8} cy={1.8 + Math.floor(i / 4) * 3.4} r="0.6" fill="#FFFFFF" />
      ))}
    </svg>
  );
}
function IndiaFlag() {
  return (
    <svg viewBox="0 0 30 20" aria-hidden="true">
      <rect x="0" y="0" width="30" height="6.67" fill="#FF9933" />
      <rect x="0" y="6.67" width="30" height="6.67" fill="#FFFFFF" />
      <rect x="0" y="13.33" width="30" height="6.67" fill="#138808" />
      <circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" strokeWidth="0.6" />
      <circle cx="15" cy="10" r="0.5" fill="#000080" />
    </svg>
  );
}
function RegionToggle({ region, onToggle }: { region: Region; onToggle: () => void }) {
  // The wave pauses while the tab is hidden.
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  const us = region === "US";
  return (
    <button type="button" className={`fd-flag${hidden ? " fd-paused" : ""}`} aria-label={us ? "Show India rounds" : "Show US rounds"} title={us ? "Show India rounds" : "Show US rounds"} onClick={onToggle}>
      {us ? <IndiaFlag /> : <UsFlag />}
    </button>
  );
}

function PullBadge({ p }: { p: string | null }) {
  if (!p || !(p in INDIA_PULL_LABEL)) return null;
  return <span className={`fd-pull fd-pull-${p.toLowerCase()}`}>{INDIA_PULL_LABEL[p as IndiaPull]}</span>;
}

function Kpis({ s, data, filed }: { s: PeriodStats; data: Data; filed: FundingDealItem[] }) {
  const prev = data.prev;
  // "on Sep": short enough for a phone's two-column cards.
  const vs = prev ? (data.period.kind === "MONTH" ? `on ${prev.label.slice(0, 3)}` : data.period.kind === "RANGE" ? `on ${prev.label}` : "on prior week") : "";
  const top = s.sectors.find((x) => x.amount > 0);
  const filedVisible = filed.filter((d) => !d.hidden && d.kind === "EQUITY");
  return (
    <section className="fd-kpis" aria-label="Key figures">
      <div className="fd-card fd-kpi fd-kpi-hero">
        <div className="fd-kl">Equity raised</div>
        <div className="fd-kv">{money(s.total)}</div>
        <Delta pct={prev ? change(s.total, prev.total) : null} label={prev ? vs : `${s.disclosed} rounds disclosed`} />
      </div>
      <div className="fd-card fd-kpi">
        <div className="fd-kl">Equity rounds</div>
        <div className="fd-kv">{s.count}</div>
        <Delta pct={prev ? change(s.count, prev.count) : null} label={prev ? vs : `${s.count - s.disclosed} undisclosed`} />
      </div>
      <div className="fd-card fd-kpi">
        <div className="fd-kl">Median round</div>
        <div className="fd-kv">{money(s.median)}</div>
        <span className="fd-kd">{s.under5} rounds under $5M</span>
      </div>
      <div className="fd-card fd-kpi">
        <div className="fd-kl">Largest round</div>
        <div className="fd-kv">{money(s.largest?.amountUsdM)}</div>
        <span className="fd-kd" title={s.largest?.company}>
          {s.largest ? `${s.largest.company}${s.largest.lead ? `, ${s.largest.lead}` : ""}` : "None disclosed"}
        </span>
      </div>
      <div className="fd-card fd-kpi">
        <div className="fd-kl">Growth and late stage</div>
        <div className="fd-kv">{money(s.growth.amount)}</div>
        <span className="fd-kd up">
          {s.growth.count} rounds · {pct(s.growth.share)}
        </span>
      </div>
      {data.region === "US" ? (
        <div className="fd-card fd-kpi">
          <div className="fd-kl">Filed, not announced</div>
          <div className="fd-kv">{filedVisible.length}</div>
          <span className="fd-kd">{filedVisible.length ? `${money(filedVisible.reduce((t, d) => t + (d.amountUsdM ?? 0), 0))} sold, SEC Form D` : "No Form D filings yet"}</span>
        </div>
      ) : data.bench ? (
        <div className="fd-card fd-kpi">
          <div className="fd-kl">
            <a href={data.bench.url} target="_blank" rel="noopener noreferrer">
              {data.bench.outlet}
            </a>{" "}
            total
          </div>
          <div className="fd-kv">{money(data.bench.totalUsdM)}</div>
          <Delta pct={data.bench.changePct} label="on last month" />
        </div>
      ) : (
        <div className="fd-card fd-kpi">
          <div className="fd-kl">Top sector</div>
          <div className="fd-kv fd-kv-sm">{top?.name ?? "–"}</div>
          <span className="fd-kd">{top ? `${money(top.amount)} · ${pct(top.share)}` : "No disclosed rounds"}</span>
        </div>
      )}
    </section>
  );
}

const writerName = (model: string | null) => (model ? model.replace(/^[^/]+\//, "").replace(/^claude-/, "Claude ").replace(/-(\d)/g, " $1").replace(/\b(opus|sonnet|haiku)\b/, (m) => m[0].toUpperCase() + m.slice(1)) : "AI");

/** Rounds to know (SPEC §15.16): a card each, the key facts as large figures. */
function Picks({ picks, deals, urlFor }: { picks: RoundPick[]; deals: FundingDealItem[]; urlFor: (n: string) => string | null }) {
  if (!picks.length) return null;
  return (
    <section className="fd-picks" aria-label="Rounds to know">
      <h3 className="fd-picks-h">{picks.length === 1 ? "Round to know" : "Rounds to know"}</h3>
      <div className="fd-picks-row">
        {picks.map((p) => {
          const x = dealFor(deals, p.company);
          const href = urlFor(p.company);
          return (
            <article key={p.company} className="fd-card fd-pick">
              <div className="fd-pick-co">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {p.company}
                  </a>
                ) : (
                  p.company
                )}
              </div>
              {x && <div className="fd-pick-meta">{[money(x.amountUsdM), x.round, x.lead].filter(Boolean).join(" · ")}</div>}
              {p.facts.length > 0 && (
                <dl className="fd-pick-facts">
                  {p.facts.map((f, i) => (
                    <div key={i}>
                      <dt>{f.label}</dt>
                      <dd>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <p className="fd-pick-why">
                <Linked text={p.why} urlFor={urlFor} />
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** What investors are betting on: the monthly column's themes, rounds and totals counted by code. */
function Themes({ themes, deals, urlFor }: { themes: LetterTheme[]; deals: FundingDealItem[]; urlFor: (n: string) => string | null }) {
  if (!themes.length) return null;
  return (
    <div className="fd-themes">
      <h3>What investors are betting on</h3>
      {themes.map((t) => {
        const f = themeFigures(t, deals);
        return (
          <div key={t.name} className="fd-theme">
            <div>
              <strong>{t.name}</strong>
              <span>
                {f.count} {f.count === 1 ? "round" : "rounds"}
                {f.total ? ` · ${money(f.total)}` : ""}
              </span>
            </div>
            <p>
              <Linked text={t.text} urlFor={urlFor} />
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** What the articles add: traction behind the money, where it goes, what investors said, secondaries left out. */
function FromArticles({ deals, picks, month }: { deals: FundingDealItem[]; picks: RoundPick[]; month: boolean }) {
  const cov = briefCoverage(deals);
  if (!cov.read) return null;
  const rows = tractionRows(deals, month ? 12 : 6);
  const uses = fundUses(deals);
  const said = investorLines(deals, picks, month ? 3 : 2);
  const sec = secondariesOut(deals);
  const maxUse = Math.max(1, ...uses.map((u) => u.count));
  return (
    <section className="fd-card fd-arts" aria-label="From the articles">
      <div className="fd-eyebrow">
        <span className="fd-dot" />
        From the articles
      </div>
      <p className="fd-arts-sub">
        Articles read for {cov.read} of {cov.of} rounds. Figures as the articles wrote them; nothing here is worked out.
      </p>
      {rows.length > 0 && (
        <div className="fd-arts-block">
          <h3>Traction behind the money</h3>
          <div className="fd-trac-wrap">
            <table className="fd-trac">
              <thead>
                <tr>
                  <th scope="col">Round</th>
                  <th scope="col">Traction</th>
                  <th scope="col">Valuation</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.company}</strong>
                      <span>
                        {money(r.amountUsdM)} · {r.round}
                      </span>
                    </td>
                    <td>{r.brief?.traction ?? "–"}</td>
                    <td>{r.brief?.valuation ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="fd-arts-two">
        {uses.length > 0 && (
          <div className="fd-arts-block">
            <h3>Where the money goes</h3>
            <p className="fd-arts-note">Rounds by stated use of funds; a round can count twice.</p>
            {uses.slice(0, 7).map((u) => (
              <div key={u.name} className="fd-use" title={u.companies.join(", ")}>
                <span>{u.name}</span>
                <span className="fd-use-track">
                  <span style={{ width: `${(u.count / maxUse) * 100}%` }} />
                </span>
                <span className="fd-use-n">{u.count}</span>
              </div>
            ))}
          </div>
        )}
        {said.length > 0 && (
          <div className="fd-arts-block">
            <h3>What investors said</h3>
            <p className="fd-arts-note">As the articles reported it.</p>
            {said.map((q) => (
              <blockquote key={q.company} className="fd-said">
                <p>{q.text}</p>
                <footer>
                  {q.company}
                  {q.url && q.outlet && (
                    <>
                      , via{" "}
                      <a href={q.url} target="_blank" rel="noopener noreferrer">
                        {q.outlet}
                      </a>
                    </>
                  )}
                </footer>
              </blockquote>
            ))}
          </div>
        )}
      </div>
      {sec.count > 0 && (
        <p className="fd-arts-sec">
          <strong>Shares that changed hands:</strong> {sec.count} secondary {sec.count === 1 ? "sale" : "sales"}
          {sec.total ? ` worth ${money(sec.total)}` : ""} left out of the totals, as no new money went to the company.
        </p>
      )}
    </section>
  );
}

function Column({ data, count, urlFor }: { data: Data; count: number; urlFor: (n: string) => string | null }) {
  // A range has no column: it is written for each month and week (SPEC §15.16.2).
  if (data.period.kind === "RANGE")
    return (
      <section className="fd-card fd-column-empty">
        <p>The column is written for each month and week. Pick a month or week above to read it.</p>
      </section>
    );
  // A note written from v3 (SPEC §15.16.3): the same page as the PDF.
  if (data.v3)
    return (
      <section className="fd-card fd-v3" aria-label={data.v3.kind === "WEEK" ? "Weekly funding note" : "Monthly funding letter"}>
        {data.weekOf && <p className="fd-mm">The month&apos;s letter is written after it ends. This is the latest weekly note, for {data.weekOf}.</p>}
        <LetterV3View d={data.v3} tab />
      </section>
    );
  const { column: c, week: w } = data;
  const by = (
    <div className="fd-by">
      Written by {writerName(data.writer)} from the {count} rounds on this page{data.writtenAt ? `, ${fmtDate(data.writtenAt.slice(0, 10))}` : ""}.
      {data.unchecked.length > 0 && <span className="fd-warn"> Check these figures before quoting: {data.unchecked.join(", ")}.</span>}
    </div>
  );
  if (c)
    return (
      <>
        <Picks picks={c.picks ?? []} deals={data.deals} urlFor={urlFor} />
        <section className="fd-card fd-column" aria-label="Month in review">
          <article className="fd-art">
            <div className="fd-eyebrow">
              <span className="fd-dot" />
              {data.period.label.replace(/ \d{4}$/, "")} in review
            </div>
            <h2>
              <Linked text={c.headline} urlFor={urlFor} />
            </h2>
            <p className="fd-stand">
              <Linked text={c.standfirst} urlFor={urlFor} />
            </p>
            {by}
            {c.body.map((p, i) => (
              <p key={i} className="fd-b">
                <Linked text={p} urlFor={urlFor} />
              </p>
            ))}
            <Themes themes={c.themes ?? []} deals={data.deals} urlFor={urlFor} />
          </article>
          <aside className="fd-side">
            <h3>{data.readOnly ? "What it means for growth investors" : "What it means for us"}</h3>
            {c.takeaways.map((t, i) => (
              <div key={i} className="fd-tk">
                <span>{i + 1}</span>
                <div>
                  <Linked text={t} urlFor={urlFor} />
                </div>
              </div>
            ))}
            {c.watch.length > 0 && (
              <div className="fd-watch">
                <h3>What to watch</h3>
                {c.watch.map((t, i) => (
                  <div key={i} className="fd-wt">
                    <Linked text={t} urlFor={urlFor} />
                  </div>
                ))}
              </div>
            )}
          </aside>
        </section>
        <FromArticles deals={data.deals} picks={c.picks ?? []} month />
      </>
    );
  if (w)
    return (
      <>
        <Picks picks={w.picks ?? []} deals={data.deals} urlFor={urlFor} />
        <section className="fd-card fd-column" aria-label="Week in review">
          <article className="fd-art">
            <div className="fd-eyebrow">
              <span className="fd-dot" />
              {data.weekOf ? `Latest weekly note, ${data.weekOf}` : "The week in review"}
            </div>
            <h2>
              <Linked text={w.headline} urlFor={urlFor} />
            </h2>
            {by}
            {w.body.map((p, i) => (
              <p key={i} className="fd-b">
                <Linked text={p} urlFor={urlFor} />
              </p>
            ))}
          </article>
          <aside className="fd-side">
            <h3>Worth noting</h3>
            {w.highlights.map((t, i) => (
              <div key={i} className="fd-tk">
                <span>{i + 1}</span>
                <div>
                  <Linked text={t} urlFor={urlFor} />
                </div>
              </div>
            ))}
            {data.period.kind === "MONTH" && <p className="fd-side-note">The full column for {data.period.label.replace(/ \d{4}$/, "")} is written once the month is over.</p>}
          </aside>
        </section>
        {data.period.kind === "WEEK" && <FromArticles deals={data.deals} picks={w.picks ?? []} month={false} />}
      </>
    );
  return (
    <section className="fd-card fd-column-empty">
      <div className="fd-eyebrow">
        <span className="fd-dot" />
        {data.period.kind === "MONTH" ? "The month in review" : "The week in review"}
      </div>
      <p>
        {data.period.kind === "MONTH"
          ? `The column for ${data.period.label} is written in the first days of the next month, once the month's reports are out. The figures below update twice a day.`
          : "Weekly notes are written on Monday mornings for the week before."}
      </p>
    </section>
  );
}

// ─── Theme radar (SPEC §15.16.1) ───

function Radar({ rows, data, looks, onPick }: { rows: ThemeRow[]; data: Data; looks: Looks; onPick: (sector: string, sub: string) => void }) {
  const tiles = data.historyEnough ? radarTiles(rows) : largestThemes(rows);
  const unit = data.period.kind === "MONTH" ? "months" : data.period.kind === "RANGE" ? "periods of the same length" : "weeks";
  const change = (c: number | null) => (c == null ? "new this period" : `${c >= 0 ? "+" : "−"}${Math.abs(Math.round(c))}% on the ${unit} before`);
  return (
    <section className="fd-radar" aria-label="Theme radar">
      <div className="fd-sec">
        <h2>Theme radar</h2>
        <span className="fd-mm">{data.historyEnough ? `Sub-sectors heating up, new or cooling against the 3 ${unit} before.` : `Building history: momentum starts after 3 ${unit}. The largest sub-sectors for now.`}</span>
      </div>
      {tiles.length ? (
        <div className="fd-rt-grid">
          {tiles.map((r) => (
            <button key={`${r.sector}|${r.subSector}`} type="button" className={`fd-card fd-rt fd-c-${sectorInfo(r.sector, looks).slug}`} onClick={() => onPick(r.sector, r.subSector)}>
              <div className="fd-rt-top">
                <span className={`fd-sig fd-sig-${r.signal.toLowerCase()}`}>{data.historyEnough || r.signal === "NEW" ? SIGNAL_LABEL[r.signal] : "Largest"}</span>
                <span className="fd-chipc">{r.sector}</span>
              </div>
              <div className="fd-rt-name">{r.subSector}</div>
              <div className="fd-rt-fig">
                <b>{r.rounds}</b> {r.rounds === 1 ? "round" : "rounds"} · <b>{money(r.money)}</b>
              </div>
              {data.historyEnough && <div className="fd-rt-ch">{change(r.roundsChange)}</div>}
              {r.newLeads.length > 0 && <div className="fd-rt-leads">New leads: {r.newLeads.join(", ")}</div>}
              <div className="fd-rt-echo">{echoLine(data.echo[subKey(r.subSector)] ?? 0, data.region)}</div>
              {data.region === "US" && r.indiaPull && (
                <div className="fd-rt-pull">
                  <PullBadge p={r.indiaPull} />
                  {r.indiaNote && <span className="fd-rt-note">{r.indiaNote}</span>}
                </div>
              )}
            </button>
          ))}
        </div>
      ) : (
        <p className="fd-mm">No tagged rounds in this period yet.</p>
      )}
    </section>
  );
}

// ─── Changed this month (SPEC §15.16.1) ───

function Changes({ data, act }: { data: Data; act: (f: () => Promise<{ ok: true; data: Data } | { ok: false; error: string }>) => void }) {
  const [sector, setSector] = useState<string>("");
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [mergeFrom, setMergeFrom] = useState<string>("");
  const [mergeInto, setMergeInto] = useState<string>("");
  if (data.readOnly) return null;
  const p = data.period.key;
  const r = data.region;
  const open = data.changes.filter((c) => c.status === "OPEN");
  const KIND = { SPLIT: "Split", ADD: "Added", MERGE: "Merged", RETIRE: "Retired", SECTOR_PROPOSAL: "Sector proposal" } as Record<string, string>;
  const sec = data.sectors.find((s) => s.name === sector);
  const subs = sec?.subs.filter((s) => !isOtherSub(s.name)) ?? [];
  return (
    <details className="fd-card fd-changes" open={open.length > 0}>
      <summary>
        Changed this month
        <span className="fd-mm"> {data.changes.length ? `${data.changes.length} ${data.changes.length === 1 ? "change" : "changes"}${open.length ? `, ${open.length} waiting for an admin` : ""}` : "nothing yet"}</span>
      </summary>
      {data.changes.map((c) => (
        <div key={c.id} className="fd-chg">
          <span className="fd-chg-k">{KIND[c.kind] ?? c.kind}</span>
          <span className="fd-chg-t">
            {c.kind === "SECTOR_PROPOSAL" ? c.from[1] : c.from.join(", ")}
            {c.to.length > 0 && ` → ${c.to.join(", ")}`}
            <span className="fd-w">
              {c.reason}
              {c.roundsMoved ? ` ${c.roundsMoved} rounds moved.` : ""}
              {c.status === "DISMISSED" ? " Dismissed." : ""}
            </span>
          </span>
          {c.status === "OPEN" && data.isAdmin && (
            <span className="fd-chg-a">
              <button className="btn sm" type="button" onClick={() => act(() => applyFundingProposal(c.id, p, r))}>
                Apply
              </button>
              <button className="btn-ghost sm" type="button" onClick={() => act(() => dismissFundingProposal(c.id, p, r))}>
                Dismiss
              </button>
            </span>
          )}
        </div>
      ))}
      {data.isAdmin && (
        <div className="fd-manage">
          <label className="field">
            <span>Manage sub-sectors in</span>
            <select className="sel" value={sector} onChange={(e) => setSector(e.target.value)}>
              <option value="">Pick a sector…</option>
              {data.sectors.map((s) => (
                <option key={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          {sec && (
            <>
              <button className="btn-ghost sm" type="button" onClick={() => act(() => lockFundingItem("sector", sec.id, !sec.locked, p, r))}>
                {sec.locked ? "Unlock sector" : "Lock sector"}
              </button>
              <ul className="fd-manage-list">
                {subs.map((s) => (
                  <li key={s.id}>
                    {rename?.id === s.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(() => renameFundingSubSector(s.id, rename.name, p, r));
                          setRename(null);
                        }}
                      >
                        <input className="inp" aria-label={`New name for ${s.name}`} value={rename.name} onChange={(e) => setRename({ id: s.id, name: e.target.value })} />
                        <button className="btn sm" type="submit">
                          Save
                        </button>
                        <button className="btn-ghost sm" type="button" onClick={() => setRename(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <span>
                          {s.name}
                          {s.status === "NEW" && <span className="fd-pill">New</span>}
                          {s.locked && <span className="fd-ours muted">Locked</span>}
                        </span>
                        <button className="btn-ghost sm" type="button" onClick={() => setRename({ id: s.id, name: s.name })}>
                          Rename
                        </button>
                        <button className="btn-ghost sm" type="button" onClick={() => act(() => lockFundingItem("sub", s.id, !s.locked, p, r))}>
                          {s.locked ? "Unlock" : "Lock"}
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <form
                className="fd-merge"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (mergeFrom && mergeInto) act(() => mergeFundingSubSectors(mergeFrom, mergeInto, p, r));
                }}
              >
                <select className="sel" aria-label="Merge this sub-sector" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)}>
                  <option value="">Merge…</option>
                  {subs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select className="sel" aria-label="Into this sub-sector" value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
                  <option value="">into…</option>
                  {subs
                    .filter((s) => s.id !== mergeFrom)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
                <button className="btn-ghost sm" type="submit" disabled={!mergeFrom || !mergeInto}>
                  Merge
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </details>
  );
}

function SectorBars({ s }: { s: PeriodStats }) {
  const rows = s.sectors.filter((x) => x.amount > 0);
  const max = Math.max(1, ...rows.map((x) => x.amount));
  return (
    <section className="fd-card fd-ch fd-wide" aria-label="Money by sector">
      <h3>Money by sector</h3>
      <div className="fd-m">Disclosed equity, US$</div>
      {rows.map((x) => (
        <div key={x.name} className={`fd-hb fd-c-${x.slug}`}>
          <span className="fd-n">{x.name}</span>
          <div className="fd-track">
            <i style={{ width: `${(x.amount / max) * 100}%` }} />
          </div>
          <span className="fd-v">{money(x.amount)}</span>
        </div>
      ))}
      {!rows.length && <p className="fd-m">No disclosed amounts yet.</p>}
    </section>
  );
}

function StageDonut({ s }: { s: PeriodStats }) {
  const R = 44;
  const circ = 2 * Math.PI * R;
  const lens = s.stages.map((st) => (s.count ? (st.count / s.count) * circ : 0));
  const segs = s.stages.map((st, i) => {
    const before = lens.slice(0, i).reduce((a, b) => a + b, 0);
    return { ...st, dash: `${Math.max(0, lens[i] - (st.count && st.count < s.count ? 1.5 : 0)).toFixed(1)} ${circ.toFixed(1)}`, off: (-before).toFixed(1) };
  });
  return (
    <section className="fd-card fd-ch" aria-label="Rounds by stage">
      <h3>Rounds by stage</h3>
      <div className="fd-m">Number of equity rounds</div>
      <div className="fd-donut">
        <svg viewBox="0 0 120 120" role="img" aria-label={s.stages.map((x) => `${x.label} ${x.count}`).join(", ")}>
          <circle cx="60" cy="60" r={R} fill="none" className="fd-ring" strokeWidth="18" />
          {segs.map((x) =>
            x.count ? <circle key={x.key} cx="60" cy="60" r={R} fill="none" strokeWidth="18" transform="rotate(-90 60 60)" className={`fd-st-${x.key}`} strokeDasharray={x.dash} strokeDashoffset={x.off} /> : null,
          )}
          <text x="60" y="60" textAnchor="middle" className="fd-donut-n">
            {s.count}
          </text>
          <text x="60" y="76" textAnchor="middle" className="fd-donut-l">
            rounds
          </text>
        </svg>
        <div className="fd-lg">
          {s.stages.map((x) => (
            <div key={x.key}>
              <span className={`fd-sw fd-st-${x.key}`} />
              <span>{x.label}</span>
              <b>{x.count}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Sizes({ s }: { s: PeriodStats }) {
  const max = Math.max(1, ...s.sizes.map((b) => b.count));
  return (
    <section className="fd-card fd-ch" aria-label="Round sizes">
      <h3>Round sizes</h3>
      <div className="fd-m">How many rounds of each size</div>
      <div className="fd-vb">
        {s.sizes.map((b) => (
          <div key={b.label} className="fd-col">
            <span className="fd-top">{b.count}</span>
            <div className="fd-bar" style={{ height: `${Math.max(3, (b.count / max) * 110)}px` }} />
            <span className="fd-lab">{b.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function InvestorsByMoney({ s }: { s: PeriodStats }) {
  const rows = s.investors.slice(0, 7);
  const max = Math.max(1, ...rows.map((x) => x.amount));
  return (
    <section className="fd-card fd-ch" aria-label="Investors by money deployed">
      <h3>Biggest investors by money</h3>
      <div className="fd-m">Total of the rounds each one led, US$</div>
      {rows.map((x, i) => (
        <div key={x.name} className="fd-ib">
          <div className="fd-ib-top">
            <span className="fd-ib-name">
              <span className="fd-ib-rank">{i + 1}</span>
              {x.name}
            </span>
            <span className="fd-v">{money(x.amount)}</span>
          </div>
          <div className="fd-track thin">
            <i style={{ width: `${(x.amount / max) * 100}%` }} />
          </div>
          <span className="fd-ib-n">{x.count === 1 ? "1 round" : `${x.count} rounds`}</span>
        </div>
      ))}
      {!rows.length && <p className="fd-m">No leads named yet.</p>}
    </section>
  );
}

function ActiveLeads({ deals }: { deals: FundingDealItem[] }) {
  const rows = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of deals) if (d.kind === "EQUITY" && !d.hidden && d.lead) m.set(d.lead, (m.get(d.lead) ?? 0) + 1);
    return [...m].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 7);
  }, [deals]);
  return (
    <section className="fd-card fd-ch" aria-label="Most active lead investors">
      <h3>Most active lead investors</h3>
      <div className="fd-m">Rounds led or named first</div>
      {rows.map(([n, c]) => (
        <div key={n} className="fd-inv">
          <span>{n}</span>
          <span className="fd-pill">{c} rounds</span>
        </div>
      ))}
      {!rows.length && <p className="fd-m">No investor led more than one round.</p>}
    </section>
  );
}

function DealEdit({ d, sectors, onSave, onCancel }: { d: FundingDealItem; sectors: Looks; onSave: (p: Patch) => void; onCancel: () => void }) {
  const [f, setF] = useState({ company: d.company, sector: d.sector, subSector: d.subSector ?? "", businessModel: d.businessModel ?? "", kind: d.kind, amount: d.amountUsdM == null ? "" : String(d.amountUsdM), round: d.round, lead: d.lead ?? "" });
  const amount = f.amount.trim() === "" ? null : Number(f.amount);
  const valid = f.company.trim() && f.round.trim() && (amount === null || (Number.isFinite(amount) && amount > 0));
  const subs = sectors.find((s) => s.name === f.sector)?.subs ?? [];
  return (
    <form
      className="fd-edit"
      aria-label={`Edit ${d.company}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const bm = (BUSINESS_MODELS as readonly string[]).includes(f.businessModel) ? (f.businessModel as (typeof BUSINESS_MODELS)[number]) : null;
        onSave({ company: f.company, sector: f.sector, subSector: f.subSector || null, businessModel: bm, kind: f.kind, amountUsdM: amount, round: f.round, lead: f.lead.trim() || null });
      }}
    >
      <label className="field">
        <span>Company</span>
        <input className="inp" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} />
      </label>
      <label className="field">
        <span>Sector</span>
        <select className="sel" value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value, subSector: "" })}>
          {sectors.map((s) => (
            <option key={s.id}>{s.name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Sub-sector</span>
        <select className="sel" value={f.subSector} onChange={(e) => setF({ ...f, subSector: e.target.value })}>
          <option value="">None fits</option>
          {subs.map((s) => (
            <option key={s.id}>{s.name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Business model</span>
        <select className="sel" value={f.businessModel} onChange={(e) => setF({ ...f, businessModel: e.target.value })}>
          <option value="">Not set</option>
          {BUSINESS_MODELS.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Type</span>
        <select className="sel" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
          {DEAL_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Amount, US$ million</span>
        <input className="inp" inputMode="decimal" value={f.amount} placeholder="Undisclosed" onChange={(e) => setF({ ...f, amount: e.target.value })} />
      </label>
      <label className="field">
        <span>Round</span>
        <input className="inp" value={f.round} onChange={(e) => setF({ ...f, round: e.target.value })} />
      </label>
      <label className="field">
        <span>Lead investor</span>
        <input className="inp" value={f.lead} onChange={(e) => setF({ ...f, lead: e.target.value })} />
      </label>
      <div className="fd-edit-foot">
        <span className="hint">Only equity rounds count in the figures. Rupees convert at ₹{INR_PER_USD} to the dollar.</span>
        <button className="btn-ghost sm" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn sm primary" type="submit" disabled={!valid}>
          Save
        </button>
      </div>
    </form>
  );
}

/** What a round's news articles say (SPEC §15.16): every figure in it is written in the articles. */
function Brief({ b }: { b: FundingBrief }) {
  const money = b.money === "secondary" ? "Secondary sale: existing shareholders sold shares, the company raised no new money. Left out of the figures." : b.money === "mixed" ? "Part new money, part shares sold by existing shareholders." : null;
  return (
    <div className="fd-brief">
      {money && <p className="fd-brief-money">{money}</p>}
      <dl>
        {BRIEF_FIELDS.filter((f) => b[f]).map((f) => (
          <div key={f}>
            <dt>{BRIEF_LABELS[f]}</dt>
            <dd>{b[f]}</dd>
          </div>
        ))}
      </dl>
      {b.sources.length > 0 && (
        <p className="fd-brief-src">
          From{" "}
          {b.sources.map((x, i) => (
            <Fragment key={x.url}>
              {i > 0 && ", "}
              <a href={x.url} target="_blank" rel="noopener noreferrer">
                {x.outlet}
              </a>
            </Fragment>
          ))}
          . Read by AI; figures checked against the articles.
        </p>
      )}
    </div>
  );
}

function DealTable({
  rows,
  data,
  onPatch,
  onSettle,
  showSector,
}: {
  rows: FundingDealItem[];
  data: Data;
  onPatch: (id: string, p: Patch) => Promise<boolean>;
  onSettle: (id: string, accept: boolean) => void;
  showSector: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const clearHold = useContext(HoldContext);
  const twins = useContext(TwinContext);
  const readOnly = data.readOnly;
  const us = data.region === "US";
  const cols = 6 + Number(showSector) + Number(!readOnly);
  return (
    <div className="fd-box">
      <table className="fd-table">
        <thead>
          <tr>
            <th scope="col">Company</th>
            {showSector && <th scope="col">Sector</th>}
            <th scope="col">Round</th>
            <th scope="col" className="fd-r">
              Amount
            </th>
            <th scope="col">Lead investor</th>
            <th scope="col">Reported</th>
            <th scope="col">Sources</th>
            {!readOnly && (
              <th scope="col">
                <span className="sr">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <Fragment key={d.id}>
              <tr className={d.hidden ? "fd-off" : undefined}>
                <td>
                  {briefHasFacts(d.brief ?? null) ? (
                    <button type="button" className="fd-co fd-brief-btn" aria-expanded={reading === d.id} title="What the articles say" onClick={() => setReading(reading === d.id ? null : d.id)}>
                      {d.company}
                      <span className="fd-brief-tag">Brief</span>
                    </button>
                  ) : (
                    <span className="fd-co">{d.company}</span>
                  )}
                  {d.ours && <span className="fd-ours">{d.ours}</span>}
                  {d.held ? (
                    <span className="fd-held" title="Held out of every figure until someone checks it">
                      Held: {d.held}
                    </span>
                  ) : (
                    d.hidden && <span className="fd-ours muted">{d.brief?.money === "secondary" ? "Secondary sale, left out" : "Left out"}</span>
                  )}
                  {(() => {
                    const t = twins.of(d.id);
                    if (!t) return null;
                    return (
                      <span className="fd-held" title="Two spellings in one week: confirm before they are merged">
                        Check: same as {t.company}?
                        {!readOnly && (
                          <>
                            {" "}
                            <button className="btn-ghost sm" type="button" onClick={() => twins.merge(d.id, t.id)} title={`Keep ${d.company}; ${t.company} is left out and its sources join this row`}>
                              Same company
                            </button>
                            <button className="btn-ghost sm" type="button" onClick={() => twins.dismiss(d.id, t.id)}>
                              Not the same
                            </button>
                          </>
                        )}
                      </span>
                    );
                  })()}
                  {us && d.hq && <span className="fd-hq">{d.hq}</span>}
                  {(d.what || d.businessModel) && (
                    <span className="fd-w">
                      {d.businessModel && <span className="fd-bm">{d.businessModel}</span>}
                      {d.what}
                    </span>
                  )}
                  {us && d.indiaPull && (
                    <span className="fd-w">
                      <PullBadge p={d.indiaPull} /> {d.indiaNote}
                    </span>
                  )}
                  {!readOnly && d.suggestion && (
                    <span className="fd-sugg">
                      Suggested: {d.suggestion.sector}
                      {d.suggestion.subSector ? `, ${d.suggestion.subSector}` : ""}
                      <button className="btn-ghost sm" type="button" onClick={() => onSettle(d.id, true)}>
                        Accept
                      </button>
                      <button className="btn-ghost sm" type="button" onClick={() => onSettle(d.id, false)}>
                        Reject
                      </button>
                    </span>
                  )}
                </td>
                {showSector && (
                  <td>
                    <span className={`fd-secn fd-c-${sectorInfo(d.sector, data.sectors).slug}`}>{d.sector}</span>
                    {d.subSector && <span className="fd-w">{d.subSector}</span>}
                  </td>
                )}
                <td>
                  <span className={`fd-rd fd-st-${d.stage}-soft`}>{d.round}</span>
                </td>
                <td className="fd-r fd-co">{money(d.amountUsdM)}</td>
                <td>{d.lead ?? "–"}</td>
                <td className="fd-nowrap">{shortDate(d.date)}</td>
                <td>
                  {d.sources.filter((x, i, all) => all.findIndex((y) => y.outlet === x.outlet) === i).slice(0, 3).map((x, i) => (
                    <a key={i} className="fd-s" href={x.url} target="_blank" rel="noopener noreferrer">
                      {x.outlet}
                    </a>
                  ))}
                </td>
                {!readOnly && (
                  <td className="fd-acts">
                    {d.held ? (
                      <>
                        <button className="btn-ghost sm" type="button" onClick={() => clearHold(d.id)} title="The row is right: count it">
                          Looks right
                        </button>
                        <button className="btn-ghost sm" type="button" onClick={() => setEditing(editing === d.id ? null : d.id)}>
                          Fix
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="btn-ghost sm" type="button" onClick={() => setEditing(editing === d.id ? null : d.id)}>
                          Edit
                        </button>
                        <button className="btn-ghost sm" type="button" onClick={() => void onPatch(d.id, { hidden: !d.hidden })} title={d.hidden ? "Count it again" : "Not a real round: leave it out of the figures"}>
                          {d.hidden ? "Count it" : "Leave out"}
                        </button>
                      </>
                    )}
                  </td>
                )}
              </tr>
              {reading === d.id && d.brief && (
                <tr className="fd-brief-row">
                  <td colSpan={cols}>
                    <Brief b={d.brief} />
                  </td>
                </tr>
              )}
              {editing === d.id && (
                <tr className="fd-edit-row">
                  <td colSpan={cols}>
                    <DealEdit
                      d={d}
                      sectors={data.sectors}
                      onCancel={() => setEditing(null)}
                      onSave={async (p) => {
                        if (await onPatch(d.id, p)) setEditing(null);
                      }}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Tiles({ s, looks, open, onPick }: { s: PeriodStats; looks: Looks; open: string | null; onPick: (name: string) => void }) {
  return (
    <div className="fd-tiles">
      {s.sectors.map((x, i) => {
        const subs = x.subs.filter((y) => y.count > 0);
        return (
          <button key={x.name} type="button" className={`fd-tile fd-c-${x.slug}${open === x.name ? " on" : ""}`} aria-pressed={open === x.name} aria-label={`${x.name}: ${x.amount ? money(x.amount) : "undisclosed"}, ${x.count} ${x.count === 1 ? "round" : "rounds"}`} onClick={() => onPick(x.name)}>
            <div className="fd-trow">
              <span className="fd-ic">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={sectorInfo(x.name, looks).icon} />
                </svg>
              </span>
              <span className="fd-rank">#{i + 1}</span>
            </div>
            <div className="fd-tn">{x.name}</div>
            <div className="fd-tv">{x.amount ? money(x.amount) : "Undisclosed"}</div>
            <div className="fd-td">
              {x.count} {x.count === 1 ? "round" : "rounds"} · {pct(x.share)} of money
            </div>
            <div className="fd-share">
              <i style={{ width: `${Math.max(x.amount ? 2 : 0, x.share)}%` }} />
            </div>
            {subs.length > 0 && (
              <ul className="fd-tsubs">
                {subs.slice(0, 4).map((y) => (
                  <li key={y.name}>
                    <span>{y.name}</span>
                    <b>{y.count}</b>
                  </li>
                ))}
                {subs.length > 4 && <li className="fd-mm">and {subs.length - 4} more</li>}
              </ul>
            )}
          </button>
        );
      })}
    </div>
  );
}

const SIGNAL_ORDER = { HEATING: 0, NEW: 1, COOLING: 2, STEADY: 3 } as const;

/** The ranked sub-sector table (By sub-sector). */
function SubTable({ rows, data, looks, total, onPick }: { rows: ThemeRow[]; data: Data; looks: Looks; total: number; onPick: (sector: string, sub: string) => void }) {
  const ranked = [...rows].sort((a, b) => b.money - a.money || b.rounds - a.rounds || SIGNAL_ORDER[a.signal] - SIGNAL_ORDER[b.signal]);
  const max = Math.max(1, ...ranked.map((r) => r.money));
  const us = data.region === "US";
  return (
    <div className="fd-card fd-box fd-subt">
      <table className="fd-table">
        <thead>
          <tr>
            <th scope="col">Sub-sector</th>
            <th scope="col">Sector</th>
            <th scope="col">Share of money</th>
            <th scope="col" className="fd-r">
              Money
            </th>
            <th scope="col" className="fd-r">
              Rounds
            </th>
            <th scope="col">Signal</th>
            <th scope="col">{us ? "India pull" : "US echo"}</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((r) => (
            <tr key={`${r.sector}|${r.subSector}`} className={`fd-c-${sectorInfo(r.sector, looks).slug}`}>
              <td>
                <button type="button" className="fd-link" onClick={() => onPick(r.sector, r.subSector)}>
                  {r.subSector}
                </button>
              </td>
              <td>
                <span className="fd-secn">{r.sector}</span>
              </td>
              <td>
                <div className="fd-track thin">
                  <i style={{ width: `${(r.money / max) * 100}%` }} />
                </div>
                <span className="fd-w">{total ? pct((r.money / total) * 100) : "–"}</span>
              </td>
              <td className="fd-r fd-co">{money(r.money)}</td>
              <td className="fd-r">{r.rounds}</td>
              <td>
                <span className={`fd-sig fd-sig-${r.signal.toLowerCase()}`}>{data.historyEnough || r.signal === "NEW" ? SIGNAL_LABEL[r.signal] : "Building history"}</span>
              </td>
              <td>{us ? <PullBadge p={r.indiaPull} /> : <span className="fd-w">{echoLine(data.echo[subKey(r.subSector)] ?? 0, data.region).replace(/^In the US: /, "")}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!ranked.length && <p className="fd-mm">No tagged rounds in this period yet.</p>}
    </div>
  );
}

function SectorPanel({
  x,
  sub,
  data,
  urlFor,
  onClose,
  onPatch,
  onSettle,
}: {
  x: SectorStat;
  sub: string | null;
  data: Data;
  urlFor: (n: string) => string | null;
  onClose: () => void;
  onPatch: (id: string, p: Patch) => Promise<boolean>;
  onSettle: (id: string, accept: boolean) => void;
}) {
  // (read-only in the funding-only deployment: no Edit or Leave out)
  // A month's column written before SPEC §15.16.1 names its sectors the old way.
  const take = data.column?.sectors.find((t) => t.name === x.name || LEGACY_SECTORS[t.name] === x.name);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [x.name, sub]);
  const rows = data.deals.filter((d) => d.kind === "EQUITY" && d.sector === x.name && (!sub || d.subSector === sub)).sort((a, b) => Number(a.hidden) - Number(b.hidden) || (b.amountUsdM ?? -1) - (a.amountUsdM ?? -1));
  const groups = [...new Set(rows.map((d) => d.subSector ?? "Not tagged yet"))];
  return (
    <section ref={ref} className={`fd-card fd-panel fd-c-${x.slug}`} aria-label={sub ? `${x.name}: ${sub}` : x.name}>
      <div className="fd-pband">
        <div>
          <div className="fd-eyebrow">
            {x.name}
            {sub ? ` · ${sub}` : ""}
          </div>
          {take && !sub ? (
            <>
              <h2>
                <Linked text={take.headline} urlFor={urlFor} />
              </h2>
              <p>
                <Linked text={take.text} urlFor={urlFor} />
              </p>
            </>
          ) : (
            <h2>{rows.length === 1 ? "One round" : `${rows.length} rounds`} so far</h2>
          )}
          {!sub && (
            <div className="fd-pstats">
              <span>
                <b>{x.amount ? money(x.amount) : "Undisclosed"}</b>raised
              </span>
              <span>
                <b>{x.count}</b>rounds
              </span>
              <span>
                <b>{money(x.median)}</b>median round
              </span>
              <span>
                <b>{pct(x.share)}</b>of the money
              </span>
            </div>
          )}
        </div>
        <button type="button" className="fd-close" onClick={onClose}>
          Close
        </button>
      </div>
      {groups.map((g) => (
        <div key={g} className="fd-group">
          {groups.length > 1 && <h3 className="fd-group-h">{g}</h3>}
          <DealTable rows={rows.filter((d) => (d.subSector ?? "Not tagged yet") === g)} data={data} onPatch={onPatch} onSettle={onSettle} showSector={false} />
        </div>
      ))}
    </section>
  );
}

/**
 * Funding tab (SPEC §15.16, §15.16.1, §15.16.2): India or the US for a range (Last 3 months by default), a month or a
 * week; the radar, the column, sectors and rounds. The period lives with the parent, which keeps it in the URL.
 */
export function FundingView({ region, setRegion, period, setPeriod }: { region: Region; setRegion: (r: Region) => void; period: string | null; setPeriod: (p: string | null) => void }) {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [custom, setCustom] = useState<{ from: string; to: string; problem: string | null } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [mode, setMode] = useState<"sector" | "sub">("sector");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortMode>(region === "US" ? "india" : "largest");
  // What the data on screen was loaded for; different = loading.
  const want = `${period ?? ""}|${region}`;
  const [loadedFor, setLoadedFor] = useState<string | undefined>(undefined);
  const loading = loadedFor !== want;

  // One silent retry, then the failure where the page would be (Retry, or Reload after a deploy) when nothing is
  // on screen yet; a toast when older figures are (a phone keeps its tab open across deploys).
  const [fail, setFail] = useState<LoadFail | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void loadWithRetry(() => getFunding(period, region), () => live).then((r) => {
      if (!r) return;
      if (r.ok) setData(r.data);
      else toast(r.error);
      setFail(loadFail(r));
      setLoadedFor(`${period ?? ""}|${region}`);
    });
    return () => {
      live = false;
    };
  }, [period, region, toast, attempt]);

  const looks = useMemo(() => data?.sectors ?? [], [data]);
  const stats = useMemo(() => (data ? periodStats(data.deals, looks) : null), [data, looks]);
  const themes = useMemo(() => {
    if (!data) return [];
    const end = new Date(Date.parse(data.range[1] + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
    return themeMomentum(data.deals, data.history, data.firstSeen, end);
  }, [data]);
  const urlFor = useMemo(() => {
    const deals = data?.deals ?? [];
    return (name: string) => {
      if (data?.bench && name === data.bench.outlet) return data.bench.url;
      const d = deals.find((x) => x.company === name) ?? deals.find((x) => x.company.toLowerCase() === name.toLowerCase());
      return d?.sources[0]?.url ?? null;
    };
  }, [data]);

  const apply = (r: { ok: true; data: Data } | { ok: false; error: string } | null, fallback: string): boolean => {
    if (r?.ok) {
      setData(r.data);
      return true;
    }
    toast(r && !r.ok ? r.error : fallback);
    return false;
  };
  const patch = async (id: string, p: Patch): Promise<boolean> => {
    if (!data) return false;
    const before = data;
    // Optimistic: the figures recompute at once.
    setData({
      ...before,
      deals: before.deals.map((d) =>
        d.id === id
          ? {
              ...d,
              ...(p.company !== undefined ? { company: p.company } : {}),
              ...(p.sector !== undefined ? { sector: p.sector } : {}),
              ...(p.subSector !== undefined ? { subSector: p.subSector } : {}),
              ...(p.businessModel !== undefined ? { businessModel: p.businessModel } : {}),
              ...(p.kind !== undefined ? { kind: p.kind } : {}),
              ...(p.round !== undefined ? { round: p.round } : {}),
              ...(p.hidden !== undefined ? { hidden: p.hidden } : {}),
              lead: p.lead === undefined ? d.lead : p.lead,
              amountUsdM: p.amountUsdM === undefined ? d.amountUsdM : p.amountUsdM,
            }
          : d,
      ),
    });
    const r = await updateFundingDeal(id, p, before.period.key, before.region).catch(failedSave);
    if (apply(r, "Could not save that change. Check your connection and try again.")) return true;
    setData(before);
    return false;
  };
  const act = (f: () => Promise<{ ok: true; data: Data } | { ok: false; error: string }>) => {
    void f()
      .catch(failedSave)
      .then((r) => apply(r, "Could not save that change. Check your connection and try again."));
  };
  const settle = (id: string, accept: boolean) => {
    if (data) act(() => settleFundingSuggestion(id, accept, data.period.key, data.region));
  };
  const clearHold = (id: string) => {
    if (data) act(() => clearFundingHold(id, data.period.key, data.region));
  };
  const pairs = useMemo(() => (data ? nearDuplicates(data.deals.filter((d) => !d.hidden), weekOf) : []), [data]);
  const twins: Twins = {
    of: (id) => {
      const p = pairs.find((x) => x.a.id === id || x.b.id === id);
      return p ? (p.a.id === id ? p.b : p.a) : null;
    },
    merge: (keep, drop) => {
      if (data) act(() => mergeFundingDuplicate(keep, drop, data.period.key, data.region));
    },
    dismiss: (a, b) => {
      if (data) act(() => dismissFundingDuplicate(a, b, data.period.key, data.region));
    },
  };
  const pickTheme = (sector: string, sub: string) => {
    setMode("sector");
    setOpen(sector);
    setOpenSub(sub);
  };
  const pick = (key: string) => {
    setOpen(null);
    setOpenSub(null);
    setCustom(null);
    setPeriod(key);
  };
  // Custom dates (SPEC §15.16.2): a bad pair keeps the period on screen and says why.
  const showCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!custom) return;
    const problem = customProblem(custom.from, custom.to, todayISO());
    if (problem) setCustom({ ...custom, problem });
    else pick(customKey(custom.from, custom.to));
  };
  const toggleRegion = () => {
    const next: Region = region === "US" ? "IN" : "US";
    setOpen(null);
    setOpenSub(null);
    setSort(next === "US" ? "india" : "largest");
    setRegion(next);
  };

  if (!data || !stats)
    return (
      <div className="fd">
        {fail && !loading ? (
          <LoadFailed
            text="Funding couldn't load."
            kind={fail}
            onRetry={() => {
              setFail(null);
              setLoadedFor(undefined);
              setAttempt((n) => n + 1);
            }}
          />
        ) : (
          <p className="muted">Loading…</p>
        )}
      </div>
    );

  const us = data.region === "US";
  const months = data.periods.filter((p) => p.kind === "MONTH");
  const weeks = data.periods.filter((p) => p.kind === "WEEK");
  const openStat = stats.sectors.find((x) => x.name === open) ?? null;
  const ours = data.deals.filter((d) => d.ours && d.kind === "EQUITY" && !d.hidden);
  const filed = data.deals.filter((d) => d.origin === "FORM_D");
  const needle = q.trim().toLowerCase();
  const matches = (d: FundingDealItem) => !needle || [d.company, d.lead ?? "", ...d.investors, d.subSector ?? ""].some((s) => s.toLowerCase().includes(needle));
  const announced = sortRounds(data.deals.filter((d) => d.kind === "EQUITY" && d.origin !== "FORM_D" && matches(d)), sort);
  const filedShown = sortRounds(filed.filter(matches), sort);
  const subRows = themes.filter((r) => r.rounds > 0);

  return (
    <HoldContext.Provider value={clearHold}>
    <TwinContext.Provider value={twins}>
    <div className={`fd${loading ? " fd-loading" : ""}`}>
      <div className="fd-head">
        <div>
          <h1>Funding{us ? ": United States" : ""}</h1>
          <p className="fd-sub">{us ? "US startup and growth equity rounds, read from the news twice a day and from SEC Form D filings." : "Indian startup and growth equity rounds, read from the news twice a day."}</p>
        </div>
        <div className="fd-chips" role="group" aria-label="Period">
          {!us && ((data.period.kind === "MONTH" && (data.column || (data.v3 && !data.weekOf))) || (data.period.kind === "WEEK" && (data.week || data.v3))) && (
            <a className="btn fd-pdf" href={`/api/funding/letter/${data.period.key}`} target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
              </svg>
              {data.period.kind === "MONTH" ? "Letter (PDF)" : "Note (PDF)"}
            </a>
          )}
          {QUICK_RANGES.map((r) => (
            <button key={r.key} type="button" className={`fd-chip${data.period.key === r.key ? " on" : ""}`} aria-pressed={data.period.key === r.key} onClick={() => pick(r.key)}>
              {r.label}
            </button>
          ))}
          <button
            type="button"
            className={`fd-chip${custom || (data.period.kind === "RANGE" && data.period.key.includes("..")) ? " on" : ""}`}
            aria-expanded={!!custom}
            onClick={() => setCustom(custom ? null : { from: data.range[0], to: todayISO() < data.range[1] ? todayISO() : data.range[1], problem: null })}
          >
            {data.period.kind === "RANGE" && data.period.key.includes("..") ? data.period.label : "Custom"}
          </button>
          {months.slice(0, 4).map((p) => (
            <button
              key={p.key}
              type="button"
              className={`fd-chip${data.period.key === p.key ? " on" : ""}`}
              aria-pressed={data.period.key === p.key}
              onClick={() => pick(p.key)}
            >
              {p.label}
              {p.key === months[0].key ? " so far" : ""}
            </button>
          ))}
          <select
            className={`sel fd-week-sel${data.period.kind === "WEEK" ? " on" : ""}`}
            aria-label="Week"
            value={data.period.kind === "WEEK" ? data.period.key : ""}
            onChange={(e) => pick(e.target.value || DEFAULT_RANGE)}
          >
            <option value="">By week…</option>
            {weeks.map((w) => (
              <option key={w.key} value={w.key}>
                Week of {w.label}
              </option>
            ))}
          </select>
          <input className="inp fd-search" type="search" placeholder="Company, investor or sub-sector" aria-label="Search rounds by company, investor or sub-sector" value={q} onChange={(e) => setQ(e.target.value)} />
          <RegionToggle region={region} onToggle={toggleRegion} />
        </div>
      </div>

      {custom && (
        <form className="fd-custom" onSubmit={showCustom} aria-label="Custom dates">
          <label className="field">
            <span className="lbl">From</span>
            <input className="inp" type="date" required max={todayISO()} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value, problem: null })} />
          </label>
          <label className="field">
            <span className="lbl">To</span>
            <input className="inp" type="date" required max={todayISO()} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value, problem: null })} />
          </label>
          <button className="btn primary" type="submit">
            Show
          </button>
          {custom.problem && (
            <span className="fd-warn" role="alert">
              {custom.problem}
            </span>
          )}
        </form>
      )}
      {data.dataFrom && data.range[0] < data.dataFrom && (
        <p className="fd-mm fd-data-from">Data from {dayLabel(data.dataFrom)}: earlier rounds aren&apos;t in the tracker.</p>
      )}

      {stats.count === 0 && !data.column ? (
        <div className="fd-card fd-column-empty">
          <h2 className="fd-empty-h">No rounds read yet for {data.period.kind === "MONTH" ? data.period.label : data.period.kind === "RANGE" ? "this period" : `the week of ${data.period.label}`}</h2>
          <p>{data.since ? "Rounds appear here as the news reports them. The news is read twice a day." : us ? "The first read of US news and filings is under way. Rounds for the last 3 months appear over the next few hours." : "The first read of the news is under way. Rounds for the last two months appear within the hour."}</p>
        </div>
      ) : (
        <>
          <Kpis s={stats} data={data} filed={filed} />
          <Radar rows={themes} data={data} looks={looks} onPick={pickTheme} />
          {!us && <Column data={data} count={stats.count} urlFor={urlFor} />}

          {ours.length > 0 && (
            <section className="fd-card fd-seen" aria-label="Companies we have seen">
              <h3>Companies we have seen</h3>
              <div className="fd-seen-list">
                {ours.map((d) => (
                  <span key={d.id} className="fd-seen-item">
                    <b>{d.company}</b> raised {money(d.amountUsdM)}
                    {d.lead ? ` from ${d.lead}` : ""} <span className="fd-ours">{d.ours}</span>
                  </span>
                ))}
              </div>
            </section>
          )}

          <div className="fd-sec">
            <h2>Sectors</h2>
            <div className="seg-toggle" role="group" aria-label="Show sectors">
              <button type="button" aria-pressed={mode === "sector"} onClick={() => setMode("sector")}>
                By sector
              </button>
              <button type="button" aria-pressed={mode === "sub"} onClick={() => setMode("sub")}>
                By sub-sector
              </button>
            </div>
          </div>
          {data.period.kind !== "RANGE" && <Changes data={data} act={act} />}
          {mode === "sector" ? (
            <>
              <span className="fd-mm">Ranked by money raised. Select a sector for {data.column ? "the editor's take and " : ""}every round, grouped by sub-sector.</span>
              <Tiles
                s={stats}
                looks={looks}
                open={open}
                onPick={(n) => {
                  setOpenSub(null);
                  setOpen((o) => (o === n ? null : n));
                }}
              />
            </>
          ) : (
            <SubTable rows={subRows} data={data} looks={looks} total={stats.total} onPick={pickTheme} />
          )}
          {openStat && (
            <SectorPanel
              x={openStat}
              sub={openSub}
              data={data}
              urlFor={urlFor}
              onClose={() => {
                setOpen(null);
                setOpenSub(null);
              }}
              onPatch={patch}
              onSettle={settle}
            />
          )}

          <div className="fd-charts">
            <SectorBars s={stats} />
            <StageDonut s={stats} />
            <Sizes s={stats} />
            <InvestorsByMoney s={stats} />
            <ActiveLeads deals={data.deals} />
          </div>

          <div className="fd-sec">
            <h2>All rounds</h2>
            <label className="fd-sort">
              <span className="fd-mm">Sort</span>
              <select className="sel" value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
                {(us ? (["india", "largest", "newest"] as const) : (["largest", "newest"] as const)).map((k) => (
                  <option key={k} value={k}>
                    {SORT_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="fd-card">
            {announced.length ? <DealTable rows={announced} data={data} onPatch={patch} onSettle={settle} showSector /> : <p className="fd-mm fd-pad">{needle ? "No round matches that search." : "No rounds yet."}</p>}
          </div>
          {us && filedShown.length > 0 && (
            <details className="fd-card fd-filed">
              <summary>
                {FILED_ROUND} <span className="fd-mm">{filedShown.length} SEC Form D filings with no news round yet</span>
              </summary>
              <DealTable rows={filedShown} data={data} onPatch={patch} onSettle={settle} showSector />
            </details>
          )}
        </>
      )}

      <p className="fd-foot">
        {us
          ? "US equity rounds reported by Axios, Crunchbase News, TechCrunch, Fortune, FinSMEs, Business Wire, PR Newswire and GeekWire, read from Google News, and SEC Form D filings (pooled funds, real estate, banks and insurers and filings under $1M left out). A filing that matches a news round within 45 days is merged into it. India pull is the model's view of how well the business could be built or served from India."
          : `Equity rounds reported by Entrackr, Inc42, VCCircle, Mint, YourStory and Economic Times, read from Google News and checked against our rules: talks, plans, IPOs and listed-share trades are left out. Amounts in US$ at ₹${INR_PER_USD} to the dollar.`}{" "}
        Acquisitions and debt are kept out of every figure and chart; investor totals credit each round in full to its lead, because reports rarely give each investor&apos;s share.{data.readOnly ? "" : " Use Edit or Leave out to correct a round; figures update at once."}
      </p>
    </div>
    </TwinContext.Provider>
    </HoldContext.Provider>
  );
}
