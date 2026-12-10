// Re-settles a company's figures with the current rules (SPEC §15.17–15.18) and nothing else: no line is added, joined
// or renamed, no reading is changed, no AI call. It picks the figure shown for every line and period that has readings,
// and opens or resolves the issues settling decides. A dry run by default: the settle runs in a transaction that is
// rolled back, and the changes are counted. --write keeps them (one audit row per company). Back up first.
//
//   npx tsx --conditions=react-server scripts/settle.mts "<company>" [more companies…] [--write] [--show]
//
// --show lists each changed figure (line, period, before → after) for the person running it; nothing is logged elsewhere.
import "dotenv/config";

const args = process.argv.slice(2);
const write = args.includes("--write");
const show = args.includes("--show");
const names = args.filter((a) => !a.startsWith("--"));
if (!names.length) {
  console.log('Usage: scripts/settle.mts "<company>" [...] [--write] [--show]');
  process.exit(1);
}

const { db } = await import("../src/lib/db");
const { settleMany } = await import("../src/lib/mis/store");
const { systemUser } = await import("../src/lib/auth/session");
const { audit } = await import("../src/lib/server/company");

class RollBack extends Error {}
const me = await systemUser();

for (const name of names) {
  const co = await db.company.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true } });
  if (!co) {
    console.log(`${name}: not found`);
    continue;
  }
  const pairs = await db.misReading.findMany({ where: { line: { companyId: co.id } }, select: { lineId: true, period: true }, distinct: ["lineId", "period"] });
  const snap = async (tx: Pick<typeof db, "misValue" | "misIssue">) => ({
    values: new Map(
      (await tx.misValue.findMany({ where: { line: { companyId: co.id } }, select: { lineId: true, period: true, value: true, sourceFileId: true } })).map((v) => [
        `${v.lineId}|${v.period}`,
        { value: Number(v.value), file: v.sourceFileId },
      ]),
    ),
    issues: new Map((await tx.misIssue.findMany({ where: { companyId: co.id }, select: { key: true, kind: true, status: true } })).map((i) => [i.key, i])),
  });
  let report = "";
  try {
    await db.$transaction(
      async (tx) => {
        const before = await snap(tx);
        await settleMany(tx, co.id, pairs, me.id);
        const after = await snap(tx);
        let changed = 0;
        let fileOnly = 0;
        let added = 0;
        let removed = 0;
        const lines: string[] = [];
        for (const [k, a] of after.values) {
          const b = before.values.get(k);
          if (!b) added++;
          else if (b.value !== a.value) {
            changed++;
            if (show) lines.push(`${k}: ${b.value} → ${a.value}  [${b.file ?? "-"} → ${a.file ?? "-"}]`);
          } else if (b.file !== a.file) fileOnly++;
        }
        for (const k of before.values.keys()) if (!after.values.has(k)) removed++;
        const opened = new Map<string, number>();
        const resolved = new Map<string, number>();
        for (const [k, a] of after.issues) {
          const b = before.issues.get(k);
          if (a.status === "OPEN" && b?.status !== "OPEN") opened.set(a.kind, (opened.get(a.kind) ?? 0) + 1);
          if (a.status === "RESOLVED" && b?.status === "OPEN") resolved.set(a.kind, (resolved.get(a.kind) ?? 0) + 1);
        }
        const kinds = (m: Map<string, number>) => [...m].map(([k, n]) => `${k} ${n}`).join(", ") || "none";
        report = `${co.name}: ${pairs.length} line-periods settled; figures changed ${changed}, same figure from another file ${fileOnly}, added ${added}, removed ${removed}; issues opened: ${kinds(opened)}; resolved: ${kinds(resolved)}`;
        if (show && lines.length) {
          const label = new Map((await tx.misLine.findMany({ where: { companyId: co.id }, select: { id: true, label: true, entity: true } })).map((l) => [l.id, `${l.label}${l.entity ? ` (${l.entity})` : ""}`]));
          const fileName = new Map((await tx.file.findMany({ where: { companyId: co.id }, select: { id: true, originalName: true } })).map((f) => [f.id, f.originalName]));
          report +=
            "\n" +
            lines
              .map((s) => "    " + s.replace(/^([^|]+)\|/, (_, id: string) => `${label.get(id) ?? id} `).replace(/\[(\S+) → (\S+)\]/, (_, a: string, b: string) => `[${fileName.get(a) ?? a} → ${fileName.get(b) ?? b}]`))
              .join("\n");
        }
        if (write) await audit(tx, co.id, me.id, [{ note: `Figures re-settled with the current rules (${changed} changed)` }]);
        else throw new RollBack();
      },
      { timeout: 600_000, maxWait: 30_000 },
    );
  } catch (e) {
    if (!(e instanceof RollBack)) throw e;
  }
  console.log(`${write ? "WROTE" : "DRY RUN"} ${report}`);
}
await db.$disconnect();
