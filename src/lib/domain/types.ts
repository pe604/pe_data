import type { Access, AppRole } from "./access";
import type { BankerLinks } from "./bankers";
import type { FileKind, Stage, Status } from "./constants";
import type { Fund, Holding, RoundType } from "./portfolio";
import type { ThemeOption } from "./thesis";
import type { HighlightRow, StaleReason, ViewStage } from "./read";
import type { HomeInfo } from "./home";

/** One table row. Serialisable; sent from server to client. */
export interface CompanyRow {
  id: string;
  name: string;
  sectorId: string | null;
  sector: string | null;
  subSector: string | null;
  stage: Stage;
  priority: number | null;
  status: Status;
  dateReceived: string | null;
  exitAt: string | null;
  /** Listing date; set = on the IPO tab (SPEC §10.3). With status INVESTED we still hold it. */
  listedAt: string | null;
  exitStage: Stage | null;
  directInvested: boolean;
  /** Invested companies only: rounds total, current value, MOIC (SPEC §15). */
  holding: Holding | null;
  rejectReason: string | null;
  /** Who rejected it (the latest Rejection row); null when not rejected, or rejected under the shared Team user. */
  rejectedBy: string | null;
  oneDriveUrl: string | null;
  pe: string[];
  research: string[];
  via: string[];
  latestComment: { text: string; author: string; at: string } | null;
  commentCount: number;
  /** Invested companies: newest company update (SPEC §15.4). */
  latestUpdate: { text: string; date: string; author: string } | null;
  updateCount: number;
  fileCount: number;
  /** All comment and update text, lower-cased, for search. */
  commentSearch: string;
  /** SPEC §17.2: a current, non-cross-sector theme code, or null. `themeEdited` once a person has set it. */
  themeCode: string | null;
  themeEdited: boolean;
  /** SPEC §17.10: the active analyst read's numbers, or null when the company has none */
  read: ReadSummary | null;
  /** SPEC §17.8: highlight chips (H01 from the read, H02 when the theme is a priority one) */
  highlights: HighlightRow[];
  /** A deck is attached (for the "Waiting for a read" list, SPEC §17.3) */
  hasDeck: boolean;
}

/** The active read as the table shows it (SPEC §17.10): the AI view in words. No number from a read is in here. */
export interface ReadSummary {
  /** The AI view's stage; null for a read in the earlier format (schema 1), which has none */
  stage: ViewStage | null;
  /** The one line shown beside the stage; null for an earlier-format read */
  reason: string | null;
  /** Why the read is out of date, or null (SPEC §17.7) */
  stale: StaleReason | null;
  /** The team has not set a priority yet, so the AI view is not shown (SPEC §17.9) */
  hidden: boolean;
}

export interface UpdateItem {
  id: string;
  date: string;
  text: string;
  author: string;
  source: "MANUAL" | "WHATSAPP" | "NEWS" | "LINKEDIN";
  createdAt: string;
  /** News agent (SPEC §15.10): the article or post, category key and importance. */
  url: string | null;
  category: string | null;
  importance: string | null;
}

export interface SectorOption {
  id: string;
  name: string;
}

export interface TeamMemberOption {
  id: string;
  name: string;
  /** Position in the PE team bar, or null when not shown there. */
  peRank: number | null;
  /** Name lists this person is in (see domain/team.ts). */
  inPe: boolean;
  inResearch: boolean;
  inVia: boolean;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  role: AppRole;
}

export interface DashboardData {
  companies: CompanyRow[];
  sectors: SectorOption[];
  /** Current thesis themes, in display order (SPEC §17.3) */
  themes: ThemeOption[];
  team: TeamMemberOption[];
  peMeta: { by: string; at: string } | null;
  me: Me;
  aiEnabled: boolean;
  maxUploadMb: number;
  /** Firms and people linked to deals, and Via names tied to a banker (SPEC §15.23). Empty while none are stored. */
  bankerLinks: BankerLinks;
  /** What this login is shown (SPEC §3.2); the server enforces the same rule. */
  access: Access;
  /** The Today screen's view and the team name this login stands for (SPEC §15.26) */
  home: HomeInfo;
}

export interface FileItem {
  id: string;
  originalName: string;
  kind: FileKind;
  mime: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  /** MIS / result-note files: the quarter they are for (e.g. "FY27-Q2"). */
  quarter: string | null;
  /** "WHATSAPP": came in on the results number (SPEC §15.25); null for desk uploads. */
  via: "WHATSAPP" | null;
}

export interface SummaryItem {
  id: string;
  version: number;
  sourceFileName: string | null;
  /** Only the version shown (the active one, else the latest) carries its text; the others are "" (picking one reloads). */
  markdown: string;
  edited: boolean;
  editedBy: string | null;
  editedAt: string | null;
  createdAt: string;
}

export interface CommentItem {
  id: string;
  text: string;
  author: string;
  authorId: string;
  createdAt: string;
  editedAt: string | null;
}

export interface HistoryItem {
  id: string;
  actor: string;
  field: string | null;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  at: string;
}

export interface JobItem {
  id: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELLED";
  step: "READING" | "WRITING" | null;
  error: string | null;
  sourceFileName: string | null;
}

export interface CompanyDetail {
  row: CompanyRow;
  files: FileItem[];
  summaries: SummaryItem[];
  activeSummaryId: string | null;
  comments: CommentItem[];
  /** History is not here: the History section loads it itself, 50 at a time (listHistory). */
  activeJob: JobItem | null;
  /** Why the last summary could not be written, until one is (SPEC §9.8) */
  summaryError: string | null;
  rounds: RoundItem[];
  contacts: ContactItem[];
}

// ─── Figures history (SPEC §15.11) ───────────────────────────────────────────

export type LineUnitKey = "INR_CR" | "PCT" | "NUM";
export type LineKindKey = "FLOW" | "STOCK" | "RATIO";

export interface MisCell {
  value: number;
  source: "MIS" | "RESULT" | "STATEMENT" | "MANUAL" | "IMPORT" | "DERIVED";
  fileName: string | null;
  at: string;
}

/** A line item with its stored values by period key. */
export interface MisLineItem {
  id: string;
  section: string;
  label: string;
  unit: LineUnitKey;
  unitLabel: string | null;
  kind: LineKindKey;
  values: Record<string, MisCell>;
}

/** A row read from an MIS, for review before saving. Values are in stored units (₹ Cr, %, number). */
export interface MisDraftRowView {
  ref: string;
  section: string;
  label: string;
  unit: LineUnitKey;
  unitLabel: string | null;
  kind: LineKindKey;
  values: { period: string; value: number; raw: string }[];
  flags: string[];
  /** The existing line it matches, if any */
  matchId: string | null;
  /** Periods where a different value is already saved (stored units) */
  conflicts: { period: string; saved: number }[];
}

/** A background read of an MIS or result file (SPEC §15.11). */
export interface MisReadJobItem {
  id: string;
  fileId: string | null;
  fileName: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "FAILED";
  error: string | null;
  createdAt: string;
  /** Version 2 (SPEC §15.17): what the read saved, with no review. Null for an older read still waiting for review. */
  saved: { figures: number; issues: number } | null;
}

export interface MisReadView {
  fileName: string;
  format: "excel" | "pdf" | "image" | "paste";
  /** Where saved figures come from: an MIS file, a result note, or a pasted table */
  source: "MIS" | "RESULT" | "IMPORT";
  /** Pasted columns that weren't periods (paste only) */
  skipped: string[];
  periods: string[];
  rows: MisDraftRowView[];
  /** Existing lines, for merging a row into one */
  lines: { id: string; section: string; label: string; unit: LineUnitKey }[];
}

export interface RoundItem {
  id: string;
  date: string;
  fund: Fund | null;
  round: string | null;
  instrument: string | null;
  amount: number;
  preMoney: number | null;
  stakePct: number | null;
  /** SPEC §15.1: primary (new shares) or secondary (existing shares); typeChecked once a person or the fill confirmed it. */
  type: RoundType;
  typeChecked: boolean;
  postMoney: number | null;
  roundSize: number | null;
  /** Secondaries only: the valuation the shares changed hands at. */
  valuation: number | null;
}

/** Quarterly tracker (SPEC §15): one row per Invested company for a quarter. Tick fields are the date done. */
export interface QuarterRow {
  companyId: string;
  name: string;
  pe: string[];
  /** Primary (else first) contact's name. */
  poc: string | null;
  /** Date received: the first MIS upload for the quarter. */
  misAt: string | null;
  /** Date made: the first result-note upload for the quarter. */
  resultNoteAt: string | null;
  misFiles: QuarterFile[];
  resultFiles: QuarterFile[];
  /** Other quarterly files (SHA, cap tables, …) */
  otherFiles: QuarterFile[];
  remarks: string | null;
}

export interface QuarterFile {
  id: string;
  name: string;
  mime: string;
  uploadedAt: string;
  /** The sender's name when the file came in on the WhatsApp results number (SPEC §15.25), else null. */
  viaWhatsApp: string | null;
}

export interface ContactItem {
  id: string;
  name: string;
  designation: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
}

export interface QuarterView {
  quarter: string;
  misDue: string;
  misDueIsDefault: boolean;
  rows: QuarterRow[];
}

export interface MeetingItem {
  id: string;
  companyId: string;
  companyName: string;
  date: string;
  type: string;
  status: "PLANNED" | "DONE" | "CANCELLED";
  attendees: string[];
  notes: string | null;
  by: string;
}



export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };
