// Idle deal reminders (SPEC §15.7). Pure: unit-tested in tests/unit/reminders.test.ts.
import { STAGE_LABELS, type Stage } from "./constants";
import { daysBetween } from "./dates";
import { nameKey } from "./names";

/** Days without activity before the first reminder. */
export const IDLE_DAYS = 7;
/** Days between repeat reminders while there is still no activity. */
export const REPEAT_DAYS = 3;
/** Reminders go out once a day from this hour, Asia/Kolkata. */
export const SEND_HOUR_IST = 10;

/**
 * Whether a reminder is due today, and how many days the deal has been idle.
 * `lastActivity` and `lastReminder` are Asia/Kolkata dates (YYYY-MM-DD); `lastReminder` is this person's latest
 * reminder for this company, or null.
 */
export function reminderDue(lastActivity: string, lastReminder: string | null, today: string): { due: boolean; idleDays: number } {
  const idleDays = daysBetween(lastActivity, today);
  if (idleDays < IDLE_DAYS) return { due: false, idleDays };
  // A reminder sent after the last activity starts the 3-day repeat; activity after it resets to the 7-day rule.
  if (lastReminder && lastReminder >= lastActivity) return { due: daysBetween(lastReminder, today) >= REPEAT_DAYS, idleDays };
  return { due: true, idleDays };
}

/**
 * Digits only, with country code. A 10-digit number is taken as Indian (91 added); a leading 0 or + is dropped.
 * Returns null when it can't be a phone number.
 */
export function normaliseWhatsapp(input: string): string | null {
  let d = input.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10) d = "91" + d;
  return /^[1-9]\d{10,14}$/.test(d) ? d : null;
}

/** "+91 98xxx xxxxx"-style display: country code, then the rest in two groups. */
export function fmtWhatsapp(n: string | null): string {
  if (!n) return "";
  if (n.startsWith("91") && n.length === 12) return `+91 ${n.slice(2, 7)} ${n.slice(7)}`;
  return "+" + n;
}

/** Names in `after` that weren't in `before` (case- and spacing-insensitive). */
export function newlyAdded(before: string[], after: string[]): string[] {
  const had = new Set(before.map(nameKey));
  return after.filter((n) => !had.has(nameKey(n)));
}

/** "A", "A and B", "A, B and C". */
const andList = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** A short brief of the company for the §15.8 message, from its active deck summary. */
export interface AssignmentBrief {
  subSector?: string | null;
  location?: string | null;
  round?: string | null;
  business?: (string | null)[] | null;
  differentiation?: string | null;
}

/** Whitespace collapsed, so a deck's line breaks don't break the WhatsApp layout. */
const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The brief's lines, or [] when the summary has nothing to show. At most three business points. */
export function briefLines(b: AssignmentBrief | null | undefined): string[] {
  if (!b) return [];
  const facts = [b.subSector, b.location, b.round].map(tidy).filter(Boolean).join(" · ");
  const points = (b.business ?? []).map(tidy).filter(Boolean).slice(0, 3);
  const edge = tidy(b.differentiation);
  if (!facts && !points.length && !edge) return [];
  const out = ["*Quick brief*"];
  if (facts) out.push(facts);
  if (points.length) out.push("", ...points.map((p) => `• ${p}`));
  if (edge) out.push("", `*What sets it apart:* ${edge}`);
  return out;
}

/** File kinds sent with an assignment (SPEC §15.8): the deal's own files, not the quarterly portfolio ones. */
export const SENT_KINDS = ["DECK", "MODEL", "OTHER"] as const;
/** At most this many files go with one assignment message. */
export const MAX_SENT_FILES = 10;

/**
 * The files sent with an assignment message (SPEC §15.8, all of them since 2026-12-28): decks first, then models, then
 * other files, newest first within each, at most MAX_SENT_FILES. Quarterly MIS and result notes are left out.
 */
export function filesToSend<T extends { kind: string; uploadedAt: Date }>(files: readonly T[]): T[] {
  const rank = (k: string) => (SENT_KINDS as readonly string[]).indexOf(k);
  return files
    .filter((f) => rank(f.kind) >= 0)
    .sort((a, b) => rank(a.kind) - rank(b.kind) || b.uploadedAt.getTime() - a.uploadedAt.getTime())
    .slice(0, MAX_SENT_FILES);
}

/** The line saying what is attached: the deck alone, several files, other files before any deck, or nothing yet. */
function attachedLine(deck: boolean, files: number): string {
  if (!files) return "We'll share the deck as soon as we have it.";
  if (!deck) return `We'll share the deck as soon as we have it. ${files === 1 ? "The file we have is" : `The ${files} files we have are`} attached below.`;
  return files === 1 ? "The deck is attached below." : `The deck and the other files, ${files} in all, are attached below.`;
}

/**
 * The WhatsApp message to a Research person newly added to a company (SPEC §15.8). Blocks separated by a blank line.
 * `files` is how many files go with it (the deck alone when left out).
 */
export function assignmentText(p: { name: string; company: string; sector: string | null; pe: string[]; deck: boolean; files?: number; brief?: AssignmentBrief | null }): string {
  const first = p.name.split(" ")[0];
  const what = `*${p.company}*${p.sector ? ` (${p.sector})` : ""}`;
  const team = p.pe.length
    ? `${andList(p.pe)} from the PE team will be working on it with you.`
    : "The PE team will be in touch with you on it.";
  const deck = attachedLine(p.deck, p.files ?? (p.deck ? 1 : 0));
  const brief = briefLines(p.brief);
  return [
    `Hi ${first},`,
    "",
    `We've come across an interesting opportunity: ${what}.`,
    "Since you look at this space, we'd love to work on it together.",
    ...(brief.length ? ["", ...brief] : []),
    "",
    team,
    deck,
    "",
    "Looking forward to your thoughts!",
  ].join("\n");
}

/** Sub-teams within Research (SPEC §15.9). */
export const TEAMS = ["SCUTTLEBUTT"] as const;
export type Team = (typeof TEAMS)[number];
export const TEAM_LABELS: Record<Team, string> = { SCUTTLEBUTT: "Scuttlebutt" };

/** The WhatsApp message to a team head when members of their team are assigned a company (SPEC §15.9). */
export function headAlertText(p: { head: string; team: Team; members: string[]; company: string; sector: string | null; pe: string[]; deck: boolean; files?: number }): string {
  const first = p.head.split(" ")[0];
  const who = `${andList(p.members)} from the ${TEAM_LABELS[p.team]} team ${p.members.length === 1 ? "has" : "have"} been assigned`;
  const what = `*${p.company}*${p.sector ? ` (${p.sector})` : ""}`;
  const pe = p.pe.length ? ` PE: ${p.pe.join(", ")}.` : " No PE assigned yet.";
  const files = p.files ?? (p.deck ? 1 : 0);
  const deck = !files ? "" : files === 1 ? (p.deck ? " The deck is attached below." : " The file is attached below.") : ` ${p.deck ? "The deck and the other files" : "The files"}, ${files} in all, are attached below.`;
  return `Hi ${first}, ${who} ${what} on the deal pipeline.${pe}${deck}`;
}

export interface IdleDeal {
  company: string;
  stage: Stage;
  idleDays: number;
}

/** The WhatsApp message for one person: every due deal, most idle first. Plain text with WhatsApp *bold*. */
export function reminderText(name: string, deals: IdleDeal[]): string {
  const list = [...deals].sort((a, b) => b.idleDays - a.idleDays || a.company.localeCompare(b.company));
  const first = name.split(" ")[0];
  const head =
    list.length === 1
      ? `Hi ${first}, one of your pipeline deals has had no activity for a while:`
      : `Hi ${first}, ${list.length} of your pipeline deals have had no activity for a while:`;
  const lines = list.map((d) => `• *${d.company}*: ${d.idleDays} days (${STAGE_LABELS[d.stage]})`);
  return [head, "", ...lines, "", "Move the stage or add a comment on the deal pipeline dashboard to clear the reminder."].join("\n");
}
