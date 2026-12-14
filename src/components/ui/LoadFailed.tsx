"use client";

import type { LoadFail } from "@/lib/domain/retry";

/**
 * A load that failed twice (one silent retry first): says so where the content would be, with a Retry button,
 * instead of leaving a blank or stale panel under a toast. `bar` is the slim form, above content already shown.
 * `kind` "updated": PE Desk was deployed since this tab opened, so the only fix is a reload (no retry).
 */
export function LoadFailed({ text, onRetry, bar = false, kind = "failed" }: { text: string; onRetry: () => void; bar?: boolean; kind?: LoadFail }) {
  const updated = kind === "updated";
  return (
    <div className={bar ? "load-failed-bar" : "empty load-failed"} role="alert">
      <p>{updated ? "PE Desk was updated." : text}</p>
      <button className="btn" type="button" onClick={updated ? () => window.location.reload() : onRetry}>
        {updated ? "Reload" : "Retry"}
      </button>
    </div>
  );
}
