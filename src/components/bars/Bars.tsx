"use client";

import { useMemo, useState } from "react";
import { STAGE_LABELS, STAGES } from "@/lib/domain/constants";
import type { CompanyRow } from "@/lib/domain/types";
import { applyFilters, pickPeople, type ViewState } from "@/lib/domain/view";
import { useStore } from "../store";
import { usePhone } from "../phone/useLayout";
import { ManageTeamModal } from "./ManageTeamModal";
import { RemindersModal } from "./RemindersModal";

type Props = { rows: CompanyRow[]; view: ViewState; setView: React.Dispatch<React.SetStateAction<ViewState>> };

/** "Arjun Bhattar" → "AB", "Urvi" → "UR". */
const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  const s = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2);
  return s.toUpperCase();
};

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Short stage names for the phone ladder (mobile Phase 1); the full name stays in aria-label and title. */
const SHORT: Record<(typeof STAGES)[number], string> = {
  NOT_ASSIGNED: "Not asg.",
  CALL_PENDING: "Call",
  INTERNAL_DISCUSSION: "Int. disc.",
  SCUTTLEBUTT: "Scuttlebutt",
  ALLOCATION: "Alloc.",
  DUE_DILIGENCE: "DD",
};

/** One stage at a time (2026-12-22, the team): a click picks that stage alone; a click on the picked one clears it. */
const oneStage = (picked: readonly string[], s: string) => (picked.length === 1 && picked[0] === s ? [] : [s]);

/** Six stage segments. Counts apply every filter except the stage filter (SPEC §5.3). */
export function StagesBar({ rows, view, setView }: Props) {
  const base = useMemo(() => applyFilters(rows, view.f, "stage"), [rows, view.f]);
  const dim = view.f.stage.length > 0;
  const phone = usePhone();
  if (phone)
    // Phones (mobile Phase 1): one row of six bars rising by step, never by count, the count inside; short names below.
    return (
      <div className={"ladder" + (dim ? " dim" : "")} role="group" aria-label="Stages">
        <div className="ladder-bars">
          {STAGES.map((s, i) => {
            const n = base.filter((c) => c.stage === s).length;
            return (
              <button
                key={s}
                className={"lad" + (n === 0 ? " zero" : "")}
                type="button"
                aria-pressed={view.f.stage.includes(s)}
                aria-label={`${STAGE_LABELS[s]}: ${n}`}
                title={`Show only ${STAGE_LABELS[s]}`}
                style={{ "--c": `var(--s${i})`, "--tc": `var(--t${i})`, height: `${40 + i * 9}px` } as React.CSSProperties}
                onClick={() => setView((v) => ({ ...v, f: { ...v.f, stage: oneStage(v.f.stage, s) } }))}
              >
                {n}
              </button>
            );
          })}
        </div>
        <div className="ladder-labels" aria-hidden="true">
          {STAGES.map((s) => (
            <span key={s}>{SHORT[s]}</span>
          ))}
        </div>
      </div>
    );
  return (
    <div className={"strip strip-stages" + (dim ? " dim" : "")} role="group" aria-label="Stages">
      {STAGES.map((s, i) => {
        const n = base.filter((c) => c.stage === s).length;
        const on = view.f.stage.includes(s);
        return (
          <button
            key={s}
            className={"seg" + (n === 0 ? " zero" : "")}
            type="button"
            aria-pressed={on}
            style={{ "--c": `var(--s${i})`, "--tc": `var(--t${i})` } as React.CSSProperties}
            title={`Show only ${STAGE_LABELS[s]}`}
            onClick={() => setView((v) => ({ ...v, f: { ...v.f, stage: oneStage(v.f.stage, s) } }))}
          >
            <span className="sn">{STAGE_LABELS[s]}</span>
            <span className="sc">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

/** PE team cards in peRank order. Counts apply every filter except the PE filter (SPEC §5.4). */
export function PeBar({ rows, view, setView }: Props) {
  const { team } = useStore();
  const [manage, setManage] = useState(false);
  const [reminders, setReminders] = useState(false);
  const names = useMemo(
    () => team.filter((t) => t.peRank !== null).sort((a, b) => a.peRank! - b.peRank!).map((t) => t.name),
    [team],
  );
  // Each person's count is all their deals on this tab, whatever stage is picked: picking them shows exactly these.
  const base = useMemo(() => applyFilters(rows, { ...view.f, stage: [] }, "pe"), [rows, view.f]);
  const dim = view.f.pe.length > 0;
  const phone = usePhone();
  if (phone)
    // Phones (mobile Phase 1): a row of chips; Manage and WhatsApp live in the top-bar menu.
    return names.length === 0 ? null : (
      <div className={"pe-chips" + (dim ? " dim" : "")} role="group" aria-label="PE team">
        {names.map((n) => {
          const cnt = base.filter((c) => c.pe.includes(n)).length;
          return (
            <button
              key={n}
              className="pe-chip"
              type="button"
              aria-pressed={view.f.pe.includes(n)}
              aria-label={`${n}: ${cnt}`}
              onClick={() => setView((v) => ({ ...v, f: { ...v.f, ...pickPeople(v.f, "pe", toggle(v.f.pe, n)) } }))}
            >
              <span className="av" aria-hidden="true">
                {initials(n)}
              </span>
              <span className="sn">{n.trim().split(/\s+/)[0]}</span>
              <span className="sc">{cnt}</span>
            </button>
          );
        })}
      </div>
    );
  return (
    <div className={"strip pe" + (dim ? " dim" : "")} role="group" aria-label="PE team">
      <div className="pe-lab">
        <span>PE team</span>
        <div className="pe-acts">
          <button type="button" onClick={() => setManage(true)}>
            Manage
          </button>
          <button type="button" onClick={() => setReminders(true)}>
            WhatsApp
          </button>
        </div>
      </div>
      {names.length === 0 ? (
        <div className="strip-empty">No PE team members yet. Use Manage to add names and set their order.</div>
      ) : (
        names.map((n) => {
          const cnt = base.filter((c) => c.pe.includes(n)).length;
          return (
            <button
              key={n}
              className="seg"
              type="button"
              aria-pressed={view.f.pe.includes(n)}
              title={`Show only ${n}’s companies`}
              onClick={() => setView((v) => ({ ...v, f: { ...v.f, ...pickPeople(v.f, "pe", toggle(v.f.pe, n)) } }))}
            >
              <span className="av" aria-hidden="true">
                {initials(n)}
              </span>
              <span className="sn">{n}</span>
              <span className="sc">{cnt}</span>
            </button>
          );
        })
      )}
      {manage && <ManageTeamModal initial={names} onClose={() => setManage(false)} />}
      {reminders && <RemindersModal onClose={() => setReminders(false)} />}
    </div>
  );
}
