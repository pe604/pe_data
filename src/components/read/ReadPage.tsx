"use client";

// A company's read as a full page (SPEC §17.10), inside the dashboard: the header and tabs stay, the company file's
// other sections open beside it. Phones show the read in the company sheet, which already fills the screen.
import { useEffect } from "react";
import type { CompanyRow } from "@/lib/domain/types";
import { ReadTab } from "../drawer/ReadTab";
import { useStore, type DrawerTab } from "../store";

const SECTIONS: [DrawerTab, string][] = [
  ["summary", "Summary"],
  ["read", "Read"],
  ["materials", "Materials"],
  ["comments", "Comments"],
  ["history", "History"],
];

export function ReadPage({ c, back, onBack }: { c: CompanyRow | undefined; back: string; onBack: () => void }) {
  const { openDrawer } = useStore();

  // Escape goes back, unless it closes something open above the page first.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".drawer.open, .pop, .modal-root, .sheet-root")) return;
      onBack();
    };
    // Before the listeners that close those, so one press never does both.
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [onBack]);

  return (
    <div className="pview rp">
      <div className="rp-head">
        <button className="linkbtn" type="button" onClick={onBack}>
          {back}
        </button>
        {c && (
          <>
            <h2 className="np-title">{c.name}</h2>
            <nav className="seg-switch" role="tablist" aria-label="Company file sections">
              {SECTIONS.map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={k === "read"} onClick={() => k !== "read" && openDrawer(c.id, k)}>
                  {l}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>
      <div className="rp-body">
        {c && c.status !== "INVESTED" ? (
          <ReadTab c={c} />
        ) : (
          <div className="empty">
            <h3>Read not found</h3>
            <p>{c ? "This company has been invested in. Its file is on Invested." : "This company is not in your lists."}</p>
          </div>
        )}
      </div>
    </div>
  );
}
