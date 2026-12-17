// SPEC §15.23: adds bankers a person has read from stored decks (a logo, an image page, a name the reader can't match).
//   npx tsx --conditions=react-server scripts/banker-add.mts <plan.json> [--write]
// The plan names real people: keep it out of git. Without --write it changes nothing and prints what each line would
// do. With --write, in one transaction as the Team user, with an audit note per deal. A firm matches by domain, then
// name; a person by email, then name at that firm. Stored details are never changed. Safe to run twice. Back up first.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { normFirmKey, normPersonKey } from "../src/lib/domain/bankers";
import { audit } from "../src/lib/server/company";

const text = z.string().trim().min(1).max(160);
const email = z.string().trim().toLowerCase().email();
const planSchema = z.array(
  z.object({
    companyId: text,
    fileId: text,
    page: z.number().int().positive(),
    firm: text,
    domain: text.toLowerCase().optional(),
    email: email.optional(),
    phone: text.optional(),
    people: z.array(z.object({ name: text, title: text.optional(), email: email.optional(), phone: text.optional() })).default([]),
  }),
);

const file = process.argv[2];
if (!file || file.startsWith("--")) throw new Error("Usage: scripts/banker-add.mts <plan.json> [--write]");
const write = process.argv.includes("--write");

const plan = planSchema.parse(JSON.parse(readFileSync(file, "utf8")));
const lines: string[] = [];
const n = { firms: 0, people: 0, dealFirms: 0, dealPeople: 0 };

/** One pass over the plan. The dry run only reads: a firm or person it would create gets a stand-in id. */
async function apply(tx: Pick<typeof db, "file" | "bankerFirm" | "banker" | "dealFirm" | "dealBanker">, log?: (companyId: string, note: string) => Promise<unknown>) {
  const planned = new Map<string, string>();
  for (const p of plan) {
    const deck = await tx.file.findFirst({ where: { id: p.fileId, companyId: p.companyId, kind: "DECK" }, select: { company: { select: { name: true } } } });
    if (!deck?.company) throw new Error(`no such deck on that company: ${p.fileId}`);
    const { companyId, fileId, page } = p;
    const nameKey = normFirmKey(p.firm);
    const did: string[] = [];
    const firm = (p.domain ? await tx.bankerFirm.findUnique({ where: { domain: p.domain } }) : null) ?? (await tx.bankerFirm.findUnique({ where: { nameKey } }));
    let firmId = firm?.id ?? planned.get(nameKey);
    const firmName = firm?.name ?? p.firm;
    if (!firmId) {
      firmId = log ? (await tx.bankerFirm.create({ data: { name: p.firm, nameKey, domain: p.domain, email: p.email, phone: p.phone } })).id : `new:${nameKey}`;
      planned.set(nameKey, firmId);
      n.firms++;
      did.push(`new firm ${firmName}`);
    }
    if (!(await tx.dealFirm.findUnique({ where: { companyId_firmId: { companyId, firmId } } }))) {
      if (log) await tx.dealFirm.create({ data: { companyId, firmId, source: "deck", fileId, page } });
      n.dealFirms++;
      did.push(`firm ${firmName} linked`);
    }
    for (const x of p.people) {
      const key = normPersonKey(x.name);
      const b = (x.email ? await tx.banker.findUnique({ where: { email: x.email } }) : null) ?? (await tx.banker.findFirst({ where: { nameKey: key, firmId } }));
      let bankerId = b?.id;
      if (!bankerId) {
        bankerId = log ? (await tx.banker.create({ data: { name: x.name, nameKey: key, title: x.title, firmId, email: x.email, phone: x.phone } })).id : `new:${key}`;
        n.people++;
      }
      if (await tx.dealBanker.findUnique({ where: { companyId_bankerId: { companyId, bankerId } } })) continue;
      if (log) await tx.dealBanker.create({ data: { companyId, bankerId, firmId, title: x.title ?? b?.title, source: "deck", fileId, page } });
      n.dealPeople++;
      did.push(`${b?.name ?? x.name} linked${b ? "" : " (new)"}`);
    }
    if (did.length) await log?.(companyId, `Bankers added from the deck: ${did.join(", ")}`);
    lines.push(`${deck.company.name}: ${did.join(", ") || "nothing to add"}`);
  }
}

try {
  if (write) {
    const me = await systemUser();
    await db.$transaction((tx) => apply(tx, (companyId, note) => audit(tx, companyId, me.id, [{ note }])), { timeout: 120_000 });
  } else await apply(db);
  console.log(lines.join("\n"));
  console.log(JSON.stringify(n));
  console.log(write ? "written" : "dry run: nothing written");
} finally {
  await db.$disconnect();
}
