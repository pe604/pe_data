"use client";

import { useEffect, useState } from "react";

// Touch screens have no hover, so a title that carries real information (a figure's working, a note on a line, the
// reason for an AI view) would never show. On touch, tapping such an element shows its title in a small tip; the next
// tap or a scroll hides it. Buttons, links and fields are left alone: they act on the tap.

const INTERACTIVE = "button,a,input,select,textarea,label,summary,[role=button],[role=tab]";

export function TapTips({ on }: { on: boolean }) {
  const [tip, setTip] = useState<{ text: string; left: number; top: number } | null>(null);
  useEffect(() => {
    if (!on) return;
    const click = (e: MouseEvent) => {
      const t = e.target as Element | null;
      const el = t?.closest?.("[title]");
      if (!el || !(el instanceof HTMLElement) || el.closest(INTERACTIVE) || el.closest("svg")) {
        setTip(null);
        return;
      }
      const text = el.getAttribute("title")?.trim();
      if (!text) return;
      const r = el.getBoundingClientRect();
      const left = Math.max(16, Math.min(r.left, window.innerWidth - 336));
      const below = r.bottom + 8;
      setTip({ text, left, top: below + 60 > window.innerHeight ? Math.max(8, r.top - 52) : below });
    };
    const hide = () => setTip(null);
    document.addEventListener("click", click);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("scroll", hide, true);
    };
  }, [on]);
  if (!on || !tip) return null;
  return (
    <div className="tap-tip" role="status" style={{ left: tip.left, top: tip.top }}>
      {tip.text}
    </div>
  );
}
