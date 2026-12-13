// LinkedIn profiles for stored bankers (SPEC §15.23), from a sheet the team fills by hand: pure planning, no DB.
// Columns: Firm, Name, Title, Email, Phone, Status, LinkedIn, Note. Status "Matched" stores the link, "To confirm"
// becomes a check with the candidate link and the note, anything else is skipped (unless it names a person who is not
// stored and creating them was asked for). A person is matched by email first, then by name at the same firm; never
// created twice.
import { linkedInUrl, normFirmKey, normPersonKey } from "./bankers";
import { FREE_MAIL } from "./bankerRead";

export interface SheetRow {
  firm: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  status: string;
  linkedin: string;
  note: string;
}

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(f);
      f = "";
    }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(f);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      f = "";
    } else f += ch;
  }
  row.push(f);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const COLS = ["firm", "name", "title", "email", "phone", "status", "linkedin", "note"] as const;

export function sheetRows(text: string): SheetRow[] {
  const [head, ...body] = parseCsv(text);
  if (!head) return [];
  const idx = COLS.map((c) => head.findIndex((h) => h.trim().toLowerCase() === c));
  if (idx.some((i) => i < 0)) throw new Error("Columns must be: Firm, Name, Title, Email, Phone, Status, LinkedIn, Note");
  return body.map((r) => Object.fromEntries(COLS.map((c, n) => [c, (r[idx[n]] ?? "").trim()])) as unknown as SheetRow);
}

export interface StoredFirm {
  id: string;
  name: string;
  nameKey: string;
  domain: string | null;
}
export interface StoredPerson {
  id: string;
  name: string;
  nameKey: string;
  firmId: string | null;
  email: string | null;
  linkedinUrl: string | null;
}

export type MatchedBy = "email" | "name + firm" | "new";
export type PlanAction =
  | "add link"
  | "already has this link"
  | "replace link"
  | "to confirm"
  | "create with link"
  | "create, then to confirm"
  | "create, no link"
  | "skip";

export interface PlanRow {
  row: number;
  name: string;
  firm: string;
  link: string | null;
  matchedBy: MatchedBy | null;
  personId: string | null;
  /** The firm the person is (or will be) under: a stored firm's id, or null when a new firm is made. */
  firmId: string | null;
  newFirm: boolean;
  action: PlanAction;
  why: string;
  note: string;
  title: string | null;
  email: string | null;
  phone: string | null;
}

const domainOf = (email: string) => {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  return d && !FREE_MAIL.has(d) ? d : null;
};

/**
 * Plans the sheet against what is stored. A person not stored is created for Matched and To confirm rows; for any other
 * status only when their firm is in `createNotFound` (firm names as in the sheet), and then without a link.
 */
export function planLinkedIn(rows: SheetRow[], firms: StoredFirm[], people: StoredPerson[], opt: { createNotFound?: string[] } = {}): PlanRow[] {
  const createFor = new Set((opt.createNotFound ?? []).map(normFirmKey));
  const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p] as const)); // filtered just above
  const out: PlanRow[] = [];
  /** People this plan creates, so a second row for one of them never makes a second person. */
  const made = new Map<string, number>();
  rows.forEach((r, i) => {
    const status = r.status.toLowerCase();
    const kind = status === "matched" ? "matched" : status === "to confirm" ? "confirm" : "other";
    const email = r.email.toLowerCase() || null;
    const link = r.linkedin ? linkedInUrl(r.linkedin) : null;
    const base = { row: i + 2, name: r.name, firm: r.firm, link, note: r.note, title: r.title || null, email, phone: r.phone || null };
    const skip = (why: string): PlanRow => ({ ...base, matchedBy: null, personId: null, firmId: null, newFirm: false, action: "skip", why });
    if (!r.name.trim()) return void out.push(skip("no name"));
    if (kind !== "other" && !link) return void out.push(skip(r.linkedin ? "not a linkedin.com address" : "no link"));
    // The firm: by its name, else by the email's domain.
    const fKey = normFirmKey(r.firm);
    const dom = email ? domainOf(email) : null;
    const firm = firms.find((f) => f.nameKey === fKey) ?? (dom ? firms.find((f) => f.domain === dom) : undefined);
    // The person: email first, then name at that firm.
    const pKey = normPersonKey(r.name);
    let p = email ? byEmail.get(email) : undefined;
    let by: MatchedBy = "email";
    if (!p && firm) {
      const same = people.filter((x) => x.nameKey === pKey && x.firmId === firm.id);
      if (same.length > 1) return void out.push(skip("two stored people with this name at this firm"));
      p = same[0];
      by = "name + firm";
    }
    if (p) {
      const firmId = p.firmId;
      if (kind === "other") return void out.push({ ...skip(`status "${r.status}"`), matchedBy: by, personId: p.id, firmId });
      const m = { ...base, matchedBy: by, personId: p.id, firmId, newFirm: false };
      if (kind === "confirm") return void out.push({ ...m, action: "to confirm", why: "" });
      if (p.linkedinUrl === link) return void out.push({ ...m, action: "already has this link", why: "" });
      return void out.push({ ...m, action: p.linkedinUrl ? "replace link" : "add link", why: p.linkedinUrl ? "has another link" : "" });
    }
    // Not stored: created under their firm (a new firm when none matches), once.
    if (kind === "other" && !createFor.has(fKey)) return void out.push(skip(`status "${r.status}", not stored`));
    if (!r.firm.trim() || fKey === "individual") return void out.push(skip("no firm"));
    const k = email ?? `${fKey}|${pKey}`;
    if (made.has(k)) return void out.push(skip(`same person as row ${made.get(k)}`));
    made.set(k, i + 2);
    out.push({
      ...base,
      matchedBy: "new",
      personId: null,
      firmId: firm?.id ?? null,
      newFirm: !firm,
      action: kind === "matched" ? "create with link" : kind === "confirm" ? "create, then to confirm" : "create, no link",
      why: firm ? "" : "new firm",
    });
  });
  return out;
}
