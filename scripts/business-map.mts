// Business map (SPEC §15.18, docs/business-map-spec.md): builds a company's links, proves them, and saves them with
// the data issues they raise.
//   npx tsx --conditions=react-server scripts/business-map.mts --company smallcase --dry-run   # the full tree, printed
//   npx tsx --conditions=react-server scripts/business-map.mts --company smallcase             # saves
//   npx tsx --conditions=react-server scripts/business-map.mts --all --dry-run                 # counts per company
//   ... --no-ai          skip the AI call (formulas and labels only)
//   ... --figures-only   save only the sums the figures prove (LineLink rows, source FIGURES): no line added or joined,
//                        no figure changed, no issue opened, no AI call (rollout of 2026-12-04)
// --company --dry-run prints the company's own figures for the shown periods: run it only where the team reads the
// output. --all prints counts and the names of lines it would join (never figures). Acts as the shared Team user.
import "dotenv/config";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? "") : null;
};
const companyArg = opt("--company");
const all = args.includes("--all");
const dry = args.includes("--dry-run");
const figuresOnly = args.includes("--figures-only");
const ai = !args.includes("--no-ai") && !figuresOnly;
const SHOW = (opt("--periods") ?? "FY27-Q1,FY27-Q2").split(",");
if (!companyArg && !all) {
  console.log("Usage: scripts/business-map.mts --company <name> | --all  [--dry-run] [--no-ai] [--periods FY27-Q1,FY27-Q2]");
  process.exit(1);
}

const { db } = await import("../src/lib/db");
const { buildBusinessMap, previewSave, saveBusinessMap, saveFigureLinks } = await import("../src/lib/numbers/businessMap");
const { expectedValue, gapOf } = await import("../src/lib/domain/businessMap");
const { systemUser } = await import("../src/lib/auth/session");
type Overrides = NonNullable<Parameters<typeof saveBusinessMap>[2]["overrides"]>;
const fmt = (n: number | undefined | null, unit = "") => {
  if (n === undefined || n === null || !Number.isFinite(n)) return "–";
  const s = Math.abs(n) >= 100 ? n.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return unit === "PCT" ? `${s}%` : s;
};

/**
 * The team's decisions for one company (2026-12-03), found by line name. smallcase: the workbook's Summary row 18
 * points Secured Credit assets at credit revenue (its own error, an issue, never a join); the audited FY26 revenue from
 * operations matches the MIS net revenue, so gross revenue sits under it with the take rate between them.
 */
async function overridesFor(companyId: string, name: string): Promise<Overrides> {
  if (!/smallcase/i.test(name)) return {};
  const lines = await db.misLine.findMany({ where: { companyId, entity: "" }, select: { id: true, label: true, section: true, std: true } });
  const find = (label: string, section: string) => lines.find((l) => l.label === label && l.section === section)?.id;
  const out: Overrides = { wrongFormulas: [], manual: [] };
  const assets = find("Secured Credit (LAMF/LAS)", "Assets in Products");
  const credit = find("Total Revenues", "Credit - Secured Loans");
  if (assets && credit)
    out.wrongFormulas?.push({
      aId: assets,
      bId: credit,
      text: "Summary row 18 points to credit revenue (BU-wise row 41), not the loan book; Assets in Products understated by ~₹580 Cr in Aug–Sep 2026.",
    });
  else console.log("! smallcase: Secured Credit assets or credit Total Revenues not found; no workbook-error issue");
  const rev = lines.find((l) => l.std === "REV_OPS")?.id;
  const gross = find("Gross Revenue", "P&L");
  if (rev && gross) out.manual?.push({ parentId: rev, childId: gross, op: "DRIVER", driverKind: "GROSS", origin: "Team decision 2026-12-03: audited FY26 revenue from operations matches the MIS net revenue" });
  else console.log("! smallcase: Revenue from operations or Gross Revenue [P&L] not found; no take-rate link");
  // Review of 2026-12-03, point 4: lines that are one where the files' figures differ by more than rounding (the rule
  // joins the rest). Tickertape's accrued revenue is one line; its cash-flow figure stays apart, each named for its basis.
  out.joins = [];
  out.renames = [];
  const tools = find("Tools", "P&L");
  const tickertape = ["Total Revenues|Tickertape", "tickertape Revenue|P&L", "Tickertape|Key Metrics", "Tools (Tickertape Pro Subscriptions & Ads)|Financials"]
    .map((k) => find(k.split("|")[0] ?? "", k.split("|")[1] ?? ""))
    .filter((x): x is string => !!x);
  if (tools && tickertape.length) {
    out.joins.push({ keepId: tools, dropIds: tickertape, origin: "review of 2026-12-03: the Tickertape revenue lines are one" });
    out.renames.push({ lineId: tools, label: "Tickertape revenue (accrued)" });
  } else console.log("! smallcase: Tools [P&L] not found; Tickertape revenue lines not joined");
  const cash = find("Tickertape Revenues (Cashflow)", "Tickertape by CASE");
  if (cash) out.renames.push({ lineId: cash, label: "Tickertape revenue (cash flow)" });
  const amc = find("AMC", "Assets Under Management");
  const totalAum = find("Total Assets Under Management", "Assets Under Management");
  if (amc && totalAum) out.joins.push({ keepId: amc, dropIds: [totalAum], origin: "review of 2026-12-03: AMC, AUM, AUM (Exit) and Total AUM are one" });
  else console.log("! smallcase: AMC or Total Assets Under Management not found; not joined");
  // Transaction revenue: Key Metrics rounds to one decimal and differs by 9% in Q1 FY27, so the rule leaves them apart;
  // the smallcases block's line (two decimals, to Q2 FY27) is kept.
  const txn = find("Transaction Revenues", "smallcases");
  const txnKm = find("Transaction", "Key Metrics");
  if (txn && txnKm) out.joins.push({ keepId: txn, dropIds: [txnKm], origin: "review of 2026-12-03: Transaction, Transaction Revenues and Net Revenues – Transaction-based are one" });
  if (txn) out.renames.push({ lineId: txn, label: "Transaction revenue" });
  // Credit revenue is earned on the whole loan book (the AI linked it to the part one channel enabled).
  const creditRev = find("Credit Revenue", "P&L");
  const loanBook = find("Net Loan Book", "Credit - Secured Loans");
  if (creditRev && loanBook) out.manual?.push({ parentId: creditRev, childId: loanBook, op: "DRIVER", driverKind: "BASE", origin: "review of 2026-12-03: credit revenue's base is the whole loan book" });
  // Names the joins left poor: the kept line takes the name of what it holds.
  const smallcaseAssets = find("Total AUM", "Key Metrics");
  if (smallcaseAssets) out.renames.push({ lineId: smallcaseAssets, label: "Assets in smallcases" });
  const feeAssets = find("Fee-Based AUM", "Key Metrics");
  if (feeAssets) out.renames.push({ lineId: feeAssets, label: "Fee-based assets" });
  // The AMC's investors: the FY26 summary says lakhs (7.2), the Sep 2026 MIS gives thousands (720) under the same row;
  // the group total (thousands) ties only with thousands.
  const amcInvestors = find("Index Funds & ETFs (AMC)", "Key Metrics");
  if (amcInvestors) {
    out.units = [{ lineId: amcInvestors, unitLabel: "# (000s)" }];
    out.renames.push({ lineId: amcInvestors, label: "AMC investors (index funds & ETFs)" });
  }
  // The AI paired Tickertape's cash-flow revenue with smallcase's subscriptions: removed.
  const smallcaseSubs = find("Active Subscriptions", "smallcases");
  if (cash && smallcaseSubs) out.unlinks = [{ parentId: cash, childId: smallcaseSubs, origin: "review of 2026-12-03: Tickertape's cash-flow revenue is not earned on smallcase subscriptions" }];
  // The larger of two readings a power of ten apart, where no sum decides: checked against smallcase's workbook only.
  out.larger = true;
  // The BU-wise sheet repeats Q3's figure for smallcases net inflows in Q4 FY26; Summary's ties to the group total
  // (e.g. 512 repeated where Summary gives 803: made-up figures). No real figures here: this file is public.
  const buInflows = find("Net Inflows", "smallcases");
  const summaryInflows = find("Model Portfolios (smallcases)", "Net Inflows");
  if (buInflows && summaryInflows)
    out.tieFixes = [
      { lineId: buInflows, period: "FY26-Q4", sameAs: summaryInflows, text: "BU-wise sheet repeats Q3's figure for smallcases net inflows in Q4 FY26; Summary's figure ties to the group total." },
    ];
  else console.log("! smallcase: Net Inflows [smallcases] or Model Portfolios (smallcases) [Net Inflows] not found; no tie fix");
  return out;
}

/**
 * The team's plan changes for one company (review of 2026-12-03), applied after the map is saved, as a plan of the
 * team's (never re-planned in the background). smallcase: the headline investors are smallcase's own (Model
 * Portfolios), the group's total incl. AMC under them; revenue per investor is smallcase revenue over them; no fixed
 * costs ratio.
 */
async function planFor(companyId: string, name: string, userId: string): Promise<string | null> {
  if (!/smallcase/i.test(name)) return null;
  const { mainLines } = await import("../src/lib/numbers/plan");
  const { checkPlan, linesKey, planZ } = await import("../src/lib/domain/dashPlan");
  const { audit } = await import("../src/lib/server/company");
  const lines = await mainLines(companyId);
  const find = (label: string, section: string) => lines.find((l) => l.label === label && l.section === section)?.id;
  const row = await db.dashPlan.findUnique({ where: { companyId } });
  const parsed = planZ.safeParse(row?.plan);
  if (!parsed.success) return "no stored plan";
  const plan = parsed.data;
  // The smallcase-only investor line is the one the rules kept of Model Portfolios / Active Investors [smallcases].
  const own = find("Active Investors", "smallcases") ?? find("Model Portfolios (smallcases)", "Key Metrics");
  const group = find("Active Investors", "Key Metrics");
  const smallcaseRevenue = find("Investment Products", "P&L");
  if (!own || !group || !smallcaseRevenue) return "smallcase investor or revenue line not found";
  const metrics = plan.metrics.filter((m) => m.id !== "group_investors");
  const at = metrics.findIndex((m) => m.id === "m3");
  if (at < 0) return "metric m3 not found";
  metrics[at] = { ...(metrics[at] as (typeof metrics)[number]), label: "smallcase investors", as: "VALUE", line: own, num: null, den: null, why: "Model Portfolios (smallcases) investors; the group's total incl. AMC opens under it", under: null };
  metrics.splice(at + 1, 0, { id: "group_investors", label: "Active investors, group incl. AMC", as: "VALUE", line: group, num: null, den: null, why: "smallcase and Zerodha Fund House investors together", under: "m3" });
  const per = metrics.findIndex((m) => m.id === "m5");
  if (per >= 0) metrics[per] = { ...(metrics[per] as (typeof metrics)[number]), label: "Revenue per smallcase investor", as: "PER_UNIT", line: null, num: smallcaseRevenue, den: own, why: "smallcase revenue (Investment Products) over smallcase investors, per quarter", under: null };
  const ratios = plan.ratios.filter((r) => !/^fixed costs to/i.test(r.label));
  const checked = checkPlan({ ...plan, metrics, ratios }, lines);
  if (!checked) return "plan check failed";
  await db.$transaction(async (tx) => {
    await tx.dashPlan.update({ where: { companyId }, data: { plan: checked.plan, linesKey: linesKey(lines), model: "team", updatedById: userId } });
    await audit(tx, companyId, userId, [{ note: "Numbers dashboard changed by the team: smallcase investors on top (group total incl. AMC under it), revenue per smallcase investor, no fixed costs ratio" }]);
  });
  return null;
}

if (all) {
  try {
    const companies = await db.company.findMany({ where: { status: "INVESTED", misLines: { some: { entity: "" } } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    console.log(`\n# Business map, all companies (${companies.length})${dry ? ", dry run: nothing saved" : ""}${ai ? "" : ", no AI"}\n`);
    if (!dry) console.log("company | links kept: formula / labels / AI | failed proofs | issues | lines to add | joins (formula says equal) | unit slips to convert | AI cost");
    const me = dry ? null : await systemUser();
    let cost = 0;
    for (const c of companies) {
      try {
        if (dry) {
          const m = await buildBusinessMap(c.id, { ai });
          const n = (s: string) => m.kept.filter((k) => k.source === s).length;
          cost += m.aiCostUsd;
          // AI links are only rebuilt with AI on; without it the saved ones stay, so they are counted from the table.
          const savedAi = ai ? n("AI") : await db.lineLink.groupBy({ by: ["groupId"], where: { companyId: c.id, source: "AI", op: { not: "UNLINK" } } }).then((g) => g.length);
          const manual = await db.lineLink.groupBy({ by: ["groupId"], where: { companyId: c.id, source: "MANUAL", op: { not: "UNLINK" } } }).then((g) => g.length);
          const pv = await previewSave(c.id, m, await overridesFor(c.id, c.name));
          const kinds = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
          console.log(`\n## ${c.name}`);
          console.log(`links by source: formula ${n("FORMULA")}, labels ${n("LAYOUT")}, figures ${n("FIGURES")}, AI ${savedAi}${ai ? "" : " (saved)"}, team ${manual}; failed the proof: ${m.failed.length}; lines to add: ${m.missing.length}; unit slips the workbook proves: ${m.fixes.length}`);
          // The sums the figures prove (2026-12-04), by name: parent ← parts, and the parents left out as ambiguous.
          const nm = new Map(m.lines.map((l) => [l.id, `${l.label} [${l.section}]`]));
          console.log(`sums by the figures: ${n("FIGURES")} kept, ${m.failed.filter((k) => k.source === "FIGURES").length} failed the proof, ${m.ambiguous.length} parents ambiguous (no link)`);
          for (const k of m.kept.filter((x) => x.source === "FIGURES")) console.log(`  + ${nm.get(k.parentId) ?? k.parentId} ← ${k.children.map((c) => nm.get(c.lineId) ?? c.lineId).join(" + ")} (${k.from})`);
          for (const id of m.ambiguous) console.log(`  ? ${nm.get(id) ?? id}: two sets of lines add up to it equally well`);
          console.log(`merges: ${pv.formulaJoins} by a formula (if they tie), ${pv.joins.length} by the figures (${pv.joins.filter((j) => j.scaled).length} with a power of ten)`);
          for (const j of pv.joins) console.log(`  - ${j.a} = ${j.b}${j.scaled ? " (x10^n)" : ""}`);
          console.log(`repairs: ${kinds(pv.repairs)}; power-of-ten figures no sum decides, left to a person: ${pv.asked}`);
          console.log(`open issues now: ${kinds(pv.issues)}; links that don't tie (MAP, after the save): ${pv.mapIssues}`);
          console.log(`merges the 25% rule stops: ${pv.blocked.length}`);
          for (const b of pv.blocked) console.log(`  ! ${b.a} = ${b.b}: more than 25% apart in ${b.periods.join(", ")}`);
        } else if (me && figuresOnly) {
          const r = await saveFigureLinks(c.id, me.id);
          console.log(`${c.name} | figure sums saved ${r.saved}, already linked or unlinked ${r.skipped}, ambiguous ${r.ambiguous}`);
        } else if (me) {
          const { report: r } = await saveBusinessMap(c.id, me.id, { ai, overrides: await overridesFor(c.id, c.name) });
          cost += r.aiCostUsd;
          console.log(`${c.name} | ${r.links.FORMULA} / ${r.links.LAYOUT} / ${r.links.AI} | ${r.failed} | ${r.issues} | ${r.linesAdded} added | ${r.joined} joined, ${r.maybeSame} asked | ${r.converted} converted, ${r.held} held | US$${r.aiCostUsd.toFixed(3)}`);
        }
      } catch (e) {
        console.log(`${c.name} | failed: ${(e as { code?: string })?.code ?? (e as Error)?.name}`);
      }
    }
    console.log(`\nAI cost, all companies: US$${cost.toFixed(3)}`);
  } finally {
    await db.$disconnect();
  }
  process.exit(0);
}

if (!dry) {
  try {
    const c = await db.company.findFirstOrThrow({ where: { name: { contains: companyArg ?? "", mode: "insensitive" } }, select: { id: true, name: true } });
    const me = await systemUser();
    if (figuresOnly) {
      const r = await saveFigureLinks(c.id, me.id);
      console.log(`\n# ${c.name}: sums the figures prove saved as links: ${r.saved}; already linked or unlinked: ${r.skipped}; ambiguous parents: ${r.ambiguous}`);
      process.exit(0);
    }
    const { report: r, map } = await saveBusinessMap(c.id, me.id, { ai, overrides: await overridesFor(c.id, c.name) });
    console.log(`\n# ${c.name}: business map saved\n`);
    console.log(`links kept: formula ${r.links.FORMULA}, labels ${r.links.LAYOUT}, AI ${r.links.AI}, team ${r.links.MANUAL}; failed the proof (not saved): ${r.failed}`);
    console.log(`lines added from the workbook: ${r.linesAdded}; lines joined by a formula: ${r.joined}; possible duplicates asked: ${r.maybeSame}`);
    console.log(`unit slips converted: ${r.converted}; held (a person's figure): ${r.held}`);
    console.log(`lines with a "doesn't tie" issue: ${r.issues}; business units: ${map.units.length}; AI cost: US$${r.aiCostUsd.toFixed(3)}`);
    console.log(`\nlines joined (${r.merged.length}):`);
    for (const x of r.merged) console.log(`- ${x.from} → ${x.into} (${x.how === "TEAM" ? "the team's list" : x.how === "SCALED" ? "same figures, some a power of ten apart" : "same figures"})`);
    for (const x of r.blocked) console.log(`! not joined (more than 25% apart in ${x.periods.join(", ")}): ${x.from} → ${x.into}`);
    for (const x of r.tieFixed) console.log(`tie fix ${x.made ? "made" : "NOT made (the other line does not tie)"}: ${x.line} ${x.period}`);
    console.log(`power-of-ten figures no sum decides, left to a person: ${r.asked}`);
    console.log(`\npower-of-ten figures decided (${r.repaired.length}), by line:`);
    const byLine = new Map<string, typeof r.repaired>();
    for (const x of r.repaired) byLine.set(x.line, [...(byLine.get(x.line) ?? []), x]);
    for (const [l, xs] of byLine) console.log(`- ${l}: ${xs.length} figures; ${[...new Set(xs.map((x) => x.why))].join(", ")}; e.g. ${xs[xs.length - 1]?.period} ${fmt(xs[xs.length - 1]?.from)} → ${fmt(xs[xs.length - 1]?.to)}${[...new Set(xs.map((x) => x.by).filter(Boolean))].map((b) => `; proved by ${b}`).join("")}`);
    // smallcase's model portfolio revenue is net of what creators are paid: its net yield says so.
    if (/smallcase/i.test(c.name)) {
      const um = await db.businessUnitMap.findUnique({ where: { companyId: c.id } });
      const units = Array.isArray(um?.units) ? (um.units as { name?: string; netOf?: string }[]) : [];
      const mp = units.find((u) => /model portfolios/i.test(u.name ?? ""));
      if (um && mp && mp.netOf !== "creator payouts") {
        mp.netOf = "creator payouts";
        await db.businessUnitMap.update({ where: { companyId: c.id }, data: { units } });
      } else if (!mp) console.log("! smallcase: Model Portfolios unit not found; net yield not named");
    }
    const planned = await planFor(c.id, c.name, me.id);
    if (planned) console.log(`! plan not changed: ${planned}`);
    const open = await db.misIssue.groupBy({ by: ["kind"], where: { companyId: c.id, status: "OPEN" }, _count: true });
    console.log(`\nopen data issues now: ${open.map((o) => `${o.kind} ${o._count}`).join(", ") || "none"}`);
  } finally {
    await db.$disconnect();
  }
  process.exit(0);
}

try {
  const c = await db.company.findFirstOrThrow({ where: { name: { contains: companyArg ?? "", mode: "insensitive" } }, select: { id: true, name: true } });
  const m = await buildBusinessMap(c.id, { ai });
  const line = new Map(m.lines.map((l) => [l.id, l]));
  const name = (id: string) => {
    const l = line.get(id);
    return l ? `${l.label} [${l.section}]` : id;
  };
  const vals = (id: string) => SHOW.map((p) => fmt(line.get(id)?.values[p], line.get(id)?.unit)).join(" | ");
  console.log(`\n# ${c.name}: business map (dry run). Periods shown: ${SHOW.join(", ")}\n`);

  // The workbook's own tree.
  if (m.workbook) {
    console.log(`## The workbook's own tree (${m.workbook.fileName}): its formulas, its figures; [line] = the figures-history line it is\n`);
    const at = new Map(m.workbook.nodes.map((n) => [`${n.sheet}|${n.row}`, n]));
    for (const n of m.workbook.nodes) {
      if (!n.formula) continue;
      const kids = n.formula.op === "SUM" ? n.formula.terms : [{ ref: n.formula.num, sign: 1 as const }, { ref: n.formula.den, sign: -1 as const }];
      const tag = (x: { lineId: string | null }) => (x.lineId ? `[${line.get(x.lineId)?.label ?? "?"}]` : "[no line]");
      console.log(`${n.sheet}!R${n.row} ${n.label} ${tag(n)}: ${SHOW.map((p) => fmt(n.values[p])).join(" | ")}`);
      const members = kids.map((k) => ({ k, node: at.get(`${k.ref.sheet}|${k.ref.row}`) }));
      for (const { k, node } of members)
        console.log(`    ${n.formula.op === "RATIO" ? (k.sign === 1 ? "÷ num" : "÷ den") : k.sign === 1 ? "+" : "−"} ${k.ref.sheet}!R${k.ref.row} ${node?.label ?? "(hidden sheet or empty)"} ${node ? tag(node) : ""}: ${SHOW.map((p) => fmt(node?.values[p])).join(" | ")}`);
      const tie = SHOW.map((p) => {
        const e = expectedValue(n.formula?.op === "RATIO" ? "RATIO" : "SUM", members.map(({ k, node }) => ({ series: node?.values ?? {}, sign: k.sign })), p, n.formula?.op === "RATIO");
        const a = n.values[p];
        return e === null || a === undefined ? "–" : gapOf(a, e) <= 0.02 ? "ties" : `off ${(gapOf(a, e) * 100).toFixed(1)}%`;
      });
      console.log(`    = ${tie.join(" | ")}`);
    }
    console.log("");
  }

  // Kept links as a tree.
  console.log("## Links kept (proved on the figures shown), as a tree\n");
  const sums = m.kept.filter((k) => k.op !== "DRIVER");
  const childOf = new Set(sums.flatMap((k) => k.children.map((c) => c.lineId)));
  const roots = [...new Set(sums.map((k) => k.parentId))].filter((p) => !childOf.has(p));
  const shown = new Set<string>();
  const print = (id: string, depth: number) => {
    const pad = "  ".repeat(depth);
    console.log(`${pad}${name(id)}: ${vals(id)}`);
    if (shown.has(id)) return;
    shown.add(id);
    for (const k of m.kept.filter((x) => x.parentId === id)) {
      if (k.op === "DRIVER") {
        const d = k.children[0]?.lineId ?? "";
        console.log(`${pad}  driver (${k.driverKind}, ${k.source}): ${name(d)}: ${vals(d)} → ${k.rateLabel} ${line.get(d)?.label}: ${SHOW.map((p) => fmt(k.rate?.[p])).join(" | ")}`);
        continue;
      }
      const pr = k.proof;
      const tie = SHOW.map((p) => {
        const c = pr?.periods.find((x) => x.period === p);
        return c ? (c.status === "TIE" ? `ties (${fmt(c.expected)})` : `${c.status === "UNIT" ? "unit slip" : "breaks"} (${fmt(c.expected)})`) : "–";
      });
      console.log(`${pad}  = ${k.op === "RATIO" ? "ratio" : "sum"} [${k.source}, ${k.from}] ties ${pr?.ties}/${pr?.shared}, unit slips ${pr?.unitSlips}, worst gap ${((pr?.worstGap ?? 0) * 100).toFixed(1)}% · ${tie.join(" | ")}`);
      for (const ch of k.children) {
        if (k.op === "RATIO") console.log(`${pad}    ${ch.sign === 1 ? "÷ num" : "÷ den"} ${name(ch.lineId)}: ${vals(ch.lineId)}`);
        else {
          process.stdout.write(`${pad}    ${ch.sign === 1 ? "+" : "−"} `);
          print(ch.lineId, depth + 2);
        }
      }
    }
  };
  for (const r of roots) print(r, 0);
  const drivers = m.kept.filter((k) => k.op === "DRIVER" && !shown.has(k.parentId));
  if (drivers.length) {
    console.log("\n### Drivers on lines outside the sums");
    for (const k of drivers) print(k.parentId, 0);
  }

  console.log("\n## Every link with its source and proof\n");
  for (const k of [...m.kept, ...m.failed]) {
    const pr = k.proof;
    const fp = k.fileProof;
    const onFile = fp ? `; in the file ties ${fp.ties}/${fp.shared}` : "";
    const result =
      k.op === "DRIVER"
        ? "driver (no proof needed)"
        : `${pr?.kept || fp?.kept ? "KEPT" : "FAILED"}: shown figures tie ${pr?.ties}/${pr?.shared}, unit slips ${pr?.unitSlips}${onFile}`;
    console.log(`${k.source.padEnd(7)} ${k.op.padEnd(6)} ${name(k.parentId)} ← ${k.children.map((c) => `${k.op === "SUM" ? (c.sign === 1 ? "+" : "−") : ""}${name(c.lineId)}`).join(", ")} · ${result} · ${k.from}`);
  }
  if (m.incomplete.length) {
    console.log("\n## Formula links not made (a part has figures but no line in the history)\n");
    for (const x of [...new Set(m.incomplete)]) console.log(`- ${x}`);
  }
  console.log("\n## Data issues it would open\n");
  // One per line: the periods (quarters and years; months counted), then the notes for the periods shown, else the
  // latest three.
  for (const i of m.issues) {
    const qy = i.periods.filter((p) => !/^\d{4}-\d{2}$/.test(p));
    const months = i.periods.length - qy.length;
    console.log(`- ${name(i.lineId)}: ${qy.join(", ") || "–"}${months ? ` (+${months} months)` : ""}`);
    const pick = i.notes.filter((n, k) => SHOW.includes(i.periods[k] ?? ""));
    const notes = pick.length ? pick : i.notes.filter((_, k) => qy.includes(i.periods[k] ?? "")).slice(-3);
    for (const n of notes) console.log(`    ${n}`);
  }
  if (m.units.length) {
    console.log("\n## Business units (AI)\n");
    for (const u of m.units) console.log(`- ${u.name}: revenue ${u.revenue.map(name).join("; ") || "–"}${u.costs.length ? `; costs ${u.costs.map(name).join("; ")}` : ""}`);
  }
  if (m.missing.length) {
    console.log("\n## Lines it would add (a formula's part with figures, no line)\n");
    for (const x of m.missing) console.log(`- ${x.label} [${x.section}] under ${name(x.parentId)}, from ${x.fileName}`);
  }
  if (m.equalities.length) {
    console.log("\n## Lines a formula says are one (joined if they tie in every shared period, else asked)\n");
    for (const e of m.equalities) console.log(`- ${name(e.aId)} = ${name(e.bId)} · ${e.from}`);
  }
  if (m.fixes.length) {
    console.log("\n## Unit slips it would convert (the workbook's equation ties)\n");
    for (const x of m.fixes) console.log(`- ${name(x.lineId)} ${x.period}: ${x.factor >= 1 ? `÷${x.factor}` : `×${Math.round(1 / x.factor)}`} (${x.fileName})`);
  }
  const bySource = (s: string) => m.kept.filter((k) => k.source === s).length;
  console.log(`\n## Summary\nlinks kept: formula ${bySource("FORMULA")}, layout ${bySource("LAYOUT")}, AI ${bySource("AI")}; failed the proof: ${m.failed.length}; issues: ${m.issues.length}; lines to add: ${m.missing.length}; equalities: ${m.equalities.length}; slips to convert: ${m.fixes.length}; AI cost: US$${m.aiCostUsd.toFixed(3)}`);
} finally {
  await db.$disconnect();
}
