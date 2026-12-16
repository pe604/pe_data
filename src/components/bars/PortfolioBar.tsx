"use client";

import { useMemo, useState } from "react";
import { fmtCr } from "@/lib/domain/money";
import { FUNDS, portfolioSummary } from "@/lib/domain/portfolio";
import type { CompanyRow } from "@/lib/domain/types";
import { applyFilters, type ViewState } from "@/lib/domain/view";
import { AllocationChart } from "./AllocationChart";
import { usePhone } from "../phone/useLayout";

/**
 * Invested tab summary (SPEC §15.1): one slim line for the companies shown (filters apply) with the fund split,
 * and the allocation chart (by sector or year) behind a button. Tapping a fund shows that fund only (2026-12-02):
 * the total, the companies, the Invested column, the sort and the chart then count its money alone; tap again for all.
 */
export function PortfolioBar({
  rows,
  view,
  setView,
}: {
  rows: CompanyRow[];
  view: ViewState;
  setView: React.Dispatch<React.SetStateAction<ViewState>>;
}) {
  const fund = view.f.fund;
  const shown = useMemo(() => applyFilters(rows, view.f), [rows, view.f]);
  // The fund buttons always show every fund's share, from the same filters without the fund choice.
  const allFunds = useMemo(() => portfolioSummary(applyFilters(rows, { ...view.f, fund: "" })), [rows, view.f]);
  const s = useMemo(() => portfolioSummary(shown), [shown]);
  // "N rounds to confirm" counts with the other filters but without itself, so it doesn't change when tapped.
  const toConfirm = useMemo(() => portfolioSummary(applyFilters(rows, { ...view.f, toConfirm: false })).unconfirmed, [rows, view.f]);
  const [chart, setChart] = useState(false);
  const pct = (n: number) => (allFunds.invested ? Math.round((n / allFunds.invested) * 100) : 0);
  const flipConfirm = () => setView((v) => ({ ...v, f: { ...v.f, toConfirm: !v.f.toConfirm } }));
  const pick = (f: string) => setView((v) => ({ ...v, f: { ...v.f, fund: v.f.fund === f ? "" : f } }));
  const phone = usePhone();
  // Listed companies we still hold sit on the IPO tab but count here (SPEC §10.3).
  const listed = shown.filter((c) => c.listedAt).length;
  if (phone) {
    // Phones and tablets (mobile Phase 4): figures in a strip, the fund split as one bar (tap a fund to show it
    // alone), and the sector allocation in a disclosure; the full chart stays one tap away.
    const funds = FUNDS.filter((f) => f !== "Other" || allFunds.byFund.Other > 0);
    const maxSector = Math.max(1, ...s.bySector.map((x) => x.invested));
    return (
      <section className="pf-phone" aria-label="Portfolio summary">
        <div className="pf-kpis">
          <div className="pf-kpi">
            <strong>{fmtCr(s.invested)}</strong>
            <span>invested{fund ? ` by ${fund}` : ""}</span>
          </div>
          <div className="pf-kpi">
            <strong>{s.companies}</strong>
            <span>
              compan{s.companies === 1 ? "y" : "ies"}
              {listed > 0 && `, ${listed} listed`}
            </span>
          </div>
          {s.byType.SECONDARY > 0 && (
            <div className="pf-kpi">
              <strong>{fmtCr(s.byType.SECONDARY)}</strong>
              <span>secondary</span>
            </div>
          )}
        </div>
        {allFunds.invested > 0 && (
          <>
            <div className="pf-fundbar" aria-hidden="true">
              {funds.map((f, i) => (
                <span key={f} className={"pf-split-seg pf-s" + i + (fund && fund !== f ? " dim" : "")} style={{ flexGrow: allFunds.byFund[f] || 0 }} />
              ))}
            </div>
            <div className="pf-split-keys" role="group" aria-label="Funds">
              {funds.map((f, i) => (
                <button
                  key={f}
                  type="button"
                  className={"pf-split-key" + (fund === f ? " on" : "")}
                  aria-pressed={fund === f}
                  onClick={() => pick(f)}
                >
                  <i className={"pf-s" + i} aria-hidden="true" />
                  {f} <strong>{fmtCr(allFunds.byFund[f])}</strong> <small>{pct(allFunds.byFund[f])}%</small>
                </button>
              ))}
            </div>
          </>
        )}
        {!fund && allFunds.byFund.unset > 0 && <p className="warn-text pf-fund-note">{fmtCr(allFunds.byFund.unset)} without a fund</p>}
        {(toConfirm > 0 || view.f.toConfirm) && (
          <button type="button" className="pf-confirm" aria-pressed={view.f.toConfirm} onClick={flipConfirm}>
            {toConfirm} round{toConfirm === 1 ? "" : "s"} to confirm
          </button>
        )}
        {s.invested > 0 && (
          <details className="fsec pf-alloc">
            <summary>Sector allocation</summary>
            <ul className="pf-sectors">
              {s.bySector.map((x) => (
                <li key={x.name}>
                  <span className="pf-sec-name">{x.name}</span>
                  <span className="pf-sec-amt">
                    {fmtCr(x.invested)} <small>{s.invested ? Math.round((x.invested / s.invested) * 100) : 0}%</small>
                  </span>
                  <span className="pf-sec-bar" aria-hidden="true">
                    <i style={{ width: `${(x.invested / maxSector) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
            <button className="btn sm" type="button" onClick={() => setChart(true)}>
              Open the chart
            </button>
          </details>
        )}
        {chart && <AllocationChart rows={shown} onClose={() => setChart(false)} />}
      </section>
    );
  }
  return (
    <section className="pf-line" aria-label="Portfolio summary">
      <div className="pf-figs">
        <span className="pf-total">
          <strong>{fmtCr(s.invested)}</strong> invested{fund ? ` by ${fund}` : ""}
        </span>
        <span className="pf-sep" aria-hidden="true" />
        <span title={listed > 0 ? "Listed companies we still hold are on the IPO tab" : undefined}>
          {`${s.companies} compan${s.companies === 1 ? "y" : "ies"}${listed > 0 ? `, ${listed} of them listed` : ""}`}
        </span>
        {FUNDS.filter((f) => f !== "Other" || allFunds.byFund.Other > 0).map((f) => (
          <span key={f} className="pf-fund">
            <span className="pf-sep" aria-hidden="true" />
            <button
              type="button"
              className={"pf-fund-btn" + (fund === f ? " on" : "")}
              aria-pressed={fund === f}
              title={fund === f ? "Show all funds" : `Show ${f}'s investments only`}
              onClick={() => pick(f)}
            >
              {f} <strong>{fmtCr(allFunds.byFund[f])}</strong> <small>{pct(allFunds.byFund[f])}%</small>
            </button>
          </span>
        ))}
        {!fund && allFunds.byFund.unset > 0 && (
          <span className="warn-text" title="Edit those rounds to choose Hedgehogs, Sambhav or Other">
            <span className="pf-sep" aria-hidden="true" />
            {fmtCr(allFunds.byFund.unset)} without a fund
          </span>
        )}
        {s.byType.SECONDARY > 0 && (
          <span className="pf-type">
            <span className="pf-sep" aria-hidden="true" />
            Primary <strong>{fmtCr(s.byType.PRIMARY) ?? "–"}</strong> · Secondary <strong>{fmtCr(s.byType.SECONDARY)}</strong>
          </span>
        )}
        {(toConfirm > 0 || view.f.toConfirm) && (
          <span>
            <span className="pf-sep" aria-hidden="true" />
            <button
              type="button"
              className="pf-confirm"
              aria-pressed={view.f.toConfirm}
              title={view.f.toConfirm ? "Show every company" : "Show only companies with rounds whose type isn't confirmed"}
              onClick={flipConfirm}
            >
              {toConfirm} round{toConfirm === 1 ? "" : "s"} to confirm
            </button>
          </span>
        )}
      </div>
      <button className="btn sm" type="button" onClick={() => setChart(true)} disabled={!s.invested}>
        Sector allocation
      </button>
      {chart && <AllocationChart rows={shown} onClose={() => setChart(false)} />}
    </section>
  );
}
