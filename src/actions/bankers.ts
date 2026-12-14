"use server";
// Bankers (SPEC §15.23): the list, firm and person pages, and their contact fields.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { FREE_MAIL } from "@/lib/domain/bankerRead";
import { linkedInUrl, normFirmKey, normPersonKey, type BankerCheckItem, type ContactFields, type FirmCard, type FirmPage, type PersonPage } from "@/lib/domain/bankers";
import { run, runRead, UserError } from "@/lib/server/action";
import { loadFirmCards, loadFirmPage, loadPersonPage } from "@/lib/server/bankers";
import { audit } from "@/lib/server/company";

const id = z.string().min(1).max(64);

export async function getBankers() {
  return runRead<FirmCard[]>(async () => {
    await requireRole();
    return loadFirmCards();
  });
}

export async function getFirm(firmId: string) {
  return runRead<FirmPage>(async () => {
    await requireRole();
    const page = await loadFirmPage(id.parse(firmId));
    if (!page) throw new UserError("That firm is no longer stored. Go back to the list.");
    return page;
  });
}

export async function getPerson(personId: string) {
  return runRead<PersonPage>(async () => {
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

// ─── To confirm: bankers read from new decks (SPEC §15.23) ─────────────────────

export async function listBankerChecks() {
  return runRead<BankerCheckItem[]>(async () => {
    await requireRole();
    const rows = await db.bankerCheck.findMany({
      where: { status: "OPEN" },
      orderBy: [{ createdAt: "desc" }, { page: "asc" }],
      take: 200,
      include: {
        company: { select: { name: true } },
        file: { select: { originalName: true } },
        banker: { select: { id: true, name: true, firm: { select: { id: true, name: true } } } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      company: r.company?.name ?? null,
      banker: r.banker,
      linkedinUrl: r.linkedinUrl && linkedInUrl(r.linkedinUrl),
      fileName: r.file?.originalName ?? null,
      page: r.page,
      name: r.name,
      title: r.title,
      email: r.email,
      phone: r.phone,
      firmName: r.firmName,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
    }));
  });
}

const confirmSchema = z.object({
  name: z.string().trim().max(120),
  title: z.string().trim().max(120).transform(blank),
  firmName: z.string().trim().max(160),
});

/** Stores a checked banker (and firm) and links them to the deal. An empty name stores the firm alone. */
export async function confirmBankerCheck(checkId: string, input: z.input<typeof confirmSchema>) {
  return run<{ id: string }>(async () => {
    const me = await requireRole();
    const cid = id.parse(checkId);
    const p = confirmSchema.parse(input);
    await db.$transaction(async (tx) => {
      const c = await tx.bankerCheck.findUnique({ where: { id: cid } });
      if (!c || c.status !== "OPEN") throw new UserError("That one was already handled. Reload to see the latest.");
      if (c.bankerId) {
        // A LinkedIn profile to confirm: store it on the person; the name and title may be corrected here too.
        const b = await tx.banker.findUnique({ where: { id: c.bankerId } });
        const url = c.linkedinUrl && linkedInUrl(c.linkedinUrl);
        if (!b || !url) throw new UserError("That one was already handled. Reload to see the latest.");
        if (p.name.length < 2) throw new UserError("Give the person's name.");
        await tx.banker.update({ where: { id: b.id }, data: { linkedinUrl: url, name: p.name, nameKey: normPersonKey(p.name), title: p.title } });
        await tx.bankerCheck.update({ where: { id: cid }, data: { status: "DONE", resolvedAt: new Date(), resolvedById: me.id } });
        await audit(tx, null, me.id, [
          { field: "banker.linkedinUrl", from: b.linkedinUrl, to: url },
          { field: "banker.name", from: b.name, to: p.name },
          { field: "banker.title", from: b.title, to: p.title },
        ]);
        return;
      }
      const companyId = c.companyId;
      if (!companyId) throw new UserError("That one was already handled. Reload to see the latest.");
      const domain = c.email?.split("@")[1]?.toLowerCase() ?? null;
      const firmDomain = domain && !FREE_MAIL.has(domain) ? domain : null;
      if (p.firmName.length < 2) throw new UserError("Give the firm's name.");
      const nameKey = normFirmKey(p.firmName);
      let firm =
        (firmDomain ? await tx.bankerFirm.findUnique({ where: { domain: firmDomain } }) : null) ??
        (await tx.bankerFirm.findUnique({ where: { nameKey } }));
      firm ??= await tx.bankerFirm.create({
        data: { name: p.firmName, nameKey, domain: firmDomain, ...(c.name ? {} : { email: c.email, phone: c.phone }) },
      });
      await tx.dealFirm.upsert({
        where: { companyId_firmId: { companyId: companyId, firmId: firm.id } },
        create: { companyId: companyId, firmId: firm.id, source: "deck", fileId: c.fileId, page: c.page },
        update: {},
      });
      let what = `firm ${firm.name}`;
      if (p.name) {
        if (p.name.length < 3) throw new UserError("Give the person's full name, or clear it to add the firm alone.");
        const personKey = normPersonKey(p.name);
        let b =
          (c.email ? await tx.banker.findUnique({ where: { email: c.email } }) : null) ??
          (await tx.banker.findFirst({ where: { nameKey: personKey, firmId: firm.id } }));
        b ??= await tx.banker.create({
          data: { name: p.name, nameKey: personKey, title: p.title, firmId: firm.id, email: c.email, phone: c.phone },
        });
        await tx.dealBanker.upsert({
          where: { companyId_bankerId: { companyId: companyId, bankerId: b.id } },
          create: { companyId: companyId, bankerId: b.id, firmId: firm.id, title: p.title, source: "deck", fileId: c.fileId, page: c.page },
          update: {},
        });
        what = `${b.name} (${firm.name})`;
      }
      await tx.bankerCheck.update({ where: { id: cid }, data: { status: "DONE", resolvedAt: new Date(), resolvedById: me.id } });
      await audit(tx, companyId, me.id, [{ note: `Banker confirmed from the deck: ${what}` }]);
    });
    return { id: cid };
  });
}

/** "Not a banker": closes the check and stores nothing. */
export async function dismissBankerCheck(checkId: string) {
  return run<{ id: string }>(async () => {
    const me = await requireRole();
    const cid = id.parse(checkId);
    const r = await db.bankerCheck.updateMany({ where: { id: cid, status: "OPEN" }, data: { status: "DISMISSED", resolvedAt: new Date(), resolvedById: me.id } });
    if (!r.count) throw new UserError("That one was already handled. Reload to see the latest.");
    return { id: cid };
  });
}
