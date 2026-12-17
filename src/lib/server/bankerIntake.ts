import "server-only";
// Bankers from new decks (SPEC §15.23): read without AI from the deck's text layer when a deck is saved to a company.
// A stored banker (by email) is linked straight away, and a new firm or person is stored and linked when certain;
// everything else waits in "To confirm" on the Bankers page. Never logs a name, email or deck text.
import { systemUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { officeConvert, pdfPages, pptxText } from "@/lib/ai/deck";
import { isAdviserFirm, isCertain, readBankers } from "@/lib/domain/bankerRead";
import { normPersonKey } from "@/lib/domain/bankers";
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

/** What one stored deck says about its bankers; writes nothing. Null when the file isn't a company's deck. */
export async function readDeck(fileId: string) {
  const f = await db.file.findUnique({
    where: { id: fileId },
    select: { id: true, companyId: true, originalName: true, mime: true, storageKey: true, kind: true, company: { select: { name: true } } },
  });
  if (!f?.companyId || !f.company || f.kind !== "DECK") return null;
  const pages = await deckPages(await storage().read(f.storageKey), f.originalName, f.mime);
  return {
    fileId,
    fileName: f.originalName,
    companyId: f.companyId,
    company: f.company.name,
    pages,
    read: readBankers(pages, { company: f.company.name }),
  };
}

/** Reads one stored deck for bankers and stores what it finds. Safe to call more than once for the same file. */
export async function readDeckBankers(fileId: string): Promise<{ linked: number; toConfirm: number }> {
  const deck = await readDeck(fileId);
  if (!deck) return { linked: 0, toConfirm: 0 };
  const { companyId, read } = deck;
  if (!read.firms.length) return { linked: 0, toConfirm: 0 };

  const emails = read.firms.flatMap((x) => x.people.map((p) => p.email).filter((e): e is string => !!e));
  const domains = read.firms.map((x) => x.domain).filter((d): d is string => !!d);
  const keys = read.firms.map((x) => x.key);
  const [known, knownFirms, dismissed] = await Promise.all([
    db.banker.findMany({ where: { email: { in: emails } }, select: { id: true, email: true, firmId: true, title: true } }),
    db.bankerFirm.findMany({ where: { OR: [{ domain: { in: domains } }, { nameKey: { in: keys } }] }, select: { id: true, domain: true, nameKey: true } }),
    db.bankerCheck.findMany({ where: { companyId, status: "DISMISSED" }, select: { key: true } }),
  ]);
  const byEmail = new Map(known.map((b) => [b.email ?? "", b]));
  const notBankers = new Set(dismissed.map((c) => c.key));

  const me = await systemUser();
  let linked = 0;
  let toConfirm = 0;
  let newFirms = 0;
  await db.$transaction(async (tx) => {
    const linkFirm = (firmId: string, page: number) =>
      tx.dealFirm.upsert({
        where: { companyId_firmId: { companyId, firmId } },
        create: { companyId, firmId, source: "deck", fileId, page },
        update: {},
      });
    for (const firm of read.firms) {
      // By email domain, else by its printed name (a name made from the domain is no evidence).
      let firmId =
        knownFirms.find((x) => firm.domain && x.domain === firm.domain)?.id ??
        (firm.confidence === "high" ? knownFirms.find((x) => x.nameKey === firm.key)?.id : undefined);
      const firmKey = checkKey(companyId, `firm:${firm.domain ?? firm.key}`);
      const personKey = (p: (typeof firm.people)[number]) => checkKey(companyId, p.email ?? `${firm.key}:${p.name}`);
      if (!firmId && isAdviserFirm(firm) && ![firmKey, ...firm.people.map(personKey)].some((k) => notBankers.has(k))) {
        firmId = (await tx.bankerFirm.create({ data: { name: firm.name, nameKey: firm.key, domain: firm.domain, email: firm.email, phone: firm.phone } })).id;
        newFirms++;
      }
      if (firmId) await linkFirm(firmId, firm.page);
      for (const p of firm.people) {
        const key = personKey(p);
        let b = p.email ? byEmail.get(p.email) : undefined;
        if (!b && firmId && isCertain(p) && !notBankers.has(key)) {
          const nameKey = normPersonKey(p.name);
          const select = { id: true, email: true, firmId: true, title: true } as const;
          b =
            (await tx.banker.findFirst({ where: { nameKey, firmId }, select })) ??
            (await tx.banker.create({ data: { name: p.name, nameKey, title: p.title, firmId, email: p.email, phone: p.phone }, select }));
          await tx.bankerCheck.updateMany({ where: { key, status: "OPEN" }, data: { status: "DONE", resolvedAt: new Date(), resolvedById: me.id } });
        }
        if (b) {
          const had = await tx.dealBanker.findUnique({ where: { companyId_bankerId: { companyId, bankerId: b.id } }, select: { bankerId: true } });
          if (!had) {
            await tx.dealBanker.create({ data: { companyId, bankerId: b.id, firmId: b.firmId, title: p.title ?? b.title, source: "deck", fileId, page: p.page } });
            linked++;
          }
          if (b.firmId) await linkFirm(b.firmId, p.page);
          continue;
        }
        const r = await tx.bankerCheck.createMany({
          data: [
            {
              key,
              companyId,
              fileId,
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
          data: [{ key: firmKey, companyId, fileId, page: firm.page, firmName: firm.name, email: firm.email, phone: firm.phone, reason: "new firm, no person printed" }],
          skipDuplicates: true,
        });
        toConfirm += r.count;
      }
    }
    if (linked || toConfirm || newFirms)
      await audit(tx, companyId, me.id, [
        { note: `Bankers read from ${deck.fileName}: ${linked} linked${newFirms ? `, ${newFirms} new ${newFirms === 1 ? "firm" : "firms"}` : ""}${toConfirm ? `, ${toConfirm} to confirm` : ""}` },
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
