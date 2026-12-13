import "server-only";
// Bankers from new decks (SPEC §15.23): read without AI from the deck's text layer when a deck is uploaded. A person
// whose email is already a stored banker is linked straight away (an exact match, not a guess); everything else waits
// in "To confirm" on the Bankers page. Never logs a name, email or deck text.
import { systemUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { officeConvert, pdfPages, pptxText } from "@/lib/ai/deck";
import { readBankers } from "@/lib/domain/bankerRead";
import { storage } from "@/lib/storage";
import { audit } from "./company";

/** The deck's text, one string per page or slide. Empty for a scanned deck. */
async function deckPages(bytes: Buffer, name: string, mime: string): Promise<string[]> {
  const lower = name.toLowerCase();
  if (mime === "application/pdf" || lower.endsWith(".pdf")) return (await pdfPages(bytes)) ?? [];
  if (lower.endsWith(".pptx")) {
    const pdf = await officeConvert(bytes, "pptx", "pdf");
    if (pdf) return (await pdfPages(pdf)) ?? [];
    return (await pptxText(bytes)).split(/\n*\[Slide \d+\]\n/).filter((s) => s.trim());
  }
  return [];
}

/** Check keys: one per company and email (or firm), so a deck read twice adds nothing new. */
export const checkKey = (companyId: string, what: string) => `${companyId}:${what.toLowerCase()}`;

/** Reads one stored deck for bankers. Safe to call more than once for the same file. */
export async function readDeckBankers(fileId: string): Promise<{ linked: number; toConfirm: number }> {
  const f = await db.file.findUnique({
    where: { id: fileId },
    select: { id: true, companyId: true, originalName: true, mime: true, storageKey: true, kind: true, company: { select: { name: true } } },
  });
  if (!f?.companyId || !f.company || f.kind !== "DECK") return { linked: 0, toConfirm: 0 };
  const companyId = f.companyId;
  const pages = await deckPages(await storage().read(f.storageKey), f.originalName, f.mime);
  const read = readBankers(pages, { company: f.company.name });
  if (!read.firms.length) return { linked: 0, toConfirm: 0 };

  const emails = read.firms.flatMap((x) => x.people.map((p) => p.email).filter((e): e is string => !!e));
  const domains = read.firms.map((x) => x.domain).filter((d): d is string => !!d);
  const [known, knownFirms] = await Promise.all([
    db.banker.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, firmId: true, title: true } }),
    db.bankerFirm.findMany({ where: { domain: { in: domains } }, select: { id: true, domain: true } }),
  ]);
  const byEmail = new Map(known.map((b) => [b.email ?? "", b]));
  const firmByDomain = new Map(knownFirms.map((x) => [x.domain ?? "", x.id]));

  const me = await systemUser();
  let linked = 0;
  let toConfirm = 0;
  await db.$transaction(async (tx) => {
    const linkFirm = (firmId: string, page: number) =>
      tx.dealFirm.upsert({
        where: { companyId_firmId: { companyId, firmId } },
        create: { companyId, firmId, source: "deck", fileId: f.id, page },
        update: {},
      });
    for (const firm of read.firms) {
      const firmId = firm.domain ? firmByDomain.get(firm.domain) : undefined;
      if (firmId) await linkFirm(firmId, firm.page);
      for (const p of firm.people) {
        const b = p.email ? byEmail.get(p.email) : undefined;
        if (b) {
          const had = await tx.dealBanker.findUnique({ where: { companyId_bankerId: { companyId, bankerId: b.id } }, select: { bankerId: true } });
          if (!had) {
            await tx.dealBanker.create({ data: { companyId, bankerId: b.id, firmId: b.firmId, title: p.title ?? b.title, source: "deck", fileId: f.id, page: p.page } });
            linked++;
          }
          if (b.firmId) await linkFirm(b.firmId, p.page);
          continue;
        }
        const r = await tx.bankerCheck.createMany({
          data: [
            {
              key: checkKey(companyId, p.email ?? `${firm.key}:${p.name}`),
              companyId,
              fileId: f.id,
              page: p.page,
              name: p.name || null,
              title: p.title,
              email: p.email,
              phone: p.phone,
              firmName: firm.name,
              reason: p.why.length ? p.why.join("; ") : "new banker",
            },
          ],
          skipDuplicates: true,
        });
        toConfirm += r.count;
      }
      // A new firm printed with no person: the firm alone is worth confirming.
      if (!firmId && !firm.people.length) {
        const r = await tx.bankerCheck.createMany({
          data: [{ key: checkKey(companyId, `firm:${firm.domain ?? firm.key}`), companyId, fileId: f.id, page: firm.page, firmName: firm.name, email: firm.email, phone: firm.phone, reason: "new firm, no person printed" }],
          skipDuplicates: true,
        });
        toConfirm += r.count;
      }
    }
    if (linked || toConfirm)
      await audit(tx, companyId, me.id, [
        { note: `Bankers read from ${f.originalName}: ${linked} linked${toConfirm ? `, ${toConfirm} to confirm` : ""}` },
      ]);
  });
  return { linked, toConfirm };
}

/** Runs readDeckBankers after a response; a failure never fails the upload. */
export async function readDeckBankersQuietly(fileId: string) {
  try {
    await readDeckBankers(fileId);
  } catch (e) {
    console.error("[bankers] deck read failed", fileId, (e as { code?: string })?.code ?? (e as Error)?.name);
  }
}
