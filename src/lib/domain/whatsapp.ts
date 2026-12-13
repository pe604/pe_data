// WhatsApp intake helpers (SPEC §14). Pure: unit-tested in tests/unit/whatsapp.test.ts.
import { isDuplicateName, levenshtein, norm, normCompany, titleCase } from "./names";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** PDF or PPTX, by mimetype or extension. Returns the extension, or null if it isn't a deck. */
export function deckExtension(fileName: string | null | undefined, mime: string | null | undefined): "pdf" | "pptx" | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName ?? "")?.[1]?.toLowerCase();
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (ext === "pptx" || mime === PPTX_MIME) return "pptx";
  return null;
}

/** Ensures the file name ends in the deck extension. */
export function deckFileName(fileName: string | null | undefined, ext: "pdf" | "pptx"): string {
  const base = (fileName ?? "").replace(/[\\/]/g, "_").trim() || "Deck";
  return base.toLowerCase().endsWith("." + ext) ? base : `${base}.${ext}`;
}

/** Digits of the phone number in a WhatsApp JID ("919812345678@s.whatsapp.net"), or null for @lid / groups. */
export function phoneFromJid(jid: string | null | undefined): string | null {
  if (!jid || !/@s\.whatsapp\.net$/.test(jid)) return null;
  const d = jid.split("@")[0].split(":")[0].replace(/\D/g, "");
  return d.length >= 8 ? d : null;
}

/** "Raghav K 🙂" → "Raghav K". Keeps letters, spaces, dots, apostrophes and hyphens. */
export function cleanDisplayName(pushName: string | null | undefined): string {
  const s = String(pushName ?? "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\s.'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s ? titleCase(s) : "Unknown sender";
}

const firstName = (n: string) => norm(n.split(/\s+/)[0]);

/** Exact (normalised) match, then a unique first-name match, then Levenshtein ≤1 for 5+ characters. */
export function matchTeamName(name: string, team: string[]): string | null {
  const n = norm(name);
  if (!n) return null;
  const exact = team.find((t) => norm(t) === n);
  if (exact) return exact;
  const byFirst = team.filter((t) => firstName(t) === n || firstName(t) === firstName(name));
  if (byFirst.length === 1) return byFirst[0];
  if (n.length >= 5) {
    const near = team.filter((t) => levenshtein(norm(t), n) <= 1 || levenshtein(firstName(t), n) <= 1);
    if (near.length === 1) return near[0];
  }
  return null;
}

// Words that follow "from"/"via" but aren't a person (e.g. "via email", "from the founder").
const NOT_A_PERSON = new Set([
  "the", "a", "an", "our", "their", "his", "her", "my", "this", "that", "these", "those", "them", "him", "me", "us",
  "founder", "founders", "company", "management", "deck", "bank", "banker", "bankers", "whatsapp", "email", "mail",
  "linkedin", "group", "network", "fund", "team", "client", "promoter", "promoters", "fy", "last", "next", "today",
  "yesterday", "tomorrow", "inbound", "outbound",
]);

const VIA_RE =
  /(?:^|[\s,.(\-–:])(?:from\s*\/\s*via|via\s*\/\s*from|referred\s+by|(?:sent|shared|forwarded)\s+by|ref(?:erred)?\s*(?:by)?|from|via|through|thru)\s*[:\-–]?\s+([^\n,.;:()!?\/|]+)/i;
// "By Raghav" counts only at the start of a line ("Deck by Acme Capital" doesn't name who it came through).
const LEADING_BY_RE = /^\s*by\s*[:\-–]?\s+([^\n,.;:()!?\/|]+)/im;

/**
 * The person a deck came through, from a caption or message ("from/Via arvind sir", "via: Keyur").
 * Returns a team member's name when it matches one, otherwise the name in Title Case, or null.
 */
export function parseVia(text: string | null | undefined, team: string[]): string | null {
  const t = String(text ?? "");
  const m = VIA_RE.exec(t) ?? LEADING_BY_RE.exec(t);
  if (!m) return null;
  const words = m[1]
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}]+|[^\p{L}.']+$/gu, ""))
    .filter(Boolean)
    .slice(0, 4);
  if (!words.length) return null;
  if (NOT_A_PERSON.has(words[0].toLowerCase())) return null;
  // Longest phrase that matches a team member wins ("arvind sir" before "arvind").
  for (let k = Math.min(3, words.length); k >= 1; k--) {
    const hit = matchTeamName(words.slice(0, k).join(" "), team);
    if (hit) return hit;
  }
  // Not on the team: keep a short name, stopping at common filler words.
  const name: string[] = [];
  for (const w of words.slice(0, 3)) {
    if (NOT_A_PERSON.has(w.toLowerCase()) || /^(for|about|regarding|re|on|in|at|to|and|is|has|who|sent)$/i.test(w)) break;
    name.push(w);
  }
  if (!name.length || !/\p{L}{2,}/u.test(name.join(""))) return null;
  return titleCase(name.join(" "));
}

/** Text of a WhatsApp message record: plain text, extended text or a document caption. */
export function messageText(message: unknown): string {
  const m = (message ?? {}) as Record<string, Record<string, unknown> | string | undefined>;
  const ext = m.extendedTextMessage as { text?: string } | undefined;
  const doc = m.documentMessage as { caption?: string } | undefined;
  const wrapped = (m.documentWithCaptionMessage as { message?: { documentMessage?: { caption?: string } } } | undefined)
    ?.message?.documentMessage;
  return String((typeof m.conversation === "string" ? m.conversation : "") || ext?.text || doc?.caption || wrapped?.caption || "");
}

// ─── Models and add by text (SPEC §14.1) ─────────────────────────────────────

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** An Excel workbook, by extension or mimetype. Returns the extension, or null if it isn't a model. */
export function modelExtension(fileName: string | null | undefined, mime: string | null | undefined): "xlsx" | "xlsm" | "xls" | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName ?? "")?.[1]?.toLowerCase();
  if (ext === "xlsx" || ext === "xlsm" || ext === "xls") return ext;
  if (mime === XLSX_MIME) return "xlsx";
  if (mime === "application/vnd.ms-excel.sheet.macroenabled.12") return "xlsm";
  if (mime === "application/vnd.ms-excel") return "xls";
  return null;
}

/** Ensures the file name ends in the model's extension. */
export function modelFileName(fileName: string | null | undefined, ext: "xlsx" | "xlsm" | "xls"): string {
  const base = (fileName ?? "").replace(/[\\/]/g, "_").trim() || "Model";
  return base.toLowerCase().endsWith("." + ext) ? base : `${base}.${ext}`;
}

/** A name as typed in the group: outer quotes, stars and end punctuation removed; all lower case becomes Title Case. */
function cleanTyped(s: string): string {
  const t = s
    .replace(/^[\s"'*_~`“”‘’]+|[\s"'*_~`“”‘’.,;:!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t && t === t.toLowerCase() ? titleCase(t) : t;
}

const ADD_RE = /^\s*add\b(?:\s+company\b)?\s*[:\-–]?\s*(.*)$/i;
const VIA_SPLIT = /\s+(?:via|from|through|thru)\s*[:\-–]?\s+/i;
export const MAX_ADD_NAME = 60;

/**
 * "add Zooto", "add company Zooto", "Add Zooto via Arvind sir": one company per line that starts with "add" (SPEC
 * §14.1). `via` is the raw text after via/from/through, for parseVia. A line with nothing after "add", or more than
 * 60 characters after it, is ignored.
 */
export function parseAddLines(text: string | null | undefined): { name: string; via: string | null }[] {
  const out: { name: string; via: string | null }[] = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = ADD_RE.exec(line);
    if (!m) continue;
    const rest = m[1].trim();
    if (!rest || rest.length > MAX_ADD_NAME) continue;
    const [namePart, ...viaParts] = rest.split(VIA_SPLIT);
    const name = cleanTyped(namePart);
    if (!name || !/\p{L}|\d/u.test(name)) continue;
    const via = viaParts.length ? viaParts.join(" ").trim() || null : null;
    out.push({ name, via });
  }
  return out;
}

const MODEL_FOR_RE = /^\s*(?:the\s+)?(?:financial\s+)?model\s+(?:for|of)\s*[:\-–]?\s+(.+)$/im;

/** "model for Zooto" (a reply naming a kept-aside model's company), or null. */
export function parseModelFor(text: string | null | undefined): string | null {
  const m = MODEL_FOR_RE.exec(String(text ?? ""));
  const name = m ? cleanTyped(m[1].split(/\r?\n/)[0]) : "";
  return name && name.length <= MAX_ADD_NAME ? name : null;
}

/**
 * The company a model's caption names: "model for Zooto", "Zooto model", or just "Zooto" (matched like a duplicate,
 * §7.4). Null when it names none of them.
 */
export function companyInCaption<T extends { name: string }>(caption: string | null | undefined, companies: readonly T[]): T | null {
  const c = String(caption ?? "").trim();
  if (!c) return null;
  const named =
    parseModelFor(c) ??
    cleanTyped(
      c
        .split(/\r?\n/)[0]
        .replace(/\b(?:financial\s+)?models?\b|\bfm\b|\bexcel\b|\bsheet\b/gi, " ")
        .replace(VIA_SPLIT, " ")
        .split(VIA_SPLIT)[0],
    );
  if (!named) return null;
  return companies.find((co) => isDuplicateName(named, co.name)) ?? null;
}

/** The company whose name is in a file name ("Zooto_Model_FY27.xlsx"): the longest such name of 4+ letters, or null. */
export function companyInFileName<T extends { name: string }>(fileName: string | null | undefined, companies: readonly T[]): T | null {
  const f = norm(String(fileName ?? "").replace(/\.[a-z0-9]+$/i, ""));
  if (!f) return null;
  let best: T | null = null;
  let bestLen = 0;
  for (const co of companies) {
    const n = normCompany(co.name);
    if (n.length >= 4 && f.includes(n) && n.length > bestLen) {
      best = co;
      bestLen = n.length;
    }
  }
  return best;
}
