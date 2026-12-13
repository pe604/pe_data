// SPEC §15.23: LinkedIn profiles for stored bankers, from a sheet filled by hand (CSV: Firm, Name, Title, Email, Phone,
// Status, LinkedIn, Note). Keep the sheet out of git (it names real people).
//   npx tsx --conditions=react-server scripts/banker-linkedin.mts <sheet.csv> [--create-not-found "Firm A;Firm B"] [--out plan.tsv] [--write]
// Without --write it changes nothing: it prints counts and writes the plan (person, firm, link, matched or new) to
// --out. With --write, in one transaction as the Team user: links on matched people, new people (and firms) once,
// To confirm checks with the candidate link and the note. Safe to run twice. Back up first (scripts/db-data.mts).
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { normFirmKey, normPersonKey } from "../src/lib/domain/bankers";
import { planLinkedIn, sheetRows, type PlanRow } from "../src/lib/domain/bankerLinkedIn";
import { FREE_MAIL } from "../src/lib/domain/bankerRead";
import { audit } from "../src/lib/server/company";

const args = process.argv.slice(2);
const valueOf = (flag: string) => (args.indexOf(flag) >= 0 ? args[args.indexOf(flag) + 1] : null);
const file = args.find((a, i) => !a.startsWith("--") && !["--out", "--create-not-found"].includes(args[i - 1]));
if (!file) {
  console.error('Usage: scripts/banker-linkedin.mts <sheet.csv> [--create-not-found "Firm A;Firm B"] [--out plan.tsv] [--write]');
  process.exit(1);
}
const write = args.includes("--write");
const out = valueOf("--out");
const createNotFound = (valueOf("--create-not-found") ?? "").split(";").map((f) => f.trim()).filter(Boolean);

try {
  const rows = sheetRows(readFileSync(file, "utf8"));
  const [firms, people] = await Promise.all([
    db.bankerFirm.findMany({ select: { id: true, name: true, nameKey: true, domain: true } }),
    db.banker.findMany({ select: { id: true, name: true, nameKey: true, firmId: true, email: true, linkedinUrl: true } }),
  ]);
  const plan = planLinkedIn(rows, firms, people, { createNotFound });
  const firmName = new Map(firms.map((f) => [f.id, f.name]));
  const count = (a: PlanRow["action"][]) => plan.filter((p) => a.includes(p.action)).length;
  const newFirms = new Set(plan.filter((p) => p.newFirm).map((p) => normFirmKey(p.firm)));
  console.log(
    JSON.stringify({
      rows: rows.length,
      linksAdded: count(["add link", "replace link", "create with link"]),
      replacing: count(["replace link"]),
      alreadyThere: count(["already has this link"]),
      newPeople: count(["create with link", "create, then to confirm", "create, no link"]),
      newFirms: newFirms.size,
      toConfirm: count(["to confirm", "create, then to confirm"]),
      skipped: count(["skip"]),
    }),
  );
  if (out) {
    const line = (p: PlanRow) =>
      [p.row, p.name, p.firmId ? (firmName.get(p.firmId) ?? p.firm) : p.firm, p.link ?? "", p.matchedBy ?? "", p.action, p.why, p.note].map((c) => String(c).replace(/[\t\n]/g, " ")).join("\t");
    writeFileSync(out, ["row\tperson\tfirm\tlink\tmatched by\taction\twhy\tnote", ...plan.map(line)].join("\n") + "\n");
    console.log(`plan written to ${out}`);
  }
  if (!write) {
    console.log("dry run: nothing written");
  } else {
    const me = await systemUser();
    const done = await db.$transaction(
      async (tx) => {
        const firmIds = new Map<string, string>(); // new firms by name key, made once
        let links = 0, made = 0, checks = 0;
        for (const p of plan) {
          if (p.action === "skip" || p.action === "already has this link") continue;
          let personId = p.personId;
          if (!personId) {
            let firmId = p.firmId;
            if (!firmId) {
              const key = normFirmKey(p.firm);
              firmId = firmIds.get(key) ?? (await tx.bankerFirm.findUnique({ where: { nameKey: key }, select: { id: true } }))?.id ?? null;
              if (!firmId) {
                const d = p.email?.split("@")[1] ?? null;
                const domain = d && !FREE_MAIL.has(d) && !(await tx.bankerFirm.findUnique({ where: { domain: d } })) ? d : null;
                firmId = (await tx.bankerFirm.create({ data: { name: p.firm, nameKey: key, domain } })).id;
              }
              firmIds.set(key, firmId);
            }
            const again = p.email ? await tx.banker.findUnique({ where: { email: p.email }, select: { id: true } }) : null;
            personId =
              again?.id ??
              (
                await tx.banker.create({
                  data: { name: p.name, nameKey: normPersonKey(p.name), title: p.title, firmId, email: p.email, phone: p.phone, linkedinUrl: p.action === "create with link" ? p.link : null },
                })
              ).id;
            if (!again) made++;
            if (p.action === "create with link") links++;
          } else if (p.action === "add link" || p.action === "replace link") {
            await tx.banker.update({ where: { id: personId }, data: { linkedinUrl: p.link } });
            links++;
          }
          if (p.action === "to confirm" || p.action === "create, then to confirm") {
            const r = await tx.bankerCheck.createMany({
              data: [{ key: `linkedin:${personId}:${p.link}`, bankerId: personId, linkedinUrl: p.link, name: p.name, title: p.title, email: p.email, firmName: p.firm, reason: p.note || "LinkedIn profile to confirm" }],
              skipDuplicates: true,
            });
            checks += r.count;
          }
        }
        await audit(tx, null, me.id, [{ note: `Banker LinkedIn sheet loaded: ${links} links, ${made} new people, ${checks} to confirm` }]);
        return { links, made, checks };
      },
      { timeout: 60_000 },
    );
    console.log("written", JSON.stringify(done));
  }
} finally {
  await db.$disconnect();
}
