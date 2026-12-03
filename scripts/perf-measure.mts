// Performance audit, phase 1 (2026-12-03): runs the queries behind each slow page for a few companies, cold then warm,
// and prints one [perf] line per unit (total, summed DB time, query count, longest await chain, slowest query, size).
//   PERF_LOG=1 npx tsx --conditions=react-server scripts/perf-measure.mts Kimbal smallcase Theater
//   PERF_LOG=sql ...   also prints each query's SQL (placeholders only) for EXPLAIN
// The server actions need a signed-in cookie, so this runs the same Prisma calls they make (copied from
// src/actions/companies.ts getCompanyDetail, src/actions/figures.ts getStatements/listIssues,
// src/actions/misHistory.ts listMisReads); loadDashboard is called as is. Prints names, counts and timings only.
import "dotenv/config";

if (!process.env.PERF_LOG) process.env.PERF_LOG = "1";
const { db } = await import("../src/lib/db");
const { traced } = await import("../src/lib/server/perf");
const { loadDashboard, getRow } = await import("../src/lib/server/company");
const { storedPlan } = await import("../src/lib/numbers/plan");
const { systemUser } = await import("../src/lib/auth/session");

const names = process.argv.slice(2);
if (!names.length) names.push("Kimbal", "smallcase", "Theater");

const me = await systemUser();

async function companyDetail(cid: string) {
  return Promise.all([
    getRow(cid),
    db.company.findUniqueOrThrow({
      where: { id: cid },
      include: {
        files: { include: { uploadedBy: { select: { name: true } } }, orderBy: { uploadedAt: "desc" } },
        summaries: { include: { editedBy: { select: { name: true } } }, orderBy: { version: "asc" } },
        comments: { include: { author: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
        auditLogs: { include: { actor: { select: { name: true } } }, orderBy: { at: "desc" }, take: 500 },
        rounds: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] },
        contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      },
    }),
    db.summaryJob.findFirst({ where: { companyId: cid, status: { in: ["QUEUED", "RUNNING"] } }, include: { sourceFile: { select: { originalName: true } } }, orderBy: { createdAt: "desc" } }),
  ]);
}

const loadIssues = (cid: string, open: boolean) =>
  db.misIssue.findMany({
    where: { companyId: cid, status: open ? "OPEN" : { not: "OPEN" } },
    include: { line: { select: { label: true, section: true } } },
    orderBy: open ? [{ kind: "asc" }, { createdAt: "desc" }] : { updatedAt: "desc" },
    take: open ? 3000 : 60,
  });

async function statements(cid: string) {
  await db.company.findUnique({ where: { id: cid }, select: { id: true, name: true, status: true } });
  const [lines, issues] = await Promise.all([
    db.misLine.findMany({ where: { companyId: cid }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { values: { select: { period: true, value: true } } } }),
    loadIssues(cid, true),
  ]);
  const shaped = lines.map((l) => ({ ...l, values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])) }));
  const main = shaped.filter((l) => l.entity === "" && Object.keys(l.values).length) as never[];
  const plan = await storedPlan(cid, main);
  return { lines: shaped, issueCount: issues.length, issues, plan };
}

async function misReads(cid: string) {
  await db.company.findUnique({ where: { id: cid }, select: { id: true, name: true, status: true } });
  return db.misReadJob.findMany({
    where: { companyId: cid, status: { not: "CLOSED" }, createdAt: { gt: new Date(Date.now() - 14 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { file: { select: { originalName: true } } },
  });
}

async function issuesList(cid: string) {
  await db.company.findUnique({ where: { id: cid }, select: { id: true, name: true, status: true } });
  return Promise.all([loadIssues(cid, true), loadIssues(cid, false)]);
}

try {
  for (const pass of ["cold", "warm"]) {
    await traced(`${pass} page:/ loadDashboard`, () => loadDashboard(me));
    for (const n of names) {
      const c = await db.company.findFirst({ where: { name: { contains: n, mode: "insensitive" } }, select: { id: true, name: true, status: true } });
      if (!c) {
        console.log(`(no company matching ${n})`);
        continue;
      }
      await traced(`${pass} ${c.name}: drawer getCompanyDetail`, () => companyDetail(c.id));
      if (c.status === "INVESTED") {
        await traced(`${pass} ${c.name}: numbers getStatements`, () => statements(c.id));
        await traced(`${pass} ${c.name}: files tab getCompanyDetail (files only shown)`, () => companyDetail(c.id));
        await traced(`${pass} ${c.name}: files tab listMisReads`, () => misReads(c.id));
        await traced(`${pass} ${c.name}: data issues listIssues`, () => issuesList(c.id));
      }
    }
  }
  // Row counts behind the sizes (no values).
  for (const n of names) {
    const c = await db.company.findFirst({ where: { name: { contains: n, mode: "insensitive" } }, select: { id: true, name: true } });
    if (!c) continue;
    const [files, summaries, comments, audits, lines, values, readings, issues, jobs] = await Promise.all([
      db.file.count({ where: { companyId: c.id } }),
      db.summary.count({ where: { companyId: c.id } }),
      db.comment.count({ where: { companyId: c.id } }),
      db.auditLog.count({ where: { companyId: c.id } }),
      db.misLine.count({ where: { companyId: c.id } }),
      db.misValue.count({ where: { line: { companyId: c.id } } }),
      db.misReading.count({ where: { line: { companyId: c.id } } }),
      db.misIssue.count({ where: { companyId: c.id, status: "OPEN" } }),
      db.misReadJob.count({ where: { companyId: c.id } }),
    ]);
    console.log(`[rows] ${c.name}: files ${files}, summaries ${summaries}, comments ${comments}, audit ${audits}, lines ${lines}, values ${values}, readings ${readings}, open issues ${issues}, read jobs ${jobs}`);
  }
  const [companies, reads] = await Promise.all([db.company.count(), db.analystRead.count()]);
  console.log(`[rows] companies ${companies}, analyst reads ${reads}`);
} finally {
  await db.$disconnect();
}
