// Two panes (mobile Phase 3): on an unfolded foldable or a tablet the list stays on the left and the open company sits
// beside it, instead of covering the screen. Pure, so it can be unit-tested; the layout itself comes from useLayout().
import type { Layout } from "./useLayout";

/** True when the company file opens beside the list: medium and expanded, not a phone held sideways. */
export function twoPanes(layout: Layout, short: boolean): boolean {
  return (layout === "medium" || layout === "expanded") && !short;
}

/** The next or previous company for arrow keys in two panes; null at either end or when none is open. */
export function stepId(ids: readonly string[], openId: string | null, dir: 1 | -1): string | null {
  if (!openId) return null;
  const i = ids.indexOf(openId);
  if (i < 0) return null;
  return ids[i + dir] ?? null;
}

const DRAFT = "pe-draft:";

/** A comment draft kept for the tab's life, so a fold, rotation or reload never loses it. */
export function readDraft(key: string): string {
  try {
    return window.sessionStorage.getItem(DRAFT + key) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(key: string, text: string): void {
  try {
    if (text) window.sessionStorage.setItem(DRAFT + key, text);
    else window.sessionStorage.removeItem(DRAFT + key);
  } catch {
    // Private mode or storage full: the draft still lives in memory.
  }
}
