// Bankers (SPEC §15.23): firms, their people and the deals they sent. Pure and client-safe.
import { STAGE_LABELS, stageIndex, type Stage, type Status } from "./constants";

export type Outcome = "pipeline" | "passed" | "rejected" | "invested";
export const OUTCOME_LABELS: Record<Outcome, string> = {
  pipeline: "In pipeline",
  passed: "Passed",
  rejected: "Rejected",
  invested: "Invested",
};

/** One deal as a firm or person page lists it. */
export interface BankerDeal {
  companyId: string;
  company: string;
  status: Status;
  stage: Stage;
  exitStage: Stage | null;
  /** ISO date or null */
  dateReceived: string | null;
  /** For a person: the firm they were at for this deal, when it isn't their firm today. */
  firmThen?: { id: string; name: string } | null;
  title?: string | null;
}

export interface BankerStats {
  sent: number;
  pipeline: number;
  passed: number;
  rejected: number;
  invested: number;
  /** Reached Internal Discussion or later (SPEC §15.23). */
  reachedId: number;
  lastDeal: string | null;
}

export interface FirmCard {
  id: string;
  name: string;
  people: number;
  stats: BankerStats;
}

export interface ContactFields {
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  notes: string | null;
}

export interface FirmPage extends ContactFields {
  id: string;
  name: string;
  /** `linkedinUrl` is checked (https linkedin.com) or null. */
  people: { id: string; name: string; title: string | null; linkedinUrl: string | null; deals: number; current: boolean }[];
  deals: BankerDeal[];
  stats: BankerStats;
}

export interface PersonPage extends ContactFields {
  id: string;
  name: string;
  title: string | null;
  firm: { id: string; name: string } | null;
  deals: BankerDeal[];
  stats: BankerStats;
}

/** Per company: the firms and people linked to it; per Via name key: the banker it is. Empty when none are stored. */
export interface BankerLinks {
  byCompany: Record<string, { firms: { id: string; name: string }[]; people: { id: string; name: string }[] }>;
  byVia: Record<string, string>;
}
export const emptyBankerLinks = (): BankerLinks => ({ byCompany: {}, byVia: {} });

export type BankerTarget = { kind: "firm" | "person"; id: string };

const PASSED_AT: Stage[] = ["NOT_ASSIGNED", "CALL_PENDING"];

/**
 * In pipeline; passed (rejected before Internal Discussion); rejected (at Internal Discussion or later); invested.
 * A rejected deal with no stage at exit counts as passed. A deal that listed without us counts the same way, by its
 * stage when it left.
 */
export function outcomeOf(d: Pick<BankerDeal, "status" | "exitStage">): Outcome {
  if (d.status === "INVESTED") return "invested";
  if (d.status === "PIPELINE") return "pipeline";
  return !d.exitStage || PASSED_AT.includes(d.exitStage) ? "passed" : "rejected";
}

/** Invested, or Internal Discussion or later today (pipeline) or at exit (rejected). */
export function reachedId(d: Pick<BankerDeal, "status" | "stage" | "exitStage">): boolean {
  if (d.status === "INVESTED") return true;
  const s = d.status === "PIPELINE" ? d.stage : d.exitStage;
  return stageIndex(s) >= stageIndex("INTERNAL_DISCUSSION");
}

/** "Due Diligence" in the pipeline, "Rejected at Call Pending", "Invested". */
export function stageToday(d: Pick<BankerDeal, "status" | "stage" | "exitStage">): string {
  if (d.status === "INVESTED") return "Invested";
  if (d.status === "PIPELINE") return STAGE_LABELS[d.stage];
  if (d.status === "LISTED") return "Listed, not invested";
  return d.exitStage ? `Rejected at ${STAGE_LABELS[d.exitStage]}` : "Rejected";
}

export function statsOf(deals: BankerDeal[]): BankerStats {
  const s: BankerStats = { sent: deals.length, pipeline: 0, passed: 0, rejected: 0, invested: 0, reachedId: 0, lastDeal: null };
  for (const d of deals) {
    s[outcomeOf(d)]++;
    if (reachedId(d)) s.reachedId++;
    if (d.dateReceived && (!s.lastDeal || d.dateReceived > s.lastDeal)) s.lastDeal = d.dateReceived;
  }
  return s;
}

/** Newest received first; deals without a date last, then by name. */
export function sortDeals<T extends Pick<BankerDeal, "dateReceived" | "company">>(deals: T[]): T[] {
  return deals.slice().sort((a, b) => {
    if (a.dateReceived !== b.dateReceived) {
      if (!a.dateReceived) return 1;
      if (!b.dateReceived) return -1;
      return a.dateReceived < b.dateReceived ? 1 : -1;
    }
    return a.company.localeCompare(b.company);
  });
}

export const FIRM_SORTS = [
  ["sent", "Deals sent"],
  ["invested", "Invested"],
  ["last", "Last deal"],
] as const;
export type FirmSort = (typeof FIRM_SORTS)[number][0];

export function sortFirms(list: FirmCard[], by: FirmSort): FirmCard[] {
  const key = (f: FirmCard): number | string =>
    by === "sent" ? f.stats.sent : by === "invested" ? f.stats.invested : (f.stats.lastDeal ?? "");
  return list.slice().sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x !== y) return x < y ? 1 : -1;
    if (by !== "sent" && a.stats.sent !== b.stats.sent) return b.stats.sent - a.stats.sent;
    return a.name.localeCompare(b.name);
  });
}

// ─── Names ──────────────────────────────────────────────────────────────────

/** Legal and generic words dropped from a firm's key, so spelling variants meet ("X Advisors Pvt. Ltd." = "X Advisory"). */
const FIRM_NOISE = new Set([
  "pvt", "private", "ltd", "limited", "llp", "llc", "inc", "co", "company", "corp", "corporation", "the", "india",
  "advisors", "advisor", "advisers", "adviser", "advisory", "services", "service", "group", "partners", "capital",
  "securities", "consultants", "consulting", "ventures",
]);

/** A firm's key: lower case, letters and digits only, with the words above dropped (never all of them). */
export function normFirmKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((w) => !FIRM_NOISE.has(w) && w !== "and");
  return (kept.length ? kept : words).join("");
}

/** A person's key: lower case, trimmed, single-spaced, no dots ("Soumya K. Padhi" = "soumya k padhi"). */
export const normPersonKey = (name: string) => name.toLowerCase().replace(/\./g, " ").replace(/\s+/g, " ").trim();

/** Only an https LinkedIn address (SPEC §15.23); anything else is refused. */
export function linkedInUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
    u.protocol = "https:";
    return u.toString();
  } catch {
    return null;
  }
}

/** URL state of the Bankers view: list, a firm or a person. */
export function bankersQuery(page: BankerTarget | null, sort: FirmSort = "sent"): string {
  const q = new URLSearchParams({ view: "bankers" });
  if (page) q.set(page.kind, page.id);
  else if (sort !== "sent") q.set("bsort", sort);
  return "?" + q.toString();
}

export function bankersFromQuery(query: string): { page: BankerTarget | null; sort: FirmSort } | null {
  const q = new URLSearchParams(query);
  if (q.get("view") !== "bankers") return null;
  const firm = q.get("firm");
  const person = q.get("person");
  const ok = (s: string | null): s is string => !!s && /^[A-Za-z0-9_-]{1,64}$/.test(s);
  const page: BankerTarget | null = ok(firm) ? { kind: "firm", id: firm } : ok(person) ? { kind: "person", id: person } : null;
  const s = q.get("bsort");
  const sort = FIRM_SORTS.some(([k]) => k === s) ? (s as FirmSort) : "sent";
  return { page, sort };
}

/** A banker read from a new deck that a person has to confirm before it is stored (SPEC §15.23). */
export interface BankerCheckItem {
  id: string;
  /** Null for a LinkedIn profile to confirm (not tied to a deal). */
  companyId: string | null;
  company: string | null;
  /** A LinkedIn check: the stored person, and the candidate profile (https linkedin.com only). */
  banker: { id: string; name: string; firm: { id: string; name: string } | null } | null;
  linkedinUrl: string | null;
  fileName: string | null;
  page: number | null;
  name: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  firmName: string | null;
  reason: string;
  createdAt: string;
}
