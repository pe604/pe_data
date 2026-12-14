"use client";

// Phones and tablets (mobile Phase 6): an offline banner, and pull to refresh at the top of the page.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** "You're offline" while the device has no connection; nothing otherwise. */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div className="offline-bar" role="status">
      You&apos;re offline. Changes won&apos;t save until you&apos;re back online.
    </div>
  );
}

const PULL = 72;

/** Pull down from the very top of the page to reload the dashboard. Touch only; the indicator follows the finger. */
export function PullToRefresh({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef<number | null>(null);
  const refresh = useRef(onRefresh);
  const pullRef = useRef(0);
  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const down = (e: TouchEvent) => {
      // Only from the top of the page, and never from inside a sheet, the company file or a scrolling box.
      const t = e.target as Element | null;
      if (window.scrollY > 0 || t?.closest(".sheet-root,.drawer,.pnav,input,textarea,select")) {
        start.current = null;
        return;
      }
      start.current = e.touches[0]?.clientY ?? null;
    };
    const move = (e: TouchEvent) => {
      if (start.current === null) return;
      const dy = (e.touches[0]?.clientY ?? 0) - start.current;
      const v = dy > 0 && window.scrollY <= 0 ? Math.min(dy * 0.5, PULL * 1.4) : 0;
      pullRef.current = v;
      setPull(v);
    };
    const up = async () => {
      if (start.current === null) return;
      start.current = null;
      const go = pullRef.current >= PULL;
      pullRef.current = 0;
      setPull(0);
      if (!go) return;
      setBusy(true);
      try {
        await refresh.current();
      } finally {
        setBusy(false);
      }
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    window.addEventListener("touchcancel", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, []);

  if (!pull && !busy) return null;
  return (
    <div className={"ptr" + (busy ? " busy" : "") + (pull >= PULL ? " ready" : "")} style={{ height: busy ? 44 : pull }} role="status" aria-live="polite">
      <span>{busy ? "Refreshing…" : pull >= PULL ? "Release to refresh" : "Pull to refresh"}</span>
    </div>
  );
}
