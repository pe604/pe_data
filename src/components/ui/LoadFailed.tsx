"use client";

/**
 * A load that failed twice (one silent retry first): says so where the content would be, with a Retry button,
 * instead of leaving a blank or stale panel under a toast. `bar` is the slim form, above content already shown.
 */
export function LoadFailed({ text, onRetry, bar = false }: { text: string; onRetry: () => void; bar?: boolean }) {
  return (
    <div className={bar ? "load-failed-bar" : "empty load-failed"} role="alert">
      <p>{text}</p>
      <button className="btn" type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
