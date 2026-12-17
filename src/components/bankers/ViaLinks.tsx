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

/** The Via cell: the deal's firms, every banker named on it, then the Via names (a link when tied to a banker). */
export function ViaChips({ c, placeholder = "Add" }: { c: CompanyRow; placeholder?: string }) {
  const { bankerLinks, openBanker } = useStore();
  const firms = bankerLinks.byCompany[c.id]?.firms ?? [];
  // A Via name tied to a banker is already there as its own chip.
  const inVia = new Set(c.via.map((n) => bankerLinks.byVia[normPersonKey(n)]));
  const people = (bankerLinks.byCompany[c.id]?.people ?? []).filter((p) => !inVia.has(p.id));
  if (!c.via.length && !firms.length && !people.length) return <span className="ph">{placeholder}</span>;
  const go = (t: BankerTarget) => () => openBanker(t);
  return (
    <div className="chips">
      {firms.map((f) => (
        <button key={"f" + f.id} type="button" className="chip via-firm via-link" title={`Open ${f.name}`} {...own(go({ kind: "firm", id: f.id }))}>
          {f.name}
        </button>
      ))}
      {people.map((p) => (
        <button key={"p" + p.id} type="button" className="via-person via-link" title={`Open ${p.name}`} {...own(go({ kind: "person", id: p.id }))}>
          {p.name}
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

/** "Via" with the deal's firms and bankers as links; nothing when the deal has none. */
export function BankerNames({ companyId, className }: { companyId: string; className?: string }) {
  const { bankerLinks, openBanker } = useStore();
  const l = bankerLinks.byCompany[companyId];
  if (!l || (!l.firms.length && !l.people.length)) return null;
  const items: (BankerTarget & { name: string })[] = [
    ...l.firms.map((f) => ({ kind: "firm" as const, id: f.id, name: f.name })),
    ...l.people.map((p) => ({ kind: "person" as const, id: p.id, name: p.name })),
  ];
  return (
    <span className={className}>
      Via{" "}
      {items.map((t, i) => (
        <span key={t.kind + t.id}>
          {i > 0 && ", "}
          <button type="button" className="bk-link" {...own(() => openBanker({ kind: t.kind, id: t.id }))}>
            {t.name}
          </button>
        </span>
      ))}
    </span>
  );
}
