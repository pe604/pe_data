import type { ActionResult } from "./types";

/** The wait before the one silent retry of a failed load. */
export const RETRY_DELAY_MS = 1500;

/** What a load that threw (network gone, server action unreachable) reports, the same as a failed read on the server. */
export const LOAD_THREW = "Couldn't load this. Try again.";

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Runs a read, and once more after `delayMs` if it fails. `stillWanted` is asked after each step: once it says no
 * (a newer company was opened, the panel was closed), the result is dropped and null comes back, so nothing stale
 * is shown. A thrown call counts as a failure.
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
    } catch {
      return { ok: false, error: LOAD_THREW };
    }
  };
  const first = await once();
  if (!stillWanted()) return null;
  if (first.ok) return first;
  await wait(delayMs);
  if (!stillWanted()) return null;
  const second = await once();
  return stillWanted() ? second : null;
}
