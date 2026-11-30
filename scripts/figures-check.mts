// SPEC §15.17 phase 4: checks every Invested company's figures after a rebuild. Prints counts and standard-line codes
// only, never figures or labels from a file.
//   npx tsx --conditions=react-server scripts/figures-check.mts [--company "Kimbal"]
// Per company (consolidated): lines and figures; which key standard lines are missing; a standard line held by two
// lines (a duplicate); lines whose names match after tidying (possible duplicates); months missing inside the
// revenue run; impossible figures (EBITDA or PAT above revenue, negative revenue); a 10x jump in revenue between
// neighbouring quarters (a unit read wrongly?); open data issues by kind; whether the dashboard is planned.
import "dotenv/config";
import { db } from "../src/lib/db";
import { linesKey } from "../src/lib/domain/dashPlan";
import { lineKey } from "../src/lib/domain/misHistory";
import { figure, periodsFor } from "../src/lib/domain/statements";
import { mainLines } from "../src/lib/numbers/plan";

const i = process.argv.indexOf("--company");
const only = i > 0 ? process.argv[i + 1]?.toLowerCase() : undefined;
const KEY = ["REV_OPS", "EBITDA", "PAT"];

try {
  const companies = (
    await db.company.findMany({ where: { status: "INVESTED" }, select: { id: true, name: true, dashPlan: { select: { linesKey: true, model: true } } }, orderBy: { name: "asc" } })
  ).filter((c) => !only || c.name.toLowerCase() === only);
  for (const c of companies) {
    const lines = await mainLines(c.id);
    const other = await db.misLine.count({ where: { companyId: c.id, entity: { not: "" } } });
    if (!lines.length && !other) continue;
    const flags: string[] = [];
    const figures = lines.reduce((s, l) => s + Object.keys(l.values).length, 0);
    const missing = KEY.filter((k) => !lines.some((l) => l.std === k));
    if (missing.length) flags.push(`missing ${missing.join(",")}`);
    const stdCount = new Map<string, number>();
    for (const l of lines) if (l.std) stdCount.set(l.std, (stdCount.get(l.std) ?? 0) + 1);
    const dupStd = [...stdCount].filter(([, n]) => n > 1).map(([k, n]) => `${k}x${n}`);
    if (dupStd.length) flags.push(`standard line held twice: ${dupStd.join(",")}`);
    const names = new Map<string, number>();
    for (const l of lines) names.set(lineKey(l.label), (names.get(lineKey(l.label)) ?? 0) + 1);
    const sameName = [...names.values()].filter((n) => n > 1).length;
    if (sameName) flags.push(`${sameName} names used by more than one line (different sections)`);

    const rev = lines.find((l) => l.std === "REV_OPS" && l.kind !== "RATIO");
    const months = periodsFor("M", lines);
    const quarters = periodsFor("Q", lines);
    if (rev) {
      const revMonths = Object.keys(rev.values).filter((p) => /^\d{4}-\d{2}$/.test(p)).sort();
      if (revMonths.length > 1) {
        const [a, b] = [revMonths[0] ?? "", revMonths[revMonths.length - 1] ?? ""];
        const span = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5)) + 1;
        if (span > revMonths.length) flags.push(`revenue: ${span - revMonths.length} months missing between its first and last month`);
      }
      let over = 0;
      let neg = 0;
      let jumps = 0;
      let prev: number | null = null;
      for (const q of quarters) {
        const r = figure(rev, q)?.value ?? null;
        if (r === null) {
          prev = null;
          continue;
        }
        if (r < 0) neg++;
        for (const code of ["EBITDA", "PAT"]) {
          const l = lines.find((x) => x.std === code && x.kind !== "RATIO");
          const v = l ? (figure(l, q)?.value ?? null) : null;
          if (v !== null && r > 0 && v > r * 1.001) over++;
        }
        if (prev !== null && prev > 0 && r > 0 && (r / prev > 10 || prev / r > 10)) jumps++;
        prev = r;
      }
      if (over) flags.push(`${over} quarters with EBITDA or PAT above revenue`);
      if (neg) flags.push(`${neg} quarters with negative revenue`);
      if (jumps) flags.push(`${jumps} 10x revenue jumps between quarters`);
    }
    const issues = await db.misIssue.groupBy({ by: ["kind"], where: { companyId: c.id, status: "OPEN" }, _count: true });
    const plan = !c.dashPlan ? "not planned" : c.dashPlan.linesKey === linesKey(lines) ? `planned (${c.dashPlan.model === "code" ? "edited" : "AI"})` : "planned, lines changed since";
    console.log(
      `${c.name}: ${lines.length} lines (${other} other-entity), ${figures} figures, ${months.length} months, ${quarters.length} quarters` +
        `${quarters.length ? ` (${quarters[0]} to ${quarters[quarters.length - 1]})` : ""}; issues ${issues.map((x) => `${x.kind} ${x._count}`).join(", ") || "none"}; ${plan}`,
    );
    for (const f of flags) console.log(`   ! ${f}`);
  }
} finally {
  await db.$disconnect();
}
