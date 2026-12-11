"use client";

import { Fragment, useEffect, useState } from "react";
import { getCostPanel } from "@/actions/costs";
import { fmtDate, fmtTime } from "@/lib/domain/dates";
import { fmtTokens, fmtUsd, monthLabel, purposeLabel, type CostLine } from "@/lib/domain/costs";
import type { CostCall, CostPanel } from "@/lib/server/costs";
import { useStore } from "../store";
import { Modal, ModalHead } from "../ui/overlay";

/**
 * Running costs (SPEC §15.21): this month's bill from OpenRouter and Apify, then a month's AI cost drilled down by
 * feature → model → biggest calls, by model → feature, by company, the most expensive calls, day by day, OpenRouter's
 * own last 30 days (with a management key), what each feature is set to, and the last 12 months. Most expensive first
 * everywhere. Read only.
 */
export function CostsModal({ onClose }: { onClose: () => void }) {
  const { toast } = useStore();
  const [panel, setPanel] = useState<CostPanel | null>(null);
  const [month, setMonth] = useState<string | undefined>(undefined);
  const [liveOnly, setLiveOnly] = useState(false);

  useEffect(() => {
    let live = true;
    void getCostPanel(month, liveOnly).then((r) => {
      if (!live) return;
      if (r.ok) setPanel(r.data);
      else toast(r.error);
    });
    return () => {
      live = false;
    };
  }, [month, liveOnly, toast]);

  const current = panel?.months[0]?.month;
  const isCurrent = panel ? panel.month === current : true;
  const or = panel?.openRouter;
  const ap = panel?.apify;
  const unlogged = isCurrent && panel?.unloggedUsd ? panel.unloggedUsd : 0;

  return (
    <Modal onClose={onClose} size="wide" labelledBy="cost-title">
      <ModalHead id="cost-title" title="Running costs" sub="What the dashboard's AI and LinkedIn reading cost, most expensive first." onClose={onClose} />
      <div className="m-content cost">
        {!panel ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            {isCurrent && (
              <section>
                <div className="inv-sum">
                  <div>
                    <span className="lab">This month, in all</span>
                    <strong>{fmtUsd((or?.monthUsd ?? panel.loggedUsd) + (ap?.cycleUsd ?? 0))}</strong>
                    <span className="sub">AI and Apify, {monthLabel(panel.month)}</span>
                  </div>
                  <div>
                    <span className="lab">AI (OpenRouter)</span>
                    <strong>{fmtUsd(or?.monthUsd ?? panel.loggedUsd)}</strong>
                    <span className="sub">
                      {or?.limitUsd != null && or.limitLeftUsd != null
                        ? `${fmtUsd(or.limitLeftUsd)} left of the ${fmtUsd(or.limitUsd)} monthly limit`
                        : or
                          ? `Today ${fmtUsd(or.todayUsd)}, this week ${fmtUsd(or.weekUsd)}`
                          : panel.aiOn
                            ? "OpenRouter's own figure couldn't be read; this is the log's total"
                            : "AI isn't set up"}
                    </span>
                  </div>
                  <div>
                    <span className="lab">LinkedIn posts (Apify)</span>
                    <strong>{ap ? fmtUsd(ap.cycleUsd) : "–"}</strong>
                    <span className="sub">
                      {ap
                        ? `Billing cycle ${ap.cycleStart ? fmtDate(ap.cycleStart) : "?"} to ${ap.cycleEnd ? fmtDate(ap.cycleEnd) : "?"}${ap.limitUsd != null ? `, limit ${fmtUsd(ap.limitUsd)}` : ""}`
                        : panel.apifyOn
                          ? "Apify's figure couldn't be read"
                          : "Apify isn't set up"}
                    </span>
                  </div>
                </div>
                {or && (
                  <p className="hint cost-note">
                    Today {fmtUsd(or.todayUsd)}, last 7 days {fmtUsd(or.weekUsd)}, all time on this key {fmtUsd(or.allTimeUsd)}
                    {or.creditLeftUsd != null && <>; credit left on the OpenRouter account {fmtUsd(or.creditLeftUsd)}</>}. OpenRouter counts months
                    in UTC, so a call in the first 5½ hours of a month (IST) may sit in the month before.
                  </p>
                )}
                {or?.limitUsd != null && or.limitLeftUsd != null && or.limitLeftUsd < or.limitUsd * 0.15 && (
                  <div className="banner info">
                    Only {fmtUsd(or.limitLeftUsd)} of this month&rsquo;s AI limit is left. When it runs out, summaries, reading and Ask stop until the
                    limit is raised in OpenRouter or the month ends.
                  </div>
                )}
              </section>
            )}

            <div className="cost-tracked">
              <div>
                <span className="lab">Tracked live by the dashboard</span>
                <strong>{fmtUsd(panel.live.costUsd)}</strong>
                <span className="sub">
                  {panel.live.since
                    ? `${panel.live.calls.toLocaleString("en-IN")} ${panel.live.calls === 1 ? "call" : "calls"} since ${fmtTime(panel.live.since)}; today ${fmtUsd(panel.live.todayUsd)} (${panel.live.todayCalls.toLocaleString("en-IN")})`
                    : "Nothing yet: every AI call from now on is counted here."}
                </span>
              </div>
              {panel.imported.calls > 0 && (
                <div>
                  <span className="lab">Loaded from OpenRouter&rsquo;s record</span>
                  <strong>{fmtUsd(panel.imported.costUsd)}</strong>
                  <span className="sub">
                    {panel.imported.calls.toLocaleString("en-IN")} {panel.imported.calls === 1 ? "call" : "calls"}
                    {panel.imported.from && panel.imported.to ? `, ${fmtDate(panel.imported.from)} to ${fmtDate(panel.imported.to)}` : ""}; feature inferred from the model used then
                  </span>
                </div>
              )}
            </div>

            <div className="cost-month-pick">
              <label htmlFor="cost-month">Month</label>
              <select id="cost-month" className="sel" value={panel.month} onChange={(e) => setMonth(e.target.value)}>
                {panel.months.map((m) => (
                  <option key={m.month} value={m.month}>
                    {monthLabel(m.month)}
                    {m.calls ? ` · ${fmtUsd(m.costUsd)}` : ""}
                  </option>
                ))}
              </select>
              <div className="seg-toggle" role="group" aria-label="Which calls">
                <button type="button" aria-pressed={!panel.liveOnly} onClick={() => setLiveOnly(false)}>
                  All calls
                </button>
                <button type="button" aria-pressed={panel.liveOnly} onClick={() => setLiveOnly(true)}>
                  Tracked live
                </button>
              </div>
            </div>

            <section>
              <h3 className="cost-h">Where it went, by feature</h3>
              <p className="hint cost-note">
                Open a feature to see the models it used and its most expensive calls.
                {!panel.liveOnly && panel.imported.calls > 0 && " Calls loaded from OpenRouter's record are under the feature their model was used for then."}
              </p>
              {panel.byPurpose.length === 0 && !unlogged ? (
                <Empty since={panel.since} />
              ) : (
                <DrillTable
                  first="Feature"
                  lines={panel.byPurpose}
                  unloggedUsd={unlogged}
                  calls={(key) => panel.topCalls.filter((c) => c.purpose === key).slice(0, 5)}
                  setTo={(key) => panel.configured.find((c) => c.purpose === key)?.models ?? []}
                />
              )}
              {unlogged > 0 && (
                <p className="hint cost-note">
                  &ldquo;Not split by feature&rdquo; is what OpenRouter billed this month that the log doesn&rsquo;t hold
                  {panel.since ? `: calls before logging began on ${fmtDate(panel.since)}, or the same key used by something other than this app` : ": logging hasn't started yet"}.
                </p>
              )}
            </section>

            {panel.byModel.length > 0 && (
              <section>
                <h3 className="cost-h">By model</h3>
                <p className="hint cost-note">Open a model to see which features used it.</p>
                <DrillTable first="Model" lines={panel.byModel} />
              </section>
            )}

            {panel.byCompany.length > 0 && (
              <section>
                <h3 className="cost-h">By company</h3>
                <p className="hint cost-note">Deck summaries, MIS and result reading, and numbers runs for one company.</p>
                <div className="inv-scroll">
                  <table className="inv-table cost-table">
                    <thead>
                      <tr>
                        <th>Company</th>
                        <th className="num">Cost</th>
                        <th className="num">Calls</th>
                        <th className="num">Tokens</th>
                        <th>For</th>
                      </tr>
                    </thead>
                    <tbody>
                      {panel.byCompany.map((c) => (
                        <tr key={c.companyId}>
                          <td>{c.name}</td>
                          <td className="num">{fmtUsd(c.costUsd)}</td>
                          <td className="num">{c.calls.toLocaleString("en-IN")}</td>
                          <td className="num">{fmtTokens(c.tokens)}</td>
                          <td className="cost-for">{c.purposes.map(purposeLabel).join(", ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {panel.topCalls.length > 0 && (
              <section>
                <h3 className="cost-h">Most expensive calls, {monthLabel(panel.month)}</h3>
                <CallTable calls={panel.topCalls} />
              </section>
            )}

            {panel.byDay.length > 0 && (
              <section>
                <h3 className="cost-h">Day by day, {monthLabel(panel.month)}</h3>
                <DayBars days={panel.byDay.map((d) => ({ day: d.day, costUsd: d.costUsd, note: `${d.calls.toLocaleString("en-IN")} ${d.calls === 1 ? "call" : "calls"}` }))} />
              </section>
            )}

            {isCurrent && (
              <section>
                <h3 className="cost-h">OpenRouter&rsquo;s own record, last 30 days</h3>
                {panel.activity ? (
                  <>
                    <p className="hint cost-note">
                      The whole OpenRouter account by model, {fmtUsd(panel.activity.totalUsd)} in all, including days before the log began. It
                      can&rsquo;t say which feature a call was for.
                    </p>
                    <div className="inv-scroll">
                      <table className="inv-table cost-table">
                        <thead>
                          <tr>
                            <th>Model</th>
                            <th className="num">Cost</th>
                            <th className="num">Share</th>
                            <th className="num">Requests</th>
                            <th className="num">Tokens in</th>
                            <th className="num">Tokens out</th>
                          </tr>
                        </thead>
                        <tbody>
                          {panel.activity.byModel.map((m) => (
                            <tr key={m.model}>
                              <td>{m.model}</td>
                              <td className="num">{fmtUsd(m.costUsd)}</td>
                              <td className="num">{pct(m.costUsd, panel.activity?.totalUsd ?? 0)}</td>
                              <td className="num">{m.requests.toLocaleString("en-IN")}</td>
                              <td className="num">{fmtTokens(m.tokensIn)}</td>
                              <td className="num">{fmtTokens(m.tokensOut)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <DayBars days={panel.activity.byDay.map((d) => ({ day: d.day, costUsd: d.costUsd, note: "" }))} />
                  </>
                ) : (
                  <p className="hint cost-note">
                    {panel.managementKey
                      ? "OpenRouter's record couldn't be read just now."
                      : "Not set up. With an OpenRouter management key (OPENROUTER_MANAGEMENT_KEY), this shows the account's last 30 days by model and day, including the days before the log began."}
                  </p>
                )}
              </section>
            )}

            <section>
              <h3 className="cost-h">What each feature is set to use</h3>
              <div className="inv-scroll">
                <table className="inv-table cost-table">
                  <thead>
                    <tr>
                      <th>Feature</th>
                      <th>Model</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panel.configured.map((c) => (
                      <tr key={c.purpose}>
                        <td>{purposeLabel(c.purpose)}</td>
                        <td>{c.models.join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <h3 className="cost-h">By month</h3>
              <div className="inv-scroll">
                <table className="inv-table cost-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th className="num">Calls</th>
                      <th className="num">Logged cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {panel.months.map((m) => (
                      <tr key={m.month} className={m.month === panel.month ? "cost-on" : undefined}>
                        <td>
                          <button type="button" className="btn-ghost sm cost-month" onClick={() => setMonth(m.month)}>
                            {monthLabel(m.month)}
                          </button>
                        </td>
                        <td className="num">{m.calls ? m.calls.toLocaleString("en-IN") : "–"}</td>
                        <td className="num">{m.calls ? fmtUsd(m.costUsd) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint cost-note">
                {panel.since ? `Logged since ${fmtDate(panel.since)}.` : "Logging starts with this version."} Months follow the Indian calendar. Apify
                isn&rsquo;t in the log: its figure above comes from Apify.
              </p>
            </section>
          </>
        )}
      </div>
      <div className="m-foot">
        <button className="btn" type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–");
const perCall = (l: CostLine) => (l.calls ? fmtUsd(l.costUsd / l.calls) : "–");

function Empty({ since }: { since: string | null }) {
  return <p className="muted">{since ? "No AI calls logged this month." : "Nothing logged yet. Every AI call from now on is counted here."}</p>;
}

/** A table of lines, most expensive first; a line opens to its parts (and, for features, the model it is set to and its biggest calls). */
function DrillTable({
  first,
  lines,
  unloggedUsd = 0,
  calls,
  setTo,
}: {
  first: string;
  lines: CostLine[];
  unloggedUsd?: number;
  calls?: (key: string) => CostCall[];
  setTo?: (key: string) => string[];
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const total = lines.reduce((a, l) => a + l.costUsd, 0) + unloggedUsd;
  const top = Math.max(...lines.map((l) => l.costUsd), unloggedUsd, 0.000001);
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  return (
    <div className="inv-scroll">
      <table className="inv-table cost-table cost-drill">
        <thead>
          <tr>
            <th>{first}</th>
            <th className="num">Cost</th>
            <th className="cost-bar-h">Share</th>
            <th className="num">Calls</th>
            <th className="num">Tokens in</th>
            <th className="num">Tokens out</th>
            <th className="num">Per call</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const isOpen = open.has(l.key);
            const big = calls?.(l.key) ?? [];
            const models = setTo?.(l.key) ?? [];
            return (
              <Fragment key={l.key}>
                <tr className="cost-main">
                  <td>
                    <button type="button" className="cost-open" aria-expanded={isOpen} onClick={() => toggle(l.key)}>
                      <span className="cost-caret" aria-hidden="true">
                        {isOpen ? "▾" : "▸"}
                      </span>
                      {l.label}
                    </button>
                  </td>
                  <td className="num cost-amt">{fmtUsd(l.costUsd)}</td>
                  <td>
                    <Share value={l.costUsd} top={top} label={pct(l.costUsd, total)} />
                  </td>
                  <td className="num">{l.calls.toLocaleString("en-IN")}</td>
                  <td className="num">
                    {fmtTokens(l.tokensIn)}
                    {l.cachedTokens > 0 && <small className="cost-cached"> {fmtTokens(l.cachedTokens)} cached</small>}
                  </td>
                  <td className="num">{fmtTokens(l.tokensOut)}</td>
                  <td className="num">{perCall(l)}</td>
                </tr>
                {isOpen &&
                  l.parts.map((p) => (
                    <tr key={`${l.key}/${p.key}`} className="cost-sub">
                      <td>{p.label}</td>
                      <td className="num">{fmtUsd(p.costUsd)}</td>
                      <td>
                        <Share value={p.costUsd} top={top} label={pct(p.costUsd, total)} />
                      </td>
                      <td className="num">{p.calls.toLocaleString("en-IN")}</td>
                      <td className="num">{fmtTokens(p.tokensIn)}</td>
                      <td className="num">{fmtTokens(p.tokensOut)}</td>
                      <td className="num">{perCall(p)}</td>
                    </tr>
                  ))}
                {isOpen && (models.length > 0 || big.length > 0) && (
                  <tr className="cost-sub cost-detail">
                    <td colSpan={7}>
                      {models.length > 0 && <p className="hint cost-note">Set to {models.join(", ")} now.</p>}
                      {big.length > 0 && (
                        <>
                          <p className="cost-detail-h">Most expensive calls</p>
                          <CallTable calls={big} compact />
                        </>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {unloggedUsd > 0 && (
            <tr className="cost-main">
              <td className="cost-unlogged">Not split by feature</td>
              <td className="num cost-amt">{fmtUsd(unloggedUsd)}</td>
              <td>
                <Share value={unloggedUsd} top={top} label={pct(unloggedUsd, total)} />
              </td>
              <td className="num">–</td>
              <td className="num">–</td>
              <td className="num">–</td>
              <td className="num">–</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="cost-total">
            <td>Total</td>
            <td className="num">{fmtUsd(total)}</td>
            <td />
            <td className="num">{lines.reduce((a, l) => a + l.calls, 0).toLocaleString("en-IN")}</td>
            <td className="num">{fmtTokens(lines.reduce((a, l) => a + l.tokensIn, 0))}</td>
            <td className="num">{fmtTokens(lines.reduce((a, l) => a + l.tokensOut, 0))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Share({ value, top, label }: { value: number; top: number; label: string }) {
  return (
    <span className="cost-share">
      <span className="bar" aria-hidden="true">
        <i style={{ width: `${(value / top) * 100}%` }} />
      </span>
      <span className="cost-pct">{label}</span>
    </span>
  );
}

function CallTable({ calls, compact }: { calls: CostCall[]; compact?: boolean }) {
  return (
    <div className="inv-scroll">
      <table className={`inv-table cost-table${compact ? " cost-calls-t" : ""}`}>
        <thead>
          <tr>
            <th>When</th>
            {!compact && <th>Feature</th>}
            <th>Company</th>
            <th>Model</th>
            <th className="num">Tokens in</th>
            <th className="num">Tokens out</th>
            <th className="num">Cost</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.id}>
              <td className="cost-when">{fmtTime(c.at)}</td>
              {!compact && <td>{purposeLabel(c.purpose)}</td>}
              <td>{c.company ?? "–"}</td>
              <td>
                {c.model}
                {!c.ok && <small className="cost-failed"> failed</small>}
              </td>
              <td className="num">{fmtTokens(c.tokensIn)}</td>
              <td className="num">{fmtTokens(c.tokensOut)}</td>
              <td className="num cost-amt">{fmtUsd(c.costUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayBars({ days }: { days: { day: string; costUsd: number; note: string }[] }) {
  const top = Math.max(...days.map((d) => d.costUsd), 0.000001);
  return (
    <div className="pf-split cost-split cost-days">
      <ul>
        {days.map((d) => (
          <li key={d.day}>
            <span className="nm">
              {fmtDate(d.day)}
              {d.note && <small className="cost-calls"> {d.note}</small>}
            </span>
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${(d.costUsd / top) * 100}%` }} />
            </span>
            <span className="v">{fmtUsd(d.costUsd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
