// WhatsApp Cloud API: MIS in, result out (SPEC §15.25). Pure: the webhook payload, which company and month a file is
// for, whether that month closes a reporting period, commands, and the wording of every reply. No React, no Prisma.
import { z } from "zod";
import { levenshtein, normCompany } from "./names";
import { quarterLabel } from "./quarters";
import { quarterOfMonth } from "./statements";

// ─── The webhook payload (only the fields we use; anything else is ignored) ───

const media = z.object({ id: z.string().min(1).max(200), filename: z.string().max(300).optional(), caption: z.string().max(3000).optional(), mime_type: z.string().max(200).optional() });
const messageZ = z.object({
  id: z.string().min(1).max(200),
  from: z.string().regex(/^\d{6,20}$/),
  timestamp: z.string().max(20).optional(),
  type: z.string().max(40),
  document: media.optional(),
  image: media.optional(),
  audio: z.object({ id: z.string() }).partial().optional(),
  voice: z.object({ id: z.string() }).partial().optional(),
  text: z.object({ body: z.string().max(4096) }).optional(),
  interactive: z.object({ type: z.string().max(40), button_reply: z.object({ id: z.string().max(256), title: z.string().max(100) }).optional(), list_reply: z.object({ id: z.string().max(256), title: z.string().max(100) }).optional() }).optional(),
  button: z.object({ payload: z.string().max(256).optional(), text: z.string().max(256).optional() }).optional(),
});
export const webhookZ = z.object({
  object: z.string(),
  entry: z.array(z.object({ changes: z.array(z.object({ value: z.object({ messages: z.array(z.unknown()).optional() }).passthrough() })) })),
});

export type InboundKind = "document" | "image" | "audio" | "text" | "button" | "other";
export interface Inbound {
  waId: string;
  from: string;
  kind: InboundKind;
  mediaId: string | null;
  fileName: string | null;
  caption: string | null;
  /** A text message's words, or a reply button's id */
  text: string | null;
}

/** The messages in a webhook call (status updates and malformed messages are dropped). */
export function parseInbound(raw: unknown): Inbound[] {
  const w = webhookZ.safeParse(raw);
  if (!w.success || w.data.object !== "whatsapp_business_account") return [];
  const out: Inbound[] = [];
  for (const e of w.data.entry)
    for (const c of e.changes)
      for (const m0 of c.value.messages ?? []) {
        const p = messageZ.safeParse(m0);
        if (!p.success) continue;
        const m = p.data;
        const base = { waId: m.id, from: m.from, mediaId: null, fileName: null, caption: null, text: null };
        if (m.type === "document" && m.document) out.push({ ...base, kind: "document", mediaId: m.document.id, fileName: m.document.filename ?? null, caption: m.document.caption ?? null });
        else if (m.type === "image") out.push({ ...base, kind: "image" });
        else if (m.type === "audio" || m.type === "voice") out.push({ ...base, kind: "audio" });
        else if (m.type === "text" && m.text) out.push({ ...base, kind: "text", text: m.text.body });
        else if (m.type === "interactive" && (m.interactive?.button_reply || m.interactive?.list_reply)) out.push({ ...base, kind: "button", text: (m.interactive.button_reply ?? m.interactive.list_reply)?.id ?? "" });
        else if (m.type === "button" && m.button?.payload) out.push({ ...base, kind: "button", text: m.button.payload });
        else out.push({ ...base, kind: "other" });
      }
  return out;
}

/** The files an MIS can come as (SPEC §15.25): PDF, XLSX, XLS, CSV. */
export const isMisFileName = (name: string) => /\.(pdf|xlsx|xlsm|xls|csv)$/i.test(name.trim());

// ─── Which month ───

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORD = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b[\s'’_.-]*((?:20)?\d{2})?\b/i;

/**
 * The MIS month in a caption or file name, "2026-09": "Sep", "sep 26", "September 2026", "2026-09", "09-2026".
 * With no year, the latest such month not after today. Null when there is none.
 */
export function monthFrom(text: string | null | undefined, todayIso: string): string | null {
  if (!text) return null;
  const t = text.replace(/_/g, " ");
  const [ty, tm] = todayIso.split("-").map(Number) as [number, number];
  const pick = (mo: number, y: number | null) => {
    if (mo < 1 || mo > 12) return null;
    const year = y ?? (mo <= tm ? ty : ty - 1);
    if (year < 2000 || year > ty + 1) return null;
    return `${year}-${String(mo).padStart(2, "0")}`;
  };
  const iso = /\b(20\d{2})[-/.](0?[1-9]|1[0-2])\b/.exec(t);
  if (iso) return pick(Number(iso[2]), Number(iso[1]));
  const rev = /\b(0?[1-9]|1[0-2])[-/.](20\d{2})\b/.exec(t);
  if (rev) return pick(Number(rev[1]), Number(rev[2]));
  const w = MONTH_WORD.exec(t);
  if (w?.[1]) {
    const mo = MONTHS.indexOf(w[1].slice(0, 3).toLowerCase()) + 1;
    const yy = w[2] ? Number(w[2].length === 2 ? `20${w[2]}` : w[2]) : null;
    return pick(mo, yy);
  }
  return null;
}

/** "Sep 2026" */
export function monthWords(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const name = MONTHS[mo - 1] ?? "";
  return `${name[0]?.toUpperCase()}${name.slice(1)} ${y}`;
}

/**
 * Whether a month closes a reporting period for the company: Jun, Sep, Dec, Mar close a quarter; a half-yearly
 * reporter's Sep and Mar close a half. The result's period is the quarter the month is in (the quarter that closes the
 * half, for a half-yearly company: the result maker reads it as the half).
 */
export function closesPeriod(month: string, halfYearly: boolean): { closes: boolean; period: string } {
  const mo = Number(month.split("-")[1]);
  const period = quarterOfMonth(month);
  const closes = halfYearly ? mo === 9 || mo === 3 : mo % 3 === 0;
  return { closes, period };
}

// ─── Which company ───

export interface CompanyName {
  id: string;
  name: string;
  aliases: readonly string[];
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !MONTHS.includes(w.slice(0, 3)) && !/^\d+$/.test(w) && !/^(mis|fy|q[1-4]|h[12]|final|draft|v\d+|revised|report|results?|monthly)$/.test(w));

/**
 * The company a caption or file name names (SPEC §15.25), by name or alias: sure when exactly one company's name (or
 * alias) appears; else up to 3 likely companies (close spellings of a name's first word) to offer as buttons.
 */
export function companyFrom(text: string | null | undefined, companies: readonly CompanyName[]): { sure: string | null; candidates: string[] } {
  if (!text?.trim()) return { sure: null, candidates: [] };
  const flat = normCompany(text.replace(/\.[a-z0-9]{2,4}$/i, ""));
  const ws = words(text);
  const hits = companies.filter((c) =>
    [c.name, ...c.aliases].some((n) => {
      const k = normCompany(n);
      if (k.length < 3) return false;
      // A whole name (or alias) inside the text, or the text's words making up the name.
      return flat.includes(k) || (ws.length > 0 && normCompany(ws.join("")) === k);
    }),
  );
  if (hits.length === 1) return { sure: hits[0]?.id ?? null, candidates: [] };
  if (hits.length > 1) return { sure: null, candidates: hits.slice(0, 3).map((c) => c.id) };
  const scored: [number, string][] = [];
  for (const c of companies) {
    const firsts = [c.name, ...c.aliases].map((n) => words(n)[0] ?? "").filter((x) => x.length >= 3);
    let best = 99;
    for (const w of ws) for (const f of firsts) if (w.length >= 3) best = Math.min(best, w === f ? 0 : f.startsWith(w) || w.startsWith(f) ? 1 : levenshtein(w, f));
    if (best <= 2) scored.push([best, c.id]);
  }
  return { sure: null, candidates: scored.sort((a, b) => a[0] - b[0]).slice(0, 3).map((x) => x[1]) };
}

// ─── Commands (1:1 with the number, team only) ───

export type Command = { kind: "status" } | { kind: "resend"; company: string } | { kind: "help" } | { kind: "undo" };

export function commandOf(text: string | null | undefined): Command | null {
  const t = (text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (t === "status") return { kind: "status" };
  if (t === "help" || t === "hi" || t === "hello") return { kind: "help" };
  if (t === "undo") return { kind: "undo" };
  const r = /^resend (.{2,80})$/.exec(t);
  if (r?.[1]) return { kind: "resend", company: r[1] };
  return null;
}

/** Reply button ids: "co:<companyId>:<messageId>", "co-other:<messageId>", "rv:<approve|hold>:<reviewId>". */
export function buttonOf(id: string): { kind: "company"; companyId: string; messageId: string } | { kind: "other"; messageId: string } | { kind: "review"; action: "approve" | "hold"; reviewId: string } | null {
  const co = /^co:([A-Za-z0-9_-]{1,40}):([A-Za-z0-9_-]{1,40})$/.exec(id);
  if (co?.[1] && co[2]) return { kind: "company", companyId: co[1], messageId: co[2] };
  const other = /^co-other:([A-Za-z0-9_-]{1,40})$/.exec(id);
  if (other?.[1]) return { kind: "other", messageId: other[1] };
  const rv = /^rv:(approve|hold):([A-Za-z0-9_-]{1,40})$/.exec(id);
  if (rv?.[1] && rv[2]) return { kind: "review", action: rv[1] as "approve" | "hold", reviewId: rv[2] };
  return null;
}

// ─── Replies (sentence case, no em dashes, never a figure) ───

export const say = {
  notAFile: "Send the MIS as a file (PDF or Excel).",
  wrongType: "That file type can't be read. Send the MIS as a PDF or Excel file.",
  help: 'Send an MIS file (PDF or Excel) with the company and month in the caption, e.g. "Company X Sep". Also: "status" (results waiting for review), "resend <company>" (the last approved result), "undo" (within 10 minutes of sending a file).',
  whichCompany: "Which company is this MIS for?",
  otherCompany: 'Reply with the company\'s name as it is on the desk, e.g. "Company X".',
  ack: (company: string, month: string, reading: boolean) => `Got it: ${company} · MIS · ${monthWords(month)} · ${reading ? "reading now" : "filed"}.`,
  ackNoMonth: (company: string, reading: boolean) => `Got it: ${company} · MIS · month not found in the caption or file name · ${reading ? "reading now" : "filed"}.`,
  duplicate: (when: string) => `Already have this file (received ${when}).`,
  undone: "Undone: the file is removed.",
  undoLate: "Too late to undo: the file is already read. Remove it on the desk.",
  undoNone: "Nothing to undo in the last 10 minutes.",
  readSummary: (month: string, lines: number, flags: number, period: string) =>
    `${monthWords(month)} read: ${lines} ${lines === 1 ? "line" : "lines"}, ${flags} data ${flags === 1 ? "flag" : "flags"}. The ${quarterLabel(period).split(" ")[0]} result will be made when ${monthWords(closingMonth(period))} comes in.`,
  readFailed: (reason: string, link: string) => `Couldn't read this file: ${reason} It's filed; open it on the desk: ${link}`,
  flags: (names: readonly string[]) => (names.length ? `${names.length} data ${names.length === 1 ? "flag" : "flags"}: ${names.slice(0, 6).join(", ")}${names.length > 6 ? "…" : ""}` : "No data flags"),
  review: (company: string, period: string, revised: boolean) => `${company} · ${quarterLabel(period)} result${revised ? " · Revised" : ""} for review.`,
  autoNotice: (company: string, period: string, hours: number) => `Sending ${company} ${quarterLabel(period)} in ${hours} ${hours === 1 ? "hour" : "hours"} unless you hold it.`,
  groupCaption: (company: string, period: string, month: string, approver: string, revised: boolean) =>
    `${company} · ${quarterLabel(period)} result${revised ? " · Revised" : ""} · from the ${monthWords(month)} MIS · approved by ${approver}`,
  sent: "Sent to the results group.",
  held: "Held. The result stays on the desk as a draft.",
  status: (waiting: readonly string[]) => (waiting.length ? `Waiting for review: ${waiting.join(", ")}.` : "Nothing is waiting for review."),
  noResult: (company: string) => `No approved result for ${company} yet.`,
};

/** The last month of a quarter: FY27-Q2 → 2026-09. */
export function closingMonth(period: string): string {
  const m = /^FY(\d{2})-Q([1-4])$/.exec(period);
  if (!m) return "";
  const fy = 2000 + Number(m[1]);
  const q = Number(m[2]);
  const mo = q === 4 ? 3 : q * 3 + 3;
  return `${q === 4 ? fy : fy - 1}-${String(mo).padStart(2, "0")}`;
}
