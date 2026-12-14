"use client";

import { useEffect, useRef, useState } from "react";

// Phones (mobile Phase 1): once the stage ladder and PE chips scroll under the header, a slim bar says what the list
// holds ("38 live · 6 in DD · 2 filters"); tapping it goes back to the top. The phone version of the desktop's folding
// stage bar. A zero-height marker after the PE row tells when they are out of sight; the bar is fixed, so showing it
// never moves the page.

export function FoldBar({ live, dd, filters }: { live: number; dd: number; filters: number }) {
  const mark = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  const [top, setTop] = useState(0);
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const el = mark.current;
      const head = document.querySelector("#app header.top");
      if (!el || !head) return;
      const bottom = Math.max(0, head.getBoundingClientRect().bottom);
      setTop(bottom);
      setFolded(el.getBoundingClientRect().top < bottom);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);
  const parts = [`${live} live`, `${dd} in DD`, ...(filters ? [`${filters} filter${filters > 1 ? "s" : ""}`] : [])];
  return (
    <>
      <div ref={mark} className="fold-mark" aria-hidden="true" />
      {folded && (
        <button type="button" className="fold-bar" style={{ top }} onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label={`${parts.join(", ")}. Back to the top`}>
          {parts.join(" · ")}
        </button>
      )}
    </>
  );
}
