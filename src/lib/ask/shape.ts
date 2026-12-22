import "server-only";
import { STAGE_LABELS, type Stage } from "@/lib/domain/constants";
import { daysFor } from "@/lib/domain/dates";
import { FUNDS } from "@/lib/domain/portfolio";
import {
  highlightLabel,
  plainDeep,
  plainWords,
  SECOND_LOOK_LABELS,
  secondLook,
  STALE_LABELS,
  isMedium,
  VIEW_STAGE_LABELS,
  WAITING_LABELS,
  waitingReason,
  type SecondLook,
  type ViewStage,
  type WaitingReason,
} from "@/lib/domain/read";
import type { StoredThesisRow, ThemeOption } from "@/lib/domain/thesis";
import type { CompanyRow } from "@/lib/domain/types";
import type { FundingDealItem } from "@/lib/domain/funding";
import { TAB_LABELS, tabOf } from "@/lib/domain/view";
import { clip } from "./result";

// Pure shaping for the query layer (SPEC §18.2): every result is built here from named fields, never by spreading a
// database row, so a new column never leaves by accident. Unit-tested in tests/unit/askTools.test.ts.

/** Who set a company's priority: the team, the AI view (auto-P1, SPEC §17.9), or nobody. */
export type PrioritySetBy = "team" | "ai_view" | null;

/** Seconds between the "Read loaded … P1 by the AI view" note and the priority change it wrote (one transaction). */
const SAME_CHANGE_MS = 5_000;

/**
 * prioritySetBy from the company's priority and its latest priority change and auto-P1 note in History: "ai_view"
 * when the latest priority change is the one the AI view made, else "team"; null with no priority.
 */
export function prioritySetBy(priority: number | null, lastChange: Date | null, lastAuto: Date | null): PrioritySetBy {
  if (priority === null) return null;
  if (priority === 1 && lastAuto && (!lastChange || lastChange.getTime() - lastAuto.getTime() <= SAME_CHANGE_MS)) return "ai_view";
  return "team";
}

export type SetByMap = ReadonlyMap<string, PrioritySetBy>;

export interface AiViewOut {
  stage: ViewStage;
  label: string;
  reason: string | null;
  /** Why the read is out of date, or null */
  outOfDate: string | null;
}

/** Asking for MEDIUM finds every Medium, high or low; any other stage matches itself. */
const matchesStage = (stage: ViewStage | undefined, wanted: ViewStage) => !!stage && (stage === wanted || (wanted === "MEDIUM" && isMedium(stage)));

/** The AI view as the table shows it; null with no read, an earlier-format read, or while the view is hidden. */
export function aiViewOf(c: CompanyRow): AiViewOut | null {
  const r = c.read;
  if (!r || !r.stage || r.hidden) return null;
  return { stage: r.stage, label: VIEW_STAGE_LABELS[r.stage], reason: r.reason === null ? null : plainWords(r.reason), outOfDate: r.stale ? STALE_LABELS[r.stale] : null };
}

export const themeName = (themes: readonly ThemeOption[], code: string | null) => (code ? (themes.find((t) => t.code === code)?.name ?? null) : null);

export interface CompactRow {
  id: string;
  name: string;
  tab: string;
  sector: string | null;
  subSector: string | null;
  stage: string;
  priority: number | null;
  prioritySetBy: PrioritySetBy;
  aiView: AiViewOut | null;
  secondLook: string | null;
  highlights: string[];
  theme: { code: string; name: string | null } | null;
  people: { pe: string[]; research: string[]; via: string[] };
  dateReceived: string | null;
  days: number | null;
  rejectedOn?: string | null;
  rejectedBy?: string | null;
  rejectReason?: string | null;
  investedCr?: number | null;
  listedOn?: string;
  held?: boolean;
}

/** A company as the lists show it (list_companies, get_theme). */
export function compactRow(c: CompanyRow, themes: readonly ThemeOption[], setBy: SetByMap, today?: string): CompactRow {
  const why = secondLook({ status: c.status, priority: c.priority, stage: c.read?.stage ?? null });
  return {
    id: c.id,
    name: c.name,
    tab: TAB_LABELS[tabOf(c)],
    sector: c.sector,
    subSector: c.subSector,
    stage: STAGE_LABELS[c.stage],
    priority: c.priority,
    prioritySetBy: setBy.get(c.id) ?? (c.priority === null ? null : "team"),
    aiView: aiViewOf(c),
    secondLook: why ? SECOND_LOOK_LABELS[why] : null,
    highlights: c.highlights.map((h) => plainWords(highlightLabel(h))),
    theme: c.themeCode ? { code: c.themeCode, name: themeName(themes, c.themeCode) } : null,
    people: { pe: [...c.pe], research: [...c.research], via: [...c.via] },
    dateReceived: c.dateReceived,
    days: daysFor(c, today),
    ...(c.status === "REJECTED" ? { rejectedOn: c.exitAt, rejectedBy: c.rejectedBy, rejectReason: c.rejectReason } : {}),
    ...(c.status === "INVESTED" ? { investedCr: c.holding?.invested ?? null } : {}),
    ...(c.listedAt ? { listedOn: c.listedAt, held: c.status === "INVESTED" } : {}),
  };
}

/** The table's order: priority (unset last), then days waiting (longest first), then name. */
export const byPriorityThenDays = (today?: string) => (a: CompanyRow, b: CompanyRow) =>
  (a.priority ?? 9) - (b.priority ?? 9) || (daysFor(b, today) ?? -1) - (daysFor(a, today) ?? -1) || a.name.localeCompare(b.name);

const has = (hay: string | null | undefined, needle: string) => !!hay && hay.toLowerCase().includes(needle);

export interface CompanyFilter {
  tab: "Pipeline" | "Rejected" | "Invested" | "IPO";
  stage?: Stage;
  sector?: string;
  theme?: string;
  priority?: number | "none";
  person?: string;
  hasRead?: boolean;
  aiView?: ViewStage;
  text?: string;
}

/** list_companies' filters, applied to the rows of one tab. */
export function filterCompanies(rows: readonly CompanyRow[], f: CompanyFilter): CompanyRow[] {
  const sector = f.sector?.trim().toLowerCase();
  const person = f.person?.trim().toLowerCase();
  const text = f.text?.trim().toLowerCase();
  const theme = f.theme?.trim().toLowerCase();
  return rows.filter(
    (c) =>
      TAB_LABELS[tabOf(c)] === f.tab &&
      (!f.stage || c.stage === f.stage) &&
      (!sector || has(c.sector, sector)) &&
      (!theme || c.themeCode?.toLowerCase() === theme) &&
      (f.priority === undefined || (f.priority === "none" ? c.priority === null : c.priority === f.priority)) &&
      (!person || [...c.pe, ...c.research, ...c.via].some((n) => n.toLowerCase().includes(person))) &&
      (f.hasRead === undefined || !!c.read === f.hasRead) &&
      (!f.aiView || matchesStage(aiViewOf(c)?.stage, f.aiView)) &&
      (!text || has(c.name, text) || has(c.subSector, text) || has(c.sector, text)),
  );
}

export interface ListedItem {
  id: string;
  name: string;
  priority: number | null;
  prioritySetBy: PrioritySetBy;
  aiView: AiViewOut | null;
  why: string;
  days: number | null;
}

/** The Second look list (SPEC §17.9), in the Thesis tab's order. */
export function secondLookList(rows: readonly CompanyRow[], setBy: SetByMap, today?: string): ListedItem[] {
  return rows
    .flatMap((c) => {
      const why: SecondLook | null = secondLook({ status: c.status, priority: c.priority, stage: c.read?.stage ?? null });
      return why ? [{ c, why }] : [];
    })
    .sort((a, b) => byPriorityThenDays(today)(a.c, b.c))
    .map(({ c, why }) => ({ id: c.id, name: c.name, priority: c.priority, prioritySetBy: setBy.get(c.id) ?? (c.priority === null ? null : "team"), aiView: aiViewOf(c), why: SECOND_LOOK_LABELS[why], days: daysFor(c, today) }));
}

/** The "Waiting for a read" list (SPEC §17.3), in the Thesis tab's order. */
export function waitingList(rows: readonly CompanyRow[], today?: string): { id: string; name: string; priority: number | null; why: string; days: number | null }[] {
  return rows
    .flatMap((c) => {
      const why: WaitingReason | null = waitingReason(c);
      return why ? [{ c, why }] : [];
    })
    .sort((a, b) => byPriorityThenDays(today)(a.c, b.c))
    .map(({ c, why }) => ({ id: c.id, name: c.name, priority: c.priority, why: WAITING_LABELS[why], days: daysFor(c, today) }));
}

export interface Overview {
  byTab: Record<string, number>;
  pipelineByStage: Record<string, number>;
  pipelineAiView: Record<string, number>;
  secondLook: number;
  waitingForRead: number;
  thesisVersion: number | null;
  latestFundingNote: { period: string; kind: string; writtenOn: string } | null;
}

export function overviewOf(rows: readonly CompanyRow[], thesisVersion: number | null, note: Overview["latestFundingNote"]): Overview {
  const byTab: Record<string, number> = { Pipeline: 0, Rejected: 0, Invested: 0, IPO: 0 };
  const pipelineByStage: Record<string, number> = Object.fromEntries(Object.values(STAGE_LABELS).map((l) => [l, 0]));
  const pipelineAiView: Record<string, number> = { ...Object.fromEntries(Object.values(VIEW_STAGE_LABELS).map((l) => [l, 0])), "No read": 0 };
  let second = 0;
  let waiting = 0;
  for (const c of rows) {
    const tab = TAB_LABELS[tabOf(c)];
    byTab[tab] = (byTab[tab] ?? 0) + 1;
    if (c.status !== "PIPELINE") continue;
    const s = STAGE_LABELS[c.stage];
    pipelineByStage[s] = (pipelineByStage[s] ?? 0) + 1;
    const v = aiViewOf(c);
    const k = v ? v.label : "No read";
    pipelineAiView[k] = (pipelineAiView[k] ?? 0) + 1;
    if (secondLook({ status: c.status, priority: c.priority, stage: c.read?.stage ?? null })) second++;
    if (waitingReason(c)) waiting++;
  }
  return { byTab, pipelineByStage, pipelineAiView, secondLook: second, waitingForRead: waiting, thesisVersion, latestFundingNote: note };
}

export interface RejectionFilter {
  theme?: string;
  sector?: string;
  from?: string;
  to?: string;
  text?: string;
}

/** list_rejections: newest first. */
export function rejectionList(rows: readonly CompanyRow[], f: RejectionFilter, themes: readonly ThemeOption[]) {
  const sector = f.sector?.trim().toLowerCase();
  const text = f.text?.trim().toLowerCase();
  const theme = f.theme?.trim().toLowerCase();
  return rows
    .filter(
      (c) =>
        c.status === "REJECTED" &&
        (!theme || c.themeCode?.toLowerCase() === theme) &&
        (!sector || has(c.sector, sector)) &&
        (!f.from || (!!c.exitAt && c.exitAt >= f.from)) &&
        (!f.to || (!!c.exitAt && c.exitAt <= f.to)) &&
        (!text || has(c.name, text) || has(c.rejectReason, text) || has(c.subSector, text)),
    )
    .sort((a, b) => (b.exitAt ?? "").localeCompare(a.exitAt ?? "") || a.name.localeCompare(b.name))
    .map((c) => ({
      id: c.id,
      name: c.name,
      sector: c.sector,
      subSector: c.subSector,
      theme: c.themeCode ? { code: c.themeCode, name: themeName(themes, c.themeCode) } : null,
      rejectedOn: c.exitAt,
      rejectedBy: c.rejectedBy,
      stageAtExit: c.exitStage ? STAGE_LABELS[c.exitStage] : null,
      reason: c.rejectReason,
    }));
}

/** portfolio: Invested companies with the amount by fund, and totals by fund (₹ Cr). */
export function portfolioOf(rows: readonly CompanyRow[]) {
  const funds = [...FUNDS, "unset"] as const;
  const totals: Record<string, number> = Object.fromEntries(funds.map((f) => [f, 0]));
  const companies = rows
    .filter((c) => c.status === "INVESTED")
    .map((c) => {
      const h = c.holding;
      const byFund: Record<string, number> = {};
      for (const f of funds) {
        const v = h?.byFund[f] ?? 0;
        if (v) byFund[f === "unset" ? "Fund not set" : f] = v;
        totals[f] = Math.round(((totals[f] ?? 0) + v) * 100) / 100;
      }
      return { id: c.id, name: c.name, sector: c.sector, subSector: c.subSector, investedCr: h?.invested ?? null, byFundCr: byFund, rounds: h?.rounds ?? 0, firstInvested: h?.firstDate ?? null, listedOn: c.listedAt, directInvested: c.directInvested };
    })
    .sort((a, b) => (b.investedCr ?? 0) - (a.investedCr ?? 0) || a.name.localeCompare(b.name));
  const totalsByFund = Object.fromEntries(Object.entries(totals).filter(([, v]) => v).map(([k, v]) => [k === "unset" ? "Fund not set" : k, v]));
  return { unit: "INR crore", companies, totalsByFund, totalCr: Math.round(companies.reduce((a, c) => a + (c.investedCr ?? 0), 0) * 100) / 100 };
}

/** A funding round as the connector returns it (no sources' titles, no "deck seen" link to our own pipeline beyond the tab). */
export function fundingRow(d: FundingDealItem) {
  return {
    id: d.id,
    company: d.company,
    date: d.date,
    amountUsdM: d.amountUsdM,
    round: d.round,
    kind: d.kind,
    sector: d.sector,
    subSector: d.subSector,
    businessModel: d.businessModel,
    origin: d.origin,
    what: d.what,
    lead: d.lead,
    investors: [...d.investors],
    inOurList: d.ours,
    sources: d.sources.map((s) => ({ outlet: s.outlet, url: s.url })),
    ...(d.region === "US" ? { hq: d.hq, indiaPull: d.indiaPull, indiaNote: d.indiaNote } : {}),
  };
}

export interface FundingFilter {
  sector?: string;
  subSector?: string;
  businessModel?: string;
  includeFiled?: boolean;
}

/** funding's filters: Form D only rows ("Filed, not announced") only when asked for. Hidden rows never. */
export function filterFunding(deals: readonly FundingDealItem[], f: FundingFilter, themeDeals?: (d: FundingDealItem[]) => FundingDealItem[]): FundingDealItem[] {
  const sector = f.sector?.trim().toLowerCase();
  const sub = f.subSector?.trim().toLowerCase();
  const bm = f.businessModel?.trim().toLowerCase();
  const base = deals.filter(
    (d) =>
      !d.hidden &&
      (f.includeFiled || d.origin !== "FORM_D") &&
      (!sector || d.sector.toLowerCase().includes(sector)) &&
      (!sub || (d.subSector ?? "").toLowerCase().includes(sub)) &&
      (!bm || (d.businessModel ?? "").toLowerCase() === bm),
  );
  return themeDeals ? themeDeals(base) : base;
}

/** A thesis row as the Thesis tab shows it (plain words); only the fields of its kind, never the fit-era scores. */
export function thesisRowOut(r: StoredThesisRow) {
  const p = plainDeep(r);
  const base = { kind: p.kind, code: p.code, evidence: p.evidence };
  switch (p.kind) {
    case "PRINCIPLE":
      return { ...base, text: p.data.text };
    case "THEME":
      return {
        ...base,
        name: p.data.name,
        status: p.data.status,
        priority: p.data.priority,
        crossSector: p.data.crossSector,
        basis: p.data.basis,
        exceptions: p.data.exceptions,
        latestEvidence: p.data.latestEvidence,
        sectors: [...p.data.sectors],
        keywords: [...p.data.keywords],
      };
    case "FLAG":
      return { ...base, name: p.data.name, fact: p.data.fact, why: p.data.why };
    case "HIGHLIGHT":
      return { ...base, name: p.data.name, firesWhen: p.data.firesWhen, shownAs: p.data.shownAs };
    default:
      return null;
  }
}

/** At most `max` characters around the first match of `q` in `text` (case ignored), or null. */
export function snippet(text: string | null | undefined, q: string, max = 200): string | null {
  if (!text) return null;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const flat = (s: string) => s.replace(/\s+/g, " ");
  if (text.length <= max) return flat(text);
  const room = Math.max(0, max - q.length - 2);
  const start = Math.max(0, i - Math.floor(room / 2));
  const end = Math.min(text.length, start + max - 2);
  return clip(`${start > 0 ? "…" : ""}${flat(text.slice(start, end))}${end < text.length ? "…" : ""}`, max);
}

/** Every string inside a value, except links (for searching a read as the Read tab shows it). */
export function textsOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") {
    if (!/^https?:\/\//i.test(v)) out.push(v);
  } else if (Array.isArray(v)) for (const x of v) textsOf(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) textsOf(x, out);
  return out;
}
