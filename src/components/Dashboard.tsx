"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDashboard } from "@/actions/companies";
import { addNamesToTeam, namePools } from "@/lib/domain/team";
import type { CompanyRow, DashboardData } from "@/lib/domain/types";
import {
  SET_KEYS,
  activeFilterCount,
  applyFilters,
  withKept,
  defaultSortFor,
  TAB_LABELS,
  tabOf,
  TABS,
  filtersForTab,
  queryToView,
  sortsForTab,
  viewToQuery,
  thesisFromQuery,
  thesisQuery,
  readFromQuery,
  companyFromQuery,
  companyQuery,
  type Tab,
  type ViewState,
} from "@/lib/domain/view";
import { AddCompanyModal } from "./add/AddCompanyModal";
import { BankersView } from "./bankers/BankersView";
import { bankersFromQuery, bankersQuery, type BankerTarget, type FirmSort } from "@/lib/domain/bankers";
import { PeBar, StagesBar } from "./bars/Bars";
import { PortfolioBar } from "./bars/PortfolioBar";
import { MeetingsView } from "./portfolio/MeetingsView";
import { ResultsView } from "./results/ResultsView";
import { QuarterlyTracker } from "./portfolio/QuarterlyTracker";
import { Drawer, readFills } from "./drawer/Drawer";
import { Header } from "./shell/Header";
import { stepId, twoPanes } from "./phone/panes";
import { useCellLabels } from "./phone/useCellLabels";
import { TodayView } from "./phone/TodayView";
import { OfflineBanner, PullToRefresh } from "./phone/PhoneStatus";
import { DRAWER_TABS, StoreCtx, type DrawerTab, type Store } from "./store";
import { DealTable } from "./table/DealTable";
import { EventsView } from "./events/EventsView";
import { FundingView } from "./funding/FundingView";
import { periodFromQuery } from "@/lib/domain/fundingRange";
import { fundingQuery, regionFromQuery, type Region } from "@/lib/domain/fundingTaxonomy";
import { ThesisView } from "./thesis/ThesisView";
import { NumbersPage, numbersFromQuery, numbersQuery, type NumbersState } from "./numbers/NumbersPage";
import { Toolbar } from "./toolbar/Toolbar";
import { ToastProvider, useToast } from "./ui/toast";
import { useLayout } from "./phone/useLayout";
import { PhoneNav, type NavKey } from "./phone/PhoneNav";
import { PhoneMenu } from "./phone/PhoneMenu";
import { TapTips } from "./phone/TapTips";
import { FoldBar } from "./phone/FoldBar";
import { SHEET_POP, sheetsOpen } from "./ui/sheet";
import { isNewerBuild } from "@/lib/domain/build";
import { APP_UPDATED, isAppUpdated, failedSave } from "@/lib/domain/retry";

const SIDE_LABELS = { events: "Events", funding: "Funding", thesis: "Thesis", numbers: "Numbers" } as const;

const NONE_KEPT: ReadonlySet<string> = new Set();

export function Dashboard({ initial, query }: { initial: DashboardData; query: string }) {
  return (
    <ToastProvider>
      <Inner initial={initial} query={query} />
    </ToastProvider>
  );
}

function Inner({ initial, query }: { initial: DashboardData; query: string }) {
  const toast = useToast();
  const [companies, setCompanies] = useState(initial.companies);
  const [sectors, setSectors] = useState(initial.sectors);
  const [themes, setThemes] = useState(initial.themes);
  const [team, setTeam] = useState(initial.team);
  const [peMeta, setPeMeta] = useState(initial.peMeta);
  const [bankerLinks, setBankerLinks] = useState(initial.bankerLinks);
  // Pipeline tab sub-view (SPEC §15.23): Deals (the pipeline as it was) or Bankers, with a firm's or person's page.
  // What this login is shown (SPEC §3.2): a Research login has no Rejected, Thesis or Bankers, and a Scuttlebutt member
  // no Invested. A link to one of those opens Pipeline instead.
  const access = initial.access;
  const tabShown = (t: Tab) => (t === "rejected" ? access.rejected : t === "invested" || t === "ipo" ? access.invested : access.companies);
  const [pipeView, setPipeView] = useState<"deals" | "bankers">(() => (access.bankers && bankersFromQuery(query) ? "bankers" : "deals"));
  const [bankerPage, setBankerPage] = useState<BankerTarget | null>(() => bankersFromQuery(query)?.page ?? null);
  const [bankerSort, setBankerSort] = useState<FirmSort>(() => bankersFromQuery(query)?.sort ?? "sent");
  // "?view=bankers" is the Bankers view (SPEC §15.23), not the AI view filter that shares the key.
  const [view, setView] = useState<ViewState>(() => {
    // Nor is "?view=thesis": for a login without the Thesis it must not become an AI view filter that hides every row.
    const thesisLink = new URLSearchParams(query).get("view") === "thesis" || !!readFromQuery(query);
    const v = queryToView(bankersFromQuery(query) || thesisLink ? "" : query);
    // A link to a company that names no list goes back to the list the company is on.
    const linked = companyFromQuery(query);
    const co = linked && initial.companies.find((c) => c.id === linked.id);
    const named = (TABS as readonly string[]).includes(new URLSearchParams(query).get("tab") ?? "");
    if (co && !named && tabOf(co) !== v.tab) Object.assign(v, { tab: tabOf(co), sort: defaultSortFor(tabOf(co)) });
    return tabShown(v.tab) ? v : { ...v, tab: "pipeline" };
  });
  // The open company file (SPEC §10) and its tab. Old links and old tab names still land right.
  const [openId, setOpenId] = useState<string | null>(() => {
    const id = companyFromQuery(query)?.id;
    return id && initial.companies.some((c) => c.id === id) ? id : null;
  });
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(() => {
    const t = companyFromQuery(query)?.section;
    return t && (DRAWER_TABS as readonly string[]).includes(t) ? (t as DrawerTab) : "summary";
  });
  const [addOpen, setAddOpen] = useState(false);
  const [detailVersion, setDetailVersion] = useState(0);
  // Invested tab sub-view (SPEC §15).
  const [invView, setInvView] = useState<"portfolio" | "quarterly" | "meetings" | "results">("portfolio");
  // The company Results opens on, when opened from a company file (Numbers → Make result).
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  // The Events, Funding and Thesis tabs sit beside the company lists (SPEC §15.14, §15.16, §17.3). "?view=funding"
  // (the link in the WhatsApp funding notes) opens Funding; "?view=thesis&theme=T06" opens a theme page.
  const [sidePick, setSide] = useState<"events" | "funding" | "thesis" | "numbers" | null>(() => {
    const v = new URLSearchParams(query).get("view");
    return v === "funding" ? "funding" : v === "thesis" && access.thesis ? "thesis" : (v === "numbers" || v === "analyse") && numbersFromQuery(query) ? "numbers" : null;
  });
  // A login with no companies (SPEC §3.2) has Funding and Events only, wherever a link or a Back would land.
  const side = access.companies ? sidePick : sidePick === "events" ? "events" : "funding";
  const [themePage, setThemePage] = useState<string | null>(() => thesisFromQuery(query) ?? null);
  // A company's full-page numbers (SPEC §15.17): "?view=numbers&co=<id>&g=Q&from=…&to=…&t=pnl".
  const [numbers, setNumbers] = useState<NumbersState | null>(() => numbersFromQuery(query));
  // The Funding tab's region (SPEC §15.16.1): "?view=funding&region=us" keeps the US view on reload.
  const [fundingRegion, setFundingRegion] = useState<Region>(() => regionFromQuery(query));
  // And its period (SPEC §15.16.2): "&period=L90"; none = Last 3 months.
  const [fundingPeriod, setFundingPeriod] = useState<string | null>(() => periodFromQuery(query));

  // Phones, foldables and tablets (mobile Phase 0): the bottom bar or rail and the top-bar menu. Never keyed on the
  // layout, so a fold, unfold or rotation keeps the open company, tab, filters and drafts.
  const { layout, short, touch } = useLayout();
  const phone = layout !== "desk";
  const rail = phone && (layout === "expanded" || short);
  const [menuOpen, setMenuOpen] = useState(false);
  // Today and Pipeline both show the pipeline until the Today screen exists (mobile Phase 6).
  const [navPick, setNavPick] = useState<"today" | "pipeline">("pipeline");

  // Two panes (mobile Phase 3): the list stays on the left, the open company beside it. Up and down arrows step
  // through the list while a company is open (not while typing, in a sheet, or reading the file's body).
  const pane = twoPanes(layout, short) && !readFills(drawerTab, companies.find((c) => c.id === openId));
  useEffect(() => {
    if (!pane || !openId) return;
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as Element | null;
      if (t?.closest("input,textarea,select,[contenteditable],.pd-body,.sheet-root")) return;
      if (document.querySelector(".sheet-root, .modal-root")) return;
      const rows = Array.from(document.querySelectorAll<HTMLElement>("#app .dcards > li.drow[data-id]"));
      const next = stepId(
        rows.map((r) => r.dataset.id ?? ""),
        openId,
        e.key === "ArrowDown" ? 1 : -1,
      );
      if (!next) return;
      e.preventDefault();
      setOpenId(next);
      rows.find((r) => r.dataset.id === next)?.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [pane, openId]);

  // The pinned header's height, so sticky bars below it (the Invested switcher, mobile Phase 4) sit just under it.
  useEffect(() => {
    if (!phone) return;
    const top = document.querySelector<HTMLElement>("#app header.top");
    const app = document.getElementById("app");
    if (!top || !app || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => app.style.setProperty("--top-h", `${top.offsetHeight}px`));
    ro.observe(top);
    return () => ro.disconnect();
  }, [phone]);

  // Thesis tables on phones are stacked rows; each cell carries its column's name (mobile Phase 5).
  const appRef = useRef<HTMLDivElement>(null);
  useCellLabels(appRef, layout === "compact" && side === "thesis");

  // A phone opens on Today (mobile Phase 6): the first load in a browser tab, on a touch phone, from a plain link.
  // A reload, a link to a view or a company, a tablet and a computer open where they always did.
  useEffect(() => {
    if (layout !== "compact" || !touch) return;
    let first = false;
    try {
      first = !window.sessionStorage.getItem("pe-landed");
      window.sessionStorage.setItem("pe-landed", "1");
    } catch {
      // No storage: stay on the pipeline.
    }
    // Set once after the layout is known (the server renders the desktop), not derived from render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (first && !query) setNavPick("today");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout === "compact" && touch]);

  const rowsRef = useRef(companies);
  useEffect(() => {
    rowsRef.current = companies;
  }, [companies]);
  const pending = useRef(0);

  // Keep filters and sort (or the Thesis page) in the URL so a view can be shared. Switching a company's full page
  // between Numbers and Analyse is a step of its own in the history, so Back and Forward switch between them.
  const shownMode = useRef<string | null>(null);
  const writeUrl = useRef<() => void>(() => {});
  useEffect(() => {
    const list =
      side === "thesis"
        ? thesisQuery(themePage)
        : side === "numbers" && numbers
          ? numbersQuery(numbers)
          : side === "funding"
            ? fundingQuery(fundingRegion, fundingPeriod)
            : !side && view.tab === "pipeline" && pipeView === "bankers"
              ? bankersQuery(bankerPage, bankerSort)
              : viewToQuery(view);
    // On a computer the open company is in the address too, over the list it was opened from (SPEC §10). The drawer has
    // already added its own history entry (useBackClose), so this only names it: Back returns to the list in one step.
    const q = openId && !phone ? companyQuery(list, openId, drawerTab) : list;
    // Leaving a sheet's history entry (back, or closing it) lands on the entry below, which may hold an older query.
    writeUrl.current = () => {
      if (q !== window.location.search) window.history.replaceState(window.history.state, "", window.location.pathname + q);
    };
    const mode = side === "numbers" && numbers ? `${numbers.companyId}:${numbers.mode ?? "numbers"}` : null;
    const step = mode !== null && shownMode.current !== null && mode !== shownMode.current && mode.split(":")[0] === shownMode.current.split(":")[0];
    shownMode.current = mode;
    if (q === window.location.search) return;
    if (step) window.history.pushState(null, "", window.location.pathname + q);
    else window.history.replaceState(window.history.state, "", window.location.pathname + q);
  }, [view, side, themePage, numbers, fundingRegion, fundingPeriod, pipeView, bankerPage, bankerSort, openId, drawerTab, phone]);
  useEffect(() => {
    const onSheet = () => writeUrl.current();
    window.addEventListener(SHEET_POP, onSheet);
    return () => window.removeEventListener(SHEET_POP, onSheet);
  }, []);
  useEffect(() => {
    const onPop = () => {
      // Forward to a company that was closed with Back opens it again.
      const co = companyFromQuery(window.location.search);
      if (co && rowsRef.current.some((c) => c.id === co.id)) {
        setOpenId(co.id);
        if (co.section && (DRAWER_TABS as readonly string[]).includes(co.section)) setDrawerTab(co.section as DrawerTab);
        return;
      }
      const n = numbersFromQuery(window.location.search);
      if (!n) return;
      // Back from a sheet on the same page (mobile Phase 0) is not a step between Numbers and Analyse.
      if (shownMode.current === `${n.companyId}:${n.mode ?? "numbers"}`) return;
      shownMode.current = `${n.companyId}:${n.mode ?? "numbers"}`;
      setNumbers(n);
      setSide("numbers");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const syncRow = useCallback((row: CompanyRow) => {
    setCompanies((list) => {
      const i = list.findIndex((c) => c.id === row.id);
      if (i < 0) return [...list, row];
      const next = list.slice();
      next[i] = row;
      return next;
    });
  }, []);

  const putRow = useCallback(
    (row: CompanyRow) => {
      syncRow(row);
      setDetailVersion((v) => v + 1);
    },
    [syncRow],
  );

  const removeRow = useCallback((id: string) => {
    setCompanies((list) => list.filter((c) => c.id !== id));
  }, []);

  const addTeamNames = useCallback<Store["addTeamNames"]>((names, role, previous) => {
    if (names.length) setTeam((t) => addNamesToTeam(t, names, role, previous));
  }, []);

  // An old tab after a deploy (a phone keeps its tab for days): the server no longer has this page's actions.
  const [appUpdated, setAppUpdated] = useState(false);

  // Rows edited under the current filter stay shown until the filter or tab changes (withKept): the set belongs to
  // the filter it was made under, so a new filter starts empty without an effect.
  const filterKey = JSON.stringify([view.tab, view.f]);
  const filterKeyRef = useRef(filterKey);
  useEffect(() => {
    filterKeyRef.current = filterKey;
  }, [filterKey]);
  const [keptState, setKeptState] = useState<{ key: string; ids: ReadonlySet<string> }>(() => ({ key: "", ids: new Set() }));
  // Any filter change empties it, even back to the same filter (set during render, React's pattern for this).
  if (keptState.key !== filterKey && keptState.ids.size) setKeptState({ key: filterKey, ids: NONE_KEPT });
  const kept = keptState.key === filterKey ? keptState.ids : NONE_KEPT;
  const mutate = useCallback<Store["mutate"]>(
    async (id, patch, call) => {
      const before = rowsRef.current.find((c) => c.id === id);
      if (!before) return null;
      setKeptState((s) => {
        const key = filterKeyRef.current;
        if (s.key !== key) return { key, ids: new Set([id]) };
        return s.ids.has(id) ? s : { key, ids: new Set(s.ids).add(id) };
      });
      setCompanies((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      pending.current++;
      try {
        const r = await call();
        if (r.ok) {
          putRow(r.data);
          return r.data;
        }
        setCompanies((list) => list.map((c) => (c.id === id ? before : c)));
        toast(r.error);
        return null;
      } catch (e) {
        setCompanies((list) => list.map((c) => (c.id === id ? before : c)));
        // Say why (2026-12-22): a deploy since the page opened (only a reload saves again), offline, or no answer.
        if (isAppUpdated(e)) setAppUpdated(true);
        toast(failedSave(e).error);
        return null;
      } finally {
        pending.current--;
      }
    },
    [putRow, toast],
  );

  const setTab = useCallback((tab: Tab) => {
    setSide(null);
    setView((v) => {
      // Filters and sorts a tab doesn't show must not keep applying there (Invested hides Priority, Stage, Via).
      const shown = filtersForTab(tab);
      const f = { ...v.f, stage: [] as string[] };
      // The fund and "to confirm" choices are made on the Invested summary line, which IPO doesn't have.
      if (tab === "ipo") Object.assign(f, { fund: "", toConfirm: false });
      for (const k of SET_KEYS) if (!shown.includes(k)) f[k] = [];
      const sorts = sortsForTab(tab).map(([k]) => k);
      // Each tab opens on its own default sort (Rejected: date rejected, oldest first).
      const sort = tab !== v.tab || !sorts.includes(v.sort) ? defaultSortFor(tab) : v.sort;
      return { ...v, tab, f, sort };
    });
  }, []);

  // A link to a company this login can't see, or that was deleted, says so and shows the list.
  useEffect(() => {
    const co = companyFromQuery(query);
    if (co && !initial.companies.some((c) => c.id === co.id)) toast("This company is not in your lists.");
    // Once, for the address the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDrawer = useCallback((id: string, tab?: DrawerTab) => {
    // An Invested company's numbers open full page (SPEC §15.17), wherever the link comes from.
    if ((tab === "numbers" || tab === "mis") && rowsRef.current.find((c) => c.id === id)?.status === "INVESTED") {
      setOpenId(null);
      setNumbers({ companyId: id, entity: "", grain: "Q", from: null, to: null, tab: tab === "mis" ? "files" : "summary" });
      setSide("numbers");
      return;
    }
    setOpenId(id);
    if (tab) setDrawerTab(tab);
    // An Invested company opens on its Overview unless a link names a tab (2026-12-15).
    else if (rowsRef.current.find((c) => c.id === id)?.status === "INVESTED") setDrawerTab("overview");
    // The last tab used stays for the next company, but a read opens only when asked for.
    else setDrawerTab((t) => (t === "read" ? "summary" : t));
  }, []);

  /** Reloads everything; `detail` also makes an open company file refetch. */
  const load = useCallback(async (detail: boolean): Promise<"updated" | void> => {
    let gone = false;
    const r = await getDashboard().catch((e: unknown) => {
      gone = isAppUpdated(e);
      return null;
    });
    if (gone || (r && !r.ok && r.error === APP_UPDATED)) {
      setAppUpdated(true);
      return "updated";
    }
    if (!r?.ok || pending.current > 0) return;
    setCompanies(r.data.companies);
    setTeam(r.data.team);
    setSectors(r.data.sectors);
    setThemes(r.data.themes);
    setPeMeta(r.data.peMeta);
    setBankerLinks(r.data.bankerLinks);
    if (detail) setDetailVersion((v) => v + 1);
  }, []);
  const refresh = useCallback(async () => {
    await load(true);
  }, [load]);

  // Pick up other people's changes every minute (skipped while a save is in flight).
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden || pending.current > 0) return;
      void load(false);
    }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  // An old page (2026-12-22, the team): every minute, and on coming back to the tab, ask the server which build it
  // runs; a newer one shows the Reload bar at once, before any save fails. A failed check says nothing.
  useEffect(() => {
    let stop = false;
    const check = async () => {
      if (stop || document.hidden) return;
      const res = await fetch("/api/version", { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const body = (await res.json().catch(() => null)) as { build?: unknown } | null;
      if (!stop && isNewerBuild(body?.build)) setAppUpdated(true);
    };
    const t = setInterval(() => void check(), 60_000);
    const back = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);

  // Phones and tablets (mobile Phase 6): coming back to the app fetches what changed while it was away.
  useEffect(() => {
    if (!phone) return;
    const back = () => {
      if (document.visibilityState !== "visible" || pending.current > 0) return;
      // Back to a page a deploy has left behind: reload it, unless a sheet is open (something may be half typed).
      void load(true).then((u) => {
        if (u === "updated" && !sheetsOpen()) window.location.reload();
      });
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [phone, load]);

  const store: Store = useMemo(
    () => ({
      me: initial.me,
      access: initial.access,
      home: initial.home,
      companies,
      sectors,
      themes,
      team,
      pools: namePools(team),
      peMeta,
      bankerLinks,
      openBanker: (target) => {
        setOpenId(null);
        setTab("pipeline");
        setPipeView("bankers");
        setBankerPage(target);
        window.scrollTo({ top: 0 });
      },
      aiEnabled: initial.aiEnabled,
      maxUploadMb: initial.maxUploadMb,
      detailVersion,
      getRow: (id) => rowsRef.current.find((c) => c.id === id),
      putRow,
      syncRow,
      removeRow,
      mutate,
      kept,
      addTeamNames,
      setTeam,
      refresh,
      setSectors,
      setPeMeta,
      toast,
      openDrawer,
      openResults: (companyId) => {
        setOpenId(null);
        setResultsFor(companyId);
        setInvView("results");
        setTab("invested");
      },
      openNumbers: (companyId) => {
        setOpenId(null);
        setNumbers({ companyId, entity: "", grain: "Q", from: null, to: null, tab: "summary" });
        setSide("numbers");
      },
      openAdd: () => setAddOpen(true),
    }),
    [initial, companies, sectors, themes, team, peMeta, bankerLinks, detailVersion, putRow, syncRow, removeRow, mutate, kept, addTeamNames, refresh, toast, openDrawer, setTab],
  );

  const inTab = useMemo(() => companies.filter((c) => tabOf(c) === view.tab), [companies, view.tab]);
  // Everything we hold, listed or not: the Invested total, meetings and results cover both (SPEC §10.3).
  const held = useMemo(() => companies.filter((c) => c.status === "INVESTED"), [companies]);
  const counts = useMemo(
    () => {
      const n: Record<Tab, number> = { pipeline: 0, rejected: 0, invested: 0, ipo: 0 };
      for (const c of companies) n[tabOf(c)]++;
      return n;
    },
    [companies],
  );
  const shownList = useMemo(() => (phone && view.tab === "pipeline" ? withKept(inTab, applyFilters(inTab, view.f), kept) : []), [phone, inTab, view.f, view.tab, kept]);
  const bankersOn = view.tab === "pipeline" && pipeView === "bankers" && access.bankers;
  const showBars = view.tab === "pipeline" && counts.pipeline > 0 && !bankersOn;

  return (
    <StoreCtx.Provider value={store}>
      <div ref={appRef} id="app" data-layout={layout} data-short={short} data-touch={touch} data-nav={phone ? (rail ? "rail" : "bar") : undefined} data-pane={pane && openId ? "" : undefined}>
        <Header
          phone={
            phone
              ? {
                  onSearch: () => {
                    // The search lives in the list toolbar: go to a list that has one, then focus it.
                    const subView = view.tab === "invested" && held.length > 0 && invView !== "portfolio";
                    const hasToolbar = !side && !bankersOn && !subView;
                    if (side) setTab("pipeline");
                    else if (bankersOn) setPipeView("deals");
                    else if (subView) setInvView("portfolio");
                    setTimeout(() => document.querySelector<HTMLInputElement>(".toolbar .search input")?.focus(), hasToolbar ? 0 : 80);
                  },
                  onMenu: () => setMenuOpen(true),
                  menu: !rail,
                  search: access.companies,
                }
              : null
          }
        />
        {phone && (
          <PhoneNav
            rail={rail}
            showPipeline={access.companies}
            showPortfolio={access.invested}
            active={
              side === "funding"
                ? "funding"
                : side === "events"
                  ? "events"
                  : side
                    ? null
                    : view.tab === "invested" || view.tab === "ipo"
                      ? "portfolio"
                      : view.tab === "pipeline"
                        ? navPick
                        : null
            }
            onPick={(k: NavKey) => {
              setOpenId(null);
              if (k === "funding" || k === "events") setSide(k);
              else if (k === "portfolio") {
                setInvView("portfolio");
                setTab("invested");
              } else {
                setNavPick(k);
                setPipeView("deals");
                setTab("pipeline");
              }
              window.scrollTo({ top: 0 });
            }}
            onMenu={() => setMenuOpen(true)}
          />
        )}
        <nav className="tabs" role="tablist" aria-label="Lists">
          {/* IPO sits inside Invested, beside Portfolio (SPEC §10.3.1): the Invested count includes it. */}
          {TABS.filter((k) => k !== "ipo" && tabShown(k)).map((k) => (
            <button key={k} className="tab" role="tab" type="button" aria-selected={!side && (view.tab === k || (k === "invested" && view.tab === "ipo"))} onClick={() => setTab(k)}>
              {TAB_LABELS[k]}
              <span className="n">{k === "invested" ? counts.invested + counts.ipo : counts[k]}</span>
            </button>
          ))}
          <button className="tab" role="tab" type="button" aria-selected={side === "events"} onClick={() => setSide("events")}>
            Events
          </button>
          <button className="tab" role="tab" type="button" aria-selected={side === "funding"} onClick={() => setSide("funding")}>
            Funding
          </button>
          {access.thesis && (
            <button className="tab" role="tab" type="button" aria-selected={side === "thesis"} onClick={() => setSide("thesis")}>
              Thesis
            </button>
          )}
        </nav>
        {phone && navPick === "today" && !side && view.tab === "pipeline" ? (
          <TodayView
            onPipeline={() => {
              setNavPick("pipeline");
              window.scrollTo({ top: 0 });
            }}
            onEvents={() => setSide("events")}
          />
        ) : side === "events" ? (
          <EventsView />
        ) : side === "funding" ? (
          <FundingView region={fundingRegion} setRegion={setFundingRegion} period={fundingPeriod} setPeriod={setFundingPeriod} />
        ) : side === "thesis" && access.thesis ? (
          <ThesisView theme={themePage} setTheme={setThemePage} />
        ) : side === "numbers" && numbers ? (
          <NumbersPage state={numbers} setState={setNumbers} onBack={() => setTab(companies.some((c) => c.id === numbers.companyId && tabOf(c) === "ipo") ? "ipo" : "invested")} />
        ) : (
          <>
        {view.tab === "pipeline" && access.bankers && (
          <div className="seg-switch" role="tablist" aria-label="Pipeline views">
            {(
              [
                ["deals", "Deals"],
                ["bankers", "Bankers"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={pipeView === k}
                onClick={() => {
                  setPipeView(k);
                  setBankerPage(null);
                }}
              >
                {l}
              </button>
            ))}
          </div>
        )}
        {showBars && (
          <>
            <StagesBar rows={inTab} view={view} setView={setView} />
            {access.admin && <PeBar rows={inTab} view={view} setView={setView} />}
            {phone && <FoldBar live={shownList.length} dd={shownList.filter((c) => c.stage === "DUE_DILIGENCE").length} filters={activeFilterCount(view.f)} />}
          </>
        )}
        {(view.tab === "invested" || view.tab === "ipo") && (held.length > 0 || counts.ipo > 0) && (
          <div className={"seg-switch" + (phone ? " inv-seg" : "")} role="tablist" aria-label="Invested views">
            {(
              [
                ["portfolio", "Portfolio"],
                ["ipo", "IPO"],
                ["quarterly", phone ? "Quarterly" : "Quarterly tracker"],
                ["meetings", "Meetings"],
                ["results", "Results"],
              ] as const
            )
              .filter(([k]) => k === "portfolio" || k === "ipo" || held.length > 0)
              .map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={k === "ipo" ? view.tab === "ipo" : view.tab === "invested" && invView === k}
                  onClick={() => {
                    if (k === "ipo") return setTab("ipo");
                    setInvView(k);
                    if (view.tab !== "invested") setTab("invested");
                  }}
                >
                  {l}
                </button>
              ))}
          </div>
        )}
        {bankersOn ? (
          <BankersView page={bankerPage} setPage={setBankerPage} sort={bankerSort} setSort={setBankerSort} />
        ) : view.tab === "invested" && held.length > 0 && invView === "quarterly" ? (
          <QuarterlyTracker />
        ) : view.tab === "invested" && held.length > 0 && invView === "meetings" ? (
          <MeetingsView companies={held} />
        ) : view.tab === "invested" && held.length > 0 && invView === "results" ? (
          <ResultsView key={resultsFor ?? ""} companies={held} initialId={resultsFor} />
        ) : (
          <>
            {view.tab === "invested" && held.length > 0 && <PortfolioBar rows={held} view={view} setView={setView} />}
            <Toolbar rows={inTab} view={view} setView={setView} />
            <DealTable rows={inTab} view={view} setView={setView} openId={openId} />
          </>
        )}
          </>
        )}
      </div>
      <Drawer
        openId={openId}
        tab={drawerTab}
        setTab={setDrawerTab}
        onClose={() => setOpenId(null)}
        backTo={side ? SIDE_LABELS[side] : bankersOn ? "Bankers" : TAB_LABELS[view.tab]}
      />
      <TapTips on={touch} />
      {phone && <OfflineBanner />}
      {appUpdated && (
        <div className="offline-bar app-updated" role="status">
          A newer version of PE Desk is live. Please reload to use it.
          <button className="btn sm" type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )}
      {phone && touch && <PullToRefresh
          onRefresh={async () => {
            await load(true);
          }}
        />}
      <PhoneMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        rejectedCount={counts.rejected}
        onRejected={() => setTab("rejected")}
        onThesis={() => setSide("thesis")}
      />
      {addOpen && (
        <AddCompanyModal
          initialTarget={view.tab === "invested" ? "invested" : "pipeline"}
          openRejectedBulk={view.tab === "rejected"}
          onClose={() => setAddOpen(false)}
          onAdded={(target) => setView((v) => ({ ...v, tab: target }))}
        />
      )}
    </StoreCtx.Provider>
  );
}
