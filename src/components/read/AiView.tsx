"use client";

// The AI view as shown (SPEC §17.10): the stage always written as text, in a chip that does not look like the
// priority chips (On hold and Unsure dashed). Never a number. Every string from a read is rendered as text.
import { STALE_LABELS, VIEW_STAGE_LABELS, viewHidden, type ViewStage } from "@/lib/domain/read";
import type { CompanyRow } from "@/lib/domain/types";

/** What the table and cards show while the team has not set a priority (SPEC §17.9). */
export const SET_PRIORITY_TO_SEE = "Set priority to see";

export function StageChip({ stage }: { stage: ViewStage }) {
  return <span className={`av-chip av-${stage.toLowerCase().replace("_", "-")}`}>{VIEW_STAGE_LABELS[stage]}</span>;
}

/**
 * The AI view cell (SPEC §17.10): the stage chip, the reason line beneath (two lines at most, the full line in the
 * title), an "Out of date" mark; "–" with no read; "Set priority to see" while the priority is unset; "Earlier format"
 * for a read loaded before the AI view existed. Opens the company file on the Read tab. Not editable here.
 */
export function AiViewCell({ c, open }: { c: CompanyRow; open: () => void }) {
  const r = c.read;
  const base = `AI view for ${c.name}`;
  if (!r) {
    return (
      <button type="button" className="av-cell" onClick={open} aria-label={`${base}: no read yet`}>
        <span className="ph">–</span>
      </button>
    );
  }
  if (viewHidden(c.priority)) {
    return (
      <button type="button" className="av-cell" onClick={open} aria-label={`${base}: set the priority to see it`}>
        <span className="av-hidden">{SET_PRIORITY_TO_SEE}</span>
      </button>
    );
  }
  if (!r.stage) {
    return (
      <button type="button" className="av-cell" onClick={open} aria-label={`${base}: earlier format, no AI view`}>
        <span className="av-hidden">Earlier format</span>
      </button>
    );
  }
  const stale = r.stale ? STALE_LABELS[r.stale] : null;
  return (
    <button
      type="button"
      className="av-cell"
      onClick={open}
      title={[r.reason, stale].filter(Boolean).join(" · ") || undefined}
      aria-label={`${base}: ${VIEW_STAGE_LABELS[r.stage]}${r.reason ? `. ${r.reason}` : ""}${stale ? `. Out of date: ${stale.toLowerCase()}` : ""}`}
    >
      <StageChip stage={r.stage} />
      {r.reason && <span className="av-reason">{r.reason}</span>}
      {stale && <small className="rd-stale">Out of date</small>}
    </button>
  );
}
