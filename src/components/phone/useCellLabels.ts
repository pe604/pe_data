"use client";

import { useEffect } from "react";

/**
 * Phones (mobile Phase 5): tables under `ref` that match `selector` are drawn as stacked rows by CSS; each cell gets
 * its column's heading as `data-label` so it stays readable. Re-labels whenever the tables change. Does nothing off.
 */
export function useCellLabels(ref: React.RefObject<HTMLElement | null>, on: boolean, selector = "table.th-table") {
  useEffect(() => {
    const root = ref.current;
    if (!on || !root) return;
    const label = () => {
      for (const t of Array.from(root.querySelectorAll<HTMLTableElement>(selector))) {
        const heads = Array.from(t.querySelectorAll("thead th")).map((th) => th.textContent?.trim() ?? "");
        for (const tr of Array.from(t.querySelectorAll("tbody tr")))
          Array.from(tr.children).forEach((td, i) => {
            const want = heads[i] ?? "";
            if (td.getAttribute("data-label") !== want) td.setAttribute("data-label", want);
          });
      }
    };
    label();
    const mo = new MutationObserver(label);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [ref, on, selector]);
}
