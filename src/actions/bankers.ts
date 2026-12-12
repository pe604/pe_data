"use server";
// Bankers (SPEC §15.23): the list, firm and person pages, and their contact fields.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { linkedInUrl, type ContactFields, type FirmCard, type FirmPage, type PersonPage } from "@/lib/domain/bankers";
import { run, UserError } from "@/lib/server/action";
import { loadFirmCards, loadFirmPage, loadPersonPage } from "@/lib/server/bankers";
import { audit } from "@/lib/server/company";

const id = z.string().min(1).max(64);

export async function getBankers() {
  return run<FirmCard[]>(async () => {
    await requireRole();
    return loadFirmCards();
  });
}

export async function getFirm(firmId: string) {
  return run<FirmPage>(async () => {
    await requireRole();
    const page = await loadFirmPage(id.parse(firmId));
    if (!page) throw new UserError("That firm is no longer stored. Go back to the list.");
    return page;
  });
}

export async function getPerson(personId: string) {
  return run<PersonPage>(async () => {
    await requireRole();
    const page = await loadPersonPage(id.parse(personId));
    if (!page) throw new UserError("That banker is no longer stored. Go back to the list.");
    return page;
  });
}

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
const contactSchema = z
  .object({
    email: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((v) => blank(v)?.toLowerCase() ?? null)
      .refine((v) => v === null || z.string().email().safeParse(v).success, "Invalid email"),
    phone: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .transform(blank)
      .refine((v) => v === null || /^[+\d][\d\s().\-/]{5,39}$/.test(v), "Invalid phone"),
    linkedinUrl: z.string().trim().max(300).nullable().transform(blank),
    notes: z.string().trim().max(1000).nullable().transform(blank),
  })
  .partial();

type Patch = z.input<typeof contactSchema>;

/** Parses a contact patch; a LinkedIn address that isn't an https linkedin.com one is refused with a message. */
function parseContact(patch: Patch): Partial<ContactFields> {
  const p = contactSchema.parse(patch);
  if (p.linkedinUrl !== undefined && p.linkedinUrl !== null) {
    const u = linkedInUrl(p.linkedinUrl);
    if (!u) throw new UserError("Use a LinkedIn address, like https://www.linkedin.com/in/name.");
    p.linkedinUrl = u;
  }
  return p;
}

/** Audit entries for a contact change; email and phone are noted without their values. */
function contactAudit(kind: "Firm" | "Banker", name: string, before: ContactFields, after: Partial<ContactFields>) {
  const out: ({ field: string; from: string | null; to: string | null } | { note: string })[] = [];
  for (const k of ["email", "phone", "linkedinUrl", "notes"] as const) {
    if (after[k] === undefined || (after[k] ?? null) === (before[k] ?? null)) continue;
    if (k === "email" || k === "phone") out.push({ note: `${kind} ${name}: ${k} changed` });
    else out.push({ field: `banker.${k}`, from: before[k], to: after[k] ?? null });
  }
  return out;
}

export async function updateFirmContact(firmId: string, patch: Patch) {
  return run<FirmPage>(async () => {
    const me = await requireRole();
    const fid = id.parse(firmId);
    const data = parseContact(patch);
    await db.$transaction(async (tx) => {
      const before = await tx.bankerFirm.findUnique({ where: { id: fid } });
      if (!before) throw new UserError("That firm is no longer stored. Go back to the list.");
      await tx.bankerFirm.update({ where: { id: fid }, data });
      await audit(tx, null, me.id, contactAudit("Firm", before.name, before, data));
    });
    const page = await loadFirmPage(fid);
    if (!page) throw new UserError("That firm is no longer stored. Go back to the list.");
    return page;
  });
}

export async function updatePersonContact(personId: string, patch: Patch) {
  return run<PersonPage>(async () => {
    const me = await requireRole();
    const pid = id.parse(personId);
    const data = parseContact(patch);
    await db.$transaction(async (tx) => {
      const before = await tx.banker.findUnique({ where: { id: pid } });
      if (!before) throw new UserError("That banker is no longer stored. Go back to the list.");
      if (data.email && data.email !== before.email) {
        const other = await tx.banker.findUnique({ where: { email: data.email }, select: { id: true } });
        if (other) throw new UserError("Another banker already has that email.");
      }
      await tx.banker.update({ where: { id: pid }, data });
      await audit(tx, null, me.id, contactAudit("Banker", before.name, before, data));
    });
    const page = await loadPersonPage(pid);
    if (!page) throw new UserError("That banker is no longer stored. Go back to the list.");
    return page;
  });
}
