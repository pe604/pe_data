import type { ActionResult } from "./types";

/** The wait before the one silent retry of a failed load. */
export const RETRY_DELAY_MS = 1500;

/** What a load that threw (network gone, server action unreachable) reports, the same as a failed read on the server. */
export const LOAD_THREW = "Couldn't load this. Try again.";

/**
 * The result when the server no longer has the action this page calls: PE Desk was deployed since the tab was
 * opened, and only a reload (new page code) fixes it. Never retried.
 */
export const APP_UPDATED = "PE Desk was updated.";

/** How a load ended for the panel: failed (Retry) or the app was updated (Reload). */
export type LoadFail = "failed" | "updated";
export const loadFail = (r: ActionResult<unknown>): LoadFail | null => (r.ok ? null : r.error === APP_UPDATED ? "updated" : "failed");

/**
 * True for the error Next throws in an old tab after a deploy: the server action's id is gone (UnrecognizedActionError,
 * "Server Action … was not found on the server"; the server logs "Failed to find Server Action").
 */
export function isAppUpdated(e: unknown): boolean {
  const err = e as { name?: unknown; message?: unknown } | null;
  if (!err || typeof err !== "object") return false;
  if (err.name === "UnrecognizedActionError") return true;
  return typeof err.message === "string" && /Server Action "?[^"]*"? was not found on the server|Failed to find Server Action/i.test(err.message);
}

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Runs a read, and once more after `delayMs` if it fails. `stillWanted` is asked after each step: once it says no
 * (a newer company was opened, the panel was closed), the result is dropped and null comes back, so nothing stale
 * is shown. A thrown call counts as a failure; a call to an action a deploy removed gives APP_UPDATED at once.
 */
export async function loadWithRetry<T>(
  load: () => Promise<ActionResult<T>>,
  stillWanted: () => boolean,
  delayMs: number = RETRY_DELAY_MS,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<ActionResult<T> | null> {
  const once = async (): Promise<ActionResult<T>> => {
    try {
      return await load();
    } catch (e) {
      return { ok: false, error: isAppUpdated(e) ? APP_UPDATED : LOAD_THREW };
    }
  };
  const first = await once();
  if (!stillWanted()) return null;
  // A deploy since the tab opened: a retry would fail the same way, only a reload helps.
  if (first.ok || first.error === APP_UPDATED) return first;
  await wait(delayMs);
  if (!stillWanted()) return null;
  const second = await once();
  return stillWanted() ? second : null;
}
