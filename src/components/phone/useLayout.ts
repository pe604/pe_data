"use client";

import { useMemo, useSyncExternalStore } from "react";

// Which layout the dashboard uses (phones, foldables, tablets). Decided by width and pointer only, never by user agent:
//   compact  = width < 640, or width <= 760 with a mouse (phones, foldable cover screens, split view)
//   medium   = 640–839px with a touch screen (an unfolded small foldable)
//   expanded = 840–1199px with a touch screen (an unfolded large foldable, tablets up to 1199px)
//   desk     = everything else (a mouse at 761px+, any screen 1200px+): the desktop as it always was
// touch = (pointer: coarse); short = a height under 480px (a phone held sideways).
// The server renders "desk", so the first paint matches the desktop and hydration never mismatches.

export type Layout = "compact" | "medium" | "expanded" | "desk";
export type LayoutInfo = { layout: Layout; short: boolean; touch: boolean };

const QUERIES = {
  w640: "(min-width: 640px)",
  w761: "(min-width: 761px)",
  w840: "(min-width: 840px)",
  w1200: "(min-width: 1200px)",
  coarse: "(pointer: coarse)",
  short: "(max-height: 479px)",
} as const;
type Key = keyof typeof QUERIES;

/** The layout for a set of media query results (pure, so it can be unit-tested). */
export function layoutFor(m: Record<Key, boolean>): Layout {
  if (m.w1200) return "desk";
  if (!m.coarse) return m.w761 ? "desk" : "compact";
  if (!m.w640) return "compact";
  if (!m.w840) return "medium";
  return "expanded";
}

let lists: Record<Key, MediaQueryList> | null = null;
function mqls(): Record<Key, MediaQueryList> {
  lists ??= Object.fromEntries(Object.entries(QUERIES).map(([k, q]) => [k, window.matchMedia(q)])) as Record<Key, MediaQueryList>;
  return lists;
}

function subscribe(cb: () => void): () => void {
  const all = Object.values(mqls());
  all.forEach((l) => l.addEventListener("change", cb));
  return () => all.forEach((l) => l.removeEventListener("change", cb));
}

// A string snapshot, so React compares by value and an unchanged layout never re-renders.
function snapshot(): string {
  const l = mqls();
  const m = Object.fromEntries(Object.entries(l).map(([k, q]) => [k, q.matches])) as Record<Key, boolean>;
  return `${layoutFor(m)}|${m.short ? 1 : 0}|${m.coarse ? 1 : 0}`;
}
const serverSnapshot = () => "desk|0|0";

export function useLayout(): LayoutInfo {
  const s = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return useMemo(() => {
    const [layout, short, touch] = s.split("|");
    return { layout: layout as Layout, short: short === "1", touch: touch === "1" };
  }, [s]);
}

/** Any layout but the desktop: the phone shell, sheets and the bottom bar or rail. */
export function usePhone(): boolean {
  return useLayout().layout !== "desk";
}
