"use client";

// Banker names wherever a deal shows them (SPEC §15.23). With no bankers stored these render exactly what was there.
import type { KeyboardEvent, MouseEvent } from "react";
import { normPersonKey, type BankerTarget } from "@/lib/domain/bankers";
import type { CompanyRow } from "@/lib/domain/types";
import { useStore } from "../store";

/** Stops a click or key on a name from also opening the Via cell's editor. */
const own = (open: () => void) => ({
  onClick: (e: MouseEvent) => {
    e.stopPropagation();
    open();
  },
  onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
});

/** The Via cell: the banks the deal came from, then the Via names (a link when tied to a banker). People stay on the bank's page. */
export function ViaChips({ c, placeholder = "Add" }: { c: CompanyRow; placeholder?: string }) {
  const { bankerLinks, openBanker } = useStore();
  const firms = bankerLinks.byCompany[c.id]?.firms ?? [];
  if (!c.via.length && !firms.length) return <span className="ph">{placeholder}</span>;
  const go = (t: BankerTarget) => () => openBanker(t);
  return (
    <div className="chips">
      {firms.map((f) => (
        <button key={"f" + f.id} type="button" className="chip via-firm via-link" title={`Open ${f.name}`} {...own(go({ kind: "firm", id: f.id }))}>
          {f.name}
        </button>
      ))}
      {c.via.map((n) => {
        const pid = bankerLinks.byVia[normPersonKey(n)];
        return pid ? (
          <button key={n} type="button" className="chip via-link" title={`Open ${n}`} {...own(go({ kind: "person", id: pid }))}>
            {n}
          </button>
        ) : (
          <span className="chip" key={n} title={n}>
            {n}
          </span>
        );
      })}
    </div>
  );
}

/** "Via" with the banks the deal came from as links; nothing when the deal has none. */
export function BankerNames({ companyId, className }: { companyId: string; className?: string }) {
  const { bankerLinks, openBanker } = useStore();
  const firms = bankerLinks.byCompany[companyId]?.firms ?? [];
  if (!firms.length) return null;
  return (
    <span className={className}>
      Via{" "}
      {firms.map((f, i) => (
        <span key={f.id}>
          {i > 0 && ", "}
          <button type="button" className="bk-link" {...own(() => openBanker({ kind: "firm", id: f.id }))}>
            {f.name}
          </button>
        </span>
      ))}
    </span>
  );
}
