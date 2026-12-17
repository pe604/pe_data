"use client";

import { IconMenu } from "../ui/icons";

// The phone, foldable and tablet navigation (mobile Phase 0): a bottom tab bar on compact and medium screens, a left
// rail on expanded ones and on a phone held sideways. Funding is a tab of its own, not in a menu.

export type NavKey = "today" | "pipeline" | "portfolio" | "funding" | "events";

const ICONS: Record<NavKey, React.ReactNode> = {
  today: (
    <svg viewBox="0 0 22 22" aria-hidden="true">
      <rect x="3.5" y="5" width="15" height="13.5" rx="2.5" />
      <path d="M3.5 9.5h15M8 3v4M14 3v4" />
    </svg>
  ),
  // The stage setback: six steps rising left to right.
  pipeline: (
    <svg viewBox="0 0 22 22" aria-hidden="true">
      <path d="M3 18.5h16M4.5 18.5v-3M8 18.5v-5M11.5 18.5v-7M15 18.5v-9M18 18.5V6" />
    </svg>
  ),
  portfolio: (
    <svg viewBox="0 0 22 22" aria-hidden="true">
      <path d="M11 3.5a7.5 7.5 0 1 0 7.5 7.5H11z" />
      <path d="M13.5 2.8a7.5 7.5 0 0 1 5.7 5.7h-5.7z" />
    </svg>
  ),
  funding: (
    <svg viewBox="0 0 22 22" aria-hidden="true">
      <path d="M3.5 17.5l5-5.5 3.5 3 6.5-8" />
      <path d="M14 7h4.5v4.5" />
    </svg>
  ),
  events: (
    <svg viewBox="0 0 22 22" aria-hidden="true">
      <path d="M11 19s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10z" />
      <circle cx="11" cy="9" r="2.2" />
    </svg>
  ),
};

const LABELS: Record<NavKey, string> = {
  today: "Today",
  pipeline: "Pipeline",
  portfolio: "Portfolio",
  funding: "Funding",
  events: "Events",
};

export function PhoneNav({
  active,
  onPick,
  rail,
  showPipeline,
  showPortfolio,
  onMenu,
}: {
  active: NavKey | null;
  onPick: (k: NavKey) => void;
  rail: boolean;
  /** False for a login with no companies: Funding and Events only (SPEC §3.2) */
  showPipeline: boolean;
  showPortfolio: boolean;
  onMenu: () => void;
}) {
  const keys: NavKey[] = [...(showPipeline ? (["today", "pipeline"] as const) : []), ...(showPortfolio ? (["portfolio"] as const) : []), "funding", "events"];
  return (
    <nav className={rail ? "pnav pnav-rail" : "pnav pnav-bar"} aria-label="Sections">
      {keys.map((k) => (
        <button key={k} type="button" className="pnav-item" aria-current={active === k ? "page" : undefined} onClick={() => onPick(k)}>
          {ICONS[k]}
          <span>{LABELS[k]}</span>
        </button>
      ))}
      {rail && (
        <button type="button" className="pnav-item pnav-menu" aria-haspopup="dialog" onClick={onMenu}>
          <IconMenu />
          <span>Menu</span>
        </button>
      )}
    </nav>
  );
}
