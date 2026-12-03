import "server-only";
import { db } from "@/lib/db";
import { aiUsage } from "@/lib/ai/provider";
import { proposeBusinessMap, type AiMap } from "@/lib/ai/businessMap";
import {
  causeText,
  columnPeriods,
  factorText,
  impliedRate,
  layoutLinks,
  matchRows,
  proveLink,
  rateSlips,
  rowFormula,
  rowValues,
  type DriverKind,
  type LinkOp,
  type LinkSource,
  type Proof,
  type RowFormula,
  type Series,
  type SheetRow,
} from "@/lib/domain/businessMap";
import { comparePeriods, moneyToCr } from "@/lib/domain/misHistory";
import { oneScale } from "@/lib/domain/moneyScale";
import { readWorkbook, type GridSheet } from "@/lib/mis/excelGrid";
import { storage } from "@/lib/storage";

// The business map for one company (docs/business-map-spec.md): links from the Excel files' formulas, the labels and
// one AI call, each SUM and RATIO proved on the figures shown, and the data issues the proof finds. Builds the result
// only; writing it is the caller's (scripts/business-map.mts). Never logs figures, labels or AI output.

export interface MapLineInfo {
  id: string;
  section: string;
  label: string;
  unit: string;
  unitLabel: string | null;
  kind: string;
  std: string | null;
  values: Series;
}

export interface MapLink {
  parentId: string;
  op: LinkOp;
  source: LinkSource;
  /** RATIO: sign 1 = numerator, -1 = denominator. DRIVER: the one driver line. */
  children: { lineId: string; sign: 1 | -1 }[];
  /** Where it came from: "BU-wise!R14 (file name)", "label", "AI: <unit>" */
  from: string;
  driverKind?: DriverKind;
  proof: Proof | null;
  /** FORMULA links: the source file's own figures (parent first), and the proof on them */
  file?: { parent: Series; children: Series[] };
  fileProof?: Proof;
  /** DRIVER: the rate it implies, per period */
  rate?: Series;
  rateLabel?: string;
}

export interface MapIssue {
  key: string;
  lineId: string;
  periods: string[];
  /** Plain words, one per period */
  notes: string[];
}

export interface WorkbookNode {
  sheet: string;
  row: number;
  label: string;
  lineId: string | null;
  /** In the line's unit when it has one, else as the sheet shows */
  values: Series;
  formula: RowFormula | null;
}

export interface BusinessMap {
  lines: MapLineInfo[];
  kept: MapLink[];
  failed: MapLink[];
  issues: MapIssue[];
  /** The latest Excel file's own tree (formula rows), with the line each row is */
  workbook: { fileName: string; nodes: WorkbookNode[] } | null;
  units: AiMap["units"];
  aiCostUsd: number;
  /** Formula links that could not be made: a part with figures but no line */
  incomplete: string[];
}

const EXCEL = /\.(xlsx|xlsm)$/i;

/** The sheet rows of a workbook with figures in the columns this file's readings place on periods. */
function sheetRows(sheets: GridSheet[], readings: { lineId: string; period: string; value: number; unit: string }[]): { rows: SheetRow[]; cols: Map<string, string> } {
  // Votes: every cell whose figure equals a reading (as is, or as money in another unit) votes its column to that period.
  const votes: { sheet: string; col: string; period: string }[] = [];
  const index = new Map<string, { sheet: string; col: string }[]>();
  const keyOf = (n: number) => n.toPrecision(6);
  for (const s of sheets)
    for (const [, cells] of s.rows)
      for (const [col, g] of cells) {
        if (g.num === null || !g.num) continue;
        const v = g.pct ? g.num * 100 : g.num;
        for (const k of [1, 1e-7, 1e-4, 0.01, 0.1, 100]) {
          const list = index.get(keyOf(v * k)) ?? [];
          list.push({ sheet: s.name, col });
          index.set(keyOf(v * k), list);
        }
      }
  for (const r of readings) {
    if (!r.value) continue;
    for (const hit of index.get(keyOf(r.value)) ?? []) votes.push({ ...hit, period: r.period });
  }
  const cols = columnPeriods(votes);
  const rows: SheetRow[] = [];
  for (const s of sheets) {
    const periodCols = [...cols].filter(([k]) => k.startsWith(`${s.name}|`)).map(([k, p]) => [k.slice(s.name.length + 1), p] as const);
    if (!periodCols.length) continue;
    const firstCol = Math.min(...periodCols.map(([c]) => colNo(c)));
    for (const [r, cells] of s.rows) {
      const texts = [...cells].filter(([c, g]) => colNo(c) < firstCol && g.num === null && g.text).map(([, g]) => g.text);
      const label = (texts[0] ?? "").replace(/^[-–—\s]+/, "").trim();
      if (!label) continue;
      const values: Series = {};
      for (const [c, p] of periodCols) {
        const g = cells.get(c);
        if (g && g.num !== null) values[p] = g.pct ? g.num * 100 : g.num;
      }
      const scale = oneScale(texts.slice(1));
      rows.push({ sheet: s.name, row: r, label, values, toCr: scale ? moneyToCr(1, scale) : null });
    }
  }
  return { rows, cols };
}

const colNo = (c: string) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/** Builds (does not save) the business map of a company's consolidated lines. */
export async function buildBusinessMap(companyId: string, opts: { ai: boolean }): Promise<BusinessMap> {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, subSector: true, sector: { select: { name: true } } } });
  const raw = await db.misLine.findMany({ where: { companyId, entity: "" }, orderBy: { sortOrder: "asc" }, include: { values: { select: { period: true, value: true } } } });
  const lines: MapLineInfo[] = raw.map((l) => ({
    id: l.id,
    section: l.section,
    label: l.label,
    unit: l.unit,
    unitLabel: l.unitLabel,
    kind: l.kind,
    std: l.std,
    values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])),
  }));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const periods = [...new Set(lines.flatMap((l) => Object.keys(l.values)))].sort(comparePeriods);
  const candidates: MapLink[] = [];
  const issues = new Map<string, MapIssue>();
  const incomplete: string[] = [];
  const addIssue = (key: string, lineId: string, period: string, note: string) => {
    const i = issues.get(key) ?? { key, lineId, periods: [], notes: [] };
    if (!i.periods.includes(period)) {
      i.periods.push(period);
      i.notes.push(note);
    }
    issues.set(key, i);
  };

  // 1. Excel formulas, newest file first.
  const files = (
    await db.file.findMany({
      where: { companyId, kind: { in: ["MIS", "RESULT_NOTE"] } },
      select: { id: true, originalName: true, storageKey: true, quarter: true, uploadedAt: true },
    })
  )
    .filter((f) => EXCEL.test(f.originalName))
    .sort((a, b) => comparePeriods(b.quarter ?? "", a.quarter ?? "") || b.uploadedAt.getTime() - a.uploadedAt.getTime());
  let workbook: BusinessMap["workbook"] = null;
  for (const f of files) {
    const readings = await db.misReading.findMany({ where: { fileId: f.id, line: { companyId, entity: "" } }, select: { lineId: true, period: true, value: true } });
    if (!readings.length) continue;
    let sheets: GridSheet[];
    try {
      sheets = await readWorkbook(await storage().read(f.storageKey));
    } catch {
      continue;
    }
    const { rows } = sheetRows(sheets, readings.map((r) => ({ ...r, value: Number(r.value), unit: byId.get(r.lineId)?.unit ?? "NUM" })));
    // Formulas per row, and sub-rows named with their parent ("1P" → "Non-fee assets – 1P") for matching.
    const formulaOf = new Map<string, RowFormula>();
    for (const s of sheets)
      for (const [r, cells] of s.rows) {
        const fs = new Map([...cells].filter(([, g]) => g.formula).map(([c, g]) => [c, g.formula ?? ""]));
        const rf = fs.size ? rowFormula(s.name, r, fs) : null;
        if (rf) formulaOf.set(`${s.name}|${r}`, rf);
      }
    const rowAt = new Map(rows.map((r) => [`${r.sheet}|${r.row}`, r]));
    for (const [k, rf] of formulaOf) {
      const parent = rowAt.get(k);
      if (!parent || rf.op !== "SUM") continue;
      for (const t of rf.terms) {
        const child = rowAt.get(`${t.ref.sheet}|${t.ref.row}`);
        // Only names that mean nothing alone ("1P", "UGC", "Others", "Enabled").
        if (child && child.sheet === parent.sheet && t.sign === 1 && (child.label.length <= 4 || child.label.split(" ").length === 1)) child.label = `${parent.label} – ${child.label}`;
      }
    }
    const matches = matchRows(rows, lines);
    // One line per row: most equal periods, then most figures.
    const lineOf = new Map<string, { lineId: string; equal: number }>();
    for (const m of matches) {
      const k = `${m.sheet}|${m.row}`;
      const cur = lineOf.get(k);
      const n = Object.keys(byId.get(m.lineId)?.values ?? {}).length;
      const cn = cur ? Object.keys(byId.get(cur.lineId)?.values ?? {}).length : -1;
      if (!cur || m.equal > cur.equal || (m.equal === cur.equal && n > cn)) lineOf.set(k, { lineId: m.lineId, equal: m.equal });
    }
    // Figures shown a power of ten away from this file's own: a unit slip (only the row each line is).
    for (const m of matches) {
      if (lineOf.get(`${m.sheet}|${m.row}`)?.lineId !== m.lineId) continue;
      for (const s of m.slips) {
        const l = byId.get(m.lineId);
        addIssue(`MAP:${m.lineId}`, m.lineId, s.period, `${s.period}: shown ${fmt(s.shown)}, ${f.originalName} (${m.sheet} row ${m.row}) has ${fmt(s.file)}: ${factorText(s.factor >= 1 ? s.factor : 1 / s.factor, l?.unitLabel ?? null)} too ${s.factor >= 1 ? "high" : "low"} (unit slip)`);
      }
    }
    const hasFigures = (r: { sheet: string; row: number }) => Object.keys(rowAt.get(`${r.sheet}|${r.row}`)?.values ?? {}).length > 0;
    for (const [k, rf] of formulaOf) {
      const parent = lineOf.get(k)?.lineId;
      const [sheet, rowNo] = k.split("|");
      const where = `${sheet}!R${rowNo} (${f.originalName})`;
      const kids = rf.op === "SUM" ? rf.terms : [{ ref: rf.num, sign: 1 as const }, { ref: rf.den, sign: -1 as const }];
      const children: { lineId: string; sign: 1 | -1 }[] = [];
      let missing = false;
      for (const t of kids) {
        if (!sheets.some((s) => s.name === t.ref.sheet)) {
          missing = true; // a hidden sheet: its rows aren't lines
          break;
        }
        if (!hasFigures(t.ref) && rf.op === "SUM") continue; // an empty part
        const id = lineOf.get(`${t.ref.sheet}|${t.ref.row}`)?.lineId;
        if (!id) {
          missing = true;
          if (parent) incomplete.push(`${where}: part ${t.ref.sheet}!R${t.ref.row} "${rowAt.get(`${t.ref.sheet}|${t.ref.row}`)?.label ?? "?"}" has figures but no line`);
          break;
        }
        children.push({ lineId: id, sign: t.sign });
      }
      if (!parent || missing || !children.length || children.some((c) => c.lineId === parent)) continue;
      // The file's own figures for the same rows, in each line's unit: the formula's proof in its source.
      const fileOf = (r: { sheet: string; row: number }, lineId: string) => {
        const sr = rowAt.get(`${r.sheet}|${r.row}`);
        return sr ? rowValues(sr, byId.get(lineId)?.unit ?? "NUM") : {};
      };
      const used = kids.filter((t) => rf.op === "RATIO" || hasFigures(t.ref));
      candidates.push({
        parentId: parent,
        op: rf.op,
        source: "FORMULA",
        children,
        from: where,
        proof: null,
        file: { parent: fileOf({ sheet: sheet ?? "", row: Number(rowNo) }, parent), children: used.map((t, i) => fileOf(t.ref, children[i]?.lineId ?? "")) },
      });
    }
    if (!workbook) {
      workbook = {
        fileName: f.originalName,
        nodes: rows.map((r) => {
          const lineId = lineOf.get(`${r.sheet}|${r.row}`)?.lineId ?? null;
          return { sheet: r.sheet, row: r.row, label: r.label, lineId, values: rowValues(r, lineId ? (byId.get(lineId)?.unit ?? "NUM") : r.toCr !== null ? "INR_CR" : "NUM"), formula: formulaOf.get(`${r.sheet}|${r.row}`) ?? null };
        }),
      };
    }
  }

  // 2. Layout (labels).
  for (const l of layoutLinks(lines.map((x) => ({ id: x.id, section: x.section, label: x.label, unit: x.unit, entity: "" }))))
    candidates.push({ parentId: l.parentId, op: "SUM", source: "LAYOUT", children: l.children, from: "label", proof: null });

  // 3. AI business map.
  let units: AiMap["units"] = [];
  const before = aiUsage.costUsd;
  if (opts.ai) {
    const withFigures = lines.filter((l) => Object.keys(l.values).length);
    const map = await proposeBusinessMap(
      { name: company.name, sector: company.sector?.name ?? null, subSector: company.subSector },
      withFigures.map((l) => {
        const ps = Object.keys(l.values).sort(comparePeriods);
        return { id: l.id, section: l.section, label: l.label, unit: l.unit, unitLabel: l.unitLabel, kind: l.kind, periods: ps.length, latest: ps.at(-1) ?? null };
      }),
    );
    units = map.units;
    for (const s of map.sums) candidates.push({ parentId: s.parent, op: "SUM", source: "AI", children: s.children.map((c) => ({ lineId: c.line, sign: c.sign })), from: "AI", proof: null });
    for (const u of map.units)
      for (const d of u.drivers) candidates.push({ parentId: d.revenue, op: "DRIVER", source: "AI", children: [{ lineId: d.line, sign: 1 }], from: `AI: ${u.name}`, driverKind: d.kind, proof: null });
  }
  const aiCostUsd = aiUsage.costUsd - before;

  // 4. One of each (formula first, then layout, then AI), proved.
  const rank: Record<LinkSource, number> = { MANUAL: 0, FORMULA: 1, LAYOUT: 2, AI: 3 };
  const seen = new Map<string, MapLink>();
  for (const c of [...candidates].sort((a, b) => rank[a.source] - rank[b.source])) {
    // A sum is one equation whichever line it is written for (Fee = 1P + 3P, or 3P = Fee − 1P): one of each.
    const key =
      c.op === "SUM"
        ? `SUM|${[c.parentId, ...c.children.map((x) => x.lineId)].sort().join(",")}`
        : `${c.op}|${c.parentId}|${c.children.map((x) => `${x.lineId}:${x.sign}`).sort().join(",")}`;
    if (!seen.has(key)) seen.set(key, c);
  }
  const kept: MapLink[] = [];
  const failed: MapLink[] = [];
  for (const c of seen.values()) {
    const parent = byId.get(c.parentId);
    const kids = c.children.map((x) => byId.get(x.lineId));
    if (!parent || kids.some((k) => !k)) continue;
    if (c.op === "DRIVER") {
      const driver = kids[0];
      if (!driver) continue;
      // A price (take rate, fee per order) is already a rate: shown beside the revenue, nothing to divide.
      if (c.driverKind === "PRICE" || driver.unit === "PCT" || driver.kind === "RATIO") {
        kept.push(c);
        continue;
      }
      const stock = driver.kind === "STOCK";
      // Money over money (revenue on assets, loan book): a percentage; else money per unit of the driver.
      const pct = driver.unit === "INR_CR";
      c.rate = impliedRate(parent.values, driver.values, { stock, pct });
      c.rateLabel = pct ? (stock ? "% a year of" : "% of") : stock ? "₹ Cr a year per" : "₹ Cr per";
      for (const s of rateSlips(c.rate))
        addIssue(`MAP:${driver.id}`, driver.id, s.period, `${s.period}: ${parent.label} on ${driver.label} is ${factorText(s.factor >= 1 ? s.factor : 1 / s.factor)} ${s.factor >= 1 ? "above" : "below"} its usual: one of them has a unit slip`);
      kept.push(c);
      continue;
    }
    const pct = c.op === "RATIO" && parent.unit === "PCT";
    c.proof = proveLink(c.op, parent.values, c.children.map((x, i) => ({ series: kids[i]?.values ?? {}, sign: x.sign })), periods, pct);
    // A formula that ties in its own file is the company's definition: kept even where the figures shown are off
    // (those periods become data issues).
    if (c.file) {
      const fp = [...new Set([...Object.keys(c.file.parent), ...periods])].sort(comparePeriods);
      c.fileProof = proveLink(c.op, c.file.parent, c.children.map((x, i) => ({ series: c.file?.children[i] ?? {}, sign: x.sign })), fp, pct);
    }
    (c.proof.kept || c.fileProof?.kept ? kept : failed).push(c);
  }

  // 5. Issues from kept links: each period that breaks, with its likely cause.
  for (const c of kept) {
    if (!c.proof) continue;
    const parent = byId.get(c.parentId);
    const kids = c.children.map((x) => byId.get(x.lineId));
    const names = { parent: parent?.label ?? "", children: kids.map((k) => k?.label ?? "") };
    for (const p of c.proof.periods) {
      if (p.status === "TIE" || !p.cause) continue;
      const blame = p.cause.kind === "UNIT" ? (p.cause.fixes.find((x) => x.member >= 0)?.member ?? -1) : -1;
      const lineId = blame >= 0 ? (c.children[blame]?.lineId ?? c.parentId) : c.parentId;
      addIssue(
        `MAP:${lineId}`,
        lineId,
        p.period,
        `${p.period}: ${names.parent} ${fmt(p.actual)} vs ${c.op === "SUM" ? "its parts" : "the ratio"} ${fmt(p.expected)}: ${causeText(p.cause, names, [parent?.unitLabel ?? null, ...kids.map((k) => k?.unitLabel ?? null)])}`,
      );
    }
  }
  for (const i of issues.values()) {
    const order = i.periods.map((p, n) => ({ p, note: i.notes[n] ?? "" })).sort((a, b) => comparePeriods(a.p, b.p));
    i.periods = order.map((x) => x.p);
    i.notes = order.map((x) => x.note);
  }
  return { lines, kept, failed, issues: [...issues.values()], workbook, units, aiCostUsd, incomplete };
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
