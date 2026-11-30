"use client";

import { useEffect, useMemo, useState } from "react";
import { getResultSetup, type ResultSetup } from "@/actions/results";
import { todayISO } from "@/lib/domain/dates";
import { fmtLineValue } from "@/lib/domain/misHistory";
import { numbersView } from "@/lib/domain/numbers";
import { lastEndedQuarter, quarterOptions } from "@/lib/domain/quarters";
import { recommendedFormat, resultQuarters } from "@/lib/domain/resultFormat";
import { useStore } from "../store";

// Company file → Overview → Key numbers (SPEC §15.13). The company's numbers themselves (tables, dashboard, files)
// are on the full-page view (SPEC §15.17); version 1's Numbers tab was retired in phase 4.

/** The company's figures and format, reloaded when `version` changes, and the quarters that have figures. */
function useNumbers(companyId: string, companyName: string, version: number) {
  const { toast } = useStore();
  const [setup, setSetup] = useState<ResultSetup | null>(null);
  useEffect(() => {
    let live = true;
    void getResultSetup(companyId).then((r) => {
      if (!live) return;
      if (r.ok) setSetup(r.data);
      else toast(r.error);
    });
    return () => {
      live = false;
    };
  }, [companyId, version, toast]);

  return useMemo(() => {
    if (!setup) return null;
    const quarters = resultQuarters(
      setup.lines,
      quarterOptions(todayISO(), 12),
    );
    const latest = quarters[0] ?? lastEndedQuarter(todayISO());
    const format =
      setup.format ?? recommendedFormat(companyName, setup.lines, latest);
    return {
      setup,
      quarters,
      latest,
      format,
      view: (base: string) => numbersView(format, setup.lines, base),
    };
  }, [setup, companyName]);
}

function Change({ text, vs }: { text: string | null; vs: string }) {
  if (!text) return null;
  const down = text.startsWith("-") || text.startsWith("−");
  return (
    <span className={"nb-chg" + (text === "NM" ? "" : down ? " down" : " up")}>
      {text} <span className="muted">{vs}</span>
    </span>
  );
}

/** Overview → Key numbers: the latest quarter's headline figures, with the change vs a year ago. */
export function KeyNumbers({
  companyId,
  companyName,
  goNumbers,
}: {
  companyId: string;
  companyName: string;
  goNumbers: () => void;
}) {
  const data = useNumbers(companyId, companyName, 0);
  const v = useMemo(() => (data ? data.view(data.latest) : null), [data]);
  if (!v || !v.periods.length || !v.tiles.length) return null;
  const latest = v.headers[v.headers.length - 1];
  return (
    <section>
      <div className="inv-head">
        <h3>Key numbers, {latest}</h3>
        <button className="btn sm" type="button" onClick={goNumbers}>
          All numbers
        </button>
      </div>
      <div
        className="nb-keys"
        role="group"
        aria-label={`Key numbers, ${latest}`}
      >
        {v.tiles.slice(0, 4).map((t) => (
          <div key={t.id} className="nb-key">
            <span className="lab" title={t.label}>
              {t.label}
            </span>
            <strong>{fmtLineValue(t.value, t.unit)}</strong>
            <Change text={t.yoy} vs="YoY" />
          </div>
        ))}
      </div>
    </section>
  );
}
