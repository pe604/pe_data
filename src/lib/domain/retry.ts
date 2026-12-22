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

/** What the person is told when they are offline: the call never left the device. */
export const OFFLINE = "You're offline, so nothing was sent. Reconnect, then try again.";

/**
 * Why a call threw, in words (2026-12-22, the team: a failure must say its reason). The browser could not get an
 * answer: PE Desk was updated since the page opened, the device is offline, or the server did not answer (restarting
 * after an update, or busy). `online` is navigator.onLine, passed in so this stays pure.
 */
export function whyFailed(e: unknown, what: "save" | "load", online: boolean): string {
  if (isAppUpdated(e)) return what === "save" ? "PE Desk was updated. Reload the page, then make that change again." : "PE Desk was updated. Reload the page.";
  if (!online) return what === "save" ? OFFLINE : "You're offline. Reconnect, then try again.";
  return what === "save"
    ? "PE Desk didn't answer, so this wasn't saved. It may be restarting: wait a minute and try again."
    : "PE Desk didn't answer. It may be restarting: wait a minute and try again.";
}

/** A thrown call as a failed result with its reason, for `action(...).catch(failedSave)`. */
export const failedSave = (e: unknown): { ok: false; error: string } => ({ ok: false, error: whyFailed(e, "save", isOnline()) });
export const failedLoad = (e: unknown): { ok: false; error: string } => ({ ok: false, error: whyFailed(e, "load", isOnline()) });
const isOnline = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false);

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
      return { ok: false, error: isAppUpdated(e) ? APP_UPDATED : whyFailed(e, "load", isOnline()) };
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
