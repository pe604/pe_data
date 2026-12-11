import "server-only";
import { forCompany } from "@/lib/ai/costLog";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { aiUsage } from "@/lib/ai/provider";
import { todayISO } from "@/lib/domain/dates";
import { HELD_SOURCES, sourceOfFile } from "@/lib/domain/figures";
import { endMonth, isActualPeriod } from "@/lib/domain/statements";
import { numbersModel } from "@/lib/env";
import { mergeLineInto, notManual, settleMany, upsertIssue } from "@/lib/mis/store";
import { audit } from "@/lib/server/company";
import { proposeBusinessMap, type AiMap } from "@/lib/ai/businessMap";
import {
  causeText,
  columnPeriods,
  factorText,
  findSums,
  impliedRate,
  layoutLinks,
  matchRows,
  proveLink,
  rateSlips,
  rowFormula,
  rowValues,
  tiesEverywhere,
  type DriverKind,
  type LinkOp,
  type LinkSource,
  type Proof,
  type RowFormula,
  type Series,
  type SheetRow,
} from "@/lib/domain/businessMap";
import { comparePeriods, lineKey, moneyToCr, periodLabel } from "@/lib/domain/misHistory";
import { oneScale } from "@/lib/domain/moneyScale";
import { lineCountScale } from "@/lib/domain/lineLinks";
import { farPeriods, sameValue, scaleRepairs, tenFactor, twinPairs, type Asked, type Repair, type RepairLine, type RepairWhy, type ScaleLine, type SumEq } from "@/lib/domain/scaleRepair";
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
  /** FORMULA: the file, and its rows (parent first, then the parts with figures) */
  fileId?: string;
  rowKeys?: string[];
}

/** A formula's part with figures but no line (decision 1, 2026-12-03): added as a line with this file's readings. */
export interface MissingPart {
  fileId: string;
  fileName: string;
  parentId: string;
  label: string;
  section: string;
  unit: string;
  unitLabel: string | null;
  kind: string;
  values: Series;
}

/** A workbook formula saying one line is another ("='BU-wise'!K14"): joined, or a possible duplicate (decision 2). */
export interface Equality {
  aId: string;
  bId: string;
  from: string;
}

/** A shown figure a power of ten off the workbook, whose parts in that file tie (decision 3): converted, no issue. */
export interface SlipFix {
  lineId: string;
  period: string;
  /** shown ÷ file: 10, 100, 1000 or their inverses */
  factor: number;
  fileName: string;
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
  /** The AI's answer, to build again without a second call */
  ai: AiMap | null;
  missing: MissingPart[];
  equalities: Equality[];
  fixes: SlipFix[];
  /** Lines two different sets of parts add up to equally well: no FIGURES link (2026-12-04) */
  ambiguous: string[];
}

const POWERS = [10, 100, 1000, 0.1, 0.01, 0.001];
/** The power of ten a/b is (within 0.5%), or null. */
const powerOf = (a: number, b: number) => (b ? (POWERS.find((f) => Math.abs(a / b / f - 1) <= 0.005) ?? null) : null);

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
export async function buildBusinessMap(companyId: string, opts: { ai: boolean; aiMap?: AiMap | null }): Promise<BusinessMap> {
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
  const missing: MissingPart[] = [];
  const equalities: Equality[] = [];
  const ambiguous: string[] = [];
  // A line's figure a power of ten off this file's own, on a row that matches the line elsewhere: file|sheet|row|period.
  const slipAt = new Map<string, { lineId: string; factor: number; fileName: string }>();
  const addIssue =(key: string, lineId: string, period: string, note: string) => {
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
        // The row equals the line elsewhere (2+ periods): this period is the odd one, and may be converted.
        if (m.equal >= 2) {
          const factor = powerOf(s.shown, s.file);
          if (factor) slipAt.set(`${f.id}|${m.sheet}|${m.row}|${s.period}`, { lineId: m.lineId, factor, fileName: f.originalName });
        }
        const l = byId.get(m.lineId);
        addIssue(`MAP:${m.lineId}`, m.lineId, s.period, `${s.period}: shown ${fmt(s.shown)}, ${f.originalName} (${m.sheet} row ${m.row}) has ${fmt(s.file)}: ${factorText(s.factor >= 1 ? s.factor : 1 / s.factor, l?.unitLabel ?? null)} too ${s.factor >= 1 ? "high" : "low"} (unit slip)`);
      }
    }
    const hasFigures = (r: { sheet: string; row: number }) => Object.keys(rowAt.get(`${r.sheet}|${r.row}`)?.values ?? {}).length > 0;
    // A formula's part that matched no line (too few shared periods): the one line of its unit whose figure equals the
    // row's in some period. The link's proof still decides whether it is kept.
    const looseLine = (sr: SheetRow | undefined, unit: string | undefined, parentId: string | undefined): string | undefined => {
      if (!sr || !unit) return undefined;
      const v = rowValues(sr, unit);
      // Never the formula's own parent (a part equals it wherever the other parts are zero).
      const hits = lines
        .filter((l) => l.unit === unit && l.id !== parentId)
        .map((l) => ({ id: l.id, n: Object.entries(v).filter(([p, x]) => x !== 0 && l.values[p] !== undefined && Math.abs(x - (l.values[p] ?? 0)) <= 0.005 * Math.abs(x)).length }))
        .filter((h) => h.n > 0)
        .sort((a, b) => b.n - a.n);
      return hits[0] && (hits.length === 1 || (hits[1]?.n ?? 0) < hits[0].n) ? hits[0].id : undefined;
    };
    for (const [k, rf] of formulaOf) {
      const parent = lineOf.get(k)?.lineId;
      const [sheet, rowNo] = k.split("|");
      const where = `${sheet}!R${rowNo} (${f.originalName})`;
      const kids = rf.op === "SUM" ? rf.terms : [{ ref: rf.num, sign: 1 as const }, { ref: rf.den, sign: -1 as const }];
      const children: { lineId: string; sign: 1 | -1 }[] = [];
      let hidden = false;
      const noLine: typeof kids = [];
      for (const t of kids) {
        if (!sheets.some((s) => s.name === t.ref.sheet)) {
          hidden = true; // a hidden sheet: its rows aren't lines
          break;
        }
        if (!hasFigures(t.ref) && rf.op === "SUM") continue; // an empty part
        const id = lineOf.get(`${t.ref.sheet}|${t.ref.row}`)?.lineId ?? looseLine(rowAt.get(`${t.ref.sheet}|${t.ref.row}`), byId.get(parent ?? "")?.unit, parent);
        if (!id) {
          noLine.push(t);
          continue;
        }
        children.push({ lineId: id, sign: t.sign });
      }
      if (hidden || !parent) continue;
      if (noLine.length) {
        for (const t of noLine) incomplete.push(`${where}: part ${t.ref.sheet}!R${t.ref.row} "${rowAt.get(`${t.ref.sheet}|${t.ref.row}`)?.label ?? "?"}" has figures but no line`);
        // Decision 1: a SUM's part with figures and no line becomes a line, with this file's figures as readings.
        // Only when the parent row is its line (2+ equal periods) and the part states the same unit as the parent.
        const pRow = rowAt.get(k);
        const pLine = byId.get(parent);
        if (rf.op === "SUM" && pRow && pLine && (lineOf.get(k)?.equal ?? 0) >= 2) {
          for (const t of noLine) {
            const sr = rowAt.get(`${t.ref.sheet}|${t.ref.row}`);
            if (!sr || sr.toCr !== pRow.toCr) continue;
            const values = rowValues(sr, pLine.unit);
            if (!Object.values(values).some((v) => v !== 0)) continue;
            // Already a line: by name, or a figure equal to a line's for the same period (its row just didn't match).
            const key = lineKey(sr.label);
            if (missing.some((x) => lineKey(x.label) === key) || lines.some((l) => lineKey(l.label) === key)) continue;
            const same = (a: number, b: number) => a !== 0 && Math.abs(a - b) <= 0.005 * Math.abs(a);
            if (lines.some((l) => l.id !== parent && Object.entries(values).some(([p, v]) => l.values[p] !== undefined && same(v, l.values[p] ?? 0)))) continue;
            missing.push({ fileId: f.id, fileName: f.originalName, parentId: parent, label: sr.label, section: pLine.section, unit: pLine.unit, unitLabel: pLine.unitLabel, kind: pLine.kind, values });
          }
        }
        continue;
      }
      // Each part a different line, none the parent itself.
      if (!children.length || children.some((c) => c.lineId === parent) || new Set(children.map((c) => c.lineId)).size !== children.length) continue;
      // Decision 2: "= another row" says the two lines are one; the writer joins them or asks (never a link).
      if (rf.op === "SUM" && rf.terms.length === 1 && children.length === 1 && children[0]?.sign === 1) {
        equalities.push({ aId: parent, bId: children[0].lineId, from: where });
        continue;
      }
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
        fileId: f.id,
        rowKeys: [k, ...used.map((t) => `${t.ref.sheet}|${t.ref.row}`)],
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

  // 2b. By the figures (2026-12-04): sets of lines that add up to another, in one unit, proved over the periods.
  const sums = findSums(
    lines.filter((l) => l.unit !== "PCT").map((l) => ({ id: l.id, section: l.section, label: l.label, std: l.std, unit: l.unit, kind: l.kind, scale: l.unit === "INR_CR" ? 1 : lineCountScale(l), values: l.values })),
  );
  ambiguous.push(...sums.ambiguous);
  for (const s of sums.found) candidates.push({ parentId: s.parentId, op: "SUM", source: "FIGURES", children: s.children.map((lineId) => ({ lineId, sign: 1 as const })), from: `figures: ${s.ties} of ${s.shared} periods tie`, proof: null });

  // 3. AI business map.
  let units: AiMap["units"] = [];
  const before = aiUsage.costUsd;
  let ai: AiMap | null = null;
  if (opts.aiMap) {
    // An earlier answer, with lines merged since left out.
    const ok = (id: string) => byId.has(id);
    ai = {
      units: opts.aiMap.units.map((u) => ({ ...u, revenue: u.revenue.filter(ok), costs: u.costs.filter(ok), drivers: u.drivers.filter((d) => ok(d.line) && ok(d.revenue)) })),
      sums: opts.aiMap.sums.filter((s) => ok(s.parent)).map((s) => ({ ...s, children: s.children.filter((c) => ok(c.line)) })).filter((s) => s.children.length >= 2),
    };
  } else if (opts.ai) {
    const withFigures = lines.filter((l) => Object.keys(l.values).length);
    ai = await forCompany(companyId, () =>
      proposeBusinessMap(
        { name: company.name, sector: company.sector?.name ?? null, subSector: company.subSector },
        withFigures.map((l) => {
          const ps = Object.keys(l.values).sort(comparePeriods);
          return { id: l.id, section: l.section, label: l.label, unit: l.unit, unitLabel: l.unitLabel, kind: l.kind, periods: ps.length, latest: ps.at(-1) ?? null };
        }),
      ),
    );
  }
  if (ai) {
    const map = ai;
    units = map.units;
    for (const s of map.sums) candidates.push({ parentId: s.parent, op: "SUM", source: "AI", children: s.children.map((c) => ({ lineId: c.line, sign: c.sign })), from: "AI", proof: null });
    for (const u of map.units)
      for (const d of u.drivers) candidates.push({ parentId: d.revenue, op: "DRIVER", source: "AI", children: [{ lineId: d.line, sign: 1 }], from: `AI: ${u.name}`, driverKind: d.kind, proof: null });
  }
  const aiCostUsd = aiUsage.costUsd - before;

  // 4. One of each (formula first, then layout, then AI), proved.
  const rank: Record<LinkSource, number> = { MANUAL: 0, FORMULA: 1, LAYOUT: 2, FIGURES: 3, AI: 4 };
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

  // Decision 3: a figure shown a power of ten off its workbook row, in a period where that workbook's equation ties,
  // is converted to the workbook's unit (the writer does it, under the unit-slip rule), not raised as an issue.
  const fixes = new Map<string, SlipFix>();
  for (const c of kept) {
    if (c.source !== "FORMULA" || !c.fileProof || !c.fileId || !c.rowKeys) continue;
    for (const pc of c.fileProof.periods) {
      if (pc.status !== "TIE") continue;
      for (const rk of c.rowKeys) {
        const s = slipAt.get(`${c.fileId}|${rk}|${pc.period}`);
        if (s && !fixes.has(`${s.lineId}|${pc.period}`)) fixes.set(`${s.lineId}|${pc.period}`, { lineId: s.lineId, period: pc.period, factor: s.factor, fileName: s.fileName });
      }
    }
  }

  // 5. Issues from kept links: each period that breaks, with its likely cause.
  for (const c of kept) {
    // A sum found by the figures raises no issue in the periods that don't tie: it is a link, not a check.
    if (!c.proof || c.source === "FIGURES") continue;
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
    // Periods the writer converts are not issues.
    const order = i.periods
      .map((p, n) => ({ p, note: i.notes[n] ?? "" }))
      .filter((x) => !fixes.has(`${i.lineId}|${x.p}`))
      .sort((a, b) => comparePeriods(a.p, b.p));
    i.periods = order.map((x) => x.p);
    i.notes = order.map((x) => x.note);
  }
  return { lines, kept, failed, issues: [...issues.values()].filter((i) => i.periods.length), workbook, units, aiCostUsd, incomplete, ai, missing, equalities, fixes: [...fixes.values()], ambiguous };
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));

// ─── Saving (decisions of 2026-12-03) ───────────────────────────────────────

export interface MapOverrides {
  /** Equality formulas that are the workbook's own error: never joined; this issue is opened on the first line instead */
  wrongFormulas?: { aId: string; bId: string; text: string }[];
  /** Links a person decided, saved as MANUAL (kept by every rebuild) */
  manual?: { parentId: string; childId: string; op: "SUM" | "DRIVER"; sign?: 1 | -1; driverKind?: string; origin: string }[];
  /** Links a person removed (an AI link pairing the wrong lines): deleted, with an UNLINK marker */
  unlinks?: { parentId: string; childId: string; origin: string }[];
  /** Lines a person said are one (the first kept), joined while no period is more than 25% apart */
  joins?: { keepId: string; dropIds: string[]; origin: string }[];
  /** Lines renamed by a person (a basis named: "Tickertape revenue (cash flow)") */
  renames?: { lineId: string; label: string }[];
  /** A count line's unit a person corrected (a workbook that says lakhs over figures in thousands) */
  units?: { lineId: string; unitLabel: string }[];
  /**
   * A money figure files give a power of ten apart that no equation decides shows the larger reading. Only where the
   * team checked that rule against the workbook (smallcase, 2026-12-03); elsewhere it is a data issue.
   */
  larger?: boolean;
  /**
   * A figure one sheet repeats by mistake, decided by the tie (2026-12-03): the line takes the figure of the line it
   * is the same measure as (`sameAs`), only while that one ties with every sum it is in for the period; the issue is
   * opened in the team's words.
   */
  tieFixes?: { lineId: string; period: string; sameAs: string; text: string }[];
}

export interface SaveReport {
  links: Record<LinkSource, number>;
  failed: number;
  issues: number;
  aiCostUsd: number;
  linesAdded: number;
  joined: number;
  maybeSame: number;
  converted: number;
  /** Slips that could not be converted (a figure typed in or picked by a person): left as issues */
  held: number;
  /** Lines joined as one (2026-12-03): by the figures, or by the team; "scaled" when one was a power of ten off */
  merged: { from: string; into: string; how: "FIGURES" | "SCALED" | "TEAM"; fromId: string; intoId: string }[];
  /** Joins the team asked for, not made: a period more than 25% apart (2026-12-03) */
  blocked: { from: string; into: string; periods: string[] }[];
  /** Figures a power of ten apart that no equation decides, opened as data issues instead (MapOverrides.larger off) */
  asked: number;
  /** The team's tie fixes: made (true) or not (the other line did not tie) */
  tieFixed: { line: string; period: string; made: boolean }[];
  /** Figures a power of ten off, now shown as the rule decides (held) */
  repaired: { line: string; period: string; from: number; to: number; why: RepairWhy; reading: boolean; by?: string }[];
}

/** Two figures within this many rounding steps of each other count as the same reading when converting a count. */
const countReading = (r: number, conv: number, there: number | undefined) => {
  if (there === undefined) return r * conv;
  if (sameValue(r, there, "NUM")) return r;
  return r * conv;
};

/**
 * Lines that are one (twinPairs, 2026-12-03; or the team's joins) joined, the kept line being a standard line, else
 * the one with the latest figure, the finer count unit (thousands before lakhs), the finer figures, the more figures. A count's readings move converted to
 * the kept line's unit (19.7 lakh is 1,970 thousand), unless a file already gave it in that unit; a money line's move
 * as the files gave them, and the power-of-ten rule decides what shows. Returns what was joined.
 */
async function joinTwins(
  companyId: string,
  userId: string,
  m: BusinessMap,
  joins: NonNullable<MapOverrides["joins"]>,
  blocked: SaveReport["blocked"],
): Promise<SaveReport["merged"]> {
  const merged: SaveReport["merged"] = [];
  const load = () => db.misLine.findMany({ where: { companyId, entity: "" }, include: { values: { select: { period: true, value: true } } } });
  type L = Awaited<ReturnType<typeof load>>[number];
  const vals = (l: L) => Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)]));
  const asScale = (l: L): ScaleLine => ({ ...l, unit: l.unit as ScaleLine["unit"], kind: l.kind as ScaleLine["kind"], values: vals(l) });
  const scale = (l: L) => (l.unit === "NUM" ? lineCountScale(l) : 1);
  const join = async (keep: L, drop: L, how: SaveReport["merged"][number]["how"], note: string) => {
    const conv = scale(drop) / scale(keep);
    const there = vals(keep);
    await db.$transaction(
      async (tx) => {
        if (conv !== 1) {
          for (const r of await tx.misReading.findMany({ where: { lineId: drop.id } })) {
            const v = countReading(Number(r.value), conv, there[r.period]);
            if (v !== Number(r.value)) await tx.misReading.update({ where: { id: r.id }, data: { value: v } });
          }
        }
        await mergeLineInto(tx, companyId, drop, keep, null, userId);
        // The business units and the dashboard plan name lines by id: the line kept takes the dropped one's place.
        const swap = <T,>(json: T): T => JSON.parse(JSON.stringify(json).split(`"${drop.id}"`).join(`"${keep.id}"`)) as T;
        const units = await tx.businessUnitMap.findUnique({ where: { companyId }, select: { units: true } });
        if (units) await tx.businessUnitMap.update({ where: { companyId }, data: { units: swap(units.units) as Prisma.InputJsonValue } });
        const plan = await tx.dashPlan.findUnique({ where: { companyId }, select: { plan: true } });
        if (plan) await tx.dashPlan.update({ where: { companyId }, data: { plan: swap(plan.plan) as Prisma.InputJsonValue } });
        await audit(tx, companyId, userId, [{ note }]);
      },
      { timeout: 120_000 },
    );
    merged.push({ from: `${drop.label} [${drop.section}]`, into: `${keep.label} [${keep.section}]`, how, fromId: drop.id, intoId: keep.id });
  };
  // The team's own joins first.
  for (const j of joins) {
    for (const id of j.dropIds) {
      const lines = await load();
      const keep = lines.find((l) => l.id === j.keepId);
      const drop = lines.find((l) => l.id === id);
      if (!keep || !drop || keep.id === drop.id || keep.unit !== drop.unit) continue;
      // Never two lines with a period more than 25% apart (2026-12-03), even when the team asked.
      const far = farPeriods(asScale(keep), asScale(drop));
      if (far.length) {
        blocked.push({ from: `${drop.label} [${drop.section}]`, into: `${keep.label} [${keep.section}]`, periods: far });
        continue;
      }
      await join(keep, drop, "TEAM", `Lines joined by the team: "${drop.label}" is "${keep.label}" (${j.origin})`);
    }
  }
  // Then what the figures show, one pair at a time (a join changes the next pair's figures).
  // Members of one equation (rebuilt now, or saved: the AI's and the team's) are never one line.
  const inEquation = new Set<string>();
  const saved = new Map<string, string[]>();
  for (const l of await db.lineLink.findMany({ where: { companyId, op: "SUM" }, select: { groupId: true, parentId: true, childId: true } }))
    saved.set(l.groupId, [...(saved.get(l.groupId) ?? [l.parentId]), l.childId]);
  for (const ids of [...m.kept.filter((x) => x.op === "SUM").map((k) => [k.parentId, ...k.children.map((c) => c.lineId)]), ...saved.values()])
    for (const a of ids) for (const b of ids) if (a !== b) inEquation.add(`${a}|${b}`);
  for (let round = 0; round < 80; round++) {
    const lines = (await load()).filter((l) => l.values.length);
    const pairs = twinPairs(
      lines.map((l) => ({ ...l, unit: l.unit as ScaleLine["unit"], kind: l.kind as ScaleLine["kind"], values: vals(l) })),
      (a, b) => inEquation.has(`${a}|${b}`),
    ).sort((x, y) => y.equal + y.scaled - (x.equal + x.scaled));
    const pair = pairs[0];
    if (!pair) break;
    const a = lines.find((l) => l.id === pair.a) as L;
    const b = lines.find((l) => l.id === pair.b) as L;
    // Kept: a standard line, else the one with the latest figure, the finer count unit, the finer figures (two decimals
    // before one: the file that rounds less), the more periods.
    const latest = (l: L) => Math.max(0, ...l.values.map((v) => Number((endMonth(v.period) ?? "0").replace("-", ""))));
    const decimals = (l: L) => Math.max(0, ...l.values.map((v) => Math.min(4, (String(Number(v.value)).split(".")[1] ?? "").length)));
    const rank = (l: L) => [l.std ? 0 : 1, -latest(l), scale(l), -decimals(l), -l.values.length];
    const ra = rank(a);
    const rb = rank(b);
    const firstA = ra.findIndex((x, i) => x !== rb[i]);
    const [keep, drop] = firstA < 0 || (ra[firstA] ?? 0) <= (rb[firstA] ?? 0) ? [a, b] : [b, a];
    const how = pair.scaled ? "SCALED" : "FIGURES";
    await join(keep, drop, how, `Lines joined by the rules: "${drop.label}" is "${keep.label}" (${pair.equal + pair.scaled} periods agree${pair.scaled ? `, ${pair.scaled} of them a power of ten apart` : ""})`);
  }
  return merged;
}

/**
 * The dry run's account of a save (nothing written): the joins the rules would make, the ones the 25% rule now stops
 * (that the old one-far-period rule made), the team's joins it stops, and the power-of-ten decisions on today's figures
 * (before the joins and the settle a save does first, so a save can differ a little).
 */
export async function previewSave(companyId: string, m: BusinessMap, overrides: MapOverrides = {}) {
  const lines = (await db.misLine.findMany({ where: { companyId, entity: "" }, include: { values: { select: { period: true, value: true } } } })).filter((l) => l.values.length);
  const asScale = (l: (typeof lines)[number]): ScaleLine => ({ ...l, unit: l.unit as ScaleLine["unit"], kind: l.kind as ScaleLine["kind"], values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])) });
  const sl = lines.map(asScale);
  const links = await db.lineLink.findMany({ where: { companyId, op: "SUM" }, select: { groupId: true, parentId: true, childId: true } });
  const groups = new Map<string, string[]>();
  for (const l of links) groups.set(l.groupId, [...new Set([...(groups.get(l.groupId) ?? [l.parentId]), l.childId])]);
  for (const k of m.kept.filter((x) => x.op === "SUM")) groups.set(`new:${k.parentId}:${k.children.map((c) => c.lineId).join(",")}`, [k.parentId, ...k.children.map((c) => c.lineId)]);
  const inEq = new Set([...groups.values()].flatMap((ids) => ids.flatMap((a) => ids.map((b) => `${a}|${b}`))));
  const together = (a: string, b: string) => inEq.has(`${a}|${b}`);
  const name = new Map(lines.map((l) => [l.id, `${l.label} [${l.section}]`]));
  const now = twinPairs(sl, together);
  const key = (p: { a: string; b: string }) => [p.a, p.b].sort().join("|");
  const nowKeys = new Set(now.map(key));
  const byId = new Map(sl.map((l) => [l.id, l]));
  const blocked = twinPairs(sl, together, { oneFar: true })
    .filter((p) => !nowKeys.has(key(p)))
    .map((p) => ({ a: name.get(p.a) ?? p.a, b: name.get(p.b) ?? p.b, periods: farPeriods(byId.get(p.a) as ScaleLine, byId.get(p.b) as ScaleLine) }));
  for (const j of overrides.joins ?? [])
    for (const d of j.dropIds) {
      const a = byId.get(j.keepId);
      const b = byId.get(d);
      if (a && b && farPeriods(a, b).length) blocked.push({ a: `${name.get(d)} (team's join)`, b: name.get(j.keepId) ?? j.keepId, periods: farPeriods(a, b) });
    }
  const { repairs, asked } = await planRepairs(companyId, m, overrides.larger === true);
  const open = await db.misIssue.groupBy({ by: ["kind"], where: { companyId, status: "OPEN" }, _count: true });
  return {
    joins: now.map((p) => ({ a: name.get(p.a) ?? p.a, b: name.get(p.b) ?? p.b, scaled: p.scaled > 0 })),
    formulaJoins: m.equalities.length,
    blocked,
    repairs: repairs.reduce<Record<string, number>>((s, r) => ({ ...s, [r.why]: (s[r.why] ?? 0) + 1 }), {}),
    asked: asked.length,
    issues: Object.fromEntries(open.map((o) => [o.kind, o._count])) as Record<string, number>,
    mapIssues: m.issues.length,
  };
}

/** What joinTwins would join today, as groups of labels (dry run: nothing written; the saved links say what is one equation). */
export async function previewTwins(companyId: string): Promise<{ lines: string[]; scaled: boolean }[]> {
  const lines = (await db.misLine.findMany({ where: { companyId, entity: "" }, include: { values: { select: { period: true, value: true } } } })).filter((l) => l.values.length);
  const links = await db.lineLink.findMany({ where: { companyId, op: "SUM" }, select: { groupId: true, parentId: true, childId: true } });
  const groups = new Map<string, string[]>();
  for (const l of links) groups.set(l.groupId, [...new Set([...(groups.get(l.groupId) ?? [l.parentId]), l.childId])]);
  const inEq = new Set([...groups.values()].flatMap((ids) => ids.flatMap((a) => ids.map((b) => `${a}|${b}`))));
  const pairs = twinPairs(
    lines.map((l) => ({ ...l, unit: l.unit as ScaleLine["unit"], kind: l.kind as ScaleLine["kind"], values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])) })),
    (a, b) => inEq.has(`${a}|${b}`),
  );
  const root = new Map<string, string>();
  const find = (x: string): string => (root.get(x) && root.get(x) !== x ? find(root.get(x) as string) : x);
  for (const p of pairs) root.set(find(p.a), find(p.b));
  const out = new Map<string, { lines: string[]; scaled: boolean }>();
  const name = new Map(lines.map((l) => [l.id, `${l.label} [${l.section}]`]));
  for (const p of pairs) {
    const r = find(p.a);
    const g = out.get(r) ?? { lines: [], scaled: false };
    g.lines = [...new Set([...g.lines, name.get(p.a) ?? p.a, name.get(p.b) ?? p.b])];
    g.scaled ||= p.scaled > 0;
    out.set(r, g);
  }
  return [...out.values()];
}

/**
 * Every figure of the company settled again in one pass (the year-to-date check sees a statement's whole table at
 * once), then the power-of-ten rule (scaleRepairs): each figure it decides is held, with a History row per line.
 */
async function repairScale(companyId: string, userId: string, m: BusinessMap, larger: boolean): Promise<{ repaired: SaveReport["repaired"]; asked: number }> {
  const all = await db.misReading.findMany({ where: { line: { companyId } }, select: { lineId: true, period: true }, distinct: ["lineId", "period"] });
  await db.$transaction((tx) => settleMany(tx, companyId, all, userId), { timeout: 300_000 });
  const { lines, repairs, asked } = await planRepairs(companyId, m, larger);
  const files = new Map((await db.file.findMany({ where: { companyId }, select: { id: true, originalName: true, kind: true } })).map((f) => [f.id, f]));
  // No equation decides: a data issue (2026-12-03). The disagreement's conflict issue (settleMany), where open, is it:
  // a person picks the reading there; else one per line, worded for the team.
  const conflicts = new Set(
    (await db.misIssue.findMany({ where: { companyId, kind: "CONFLICT", status: "OPEN" }, select: { lineId: true, period: true } })).map((i) => `${i.lineId}|${i.period}`),
  );
  const toOpen = asked.filter((a) => !conflicts.has(`${a.lineId}|${a.period}`));
  if (toOpen.length) {
    const byLine = new Map<string, typeof asked>();
    for (const a of toOpen) byLine.set(a.lineId, [...(byLine.get(a.lineId) ?? []), a]);
    await db.$transaction(async (tx) => {
      for (const [id, xs] of byLine) {
        const l = lines.find((x) => x.id === id);
        const ps = xs.map((x) => x.period).sort(comparePeriods);
        const names = [...new Set(xs.flatMap((x) => x.fileIds).map((f) => (f ? files.get(f)?.originalName : null)).filter((x): x is string => !!x))];
        await upsertIssue(tx, companyId, `UNIT:TEN:${id}`, {
          kind: "UNIT",
          lineId: id,
          period: ps[ps.length - 1] ?? null,
          detail: {
            row: l?.label,
            periods: ps,
            fileName: names.join(", "),
            factor: tenFactor(Math.max(...(xs[0]?.values.map(Math.abs) ?? [1])), Math.min(...(xs[0]?.values.map(Math.abs) ?? [1]))) ?? undefined,
            text: `${l?.label ?? "A line"}: files give figures ten, a hundred or a thousand times apart in ${ps.map(periodLabel).join(", ")}, and no sum decides which is right. Pick the right one.`,
          },
        });
      }
    });
  }
  return { repaired: await holdRepairs(companyId, userId, lines, repairs, files), asked: asked.length };
}

/** MapOverrides.tieFixes: held only while the figure taken ties with every sum its line is in. */
async function tieFixes(companyId: string, userId: string, m: BusinessMap, fixes: NonNullable<MapOverrides["tieFixes"]>): Promise<SaveReport["tieFixed"]> {
  const out: SaveReport["tieFixed"] = [];
  for (const f of fixes) {
    const lines = await db.misLine.findMany({ where: { companyId }, include: { values: true } });
    const at = (id: string) => lines.find((l) => l.id === id)?.values.find((v) => v.period === f.period);
    const line = lines.find((l) => l.id === f.lineId);
    const src = at(f.sameAs);
    const sums = m.kept.filter((k) => k.op === "SUM" && (k.parentId === f.sameAs || k.children.some((c) => c.lineId === f.sameAs)));
    const tied =
      !!src &&
      sums.length > 0 &&
      sums.every((k) => {
        const p = at(k.parentId);
        const parts = k.children.map((c) => ({ v: at(c.lineId), sign: c.sign }));
        if (!p || parts.some((x) => !x.v)) return false;
        return sameValue(Number(p.value), parts.reduce((s, x) => s + x.sign * Number(x.v?.value ?? 0), 0), "INR_CR");
      });
    out.push({ line: line ? `${line.label} [${line.section}]` : f.lineId, period: f.period, made: tied && !!line });
    if (!tied || !line || !src) continue;
    await db.$transaction(async (tx) => {
      await tx.misValue.upsert({
        where: { lineId_period: { lineId: f.lineId, period: f.period } },
        create: { lineId: f.lineId, period: f.period, value: src.value, source: src.source, sourceFileId: src.sourceFileId, pinned: true, updatedById: userId },
        update: { value: src.value, source: src.source, sourceFileId: src.sourceFileId, pinned: true, updatedById: userId },
      });
      await upsertIssue(tx, companyId, `CONFLICT:TIE:${f.lineId}:${f.period}`, { kind: "CONFLICT", lineId: f.lineId, period: f.period, detail: { row: line.label, text: f.text } });
      await audit(tx, companyId, userId, [{ note: `Figure decided by the sum it ties with: "${line.label}", ${f.period} (the team's review of 2026-12-03)` }]);
    });
  }
  return out;
}

/** The power-of-ten decisions, read only (the dry run's, and repairScale's after settling). */
async function planRepairs(companyId: string, m: BusinessMap, larger: boolean) {
  const lines = await db.misLine.findMany({
    where: { companyId, entity: "" },
    include: { values: { select: { period: true, value: true, sourceFileId: true, pinned: true, source: true } }, readings: { select: { period: true, value: true, fileId: true } } },
  });
  // A sum found only by the figures never decides a figure (2026-12-04): it was found because most periods tie.
  const sums: SumEq[] = m.kept.filter((k) => k.op === "SUM" && k.source !== "FIGURES").map((k) => ({ parentId: k.parentId, children: k.children.map((c) => ({ id: c.lineId, sign: c.sign })) }));
  const manual = await db.lineLink.findMany({ where: { companyId, source: "MANUAL", op: "SUM" } });
  const mg = new Map<string, SumEq>();
  for (const l of manual) mg.set(l.groupId, { parentId: l.parentId, children: [...(mg.get(l.groupId)?.children ?? []), { id: l.childId, sign: l.sign }] });
  const ids = new Set(lines.map((l) => l.id));
  const eqs = [...sums, ...mg.values()].filter((e) => ids.has(e.parentId) && e.children.every((c) => ids.has(c.id)));
  const input: RepairLine[] = lines.map((l) => {
    const readings: RepairLine["readings"] = {};
    for (const r of l.readings) (readings[r.period] ??= []).push({ value: Number(r.value), fileId: r.fileId });
    // A figure typed in, pasted or picked by a person is never changed.
    const own = l.values.filter((v) => !v.pinned && !HELD_SOURCES.includes(v.source));
    return {
      id: l.id,
      label: l.label,
      unit: l.unit as RepairLine["unit"],
      unitLabel: l.unitLabel,
      kind: l.kind as RepairLine["kind"],
      std: l.std,
      entity: l.entity,
      values: Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)])),
      fileOf: Object.fromEntries(l.values.map((v) => [v.period, v.sourceFileId])),
      readings: Object.fromEntries(Object.entries(readings).filter(([p]) => own.some((v) => v.period === p))),
    };
  });
  const asked: Asked[] = [];
  const repairs = scaleRepairs(input, eqs, { larger, asked }).filter((r) => {
    const v = lines.find((l) => l.id === r.lineId)?.values.find((x) => x.period === r.period);
    return v && !v.pinned && !HELD_SOURCES.includes(v.source);
  });
  return { lines, repairs, asked };
}

async function holdRepairs(
  companyId: string,
  userId: string,
  lines: Awaited<ReturnType<typeof planRepairs>>["lines"],
  repairs: Repair[],
  files: Map<string, { id: string; originalName: string; kind: string }>,
): Promise<SaveReport["repaired"]> {
  if (!repairs.length) return [];
  const label = new Map(lines.map((l) => [l.id, l.label]));
  await db.$transaction(
    async (tx) => {
      const byLine = new Map<string, Repair[]>();
      for (const r of repairs) {
        const f = r.fileId ? files.get(r.fileId) : undefined;
        const source = f ? sourceOfFile(f.originalName, f.kind) : "MIS";
        await tx.misValue.update({
          where: { lineId_period: { lineId: r.lineId, period: r.period } },
          data: { value: r.value, source, sourceFileId: r.fileId, pinned: true, updatedById: userId },
        });
        byLine.set(r.lineId, [...(byLine.get(r.lineId) ?? []), r]);
      }
      await settleMany(tx, companyId, repairs.map((r) => ({ lineId: r.lineId, period: r.period })), userId);
      const why: Record<RepairWhy, string> = { EQUATION: "the figure that ties with its sum", LARGER: "the larger reading (no sum decides)", SERIES: "the reading its other periods agree with", ROW: "the same file's row, converted" };
      await audit(
        tx,
        companyId,
        userId,
        [...byLine].map(([id, rs]) => ({
          note: `Power-of-ten slip, held by the business map: "${label.get(id) ?? "a line"}", ${rs
            .map((r) => r.period)
            .sort(comparePeriods)
            .join(", ")}: ${[...new Set(rs.map((r) => why[r.why]))].join("; ")}`,
        })),
      );
    },
    { timeout: 300_000 },
  );
  const named = new Map(lines.map((l) => [l.id, `${l.label} [${l.section}]`]));
  return repairs.map((r) => ({ line: named.get(r.lineId) ?? r.lineId, period: r.period, from: r.from, to: r.value, why: r.why, reading: r.reading, by: r.by ? named.get(r.by) : undefined }));
}

/** A sum is one equation whichever line it is written for; drivers and ratios are per parent. */
const linkKey = (op: string, parentId: string, children: { lineId: string; sign: number }[]) =>
  op === "SUM" ? `SUM|${[parentId, ...children.map((x) => x.lineId)].sort().join(",")}` : `${op}|${parentId}|${children.map((x) => `${x.lineId}:${x.sign}`).sort().join(",")}`;

/**
 * Builds and saves a company's business map (SPEC §15.18): parts with no line added from the workbook (decision 1),
 * unit slips the workbook proves converted (3), lines a formula says are one joined (2), then the links, business units
 * and data issues written. Links a person made (MANUAL, and "not a part of" markers) are never replaced. `ai: false`
 * keeps the AI links and units already saved (a new Excel read). Never logs figures or labels.
 */
export async function saveBusinessMap(companyId: string, userId: string, opts: { ai: boolean; overrides?: MapOverrides }): Promise<{ report: SaveReport; map: BusinessMap }> {
  const report: SaveReport = { links: { FORMULA: 0, LAYOUT: 0, FIGURES: 0, AI: 0, MANUAL: 0 }, failed: 0, issues: 0, aiCostUsd: 0, linesAdded: 0, joined: 0, maybeSame: 0, converted: 0, held: 0, merged: [], blocked: [], repaired: [], asked: 0, tieFixed: [] };
  let m = await buildBusinessMap(companyId, { ai: opts.ai });
  report.aiCostUsd = m.aiCostUsd;
  const again = async () => {
    m = await buildBusinessMap(companyId, { ai: false, aiMap: m.ai });
  };

  // 1. Parts with figures but no line: real readings from their file, settled by the normal rules.
  if (m.missing.length) {
    const files = new Map((await db.file.findMany({ where: { id: { in: [...new Set(m.missing.map((x) => x.fileId))] } }, select: { id: true, originalName: true, kind: true, uploadedAt: true } })).map((f) => [f.id, f]));
    const added: string[] = [];
    await db.$transaction(
      async (tx) => {
        const existing = await tx.misLine.findMany({ where: { companyId, entity: "" }, select: { label: true, aliases: true } });
        const taken = new Set(existing.flatMap((l) => [lineKey(l.label), ...l.aliases.map(lineKey)]));
        let order = (await tx.misLine.aggregate({ where: { companyId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1;
        const pairs: { lineId: string; period: string }[] = [];
        for (const x of m.missing) {
          const key = lineKey(x.label);
          const f = files.get(x.fileId);
          if (!key || taken.has(key) || !f) continue;
          const asOf = todayISO(f.uploadedAt).slice(0, 7);
          const values = Object.entries(x.values).filter(([p]) => isActualPeriod(p, asOf));
          if (!values.length) continue;
          taken.add(key);
          const line = await tx.misLine.create({
            data: { companyId, entity: "", section: x.section, label: x.label, key, unit: x.unit, unitLabel: x.unit === "NUM" ? x.unitLabel : null, kind: x.kind, sortOrder: ++order, aliases: [] },
          });
          const source = sourceOfFile(f.originalName, f.kind);
          await tx.misReading.createMany({ data: values.map(([period, value]) => ({ lineId: line.id, period, value, source, fileId: f.id, rowLabel: x.label.slice(0, 200) })) });
          pairs.push(...values.map(([period]) => ({ lineId: line.id, period })));
          added.push(x.label);
        }
        if (pairs.length) await settleMany(tx, companyId, pairs, userId);
        if (added.length) await audit(tx, companyId, userId, [{ note: `Business map: added ${added.length} ${added.length === 1 ? "line" : "lines"} the workbook's formulas name (${added.slice(0, 6).join(", ")}${added.length > 6 ? ", …" : ""})` }]);
      },
      { timeout: 120_000 },
    );
    report.linesAdded = added.length;
  }

  // 3. Unit slips the workbook proves: the reading behind the figure shown is converted, then settled again.
  if (m.fixes.length) {
    await db.$transaction(
      async (tx) => {
        const touched: { lineId: string; period: string }[] = [];
        const byLine = new Map<string, string[]>();
        for (const fx of m.fixes) {
          const shown = await tx.misValue.findUnique({ where: { lineId_period: { lineId: fx.lineId, period: fx.period } } });
          if (!shown || shown.pinned || HELD_SOURCES.includes(shown.source)) {
            report.held++;
            continue;
          }
          const v = Number(shown.value);
          const rs = (await tx.misReading.findMany({ where: { lineId: fx.lineId, period: fx.period } })).filter((r) => Math.abs(Number(r.value) - v) <= Math.max(0.005 * Math.abs(v), 1e-6));
          if (!rs.length) {
            report.held++;
            continue;
          }
          for (const r of rs) await tx.misReading.update({ where: { id: r.id }, data: { value: Number(r.value) / fx.factor } });
          touched.push({ lineId: fx.lineId, period: fx.period });
          byLine.set(fx.lineId, [...(byLine.get(fx.lineId) ?? []), fx.period]);
          report.converted++;
        }
        if (touched.length) await settleMany(tx, companyId, touched, userId);
        const label = new Map(m.lines.map((l) => [l.id, l.label]));
        if (byLine.size)
          await audit(
            tx,
            companyId,
            userId,
            [...byLine].slice(0, 20).map(([id, ps]) => ({ note: `Unit slip fixed by the workbook's formula: "${label.get(id) ?? "a line"}", ${ps.sort(comparePeriods).join(", ")}` })),
          );
      },
      { timeout: 120_000 },
    );
  }
  if (report.linesAdded || report.converted) await again();

  // 2. Lines a formula says are one: joined when they tie in every period both have, else a possible duplicate.
  const wrong = opts.overrides?.wrongFormulas ?? [];
  const into = new Map<string, string>(); // dropped → kept
  const resolve = (id: string) => {
    let x = id;
    while (into.has(x)) x = into.get(x) ?? x;
    return x;
  };
  const seenPairs = new Set<string>();
  for (const e of m.equalities) {
    const a0 = resolve(e.aId);
    const b0 = resolve(e.bId);
    const pair = [a0, b0].sort().join("|");
    if (a0 === b0 || seenPairs.has(pair)) continue;
    seenPairs.add(pair);
    const w = wrong.find((x) => [x.aId, x.bId].sort().join("|") === pair);
    if (w) {
      await db.$transaction((tx) => upsertIssue(tx, companyId, `MAP:WORKBOOK:${w.aId}:${w.bId}`, { kind: "MAP", lineId: w.aId, detail: { text: w.text, notes: [] } }));
      continue;
    }
    const lines = await db.misLine.findMany({ where: { companyId, id: { in: [a0, b0] } }, include: { values: { select: { period: true, value: true } } } });
    const a = lines.find((l) => l.id === a0);
    const b = lines.find((l) => l.id === b0);
    if (!a || !b) continue;
    const vals = (l: typeof a) => Object.fromEntries(l.values.map((v) => [v.period, Number(v.value)]));
    const t = tiesEverywhere(vals(a), vals(b));
    if (t.ties && a.unit === b.unit && a.entity === b.entity && !(a.std && b.std && a.std !== b.std)) {
      const [keep, drop] = a.std && !b.std ? [a, b] : b.std && !a.std ? [b, a] : a.values.length >= b.values.length ? [a, b] : [b, a];
      await db.$transaction(
        async (tx) => {
          await mergeLineInto(tx, companyId, drop, keep, null, userId);
          await audit(tx, companyId, userId, [{ note: `Joined by the workbook's formula: "${drop.label}" is "${keep.label}"` }]);
        },
        { timeout: 120_000 },
      );
      into.set(drop.id, keep.id);
      report.joined++;
    } else {
      await db.$transaction((tx) =>
        upsertIssue(tx, companyId, `MAYBE_SAME:${a.id}:${b.id}`, {
          kind: "MAYBE_SAME",
          lineId: a.id,
          detail: { row: a.label, section: a.section, fileName: e.from, candidateId: b.id, candidate: b.label, candidateSection: b.section, why: "the workbook's formula says they are the same line, but the figures don't tie" },
        }),
      );
      report.maybeSame++;
    }
  }
  if (report.joined) await again();

  // 5. Lines kept twice joined, names the team set, then every figure settled again and power-of-ten slips decided
  // (decisions of 2026-12-03).
  report.merged = await joinTwins(companyId, userId, m, opts.overrides?.joins ?? [], report.blocked);
  if (report.merged.length) await again();
  for (const r of opts.overrides?.renames ?? []) {
    const l = await db.misLine.findUnique({ where: { id: r.lineId }, select: { label: true, aliases: true, companyId: true } });
    if (!l || l.companyId !== companyId || l.label === r.label) continue;
    await db.$transaction(async (tx) => {
      await tx.misLine.update({ where: { id: r.lineId }, data: { label: r.label, aliases: [...new Set([...l.aliases, l.label])].slice(-20) } });
      await audit(tx, companyId, userId, [{ note: `Line renamed by the team: "${l.label}" is now "${r.label}"` }]);
    });
  }
  for (const u of opts.overrides?.units ?? []) {
    const l = await db.misLine.findUnique({ where: { id: u.lineId }, select: { label: true, unit: true, unitLabel: true, companyId: true } });
    if (!l || l.companyId !== companyId || l.unit !== "NUM" || l.unitLabel === u.unitLabel) continue;
    await db.$transaction(async (tx) => {
      await tx.misLine.update({ where: { id: u.lineId }, data: { unitLabel: u.unitLabel } });
      await audit(tx, companyId, userId, [{ note: `Unit corrected by the team: "${l.label}" is in ${u.unitLabel}, not ${l.unitLabel ?? "units"}` }]);
    });
  }
  const rs = await repairScale(companyId, userId, m, opts.overrides?.larger === true);
  report.repaired = rs.repaired;
  report.asked = rs.asked;
  report.tieFixed = await tieFixes(companyId, userId, m, opts.overrides?.tieFixes ?? []);
  if (report.repaired.length || opts.overrides?.renames?.length || opts.overrides?.units?.length) await again();

  // 4. Links, units and issues.
  const replace: LinkSource[] = m.ai ? ["FORMULA", "LAYOUT", "FIGURES", "AI"] : ["FORMULA", "LAYOUT", "FIGURES"];
  await db.$transaction(
    async (tx) => {
      // Links a person removed: the link goes (whatever made it) and an UNLINK marker keeps it from coming back.
      for (const u of opts.overrides?.unlinks ?? []) {
        const hit = await tx.lineLink.findMany({ where: { companyId, parentId: u.parentId, childId: u.childId, op: { not: "UNLINK" } }, select: { groupId: true } });
        if (hit.length) await tx.lineLink.deleteMany({ where: { companyId, groupId: { in: hit.map((h) => h.groupId) } } });
        if (!(await tx.lineLink.findFirst({ where: { companyId, parentId: u.parentId, childId: u.childId, op: "UNLINK" } })))
          await tx.lineLink.create({ data: { companyId, groupId: randomUUID(), parentId: u.parentId, childId: u.childId, op: "UNLINK", sign: 1, source: "MANUAL", origin: u.origin.slice(0, 300) } });
      }
      const old = await tx.lineLink.findMany({ where: { companyId } });
      const unlinked = new Set(old.filter((l) => l.op === "UNLINK").map((l) => `${l.parentId}|${l.childId}`));
      const kept = old.filter((l) => l.op !== "UNLINK" && !replace.includes(l.source as LinkSource));
      const groups = new Map<string, { op: string; parentId: string; children: { lineId: string; sign: number }[] }>();
      for (const l of kept) {
        const g = groups.get(l.groupId) ?? { op: l.op, parentId: l.parentId, children: [] };
        g.children.push({ lineId: l.childId, sign: l.sign });
        groups.set(l.groupId, g);
      }
      const have = new Set([...groups.values()].map((g) => linkKey(g.op, g.parentId, g.children)));
      await tx.lineLink.deleteMany({ where: { companyId, source: { in: replace }, op: { not: "UNLINK" } } });
      const rows: Prisma.LineLinkCreateManyInput[] = [];
      for (const c of m.kept) {
        if (!replace.includes(c.source)) continue;
        if (c.children.some((x) => unlinked.has(`${c.parentId}|${x.lineId}`))) continue;
        if (new Set(c.children.map((x) => x.lineId)).size !== c.children.length) continue;
        const key = linkKey(c.op, c.parentId, c.children);
        if (have.has(key)) continue;
        have.add(key);
        const groupId = randomUUID();
        const verified = Math.max(c.proof?.ties ?? 0, c.fileProof?.ties ?? 0);
        for (const x of c.children)
          rows.push({ companyId, groupId, parentId: c.parentId, childId: x.lineId, op: c.op, sign: x.sign, source: c.source, driverKind: c.driverKind ?? null, origin: c.from.slice(0, 300), verifiedPeriods: verified, worstGap: c.proof?.worstGap ?? null });
        report.links[c.source]++;
      }
      for (const x of opts.overrides?.manual ?? []) {
        const children = [{ lineId: x.childId, sign: x.sign ?? 1 }];
        const key = linkKey(x.op, x.parentId, children);
        if (have.has(key)) continue;
        have.add(key);
        rows.push({ companyId, groupId: randomUUID(), parentId: x.parentId, childId: x.childId, op: x.op, sign: x.sign ?? 1, source: "MANUAL", driverKind: x.driverKind ?? null, origin: x.origin.slice(0, 300) });
        report.links.MANUAL++;
      }
      if (rows.length) await tx.lineLink.createMany({ data: rows });
      if (m.ai) {
        // Lines joined since the AI named them: the line kept stands in.
        let json = JSON.stringify(m.ai.units);
        for (const x of report.merged) json = json.split(`"${x.fromId}"`).join(`"${x.intoId}"`);
        const units = JSON.parse(json) as Prisma.InputJsonValue;
        await tx.businessUnitMap.upsert({ where: { companyId }, create: { companyId, units, model: numbersModel }, update: { units, model: numbersModel } });
      }
      const keys = new Set<string>();
      for (const i of m.issues) {
        keys.add(`MAP:${i.lineId}`);
        await upsertIssue(tx, companyId, `MAP:${i.lineId}`, { kind: "MAP", lineId: i.lineId, detail: { notes: i.notes.slice(-24) } });
      }
      report.issues = m.issues.length;
      // Links that tie now: their old issues are closed.
      const stale = await tx.misIssue.findMany({ where: { companyId, kind: "MAP", status: "OPEN", key: { startsWith: "MAP:", not: { startsWith: "MAP:WORKBOOK:" } } }, select: { key: true } });
      const close = stale.map((s) => s.key).filter((k) => !keys.has(k));
      if (close.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: close }, ...notManual }, data: { status: "RESOLVED", resolvedAt: new Date() } });
      const n = report.links;
      await audit(tx, companyId, userId, [
        { note: `Business map saved: ${n.FORMULA} formula, ${n.LAYOUT} label, ${n.FIGURES} figure and ${n.AI} AI links${n.MANUAL ? `, ${n.MANUAL} set by the team` : ""}; ${report.issues} ${report.issues === 1 ? "line" : "lines"} to check` },
      ]);
    },
    { timeout: 120_000 },
  );
  report.failed = m.failed.length;
  return { report, map: m };
}

/**
 * The sums the figures prove, saved alone (SPEC §15.18, rollout of 2026-12-04): links only. No line is added, joined or
 * renamed, no figure or reading is changed, no issue opened, no AI call; the links already saved (formula, labels, AI,
 * the team's) stay as they are. Old FIGURES links are replaced; a set any saved link already makes, or one a person
 * unlinked, is left out. Never logs figures or labels.
 */
export async function saveFigureLinks(companyId: string, userId: string): Promise<{ saved: number; skipped: number; ambiguous: number }> {
  const m = await buildBusinessMap(companyId, { ai: false });
  const found = m.kept.filter((c) => c.source === "FIGURES" && c.op === "SUM");
  let saved = 0;
  let skipped = 0;
  await db.$transaction(
    async (tx) => {
      const old = await tx.lineLink.findMany({ where: { companyId } });
      const unlinked = new Set(old.filter((l) => l.op === "UNLINK").map((l) => `${l.parentId}|${l.childId}`));
      const groups = new Map<string, { op: string; parentId: string; children: { lineId: string; sign: number }[] }>();
      for (const l of old.filter((x) => x.op !== "UNLINK" && x.source !== "FIGURES")) {
        const g = groups.get(l.groupId) ?? { op: l.op, parentId: l.parentId, children: [] };
        g.children.push({ lineId: l.childId, sign: l.sign });
        groups.set(l.groupId, g);
      }
      const have = new Set([...groups.values()].map((g) => linkKey(g.op, g.parentId, g.children)));
      await tx.lineLink.deleteMany({ where: { companyId, source: "FIGURES" } });
      const rows: Prisma.LineLinkCreateManyInput[] = [];
      for (const c of found) {
        const key = linkKey(c.op, c.parentId, c.children);
        if (have.has(key) || c.children.some((x) => unlinked.has(`${c.parentId}|${x.lineId}`))) {
          skipped++;
          continue;
        }
        have.add(key);
        const groupId = randomUUID();
        for (const x of c.children)
          rows.push({ companyId, groupId, parentId: c.parentId, childId: x.lineId, op: "SUM", sign: x.sign, source: "FIGURES", driverKind: null, origin: c.from.slice(0, 300), verifiedPeriods: c.proof?.ties ?? 0, worstGap: c.proof?.worstGap ?? null });
        saved++;
      }
      if (rows.length) await tx.lineLink.createMany({ data: rows });
      await audit(tx, companyId, userId, [{ note: `Business map: ${saved} ${saved === 1 ? "sum" : "sums"} the figures prove saved as links (no figure changed)` }]);
    },
    { timeout: 120_000 },
  );
  return { saved, skipped, ambiguous: m.ambiguous.length };
}

/**
 * After a new Excel read (SPEC §15.18): the formula and label links are rebuilt with the same rules, no AI; the AI's
 * links and units and the team's own stay. Only for companies whose map was saved once (the rollout decides).
 */
export async function refreshBusinessMap(companyId: string, userId: string): Promise<void> {
  const [units, links] = await Promise.all([db.businessUnitMap.count({ where: { companyId } }), db.lineLink.count({ where: { companyId } })]);
  if (!units && !links) return;
  await saveBusinessMap(companyId, userId, { ai: false });
}