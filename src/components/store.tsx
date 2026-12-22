"use client";

import type { Access } from "@/lib/domain/access";
import type { HomeInfo } from "@/lib/domain/home";
import { createContext, useContext } from "react";
import type { BankerLinks, BankerTarget } from "@/lib/domain/bankers";
import type { PersonRole } from "@/lib/domain/constants";
import type { ThemeOption } from "@/lib/domain/thesis";
import type {
  ActionResult,
  CompanyRow,
  DashboardData,
  Me,
  SectorOption,
  TeamMemberOption,
} from "@/lib/domain/types";

/**
 * Company file tabs. Pipeline/Rejected: summary · read · materials · comments · history (read: SPEC §17.10).
 * Invested (SPEC §15.5): overview (where it opens) · numbers · updates · files (MIS files sit in Numbers, meetings in Updates, the deck
 * summary, comments and history in Files). "mis" and "meetings" are kept as aliases for links into those sections.
 * `normaliseTab` maps a tab to the equivalent one for the company's status.
 */
export const DRAWER_TABS = ["summary", "read", "materials", "comments", "history", "overview", "numbers", "analyse", "mis", "updates", "meetings", "files", "activity"] as const;
export type DrawerTab = (typeof DRAWER_TABS)[number];

export function normaliseTab(tab: DrawerTab, invested: boolean): DrawerTab {
  if (invested) {
    if (tab === "activity") return "files";
    // The default tab ("summary") opens an Invested company on its Overview (2026-12-15).
    if (tab === "summary") return "overview";
    if (tab === "materials" || tab === "comments" || tab === "history") return "files";
    if (tab === "read") return "overview";
    if (tab === "mis") return "numbers";
    if (tab === "meetings") return "updates";
    return tab;
  }
  if (tab === "files") return "materials";
  if (tab === "activity") return "comments";
  if (tab === "overview" || tab === "numbers" || tab === "analyse" || tab === "mis" || tab === "updates" || tab === "meetings") return "summary";
  return tab;
}

/**
 * The phone company sheet's four tabs (mobile Phase 2). Pipeline and Rejected: summary (Overview) · read · activity
 * (comments and history together) · materials (Files). Invested: overview · numbers · updates · files. Any older tab
 * name, from a link or the desktop, lands on the tab that now holds it.
 */
export function phoneTab(tab: DrawerTab, invested: boolean): DrawerTab {
  if (invested) {
    if (tab === "summary") return "overview";
    if (tab === "activity" || tab === "comments" || tab === "history" || tab === "materials") return "files";
    if (tab === "analyse" || tab === "mis") return "numbers";
    if (tab === "meetings") return "updates";
    if (tab === "read") return "overview";
    return tab;
  }
  if (tab === "comments" || tab === "history") return "activity";
  if (tab === "files") return "materials";
  if (tab === "summary" || tab === "read" || tab === "materials" || tab === "activity") return tab;
  return "summary";
}

export interface Store {
  me: Me;
  /** What this login is shown (SPEC §3.2). The server enforces the same rule; this only decides what is drawn. */
  access: Access;
  /** The Today screen's view and the team name this login stands for (SPEC §15.26) */
  home: HomeInfo;
  companies: CompanyRow[];
  sectors: SectorOption[];
  /** Current thesis themes in display order, including cross-sector ones (SPEC §17.3) */
  themes: ThemeOption[];
  team: TeamMemberOption[];
  /** Autofill names per field (PE and Research separate; Via = PE + Via names). */
  pools: Record<PersonRole, string[]>;
  peMeta: DashboardData["peMeta"];
  aiEnabled: boolean;
  maxUploadMb: number;
  /** Firms and people linked to deals, and Via names tied to a banker (SPEC §15.23). */
  bankerLinks: BankerLinks;
  /** Pipeline → Bankers on a firm's or person's page (closes the company file). */
  openBanker: (target: BankerTarget) => void;
  /** Bumps whenever a company changes, so the open drawer refetches its detail. */
  detailVersion: number;

  getRow: (id: string) => CompanyRow | undefined;
  /** Replace or insert a row from the server. */
  putRow: (row: CompanyRow) => void;
  /** Like putRow but doesn't bump detailVersion (used by the drawer after it fetched detail). */
  syncRow: (row: CompanyRow) => void;
  removeRow: (id: string) => void;
  /**
   * Optimistic update: applies `patch` now, runs `call`, then replaces the row with the
   * server's version, or rolls back and shows a toast on failure.
   */
  /** Rows edited under the current filter: they stay shown if the edit moved them out of it (withKept). */
  kept: ReadonlySet<string>;
  mutate: (
    id: string,
    patch: Partial<CompanyRow>,
    call: () => Promise<ActionResult<CompanyRow>>,
  ) => Promise<CompanyRow | null>;
  /** Optimistically add names to a field's list (and new PE names to the PE team bar). */
  addTeamNames: (names: string[], role: PersonRole, previous?: string[]) => void;
  setTeam: (team: TeamMemberOption[]) => void;
  /** Reload every row, the team and sectors from the server (after a change that touches many companies). */
  refresh: () => Promise<void>;
  setSectors: (s: SectorOption[]) => void;
  setPeMeta: (m: DashboardData["peMeta"]) => void;
  toast: (msg: string, action?: { label: string; run: () => void }) => void;
  openDrawer: (id: string, tab?: DrawerTab) => void;
  /** Invested → Results on this company (closes the company file). */
  openResults: (companyId: string) => void;
  /** The full-page numbers view of a company (SPEC §15.17; closes the company file). */
  openNumbers: (companyId: string) => void;
  /** The full-page read of a company (SPEC §17.10; closes the company file). Phones show it in the company sheet. */
  openAdd: () => void;
}

export const StoreCtx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(StoreCtx);
  if (!s) throw new Error("useStore outside provider");
  return s;
}
