"use client";

import { useMemo, useState } from "react";
import { periodLabel } from "@/lib/domain/misHistory";
import type { Headline } from "@/lib/domain/headline";
import type { PnlSpec } from "@/lib/domain/pnlSpec";
import {
  quarterOfMonth,
  type Grain,
  type StatementLine,
} from "@/lib/domain/statements";
import { todayISO } from "@/lib/domain/dates";
import { useNames } from "./names";
import { FlowSankey } from "./FlowSankey";
import type { FlowMap } from "@/lib/domain/moneyFlowMaps";
import {
  CONCEPT_NAMES,
  comparePeriod,
  companyFlows,
  fCr,
  flowHeadline,
  BELOW_NAME,
  insights,
  splitChoiceName,
  splitChoices,
  tieText,
  type OneSourceColumns,
} from "@/lib/domain/moneyFlow";

// Numbers → Money flow (2026-12-11): one period's revenue through each cost block to EBITDA, rebuilt from the lines
// through the company's map and checked against its EBITDA line. It follows the page's period control (the latest
// period in range; the quarter of the month picked on Monthly) and has its own picker.


/** A share of revenue, one decimal. */
const pctOf = (v: number, r: number) =>
  r
    ? `${v / r < -0.0005 ? "−" : ""}${Math.abs((v / r) * 100).toFixed(1)}%`
    : "–";

export function MoneyFlow({
  company,
  ownMap,
  lines,
  spec,
  headline,
  grain,
  shown,
  oneFile,
}: {
  company: string;
  /** The company's stored map (AppSetting "moneyflow:<id>"); null for none, "unreadable" when it doesn't read */
  ownMap: FlowMap | "unreadable" | null;
  lines: StatementLine[];
  spec: PnlSpec | null;
  headline: Headline | null;
  grain: Grain;
  /** The periods in the page's From/To range */
  shown: string[];
  /** The columns Numbers reads from one file, with its Operating profit for each (group view only) */
  oneFile?: OneSourceColumns | null;
}) {
  // Quarters (years on Annual, or where the company has only years), each with a flow. A map whose revenue PE Desk
  // doesn't hold yet falls back to the standard lines, so every company gets a money flow.
  const { flows, map, standard, unmapped } = useMemo(
    () =>
      companyFlows(
        ownMap === "unreadable" ? null : ownMap,
        lines,
        spec,
        headline,
        grain,
        todayISO().slice(0, 7),
        oneFile ?? undefined,
      ),
    [ownMap, lines, spec, headline, grain, oneFile],
  );
  const periods = useMemo(() => flows.map((f) => f.period), [flows]);
  // The page's period: the latest in range; on Monthly the quarter of the last month in range.
  const target = useMemo(() => {
    const last = shown[shown.length - 1] ?? "";
    const t =
      grain === "M" && /^\d{4}-\d{2}$/.test(last) ? quarterOfMonth(last) : last;
    const inRange = grain === "M" ? [t] : shown;
    return (
      [...periods].reverse().find((p) => inRange.includes(p)) ??
      [...periods].reverse().find((p) => p <= t) ??
      periods[periods.length - 1] ??
      ""
    );
  }, [shown, grain, periods]);
  const [pick, setPick] = useState<{ for: string; p: string } | null>(null);
  // Its own pick lasts until the page's period control changes (grain or range).
  const pageKey = `${grain}|${shown[0] ?? ""}|${shown[shown.length - 1] ?? ""}|${target}`;
  const at =
    pick && pick.for === pageKey && periods.includes(pick.p) ? pick.p : target;
  const own = flows.find((f) => f.period === at) ?? null;
  // Revenue can open more than one way (by category, by channel): category first, the reader's pick kept across periods
  // where the period has it.
  const choices = useMemo(() => (own ? splitChoices(own) : []), [own]);
  const [by, setBy] = useState<string | null>(null);
  const flow = useMemo(
    () =>
      own
        ? {
            ...own,
            split: choices.find((x) => x.label === by) ?? choices[0] ?? null,
          }
        : null,
    [own, choices, by],
  );
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  // + Revenue opens the first way (by category where there is one); − Revenue closes it. The switch beside it picks a
  // way and opens revenue that way.
  const clickRevenue = () => toggle("rev");
  const choose = (label: string) => {
    setBy(label);
    setOpen((s) => new Set(s).add("rev"));
  };

  const names = useNames();
  if (!flow) {
    return (
      <div className="mf-card">
        <p className="muted">
          No period has both revenue and costs to draw yet.
        </p>
      </div>
    );
  }
  const label = periodLabel(flow.period);
  const base = comparePeriod(periods, flow.period, map.model);
  const baseFlow = base ? flows.find((f) => f.period === base) : null;
  const means = baseFlow
    ? insights(
        baseFlow,
        flow,
        { a: periodLabel(baseFlow.period), b: label },
        company,
      )
    : [];
  const biggest = [...flow.steps].sort((a, b) => b.total - a.total)[0];
  const negatives = flow.steps.flatMap((s, k) =>
    open.has(`s${k}`) ? s.parts.filter((p) => p.value < -0.004) : [],
  );
  const t = flow.tie;
  const yearly = /^FY\d{2}$/.test(flow.period);

  return (
    <div className="mf-card">
      <div className="mf-bar">
        <h4 className="mf-h">{flowHeadline(flow, label)}</h4>
        {periods.length > 1 && (
          <label className="mf-per">
            {yearly ? "Year" : "Quarter"}
            <select
              className="sel sm"
              value={flow.period}
              onChange={(e) => setPick({ for: pageKey, p: e.target.value })}
            >
              {periods.map((p) => (
                <option key={p} value={p}>
                  {periodLabel(p)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {(flow.split || flow.steps.some((s) => s.parts.length > 1) || (flow.below?.costs.length ?? 0) > 1) && (
        <div className="mf-chips" role="group" aria-label="Break down">
          <span>Break down:</span>
          {flow.split && choices.length < 2 && (
            <button
              type="button"
              aria-pressed={open.has("rev")}
              onClick={() => toggle("rev")}
            >
              <i aria-hidden="true">{open.has("rev") ? "−" : "+"}</i>
              {flow.split.label}
            </button>
          )}
          {choices.length > 1 && (
            <>
              <button
                type="button"
                aria-pressed={open.has("rev")}
                onClick={clickRevenue}
              >
                <i aria-hidden="true">{open.has("rev") ? "−" : "+"}</i>
                Revenue
              </button>
              <span
                className="seg-switch sm mf-ways"
                role="radiogroup"
                aria-label="Break revenue down"
              >
                {choices.map((x) => (
                  <button
                    key={x.label}
                    type="button"
                    role="radio"
                    aria-checked={
                      open.has("rev") && x.label === flow.split?.label
                    }
                    onClick={() => choose(x.label)}
                  >
                    {splitChoiceName(x.label)}
                  </button>
                ))}
              </span>
            </>
          )}
          {flow.steps.map((s, k) =>
            s.parts.length > 1 ? (
              <button
                key={s.block}
                type="button"
                aria-pressed={open.has(`s${k}`)}
                onClick={() => toggle(`s${k}`)}
              >
                <i aria-hidden="true">{open.has(`s${k}`) ? "−" : "+"}</i>
                {names.one(s.block).shown}
              </button>
            ) : null,
          )}
          {(flow.below?.costs.length ?? 0) > 1 && (
            <button
              type="button"
              aria-pressed={open.has("pat")}
              onClick={() => toggle("pat")}
            >
              <i aria-hidden="true">{open.has("pat") ? "−" : "+"}</i>
              {BELOW_NAME}
            </button>
          )}
        </div>
      )}
      <FlowSankey
        flow={flow}
        open={open}
        onToggle={toggle}
        manyWays={choices.length > 1}
        ariaLabel={`Money flow for ${label}: revenue ${fCr(flow.revenue)} through ${flow.steps.map((s) => `${s.block} ${fCr(s.total)}`).join(", ")} to ${flow.ebitda < 0 ? `a loss of ${fCr(-flow.ebitda)}` : `EBITDA of ${fCr(flow.ebitda)}`}${flow.below ? `, then PAT of ${fCr(flow.below.pat)}` : ""}`}
      />
      {negatives.length > 0 && (
        <p className="mf-note">
          {negatives.map((p) => `${names.one(p.name.replace(/​/g, "")).shown} (${fCr(p.value, 2)})`).join(", ")} is
          netted against the rest of its block.
        </p>
      )}
      <div className="mf-reads">
        {flow.steps.map((s) => (
          <div key={s.block}>
            <span>{names.one(s.after).shown}</span>
            <b>{fCr(s.sub)}</b>
            <em>{pctOf(s.sub, flow.revenue)} of revenue</em>
          </div>
        ))}
        {biggest && (
          <div>
            <span>Biggest cost</span>
            <b>{names.one(biggest.block).shown}</b>
            <em>{pctOf(biggest.total, flow.revenue)} of revenue</em>
          </div>
        )}
      </div>
      {means.length > 0 && baseFlow && (
        <div className="mf-means">
          <h5>
            What it means, {periodLabel(baseFlow.period)} to {label}
          </h5>
          {means.map((m) => (
            <p key={m.c + m.t.slice(0, 20)}>
              <span className="chip">{CONCEPT_NAMES[m.c]}</span> {m.t}
            </p>
          ))}
        </div>
      )}
      <p className="mf-tie">
        {t.status === "ok" && (
          <span className="mf-ok" aria-hidden="true">
            ✓{" "}
          </span>
        )}
        {t.status === "worked" && (
          <span className="mf-warn" aria-hidden="true">
            ✓{" "}
          </span>
        )}
        {t.status === "issue" ? (
          <span className="mf-issue">Data issue</span>
        ) : (
          tieText(t, t.against)
        )}
        {flow.notes.map((n) => ` ${n}.`).join("")}
        {standard &&
          (ownMap === "unreadable"
            ? " Built from the standard P&L lines: this company's money flow map doesn't read. Load it again."
            : unmapped
              ? " Built from the standard P&L lines: the lines this company's money flow map names have no figures for these periods."
              : " Built from the standard P&L lines: this company has no money flow map yet.")}
      </p>
      {flow.issues.length > 0 && (
        <ul className="mf-issues">
          {flow.issues.map((x) => (
            <li key={x}>{x}.</li>
          ))}
        </ul>
      )}
    </div>
  );
}

