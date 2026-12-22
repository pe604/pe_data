// Filtering, sorting and URL state for the dashboard (SPEC §5, §6.2). Pure and client-safe.
import { STAGES, stageIndex, type Stage, type Status } from "./constants";
import { daysFor, todayISO } from "./dates";
import { emptyTypeByFund, FUNDS, type Fund } from "./portfolio";
import { viewHidden } from "./read";
import type { CompanyRow } from "./types";

export const TABS = ["pipeline", "rejected", "invested", "ipo"] as const;
export type Tab = (typeof TABS)[number];
export const TAB_LABELS: Record<Tab, string> = { pipeline: "Pipeline", rejected: "Rejected", invested: "Invested", ipo: "IPO" };
const STATUS_TAB: Record<Status, Tab> = { PIPELINE: "pipeline", REJECTED: "rejected", INVESTED: "invested", LISTED: "ipo" };

/** The tab a company sits on (SPEC §10.3): a listed company we hold is still INVESTED, and shows on IPO. */
export const tabOf = (c: { status: Status; listedAt: string | null }): Tab =>
  c.status === "INVESTED" && c.listedAt ? "ipo" : STATUS_TAB[c.status];

export type SetKey = "priority" | "stage" | "sector" | "view" | "theme" | "highlight" | "pe" | "research" | "via" | "onedrive";
export const SET_KEYS: SetKey[] = ["priority", "stage", "sector", "view", "theme", "highlight", "pe", "research", "via", "onedrive"];
/** Theme filter value for companies without a theme (SPEC §17.10). */
export const NO_THEME = "none";
/** AI view filter value for companies without a read (SPEC §17.10). */
export const NO_READ = "none";

export interface Filters {
  q: string;
  from: string;
  to: string;
  priority: string[]; // "1".."5" | "unset"
  stage: string[]; // Stage values
  sector: string[]; // sector names
  view: string[]; // AI view stages | "none" (no read)
  theme: string[]; // theme codes | "none"
  highlight: string[]; // highlight codes: H01 sweet spot, H02 priority theme
  pe: string[];
  research: string[];
  via: string[];
  onedrive: string[]; // "linked" | "missing"
  /** Invested tab: one fund's view ("" = all funds). SPEC §15.1, 2026-12-02 */
  fund: string;
  /** Invested tab: only companies with rounds whose type isn't confirmed ("N rounds to confirm", SPEC §15.1). */
  toConfirm: boolean;
}

export const emptyFilters = (): Filters => ({
  q: "",
  from: "",
  to: "",
  priority: [],
  stage: [],
  sector: [],
  view: [],
  theme: [],
  highlight: [],
  pe: [],
  research: [],
  via: [],
  onedrive: [],
  fund: "",
  toConfirm: false,
});

/**
 * One fund's view of an invested company (SPEC §15.1, 2026-12-02): its holding becomes that fund's money alone, so the
 * Invested column, the sort, the totals and the allocation chart all show that fund. Null when the fund put nothing in.
 * Other companies are left as they are.
 */
export function inFund(c: CompanyRow, fund: string): CompanyRow | null {
  if (!fund || c.status !== "INVESTED") return c;
  if (!(FUNDS as readonly string[]).includes(fund)) return c;
  const f = fund as Fund;
  const amount = c.holding?.byFund[f] ?? 0;
  if (!c.holding || amount <= 0) return null;
  const byFund = { Hedgehogs: 0, Sambhav: 0, Other: 0, unset: 0, [f]: amount };
  const typeByFund = { ...emptyTypeByFund(), [f]: c.holding.typeByFund[f] };
  return { ...c, holding: { ...c.holding, invested: amount, byFund, byType: c.holding.typeByFund[f], typeByFund, unconfirmed: c.holding.unconfirmedByFund[f] } };
}

export const SORTS = [
  ["priority", "Priority 1 → 5"],
  ["priority-desc", "Priority 5 → 1"],
  ["date-new", "Newest received"],
  ["date-old", "Oldest received"],
  ["days-most", "Most days waiting"],
  ["days-least", "Fewest days waiting"],
  ["stage", "Stage, earliest first"],
  ["stage-rev", "Stage, latest first"],
  ["name-az", "Company A–Z"],
  ["name-za", "Company Z–A"],
  ["sector-az", "Sector A–Z"],
  ["sector-za", "Sector Z–A"],
  ["amount-high", "Invested, highest first"],
  ["amount-low", "Invested, lowest first"],
  ["first-new", "First invested, newest first"],
  ["first-old", "First invested, oldest first"],
  ["rejected-old", "Date rejected, oldest first"],
  ["rejected-new", "Date rejected, newest first"],
  ["listed-new", "Listed, newest first"],
  ["listed-old", "Listed, oldest first"],
] as const;
export type SortKey = (typeof SORTS)[number][0];
export const DEFAULT_SORT: SortKey = "priority";

const ONLY: Record<string, readonly Tab[]> = { amount: ["invested", "ipo"], first: ["invested"], rejected: ["rejected"], listed: ["ipo"] };

/**
 * Sorts offered per tab. Invested has no priority/stage/date-received/days (it sorts by amount and first investment);
 * "Date rejected" is Rejected-only, the listing date IPO-only.
 */
export function sortsForTab(tab: Tab): (typeof SORTS)[number][] {
  return SORTS.filter(([k]) => {
    const group = k.split("-")[0];
    if (ONLY[group]) return ONLY[group].includes(tab);
    if (tab === "invested" || tab === "ipo") return !["priority", "stage", "date", "days"].includes(group);
    return true;
  });
}

/** Default sort per tab: Pipeline by priority, Rejected by date rejected (oldest first), Invested by amount, IPO by listing date. */
export const defaultSortFor = (tab: Tab): SortKey => (tab === "rejected" ? "rejected-old" : tab === "invested" ? "amount-high" : tab === "ipo" ? "listed-new" : DEFAULT_SORT);
/** Filter buttons shown per tab. */
export function filtersForTab(tab: Tab): SetKey[] {
  // Highlights are a Pipeline filter only; the AI view is on Pipeline and Rejected (SPEC §17.10).
  if (tab === "invested" || tab === "ipo") return SET_KEYS.filter((k) => k !== "priority" && k !== "stage" && k !== "via" && k !== "highlight" && k !== "view");
  return tab === "pipeline" ? [...SET_KEYS] : SET_KEYS.filter((k) => k !== "highlight");
}

/** Column header → [first click, second click]. */
export const HEADER_SORTS: Record<string, [SortKey, SortKey]> = {
  co: ["name-az", "name-za"],
  sector: ["sector-az", "sector-za"],
  stage: ["stage", "stage-rev"],
  pri: ["priority", "priority-desc"],
  date: ["date-new", "date-old"],
  days: ["days-most", "days-least"],
  amount: ["amount-high", "amount-low"],
  first: ["first-new", "first-old"],
  listed: ["listed-new", "listed-old"],
};

export function activeFilterCount(f: Filters): number {
  return (
    (f.q ? 1 : 0) +
    (f.from || f.to ? 1 : 0) +
    SET_KEYS.reduce((n, k) => n + f[k].length, 0)
  );
}

/**
 * The filtered list plus the rows edited since this filter was set that no longer match it (2026-12-22, the team:
 * assigning PE moves a Not Assigned deal to Call Pending, and the row must not vanish before Research is assigned).
 * They stay until the filter or tab changes. Order of `all` is kept for them; the caller sorts.
 */
export function withKept(all: readonly CompanyRow[], filtered: CompanyRow[], kept: ReadonlySet<string>): CompanyRow[] {
  if (!kept.size) return filtered;
  const shown = new Set(filtered.map((c) => c.id));
  const extra = all.filter((c) => kept.has(c.id) && !shown.has(c.id));
  return extra.length ? [...filtered, ...extra] : filtered;
}

/**
 * The filter change for picking people in PE, Research or Via (2026-12-22, the team: a chosen person's companies
 * must all show). Adding a person clears the stage selection, which would otherwise hide their deals in other stages;
 * a stage picked afterwards still narrows them. Removing a person changes nothing else.
 */
export function pickPeople(f: Filters, k: "pe" | "research" | "via", sel: string[]): Partial<Filters> {
  const added = sel.some((n) => !f[k].includes(n));
  return added ? { [k]: sel, stage: [] } : { [k]: sel };
}

/** Apply every filter except `skip` (for cross-filtered bar counts). On the IPO tab the dates are listing dates. */
export function applyFilters(list: CompanyRow[], f: Filters, skip?: "stage" | "pe" | null, tab?: Tab): CompanyRow[] {
  let out = f.fund ? list.map((c) => inFund(c, f.fund)).filter((c): c is CompanyRow => c !== null) : list;
  if (f.toConfirm) out = out.filter((c) => c.status !== "INVESTED" || (c.holding?.unconfirmed ?? 0) > 0);
  if (f.q) {
    const q = f.q.toLowerCase();
    out = out.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.sector ?? "").toLowerCase().includes(q) ||
        (c.subSector ?? "").toLowerCase().includes(q) ||
        c.commentSearch.includes(q) ||
        (c.rejectReason ?? "").toLowerCase().includes(q),
    );
  }
  // Date filter: date received, the first investment date for Invested companies, or the listing date on the IPO tab.
  const when = (c: CompanyRow) => (tab === "ipo" ? c.listedAt : c.status === "INVESTED" ? (c.holding?.firstDate ?? null) : c.dateReceived);
  if (f.from) out = out.filter((c) => (when(c) ?? "") >= f.from && !!when(c));
  if (f.to) out = out.filter((c) => !!when(c) && (when(c) ?? "") <= f.to);
  if (f.priority.length) out = out.filter((c) => f.priority.includes(c.priority ? String(c.priority) : "unset"));
  if (skip !== "stage" && f.stage.length) out = out.filter((c) => f.stage.includes(c.stage));
  if (f.sector.length) out = out.filter((c) => f.sector.includes(c.sector ?? ""));
  // The AI view filter matches only views that are shown: a hidden view (priority unset, §17.9) is not revealed by it.
  if (f.view.length) out = out.filter((c) => (c.read ? !viewHidden(c.priority) && !!c.read.stage && f.view.includes(c.read.stage) : f.view.includes(NO_READ)));
  if (f.theme.length) out = out.filter((c) => f.theme.includes(c.themeCode ?? NO_THEME));
  if (f.highlight.length) out = out.filter((c) => c.highlights.some((h) => f.highlight.includes(h.code)));
  if (f.onedrive.length) out = out.filter((c) => f.onedrive.includes(c.oneDriveUrl ? "linked" : "missing"));
  for (const k of ["pe", "research", "via"] as const) {
    if (k === "pe" && skip === "pe") continue;
    if (f[k].length) out = out.filter((c) => c[k].some((n) => f[k].includes(n)));
  }
  return out;
}

/** Stage shown for sorting: the exit stage for exited companies, direct-invested last. */
function sortStage(c: CompanyRow): number {
  if (c.status === "PIPELINE") return stageIndex(c.stage);
  if (c.directInvested) return STAGES.length;
  return stageIndex(c.exitStage ?? c.stage);
}

export function sortRows(list: CompanyRow[], s: SortKey, today = todayISO()): CompanyRow[] {
  const out = list.slice();
  const newest = (a: CompanyRow, b: CompanyRow) => (b.dateReceived ?? "").localeCompare(a.dateReceived ?? "");
  const pr = (c: CompanyRow, desc: boolean) => (c.priority ? (desc ? 6 - c.priority : c.priority) : 9);
  // Blank values always last, whichever direction.
  const blanksLast = <T>(get: (c: CompanyRow) => T | null, cmp: (x: T, y: T) => number) =>
    (a: CompanyRow, b: CompanyRow) => {
      const x = get(a);
      const y = get(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return cmp(x, y);
    };
  const str = (x: string, y: string) => x.localeCompare(y, undefined, { sensitivity: "base" });
  const num = (x: number, y: number) => x - y;
  const days = (c: CompanyRow) => daysFor(c, today);
  switch (s) {
    case "priority":
      return out.sort((a, b) => pr(a, false) - pr(b, false) || newest(a, b));
    case "priority-desc":
      return out.sort((a, b) => pr(a, true) - pr(b, true) || newest(a, b));
    case "date-new":
      return out.sort(blanksLast((c) => c.dateReceived, (x, y) => y.localeCompare(x)));
    case "date-old":
      return out.sort(blanksLast((c) => c.dateReceived, (x, y) => x.localeCompare(y)));
    case "days-most":
      return out.sort(blanksLast(days, (x, y) => y - x));
    case "days-least":
      return out.sort(blanksLast(days, num));
    case "stage":
      return out.sort((a, b) => sortStage(a) - sortStage(b));
    case "stage-rev":
      return out.sort((a, b) => sortStage(b) - sortStage(a));
    case "name-az":
      return out.sort((a, b) => str(a.name, b.name));
    case "name-za":
      return out.sort((a, b) => str(b.name, a.name));
    case "sector-az":
      return out.sort(blanksLast((c) => c.sector || null, str));
    case "sector-za":
      return out.sort(blanksLast((c) => c.sector || null, (x, y) => str(y, x)));
    case "amount-high":
      return out.sort(blanksLast((c) => c.holding?.invested ?? null, (x, y) => y - x));
    case "amount-low":
      return out.sort(blanksLast((c) => c.holding?.invested ?? null, num));
    case "first-new":
      return out.sort(blanksLast((c) => c.holding?.firstDate ?? null, (x, y) => y.localeCompare(x)));
    case "first-old":
      return out.sort(blanksLast((c) => c.holding?.firstDate ?? null, (x, y) => x.localeCompare(y)));
    case "rejected-old":
      return out.sort(blanksLast((c) => c.exitAt, (x, y) => x.localeCompare(y)));
    case "rejected-new":
      return out.sort(blanksLast((c) => c.exitAt, (x, y) => y.localeCompare(x)));
    case "listed-new":
      return out.sort(blanksLast((c) => c.listedAt, (x, y) => y.localeCompare(x)));
    case "listed-old":
      return out.sort(blanksLast((c) => c.listedAt, (x, y) => x.localeCompare(y)));
  }
  return out;
}

// ─── URL state ───────────────────────────────────────────────────────────────

/** The Thesis tab's address (SPEC §17.3, §17.4): `?view=thesis`, plus `&theme=T06` on a theme page. */
export function thesisQuery(theme: string | null): string {
  return theme ? `?view=thesis&theme=${encodeURIComponent(theme)}` : "?view=thesis";
}

/** The theme page asked for by the URL: undefined when the URL is not the Thesis tab, null for the theme list. */
export function thesisFromQuery(search: string | URLSearchParams): string | null | undefined {
  const p = typeof search === "string" ? new URLSearchParams(search) : search;
  if (p.get("view") !== "thesis") return undefined;
  const t = p.get("theme");
  return t && /^[A-Za-z0-9:_-]{1,20}$/.test(t) ? t : null;
}

/** The address of an open company file (SPEC §10): the list underneath, plus "co=<id>&sec=read". */
export function companyQuery(list: string, companyId: string, section: string): string {
  const p = new URLSearchParams(list);
  p.set("co", companyId);
  p.set("sec", section);
  return "?" + p.toString();
}

/**
 * The company file an address opens: "co" and "sec" (above), the older "?open=<id>&tab=comments" (Copy link on phones)
 * and "?view=read&co=<id>". The full-page numbers have their own "co" and are not a company file.
 */
export function companyFromQuery(search: string): { id: string; section: string | null } | null {
  const p = new URLSearchParams(search);
  const read = readFromQuery(search);
  if (read) return { id: read, section: "read" };
  const open = p.get("open");
  if (open) return { id: open, section: p.get("tab") };
  const co = p.get("co");
  if (!co || p.get("view") === "numbers" || p.get("view") === "analyse") return null;
  return { id: co, section: p.get("sec") };
}

/** The older address of a read: "?view=read&co=<id>". */
export function readFromQuery(search: string): string | null {
  const p = new URLSearchParams(search);
  const co = p.get("co");
  return p.get("view") === "read" && co && /^[A-Za-z0-9_-]{1,40}$/.test(co) ? co : null;
}

export interface ViewState {
  tab: Tab;
  sort: SortKey;
  f: Filters;
}

export function viewToQuery(v: ViewState): string {
  const p = new URLSearchParams();
  if (v.tab !== "pipeline") p.set("tab", v.tab);
  if (v.sort !== defaultSortFor(v.tab)) p.set("sort", v.sort);
  if (v.f.q) p.set("q", v.f.q);
  if (v.f.from) p.set("from", v.f.from);
  if (v.f.to) p.set("to", v.f.to);
  if (v.f.fund) p.set("fund", v.f.fund);
  if (v.f.toConfirm) p.set("confirm", "1");
  for (const k of SET_KEYS) for (const x of v.f[k]) p.append(k, x);
  const s = p.toString();
  return s ? "?" + s : "";
}

export function queryToView(search: string | URLSearchParams): ViewState {
  const p = typeof search === "string" ? new URLSearchParams(search) : search;
  const tab = TABS.find((t) => t === p.get("tab")) ?? "pipeline";
  const allowed = sortsForTab(tab).map(([k]) => k);
  const sort = allowed.find((k) => k === p.get("sort")) ?? defaultSortFor(tab);
  const f = emptyFilters();
  f.q = p.get("q") ?? "";
  f.from = p.get("from") ?? "";
  f.to = p.get("to") ?? "";
  f.fund = (FUNDS as readonly string[]).find((x) => x === p.get("fund")) ?? "";
  f.toConfirm = p.get("confirm") === "1";
  for (const k of SET_KEYS) f[k] = p.getAll(k);
  f.stage = f.stage.filter((s) => (STAGES as readonly string[]).includes(s)) as Stage[];
  return { tab, sort, f };
}
