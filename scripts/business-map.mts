// Business map (docs/business-map-spec.md): builds a company's links and prints them with their proof and the data
// issues they raise.
//   npx tsx --conditions=react-server scripts/business-map.mts --company smallcase --dry-run
//   ... --no-ai          skip the AI call (formulas and labels only)
// Pilot: --dry-run only (nothing is saved). Prints the company's own figures for the shown periods: run it only where
// the team reads the output.
import "dotenv/config";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? "") : null;
};
const companyArg = opt("--company");
const ai = !args.includes("--no-ai");
const SHOW = (opt("--periods") ?? "FY27-Q1,FY27-Q2").split(",");
if (!companyArg) {
  console.log("Usage: scripts/business-map.mts --company <name> --dry-run [--no-ai] [--periods FY27-Q1,FY27-Q2]");
  process.exit(1);
}
if (!args.includes("--dry-run")) {
  console.log("Only --dry-run for now (pilot): links and issues are printed, not saved.");
  process.exit(1);
}

const { db } = await import("../src/lib/db");
const { buildBusinessMap } = await import("../src/lib/numbers/businessMap");
const { expectedValue, gapOf } = await import("../src/lib/domain/businessMap");

const fmt = (n: number | undefined | null, unit = "") => {
  if (n === undefined || n === null || !Number.isFinite(n)) return "–";
  const s = Math.abs(n) >= 100 ? n.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return unit === "PCT" ? `${s}%` : s;
};

try {
  const c = await db.company.findFirstOrThrow({ where: { name: { contains: companyArg, mode: "insensitive" } }, select: { id: true, name: true } });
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
  const bySource = (s: string) => m.kept.filter((k) => k.source === s).length;
  console.log(`\n## Summary\nlinks kept: formula ${bySource("FORMULA")}, layout ${bySource("LAYOUT")}, AI ${bySource("AI")}; failed the proof: ${m.failed.length}; issues: ${m.issues.length}; AI cost: US$${m.aiCostUsd.toFixed(3)}`);
} finally {
  await db.$disconnect();
}
