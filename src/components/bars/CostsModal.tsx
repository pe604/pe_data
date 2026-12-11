"use client";

import { useEffect, useState } from "react";
import { getCostPanel } from "@/actions/costs";
import { fmtDate } from "@/lib/domain/dates";
import { fmtUsd, monthLabel, type CostLine } from "@/lib/domain/costs";
import type { CostPanel } from "@/lib/server/costs";
import { useStore } from "../store";
import { Modal, ModalHead } from "../ui/overlay";

/**
 * Running costs (SPEC §15.21): this month's bill from OpenRouter and Apify, the last 12 months from the call log, and a
 * month's AI cost by feature and by model. Read only.
 */
export function CostsModal({ onClose }: { onClose: () => void }) {
  const { toast } = useStore();
  const [panel, setPanel] = useState<CostPanel | null>(null);
  const [month, setMonth] = useState<string | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void getCostPanel(month).then((r) => {
      if (!live) return;
      if (r.ok) setPanel(r.data);
      else toast(r.error);
    });
    return () => {
      live = false;
    };
  }, [month, toast]);

  const current = panel?.months[0]?.month;
  const isCurrent = panel ? panel.month === current : true;
  const or = panel?.openRouter;
  const ap = panel?.apify;

  return (
    <Modal onClose={onClose} size="wide" labelledBy="cost-title">
      <ModalHead id="cost-title" title="Running costs" sub="What the dashboard's AI and LinkedIn reading cost, by month and by feature." onClose={onClose} />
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
                    <strong>{or || ap ? fmtUsd((or?.monthUsd ?? panel.loggedUsd) + (ap?.cycleUsd ?? 0)) : fmtUsd(panel.loggedUsd)}</strong>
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
                    All time on this key {fmtUsd(or.allTimeUsd)}
                    {or.creditLeftUsd != null && <>; credit left on the OpenRouter account {fmtUsd(or.creditLeftUsd)}</>}. OpenRouter counts months in UTC,
                    so a call in the first 5½ hours of a month (IST) may sit in the month before.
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

            <section>
              <div className="inv-head">
                <h3>AI by feature, {monthLabel(panel.month)}</h3>
                <select className="sel" aria-label="Month" value={panel.month} onChange={(e) => setMonth(e.target.value)}>
                  {panel.months.map((m) => (
                    <option key={m.month} value={m.month}>
                      {monthLabel(m.month)}
                    </option>
                  ))}
                </select>
              </div>
              {panel.byPurpose.length === 0 ? (
                <p className="muted">{panel.since ? "No AI calls logged this month." : "Nothing logged yet. Every AI call from now on is counted here."}</p>
              ) : (
                <Bars lines={panel.byPurpose} extra={isCurrent && panel.unloggedUsd ? panel.unloggedUsd : 0} />
              )}
              {isCurrent && panel.unloggedUsd != null && panel.unloggedUsd > 0 && (
                <p className="hint cost-note">
                  &ldquo;Not split by feature&rdquo; is what OpenRouter billed this month that the log doesn&rsquo;t hold
                  {panel.since ? `: calls before logging began on ${fmtDate(panel.since)}, or the same key used by something other than this app` : ": logging hasn't started yet"}.
                </p>
              )}
            </section>

            {panel.byModel.length > 0 && (
              <section>
                <div className="inv-head">
                  <h3>AI by model, {monthLabel(panel.month)}</h3>
                </div>
                <Bars lines={panel.byModel} />
              </section>
            )}

            <section>
              <div className="inv-head">
                <h3>AI by month</h3>
              </div>
              <div className="inv-scroll">
                <table className="inv-table">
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

function Bars({ lines, extra = 0 }: { lines: CostLine[]; extra?: number }) {
  const all = extra > 0 ? [...lines, { key: "_unlogged", label: "Not split by feature", calls: 0, tokens: 0, costUsd: extra }] : lines;
  const total = all.reduce((a, l) => a + l.costUsd, 0);
  const top = Math.max(...all.map((l) => l.costUsd), 0.000001);
  return (
    <div className="pf-split cost-split">
      <ul>
        {all.map((l) => (
          <li key={l.key}>
            <span className="nm" title={l.label}>
              {l.label}
              {l.calls > 0 && <small className="cost-calls"> {l.calls.toLocaleString("en-IN")} {l.calls === 1 ? "call" : "calls"}</small>}
            </span>
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${(l.costUsd / top) * 100}%` }} />
            </span>
            <span className="v">
              {fmtUsd(l.costUsd)}
              <small>{total > 0 ? `${Math.round((l.costUsd / total) * 100)}%` : ""}</small>
            </span>
          </li>
        ))}
        <li className="cost-total">
          <span className="nm">Total</span>
          <span />
          <span className="v">{fmtUsd(total)}</span>
        </li>
      </ul>
    </div>
  );
}
