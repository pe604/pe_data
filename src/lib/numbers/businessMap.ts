import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { aiUsage } from "@/lib/ai/provider";
import { todayISO } from "@/lib/domain/dates";
import { sourceOfFile } from "@/lib/domain/figures";
import { isActualPeriod } from "@/lib/domain/statements";
import { numbersModel } from "@/lib/env";
import { mergeLineInto, settleMany, upsertIssue } from "@/lib/mis/store";
import { audit } from "@/lib/server/company";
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
  tiesEverywhere,
  type DriverKind,
  type LinkOp,
  type LinkSource,
  type Proof,
  type RowFormula,
  type Series,
  type SheetRow,
} from "@/lib/domain/businessMap";
import { comparePeriods, lineKey, moneyToCr } from "@/lib/domain/misHistory";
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
    ai = await proposeBusinessMap(
      { name: company.name, sector: company.sector?.name ?? null, subSector: company.subSector },
      withFigures.map((l) => {
        const ps = Object.keys(l.values).sort(comparePeriods);
        return { id: l.id, section: l.section, label: l.label, unit: l.unit, unitLabel: l.unitLabel, kind: l.kind, periods: ps.length, latest: ps.at(-1) ?? null };
      }),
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
    // Periods the writer converts are not issues.
    const order = i.periods
      .map((p, n) => ({ p, note: i.notes[n] ?? "" }))
      .filter((x) => !fixes.has(`${i.lineId}|${x.p}`))
      .sort((a, b) => comparePeriods(a.p, b.p));
    i.periods = order.map((x) => x.p);
    i.notes = order.map((x) => x.note);
  }
  return { lines, kept, failed, issues: [...issues.values()].filter((i) => i.periods.length), workbook, units, aiCostUsd, incomplete, ai, missing, equalities, fixes: [...fixes.values()] };
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));

// ─── Saving (decisions of 2026-12-03) ───────────────────────────────────────

export interface MapOverrides {
  /** Equality formulas that are the workbook's own error: never joined; this issue is opened on the first line instead */
  wrongFormulas?: { aId: string; bId: string; text: string }[];
  /** Links a person decided, saved as MANUAL (kept by every rebuild) */
  manual?: { parentId: string; childId: string; op: "SUM" | "DRIVER"; sign?: 1 | -1; driverKind?: string; origin: string }[];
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
  const report: SaveReport = { links: { FORMULA: 0, LAYOUT: 0, AI: 0, MANUAL: 0 }, failed: 0, issues: 0, aiCostUsd: 0, linesAdded: 0, joined: 0, maybeSame: 0, converted: 0, held: 0 };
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
          if (!shown || shown.pinned || shown.source === "MANUAL" || shown.source === "IMPORT") {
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

  // 4. Links, units and issues.
  const replace: LinkSource[] = m.ai ? ["FORMULA", "LAYOUT", "AI"] : ["FORMULA", "LAYOUT"];
  await db.$transaction(
    async (tx) => {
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
        const units = m.ai.units as unknown as Prisma.InputJsonValue;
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
      if (close.length) await tx.misIssue.updateMany({ where: { companyId, key: { in: close } }, data: { status: "RESOLVED", resolvedAt: new Date() } });
      const n = report.links;
      await audit(tx, companyId, userId, [
        { note: `Business map saved: ${n.FORMULA} formula, ${n.LAYOUT} label and ${n.AI} AI links${n.MANUAL ? `, ${n.MANUAL} set by the team` : ""}; ${report.issues} ${report.issues === 1 ? "line" : "lines"} to check` },
      ]);
    },
    { timeout: 120_000 },
  );
  report.failed = m.failed.length;
  return { report, map: m };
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