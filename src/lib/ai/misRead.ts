import "server-only";
import { z } from "zod";
import { nullableEnum } from "./jsonSchema";
import {
  isPeriodKey,
  lineKey,
  sameFigures,
  textLineFigures,
  LINE_KINDS,
  MONEY_SCALES,
  comparePeriods,
  fmtLineValue,
  moneyToCr,
  monthsVsTotals,
  notInText,
  parseFigure,
  periodMonths,
  readingsDiffer,
  type LineKind,
  type LineUnit,
  type MoneyScale,
  type ReadValue,
} from "@/lib/domain/misHistory";
import { cellNumber, gridText, readWorkbook } from "@/lib/mis/excelGrid";
import { decideScale, misreadSmall, oneScale, rescalable, stated, statedScale, type ScaleSource } from "@/lib/domain/moneyScale";
import { partsScale, rowFormula } from "@/lib/domain/businessMap";
import { completeSheet, sheetEntities } from "@/lib/domain/excelBlocks";
import { balanceRows, columnHeaders, copyRepeats, datedHeaderRow, fileMonth, keptRows, listMonthSums, missedDatedColumns, pickColumns, prefixedLabel, profileEntityRule, profileUnit, profileUnitOver, rowDrop, sheetUse, yearToDate, type ReadingProfile } from "@/lib/domain/readRules";
import { todayISO } from "@/lib/domain/dates";
import type { GridCell } from "@/lib/mis/excelGrid";
import { pdfText } from "./deck";
import { execFile } from "node:child_process";
import { env, misModel, misPdfModel } from "@/lib/env";
import { withTempDir } from "@/lib/storage";
import { aiProvider, AiError, type DeckInput, type ImageInput } from "./provider";

// Full MIS reader (SPEC §15.11). Excel: the model maps the structure and figures come from the cells. PDF: the model
// maps the structure, then copies figures as printed in batches, each checked against the file's text.
// Never log file contents, prompts or model output.

export interface DraftRow {
  ref: string;
  /** "" = consolidated or the only entity (SPEC §15.17) */
  entity: string;
  section: string;
  label: string;
  unit: LineUnit;
  unitLabel: string | null;
  kind: LineKind;
  values: ReadValue[];
  flags: string[];
  /**
   * How a money row's unit was decided (SPEC §15.17, 2026-12-02): from the file's words or figures, or the model's
   * guess. Only a guess may be converted to match other files on save.
   */
  scaleBy?: ScaleSource;
  /** Excel: the block heading of a row in a later block where names repeat (CASE, then AMC): keyed by block + name */
  block?: string;
  /** A profile's label prefix for a part of the company read into the main view ("UAE", SPEC §15.19) */
  own?: string;
}

export interface MisReadDraft {
  format: "excel" | "pdf" | "image";
  periods: string[];
  rows: DraftRow[];
  /** Excel: rows and columns left out by the reading rules, by reason (SPEC §15.19); counts only */
  dropped?: { rows: Record<string, number>; columns: Record<string, number>; sheets: string[] };
}

// ─── Shared rules ────────────────────────────────────────────────────────────

const RULES = [
  "You read a portfolio company's MIS (management information report) for an Indian private equity fund and map its figures into a history of line items by period.",
  "",
  "SCOPE: only what a one-page quarterly result needs, in two parts.",
  "1. P&L: the company's main (consolidated, or the only) P&L at summary level: revenue and EVERY row of its first-level split printed in that P&L (by product, segment, business line or channel, e.g. '1 Phase', '3 Phase', 'LT/ CT meters', 'Others', up to about 12 rows; when there are two split levels, such as products that add up to 'Revenue-Goods' plus 'Revenue-Services', keep both levels), COGS / direct costs, gross profit or margin, the main expense heads (employee, marketing, other), contribution margins if the MIS uses them, EBITDA, depreciation, finance cost, other income, exceptional items, PBT, tax, PAT, and margin rows.",
  "2. OPERATING METRICS (always read these too; they are often in their own tables or sheets, such as 'Key metrics', 'KPIs', 'Business metrics', or tables named after a product): the headline numbers that show how the business is doing. Examples: AUM / assets under management or advice, users, customers, investors, subscribers (total and active), transactions, orders, order value, GMV, inflows / net flows, loan book, disbursements, volumes produced or sold, capacity and utilisation, stores, ARPU / revenue per order / take rate, capex, cash and bank, debt / net debt. Go through EVERY table and sheet: each operating-metrics table (one per product or business line, e.g. 'smallcase Users', 'smallcase Assets', 'Orders', 'Credit', 'AMC') contributes its total and its FIRST-LEVEL breakup (e.g. 'Total assets' plus 'Fee-based assets' and 'Non-fee assets'; 'Total users' plus 'Active users'; 'Orders' plus 'Inflow orders'), but not the levels below that (e.g. 'Non-fee assets – 1P / 3P / UGC'). Don't stop at the first summary table. Up to about 40 metric rows.",
  "Usually 20-50 rows in all.",
  "SKIP everything else, completely: revenue splits below the first level shown in the P&L (e.g. per store, SKU or variant), sub-ledgers and expense breakdowns below the main heads, detailed sub-splits of a metric (keep its total), balance-sheet detail, ageing, customer/vendor/order/loan lists, inventory detail, headcount detail, cohort tables, budget/plan, cap tables, shareholding and agreements (SHA). If the file has nothing in scope, return no tables.",
  "ONLY ACTUALS: never budget, plan, target, forecast, variance, growth (YoY, QoQ, % change), '% complete', or '% of revenue' columns. When a % column sits next to every amount column (share of revenue), skip it; margin ROWS (e.g. 'Gross Margin %', 'EBITDA %') are fine.",
  "",
  "PERIODS (keys): month 'YYYY-MM' (e.g. 'Jan-26' → '2026-01'); Indian financial-year quarter 'FYyy-Qn' (Q1 = Apr–Jun; 'Q1FY27', 'Q1 FY2027', 'Apr–Jun 2026' → 'FY27-Q1'); half-year 'FYyy-H1'/'FYyy-H2'; full year 'FYyy' ('FY26', 'FY 2025-26', 'year ended 31.03.2026' → 'FY26'); year-to-date 'YTD-YYYY-MM' ending that month ('FY27 YTD' or 'YTD' in a report up to Sep-26 → 'YTD-2026-09'). A balance-sheet column 'as on 31.03.2026' or 'Mar-26' → '2026-03'. For a single 'reporting month' column (e.g. 'SEPT' in a Sep-26 report) use that month.",
  "",
  "SECTIONS: name the table each row belongs to as it's headed, short: 'P&L', 'Balance sheet', 'Key metrics', 'Amazon.in', 'Retail EBO', 'smallcase Assets'. Rows with the same label in different tables are different lines, so their sections must differ.",
  "ENTITY: each table's entity. '' (empty) for the main or consolidated company, or when the file has only one. Otherwise the entity's short name when the table (or the whole file, by its name or title) is for a subsidiary, a region or a standalone entity next to a consolidated one: 'Singapore', 'UAE', 'Standalone'. Do not put the entity in the section name. Figures in another currency (e.g. AED, SGD): leave those tables out unless an INR version of the same table is not in the file.",
  "LABELS: as printed, tidied (no trailing colons). When a sub-row's label only makes sense with its parent ('1P', '3P', 'Others'), prefix the parent: 'Non-Fee Assets – 1P'. A row labelled only 'Total', 'Sub-total' or 'Grand total' takes the name of what it totals ('Total revenue', 'Total debt', 'Total – Production capacity').",
  "UNIT: 'money' with its scale (Rupees, Thousand, Lakh, Mn, Cr, Bn) from the header or unit column ('Rs. cr' → Cr, 'Rs. lakhs' → Lakh, 'INR mn' → Mn, plain 'INR' figures like 297,614,023 → Rupees); 'percent' for percentages; 'number' for anything else with unitLabel as printed ('# (000s)', '# lakhs', 'INR/meter', 'x', 'days', 'units').",
  "KIND: 'FLOW' for amounts over a period that add up (revenue, costs, profit, volumes produced or sold, orders, inflows, capex spent, cash generated); 'STOCK' for balances at a date (cash, debt, receivables, inventory, payables, net worth, assets/AUM, cumulative counts, users/investors/subscribers at a date, monthly active or transacting users (MAU, MTU) and other per-month counts of people, capacity, number of lines, employees); 'RATIO' for percentages, margins, per-unit figures, days, multiples, take rates, ROAS.",
  "PERIODS IN SCOPE: every column holding actual figures for a period ending in the last 5 years of the file: all months, quarters, half-years, years and year to date it gives. A file's history is how the dashboard fills its earlier quarters, so do not skip older columns. Skip every column that is not an actual: budget, target, plan, forecast, projection, guidance, roadmap, run-rate, and years marked E, P, F or B (FY28E, FY29P). A figure for a period that has not ended yet is never an actual.",
  "Leave out rows that are empty for every period. Never invent rows or periods.",
].join("\n");

/**
 * Periods kept from a read: those ending within five years of the latest one (2026-12-02). It was 15 months, which
 * threw away the history every MIS carries ("till Sep 2026" from April 2025): quarters no single file covered in
 * its last 15 months stayed empty though the files held them. Overlaps are settled by the source rules (latest MIS).
 */
const KEEP_MONTHS = 60;

const unitFields = {
  unit: { type: "string", enum: ["money", "percent", "number"] },
  scale: nullableEnum(MONEY_SCALES, "Money scale; null unless unit is money"),
  unitLabel: { type: ["string", "null"], description: "For unit number: the unit as printed; else null" },
  kind: { type: "string", enum: [...LINE_KINDS] },
};
const unitZ = {
  unit: z.enum(["money", "percent", "number"]),
  scale: z.enum(MONEY_SCALES).nullable(),
  unitLabel: z.string().nullable(),
  kind: z.enum(LINE_KINDS),
};

type RowSpec = { section: string; label: string } & z.infer<z.ZodObject<typeof unitZ>>;

const lineUnit = (r: RowSpec): LineUnit => (r.unit === "money" ? "INR_CR" : r.unit === "percent" ? "PCT" : "NUM");
const toStored = (n: number, r: RowSpec) => (r.unit === "money" ? moneyToCr(n, (r.scale ?? "Cr") as MoneyScale) : n);
const fmtFor = (r: RowSpec) => (n: number) => fmtLineValue(n, lineUnit(r));

/** How to read: the model, and the lines a company's saved result format uses (read only those). */
export interface ReadOptions {
  /** For Excel and images (text + image model) */
  model?: string;
  /** For PDFs (needs a model that reads PDFs) */
  pdfModel?: string;
  /** Labels of the lines the company's result uses; empty = the summary scope in RULES */
  want?: string[];
  /** The company's reading profile (SPEC §15.19): only where a rule can't decide */
  profile?: ReadingProfile | null;
  /** The current month (YYYY-MM, Asia/Kolkata): a period not ended by then is never an actual */
  asOf?: string;
}

/** Prompt lines limiting the read to a saved result's lines, and the profile's segments and KPIs. */
const wantText = (o: ReadOptions) => [
  ...(o.want?.length
    ? [`THIS COMPANY'S RESULT uses only these lines; read only them (match by meaning; give the MIS's own label), and nothing else: ${o.want.join("; ")}.`]
    : []),
  ...(o.profile?.segments?.length ? [`REVENUE SPLIT for this company: ${o.profile.segments.join("; ")}.`] : []),
  ...(o.profile?.kpis?.length ? [`OPERATING METRICS to keep for this company (their totals only): ${o.profile.kpis.join("; ")}.`] : []),
];

async function ask<T>(
  schema: z.ZodType<T>,
  jsonSchema: unknown,
  prompt: string,
  deck: DeckInput | ImageInput | null,
  model: string,
  /** The file's text layer, the same in every call on the file: cached with the file (SPEC §15.22) */
  shared?: string,
): Promise<T> {
  const provider = aiProvider();
  const call = async () => {
    // Busy or briefly failing upstream (429, 5xx): wait and try again, up to 3 more times.
    for (let i = 0; ; i++) {
      try {
        return await provider.generateJson({
          purpose: "mis_read",
          system: RULES,
          prompt,
          jsonSchema,
          model,
          maxTokens: 32_000,
          ...(deck ? { deck } : {}),
          ...(shared ? { shared } : {}),
        });
      } catch (e) {
        const status = e instanceof AiError ? (e.status ?? 0) : 0;
        const empty = e instanceof AiError && e.code === "empty";
        // A dropped connection (DNS, reset) surfaces as fetch's TypeError: also worth another try.
        const network = e instanceof TypeError && /fetch failed/i.test(e.message);
        if (i >= 3 || !(status === 429 || status >= 500 || network || (empty && i === 0))) throw e;
        await new Promise((r) => setTimeout(r, [5_000, 15_000, 30_000][i]));
      }
    }
  };
  // The model now and then returns cut-off or malformed JSON: up to three tries.
  for (let attempt = 0; attempt < 3; attempt++) {
    const text = await call();
    try {
      const r = schema.safeParse(JSON.parse(text));
      if (r.success) return r.data;
      console.warn("[mis-read] answer did not match the schema", attempt);
    } catch {
      console.warn("[mis-read] answer was not valid JSON", attempt, text.length);
    }
  }
  throw new AiError("failed", "The MIS could not be read. Try again, or enter the figures by hand.");
}

function finish(format: MisReadDraft["format"], rows: DraftRow[]): MisReadDraft {
  // Keep only recent periods: those ending within KEEP_MONTHS of the latest period read.
  const endOf = (p: string) => periodMonths(p).at(-1) ?? "";
  const latest = rows.flatMap((r) => r.values.map((v) => endOf(v.period))).sort().at(-1);
  if (latest) {
    const [y, m] = latest.split("-").map(Number);
    const t = y * 12 + (m - 1) - (KEEP_MONTHS - 1);
    const cutoff = `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
    for (const r of rows) r.values = r.values.filter((v) => endOf(v.period) >= cutoff);
  }
  const kept = rows.filter((r) => r.values.length);
  const periods = [...new Set(kept.flatMap((r) => r.values.map((v) => v.period)))].sort(comparePeriods);
  for (const r of kept) r.values.sort((a, b) => comparePeriods(a.period, b.period));
  return { format, periods, rows: kept };
}

// ─── Excel ───────────────────────────────────────────────────────────────────

const excelJson = {
  type: "object",
  additionalProperties: false,
  required: ["tables"],
  properties: {
    tables: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sheet", "entity", "section", "columns", "rows"],
        properties: {
          sheet: { type: "string" },
          entity: { type: "string", description: "'' for the main or consolidated company" },
          section: { type: "string" },
          columns: {
            type: "array",
            description: "Only the columns holding actual figures for a period",
            items: { type: "object", additionalProperties: false, required: ["col", "period"], properties: { col: { type: "string" }, period: { type: "string" } } },
          },
          rows: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["row", "label", "unit", "scale", "unitLabel", "kind"],
              properties: { row: { type: "integer" }, label: { type: "string" }, ...unitFields },
            },
          },
        },
      },
    },
  },
};
const excelZ = z.object({
  tables: z.array(
    z.object({
      sheet: z.string(),
      entity: z.string().default(""),
      section: z.string(),
      columns: z.array(z.object({ col: z.string(), period: z.string() })),
      rows: z.array(z.object({ row: z.number().int(), label: z.string(), ...unitZ })),
    }),
  ),
});

/** Sheets that hold the statements: a P&L, balance sheet or cash flow (asked again when the first map leaves one out). */
const STATEMENT_SHEET = /(balance\s*sheet|\bbs\b|cash\s*flow|\bp\s*&\s*l\b|\bpnl\b|\bpl\b|profit|income\s+statement)/i;

async function readExcel(data: Buffer, fileName: string, companyName: string, o: ReadOptions): Promise<MisReadDraft> {
  const all = await readWorkbook(data);
  if (!all.length) throw new AiError("failed", "That Excel file has no visible sheets with data.");
  // Reading rules (SPEC §15.19): projection, assumption and plan sheets are never read (nor sent); a company's profile
  // may name the only sheets to read.
  const profile = o.profile ?? null;
  // A file named for a month has no actuals after it (2026-12-06: a Sep 2026 MIS's Oct and Nov columns are to come).
  const named = fileMonth(fileName);
  const after = named ? `${Number(named.slice(0, 4)) + (named.endsWith("-12") ? 1 : 0)}-${String((Number(named.slice(5)) % 12) + 1).padStart(2, "0")}` : null;
  const today = o.asOf ?? todayISO().slice(0, 7);
  const asOf = after && after < today ? after : today;
  // A profile's "only these sheets" is for its own workbook format: a workbook with none of them is read by the rules.
  const only = profile?.only?.length && !all.some((s) => sheetUse(s.name, profile) === "read") ? { ...profile, only: undefined } : profile;
  const sheets = all.filter((s) => sheetUse(s.name, only) !== "skip");
  const dropped = { rows: {} as Record<string, number>, columns: {} as Record<string, number>, sheets: all.filter((s) => !sheets.includes(s)).map((s) => s.name) };
  const count = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);
  if (!sheets.length) throw new AiError("failed", "That Excel file has no sheets of actual figures to read.");
  const prompt = (these: typeof sheets) =>
    [
      `Company: ${companyName}`,
      `File: ${fileName}`,
      ...wantText(o),
      "The MIS is an Excel file. Its cells follow, sheet by sheet: 'R12: A=Revenue | C=123456789' means row 12, column A holds 'Revenue', column C holds 123456789.",
      "Map the tables in scope: for each, the sheet, a section name, which columns hold which period, and the rows in scope with their row number, label, unit and kind. Give cell addresses only; do not copy figures.",
      "---",
      gridText(these),
    ].join("\n");
  const one = (these: typeof sheets) => ask(excelZ, excelJson, prompt(these), null, o.model ?? misModel);
  const firstAsk = await one(sheets);
  // A statement sheet the map left out entirely (2026-12-06: Theater's Sep 2026 MIS lost its balance sheet and cash
  // flow, so its cash stopped at the month before): asked again on its own. Only P&L, balance sheet and cash flow
  // sheets with figures; other sheets the model leaves out stay out.
  const missed = sheets.filter(
    (s) => sheetUse(s.name, only) === "read" && STATEMENT_SHEET.test(s.name) && !firstAsk.tables.some((t) => t.sheet === s.name) && [...s.rows.values()].reduce((n, cells) => n + [...cells.values()].filter((g) => g.num !== null).length, 0) >= 10,
  );
  const again = await Promise.all(missed.map((s) => one([s]).catch(() => ({ tables: [] as typeof firstAsk.tables }))));
  const asked = { tables: [...firstAsk.tables, ...again.flatMap((a, i) => a.tables.filter((t) => t.sheet === missed[i]?.name))] };
  // A balance sheet still left out: its key balances (cash, borrowings, working capital, equity) by rule, in the
  // columns its dated header gives (2026-12-06: the model counts the rest as balance-sheet detail).
  for (const s of missed) {
    if (!/balance\s*sheet|\bbs\b/i.test(s.name) || asked.tables.some((t) => t.sheet === s.name)) continue;
    const b = balanceRows(s.rows);
    if (b) asked.tables.push({ sheet: s.name, entity: "", section: "Balance sheet", columns: b.columns, rows: b.rows.map((r) => ({ row: r.row, label: r.label, unit: "money" as const, scale: null, unitLabel: null, kind: "STOCK" as const })) });
  }
  // Columns by rule, not by the model (SPEC §15.19): budget, plan, projection, YTD, growth, "%" and total columns, prior-
  // year comparatives and periods not ended are left out; a dated month header gives the month.
  const map = {
    tables: asked.tables
      .filter((t) => sheets.some((s) => s.name === t.sheet))
      .map((t) => {
        const sheet = sheets.find((s) => s.name === t.sheet);
        const mappedCols = t.columns.filter((c) => /^[A-Z]{1,3}$/i.test(c.col) && isPeriodKey(c.period)).map((c) => ({ col: c.col.toUpperCase(), period: c.period }));
        // Dated month columns the model left out (2026-12-06), then the column rules for all.
        const cols = sheet ? [...mappedCols, ...missedDatedColumns(sheet.rows, t.rows.map((r) => r.row), mappedCols, fileMonth(fileName))] : mappedCols;
        const first = t.rows.length ? Math.min(...t.rows.map((r) => r.row)) : 1;
        const headerRows = Array.from({ length: 12 }, (_, i) => first - 12 + i).filter((r) => r > 0);
        const heads = sheet ? columnHeaders(sheet.rows, headerRows, cols.map((c) => c.col)) : new Map();
        const { keep, skipped } = pickColumns(cols, heads, asOf, profile);
        for (const s of skipped) count(dropped.columns, s.why);
        // A year or half column that sums only the period's first months is that (2026-12-06), never a full year: by
        // the figures of the table's money rows against the sheet's dated month columns.
        const dated = sheet ? datedHeaderRow(sheet.rows, first) : null;
        const money = t.rows.filter((r) => r.unit === "money");
        const out: typeof keep = [];
        for (const c of keep) {
          const real = dated
            ? yearToDate(
                c.period,
                money.map((r) => ({
                  value: sheet?.rows.get(r.row)?.get(c.col)?.num ?? null,
                  months: Object.fromEntries([...dated.months].map(([col, m]) => [m, sheet?.rows.get(r.row)?.get(col)?.num]).filter((x): x is [string, number] => typeof x[1] === "number")),
                })),
              )
            : null;
          if (!real) out.push(c);
          else if (keep.some((o) => o.period === real) || out.some((o) => o.period === real)) count(dropped.columns, "year to date");
          else out.push({ col: c.col, period: real });
        }
        return { ...t, columns: out };
      })
      .filter((t) => t.columns.length),
  };
  const rows: DraftRow[] = [];
  // Pass 1: each money row's scale from the file's words and sizes. Pass 2 (partsScale): a row whose parts add up to it
  // in this file takes the scale the parts agree on (2026-12-03: smallcase rows a power of ten off their own parts).
  // Every row of every block (SPEC §15.17, 2026-12-04): rows the map left out inside a table are read too, and rows of
  // a later block where names repeat (CASE, then AMC) are keyed by block + name.
  type MapRow = (typeof map.tables)[number]["rows"][number];
  const completed = new Map<(typeof map.tables)[number], (MapRow & { block: string | null })[]>();
  for (const name of new Set(map.tables.map((t) => t.sheet))) {
    const sheet = sheets.find((s) => s.name === name);
    const mine = map.tables.filter((t) => t.sheet === name);
    if (!sheet) {
      for (const t of mine) completed.set(t, t.rows.map((r) => ({ ...r, block: null })));
      continue;
    }
    const done = completeSheet(
      sheet.rows,
      mine.map((t) => ({ cols: t.columns.filter((c) => /^[A-Z]{1,3}$/i.test(c.col) && isPeriodKey(c.period)).map((c) => c.col), section: t.section, rows: t.rows })),
      (tpl, row, label, pct): MapRow => (pct ? { ...tpl, row, label, unit: "percent", scale: null, unitLabel: null, kind: "RATIO" } : { ...tpl, row, label }),
    );
    // Rows the company's profile always keeps (SPEC §15.19: XYXX's revenue by channel), under their own section.
    const keep = (profile?.keep ?? []).filter((k) => new RegExp(k.sheet, "i").test(name));
    const tabs = mine.map((t, i) => ({ cols: t.columns.map((c) => c.col), rows: done[i] ?? [] }));
    for (const k of keptRows(sheet.rows, tabs, keep)) {
      const tpl = done[k.table]?.[0] ?? mine[k.table]?.rows[0];
      if (tpl) done[k.table]?.push({ ...tpl, row: k.row, label: k.label, unit: "money", scale: tpl.unit === "money" ? tpl.scale : null, unitLabel: null, kind: "FLOW", block: k.section });
    }
    mine.forEach((t, i) => completed.set(t, done[i] ?? []));
  }
  const ents = sheetEntities(map.tables, fileName, companyName);
  const tables = map.tables.map((t, i) => {
    const e = ents[i] ?? { entity: t.entity, block: null };
    // The profile's entity for this sheet of this file; a prefix keeps a part of the company read into the main view on
    // lines of its own ("UAE Total Revenue", SPEC §15.19).
    const rule = profileEntityRule(t.sheet, fileName, profile);
    const own = rule?.entity ?? null;
    // Derived rows ("as % of revenue", check rows) and the company's drop list are never kept.
    const kept = (completed.get(t) ?? []).filter((r) => {
      const why = rowDrop(t.sheet, r.label, profile);
      if (why) count(dropped.rows, why);
      return !why;
    });
    return { ...t, entity: own ?? e.entity, prefix: rule?.prefix ?? null, rows: kept.map((r) => ({ ...r, label: prefixedLabel(r.label, rule?.prefix ?? null), block: r.block ?? (own !== null ? null : e.block) })) };
  });
  type Pending = { ti: number; ri: number; t: (typeof tables)[number]; r: (typeof tables)[number]["rows"][number]; cols: { col: string; period: string }[]; colScale: Map<string, MoneyScale>; decided: { scale: MoneyScale; by: ScaleSource } | null; spec: RowSpec };
  const pending: Pending[] = [];
  tables.forEach((t, ti) => {
    const cols = t.columns.filter((c) => /^[A-Z]{1,3}$/i.test(c.col) && isPeriodKey(c.period));
    // Money scale by code (SPEC §15.17, 2026-12-02): the sheet's own words, then the size of its cells. A unit word
    // above one of the table's period columns ("(₹ in Lakhs)" over a year-total column) applies to that column only;
    // one elsewhere in the header (the title, the label column) to the whole table.
    const sheet = sheets.find((s) => s.name === t.sheet);
    const words = (row: number) => [...(sheet?.rows.get(row)?.values() ?? [])].filter((g) => g.num === null && g.text).map((g) => g.text);
    const first = Math.min(...t.rows.map((r) => r.row));
    const headerRows = Array.from({ length: 12 }, (_, i) => first - 12 + i).filter((r) => r > 0);
    const periodCols = new Set(cols.map((c) => c.col.toUpperCase()));
    const headerCells = headerRows.flatMap((hr) => [...(sheet?.rows.get(hr) ?? new Map<string, GridCell>())].filter(([, g]) => g.num === null && g.text));
    // Units once, from the sheet (SPEC §15.19): when every unit word in the header states the same scale ("(₹ in Lakhs)"
    // printed at the right end of the title), it is the whole table's; only differing words are kept to their column.
    // A company's profile may give a sheet's unit where its words don't.
    const sheetWide = oneScale(headerCells.map(([, g]) => g.text));
    const colScale = new Map<string, MoneyScale>();
    // A profile unit marked `over` replaces the sheet's printed one (its title's unit is wrong for its cells).
    const over = profileUnitOver(t.sheet, profile);
    if (!sheetWide && !over)
      for (const c of periodCols) {
        // Always as stated (2026-12-03: no plausibility cap).
        const s = oneScale(headerCells.filter(([col]) => col === c).map(([, g]) => g.text));
        if (s) colScale.set(c, s);
      }
    const given = profileUnit(t.sheet, profile);
    const tableTexts = [t.sheet, ...headerCells.filter(([col]) => !periodCols.has(col) || sheetWide).map(([, g]) => g.text)];
    const tableRaws = t.rows
      .filter((r) => r.unit === "money")
      .flatMap((r) => cols.filter((c) => !colScale.has(c.col.toUpperCase())).map((c) => cellNumber(sheets, t.sheet, r.row, c.col)).filter((n): n is number => n !== null));
    t.rows.forEach((r, ri) => {
      const rowRaws = cols.filter((c) => !colScale.has(c.col.toUpperCase())).map((c) => cellNumber(sheets, t.sheet, r.row, c.col)).filter((n): n is number => n !== null);
      // The sheet's own words win; a profile's unit fills in where they say nothing, and makes a stated unit it agrees
      // with final (never converted to match other files).
      const found = r.unit === "money" ? decideScale({ rowTexts: words(r.row), tableTexts, tableRaws, rowRaws, model: r.scale }) : null;
      const decided = found && given && (over || !stated(found.by) || found.scale === given) ? { scale: given, by: "profile" as const } : found;
      const spec: RowSpec = { ...r, scale: decided ? decided.scale : r.scale, section: (r.block ?? t.section).trim(), label: r.label.trim() };
      pending.push({ ti, ri, t, r, cols, colScale, decided, spec });
    });
  });
  // The parts each money row's formulas name (same columns), and the cells as the sheet holds them.
  const money = pending.filter((p) => p.r.unit === "money" && p.decided);
  const keyOf = (sheet: string, row: number) => `${sheet}|${row}`;
  const partsOf = new Map<string, { key: string; sign: number }[]>();
  for (const p of money) {
    const cells = sheets.find((s) => s.name === p.t.sheet)?.rows.get(p.r.row);
    const fs = new Map(p.cols.map((c) => [c.col.toUpperCase(), cells?.get(c.col.toUpperCase())?.formula ?? ""] as const).filter(([, f]) => f));
    const rf = fs.size ? rowFormula(p.t.sheet, p.r.row, fs) : null;
    if (rf?.op === "SUM") partsOf.set(keyOf(p.t.sheet, p.r.row), rf.terms.map((x) => ({ key: keyOf(x.ref.sheet, x.ref.row), sign: x.sign })));
  }
  const fix = partsScale(
    money.map((p) => ({
      key: keyOf(p.t.sheet, p.r.row),
      scale: p.decided?.scale ?? null,
      raws: Object.fromEntries(p.cols.map((c) => [c.period, cellNumber(sheets, p.t.sheet, p.r.row, c.col)]).filter((x): x is [string, number] => x[1] !== null)),
    })),
    partsOf,
  );
  for (const p of pending) {
    const { t, r, cols, colScale, ti, ri } = p;
    // Only a row whose unit the file does not state (on the row, its columns or the table) takes its parts' scale.
    const columnStated = cols.some((c) => colScale.has(c.col.toUpperCase()));
    const to = p.decided && rescalable(p.decided.by, columnStated) ? fix.get(keyOf(t.sheet, r.row)) : undefined;
    const decided = to ? { scale: to, by: "parts" as const } : p.decided;
    const spec: RowSpec = to ? { ...p.spec, scale: to } : p.spec;
    const values: ReadValue[] = [];
    for (const c of cols) {
      const n = cellNumber(sheets, t.sheet, r.row, c.col);
      if (n === null || values.some((v) => v.period === c.period)) continue;
      // The row's own words (or its parts) win; else a unit stated over this column; else the table's.
      const own = colScale.get(c.col.toUpperCase());
      const cellSpec = decided && decided.by !== "row" && decided.by !== "parts" && own ? { ...spec, scale: own } : spec;
      values.push({ period: c.period, value: toStored(n, cellSpec), raw: String(n) });
    }
    rows.push({
      ref: `T${ti}R${ri}`,
      entity: t.entity.trim(),
      section: spec.section,
      label: spec.label,
      unit: lineUnit(spec),
      unitLabel: spec.unit === "number" ? spec.unitLabel : null,
      kind: spec.kind,
      values,
      flags: monthsVsTotals(spec.kind, values, fmtFor(spec)),
      ...(decided ? { scaleBy: decided.by } : {}),
      ...(r.block ? { block: r.block } : {}),
      ...(t.prefix ? { own: t.prefix } : {}),
    });
  }
  // Rows that are always zero, and rows of a dashboard or summary that repeat a source sheet's (SPEC §15.19).
  const sheetOf = (ref: string) => tables[Number(/^T(\d+)/.exec(ref)?.[1] ?? -1)]?.sheet ?? "";
  const nonZero = rows.filter((r) => {
    const zero = r.values.length > 0 && r.values.every((v) => v.value === 0);
    if (zero) count(dropped.rows, "always zero");
    return !zero;
  });
  const repeats = copyRepeats(nonZero.map((r) => ({ copy: sheetUse(sheetOf(r.ref), profile) === "copy", label: r.label, unit: `${r.entity}|${r.unit}`, values: Object.fromEntries(r.values.map((v) => [v.period, v.value])) })));
  if (repeats.size) count(dropped.rows, "repeats another sheet", repeats.size);
  // List sheets summed by month (SPEC §15.19: Kimbal's order wins), from every sheet of the workbook.
  const through = nonZero.flatMap((r) => r.values.map((v) => v.period)).filter((p) => /^\d{4}-\d{2}$/.test(p)).sort().at(-1) ?? null;
  (profile?.listSums ?? []).forEach((ls, i) => {
    const sheet = all.find((s) => new RegExp(ls.sheet, "i").test(s.name));
    const sums = sheet ? listMonthSums(sheet.rows, ls, through, asOf) : {};
    const values = Object.entries(sums).map(([period, value]) => ({ period, value, raw: String(value) }));
    if (values.length) nonZero.push({ ref: `L${i}`, entity: "", section: ls.section, label: ls.label, unit: "INR_CR", unitLabel: null, kind: "FLOW", values, flags: [], scaleBy: "profile" });
  });
  return { ...finish("excel", nonZero.filter((_, i) => !repeats.has(i))), dropped };
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

const pdfMapJson = {
  type: "object",
  additionalProperties: false,
  required: ["tables"],
  properties: {
    tables: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["entity", "section", "periods", "rows"],
        properties: {
          entity: { type: "string", description: "'' for the main or consolidated company" },
          section: { type: "string" },
          periods: {
            type: "array",
            description: "The table's actual-figure columns, left to right",
            items: { type: "object", additionalProperties: false, required: ["header", "period"], properties: { header: { type: "string" }, period: { type: "string" } } },
          },
          rows: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["label", "unit", "scale", "unitLabel", "kind"], properties: { label: { type: "string" }, ...unitFields } },
          },
        },
      },
    },
  },
};
const pdfMapZ = z.object({
  tables: z.array(
    z.object({
      entity: z.string().default(""),
      section: z.string(),
      periods: z.array(z.object({ header: z.string(), period: z.string() })),
      rows: z.array(z.object({ label: z.string(), ...unitZ })),
    }),
  ),
});

const pdfValuesJson = {
  type: "object",
  additionalProperties: false,
  required: ["rows"],
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ref", "values"],
        properties: {
          ref: { type: "string" },
          values: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["period", "raw"],
              properties: { period: { type: "string" }, raw: { type: ["string", "null"], description: "Exactly as printed; null if blank or a dash" } },
            },
          },
        },
      },
    },
  },
};
const pdfValuesZ = z.object({
  rows: z.array(z.object({ ref: z.string(), values: z.array(z.object({ period: z.string(), raw: z.string().nullable() })) })),
});

const BATCH = 40;
const MAX_FIGURES = 160;

async function readPdf(data: Buffer, fileName: string, companyName: string, o: ReadOptions): Promise<MisReadDraft> {
  const text = await pdfText(data);
  const pdf = { kind: "pdf" as const, data, fileName, text };
  // The PDF and its text layer are the same in every call on this file: sent first and cached (SPEC §15.22), so the
  // map call pays for them in full and each batch after it about a tenth. Only the instructions after them change.
  const shared = `--- Text layer of the attached MIS:\n${text}\n--- End of text layer`;
  const map = await ask(
    pdfMapZ,
    pdfMapJson,
    [
      `Company: ${companyName}`,
      `File: ${fileName}`,
      ...wantText(o),
      "The MIS is attached as a PDF, with its text layer above (columns may be out of order in the text; trust the PDF's layout).",
      "Map the tables in scope: for each, a section name, its actual-figure period columns (header as printed and period key), and the rows in scope with label, unit and kind. Do not copy figures yet.",
    ].join("\n"),
    pdf,
    o.pdfModel ?? misPdfModel,
    shared,
  );
  type Spec = RowSpec & { ref: string; entity: string; periods: { header: string; period: string }[] };
  const specs: Spec[] = [];
  map.tables.forEach((t, ti) => {
    const periods = t.periods.filter((p) => isPeriodKey(p.period));
    t.rows.forEach((r, ri) => specs.push({ ...r, entity: t.entity.trim(), section: t.section.trim(), label: r.label.trim(), ref: `T${ti}R${ri}`, periods }));
  });
  // Batches capped by figures, not rows: a table with 24 period columns fills an answer much faster.
  const batches: Spec[][] = [];
  let cur: Spec[] = [];
  let figures = 0;
  for (const s of specs) {
    const n = Math.max(1, s.periods.length);
    if (cur.length && (cur.length >= BATCH || figures + n > MAX_FIGURES)) {
      batches.push(cur);
      cur = [];
      figures = 0;
    }
    cur.push(s);
    figures += n;
  }
  if (cur.length) batches.push(cur);
  const copied = new Map<string, { period: string; raw: string | null }[]>();
  const failed = new Set<string>();
  for (let i = 0; i < batches.length; i += 3) {
    const done = await Promise.all(
      batches.slice(i, i + 3).map((b) =>
        ask(
          pdfValuesZ,
          pdfValuesJson,
          [
            `Company: ${companyName}`,
            "Copy each listed row's figures from the attached MIS, EXACTLY as printed (same digits, separators, brackets or minus for negatives, % signs). Never convert, round, add up or calculate. null where blank or a dash.",
            "Be careful with wide tables: count the columns. In the text layer above, a row's figures are usually on the row's own line, left to right in the table's column order.",
            "Rows (ref | section | label | columns as 'header → period'):",
            ...b.map((s) => `${s.ref} | ${s.section} | ${s.label} | ${s.periods.map((p) => `${p.header} → ${p.period}`).join("; ")}`),
          ].join("\n"),
          pdf,
          o.pdfModel ?? misPdfModel,
          shared,
        ).catch((e: unknown) => {
          // The run's spending limit is not a bad batch: stop the read rather than fall back row by row.
          if (e instanceof AiError && e.code === "no_credits") throw e;
          // One bad batch should not lose the whole file: its rows fall back to the text layer below, flagged.
          for (const s of b) failed.add(s.ref);
          return { rows: [] };
        }),
      ),
    );
    for (const d of done) for (const r of d.rows) copied.set(r.ref, r.values);
  }
  if (specs.length && failed.size === specs.length) throw new AiError("failed", "The MIS could not be read. Try again, or enter the figures by hand.");
  const seen = new Map<string, number>(); // label → how many rows with it so far, to pick the right text line
  // Money scale by code (SPEC §15.17, 2026-12-02): the row's label, then the document's stated unit, then the model.
  const documentScale = statedScale(text);
  // The figures themselves: the size rule when nothing is stated, and the misread check below.
  const rawsOf = (ref: string) => (copied.get(ref) ?? []).map((v) => parseFigure(v.raw ?? null)).filter((n): n is number => n !== null);
  const docRaws = specs.filter((sp) => sp.unit === "money").flatMap((sp) => rawsOf(sp.ref));
  const rows: DraftRow[] = specs.map((spec) => {
    const decided = spec.unit === "money" ? decideScale({ rowTexts: [spec.label], documentScale, tableRaws: docRaws, rowRaws: rawsOf(spec.ref), model: spec.scale }) : null;
    const s: typeof spec = decided ? { ...spec, scale: decided.scale } : spec;
    const own = lineKey(s.label.split(" – ").pop() ?? s.label);
    const occurrence = seen.get(own) ?? 0;
    seen.set(own, occurrence + 1);
    const model = new Map<string, string>();
    for (const v of copied.get(s.ref) ?? []) if (v.raw && !model.has(v.period)) model.set(v.period, v.raw);
    // The row's line in the text layer, if it has exactly one figure per column.
    const line = textLineFigures(text, s.label, s.periods.length, occurrence);
    const fromLine = line ? new Map(s.periods.map((p, i) => [p.period, line[i]])) : null;
    const nums = (m: Map<string, string>) => s.periods.map((p) => parseFigure(m.get(p.period) ?? null));
    const flags: string[] = [];
    let chosen = model;
    if (failed.has(s.ref)) {
      if (fromLine) chosen = fromLine;
      flags.push(fromLine ? "The AI could not copy this row; taken from the file's text: check against the file" : "The AI could not copy this row: enter its figures by hand");
    } else if (fromLine) {
      const a = nums(model);
      const b = nums(fromLine);
      const same = a.every((x, i) => x === b[i]);
      if (!same && sameFigures(a, b)) {
        flags.push("The PDF's text has these figures in a different column order: check the columns against the file");
      } else if (!same) {
        chosen = fromLine;
        flags.push("Taken from the file's text line for this row (the AI's reading of the page differed): check against the file");
      }
    }
    const values: ReadValue[] = [];
    for (const p of s.periods) {
      const raw = chosen.get(p.period);
      const n = raw ? parseFigure(raw) : null;
      if (raw && n !== null && !values.some((x) => x.period === p.period)) values.push({ period: p.period, value: toStored(n, s), raw });
    }
    // A money row 10,000x smaller than the rest of the document is a misread figure (a page fragment copied in place of
    // a group total), not a real one: it is not saved (2026-12-02, Eiffil's Tally statement).
    if (s.unit === "money" && values.length && misreadSmall(values.map((v) => parseFigure(v.raw) ?? 0), docRaws)) values.length = 0;
    const missing = notInText(values, text);
    if (missing.length) flags.push(`Not found in the file's text: ${missing.join(", ")}`);
    return {
      ref: s.ref,
      entity: s.entity,
      section: s.section,
      label: s.label,
      unit: lineUnit(s),
      unitLabel: s.unit === "number" ? s.unitLabel : null,
      kind: s.kind,
      values,
      flags: [...monthsVsTotals(s.kind, values, fmtFor(s)), ...flags],
      ...(decided ? { scaleBy: decided.by } : {}),
    };
  });
  return finish("pdf", rows);
}

// ─── Image (a past result, a screenshot of an MIS) ───────────────────────────

const imageJson = {
  type: "object",
  additionalProperties: false,
  required: ["tables"],
  properties: {
    tables: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["entity", "section", "rows"],
        properties: {
          entity: { type: "string", description: "'' for the main or consolidated company" },
          section: { type: "string" },
          rows: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["label", "unit", "scale", "unitLabel", "kind", "values"],
              properties: {
                label: { type: "string" },
                ...unitFields,
                values: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["period", "raw"],
                    properties: { period: { type: "string" }, raw: { type: "string", description: "Exactly as printed" } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
const imageZ = z.object({
  tables: z.array(
    z.object({
      entity: z.string().default(""),
      section: z.string(),
      rows: z.array(z.object({ label: z.string(), ...unitZ, values: z.array(z.object({ period: z.string(), raw: z.string() })) })),
    }),
  ),
});

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

/** One reading of the image into draft rows (no flags yet). */
async function readImageOnce(image: ImageInput, fileName: string, companyName: string, o: ReadOptions): Promise<DraftRow[]> {
  const map = await ask(
    imageZ,
    imageJson,
    [
      `Company: ${companyName}`,
      `File: ${fileName}`,
      ...wantText(o),
      "The attached image is a table of the company's figures: a result summary made by the fund, or a page of an MIS.",
      "Read every table in scope: section, and each row's label, unit, kind and figures by period key, each figure EXACTLY as printed (digits, separators, brackets or minus, % sign). Leave out blank or dash cells. Never calculate or round.",
      "Read the column headers carefully and count the columns, so each figure gets its own column's period.",
    ].join("\n"),
    image,
    o.model ?? misModel,
  );
  const rows: DraftRow[] = [];
  map.tables.forEach((t, ti) =>
    t.rows.forEach((r, ri) => {
      // Money scale by code (SPEC §15.17, 2026-12-02): an image has no text layer, so the row's label, else the model.
      const decided = r.unit === "money" ? decideScale({ rowTexts: [r.label], model: r.scale }) : null;
      const scale = decided ? decided.scale : r.scale;
      const spec: RowSpec = { ...r, scale, section: t.section.trim(), label: r.label.trim() };
      const values: ReadValue[] = [];
      for (const v of r.values) {
        const n = parseFigure(v.raw);
        if (n === null || !isPeriodKey(v.period) || values.some((x) => x.period === v.period)) continue;
        values.push({ period: v.period, value: toStored(n, spec), raw: v.raw });
      }
      rows.push({ ref: `T${ti}R${ri}`, entity: t.entity.trim(), section: spec.section, label: spec.label, unit: lineUnit(spec), unitLabel: spec.unit === "number" ? spec.unitLabel : null, kind: spec.kind, values, flags: [], ...(decided ? { scaleBy: decided.by } : {}) });
    }),
  );
  return rows;
}

/** An image has no text to check against: it's read twice, independently, and the readings are compared. */
async function readImage(data: Buffer, fileName: string, companyName: string, o: ReadOptions): Promise<MisReadDraft> {
  const mime = IMAGE_MIME[fileName.toLowerCase().split(".").pop() ?? ""];
  const image: ImageInput = { kind: "image", data, mime, fileName };
  const [first, second] = await Promise.all([readImageOnce(image, fileName, companyName, o), readImageOnce(image, fileName, companyName, o).catch(() => null)]);
  if (!second) {
    for (const r of first) r.flags.push("Read once only (the second reading failed): check against the image");
    return finish("image", first.map((r) => ({ ...r, flags: [...monthsVsTotals(r.kind, r.values, (n) => fmtLineValue(n, r.unit)), ...r.flags] })));
  }
  // Pair rows by section, label and how many times that pair came before.
  const keyed = (rows: DraftRow[]) => {
    const seen = new Map<string, number>();
    return rows.map((r) => {
      const k = `${lineKey(r.section)}|${lineKey(r.label)}`;
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      return { key: `${k}|${n}`, row: r };
    });
  };
  const secondKeyed = keyed(second);
  const b = new Map(secondKeyed.map((x) => [x.key, x.row]));
  const used = new Set<string>();
  const rows: DraftRow[] = keyed(first).map(({ key, row }) => {
    // Same section and label; else the same label alone (the readings may name a table differently).
    let otherKey: string | undefined = b.has(key) && !used.has(key) ? key : undefined;
    if (!otherKey) {
      const label = lineKey(row.label);
      const same = secondKeyed.filter((x) => !used.has(x.key) && lineKey(x.row.label) === label);
      if (same.length === 1) otherKey = same[0].key;
    }
    const other = otherKey ? b.get(otherKey) : undefined;
    const fmt = (n: number) => fmtLineValue(n, row.unit);
    const flags = monthsVsTotals(row.kind, row.values, fmt);
    if (!other || !otherKey) flags.push("Found in only one of two readings of the image: check against it");
    else {
      used.add(otherKey);
      const diff = readingsDiffer(row.values, other.values, fmt);
      if (diff.length) flags.push(`Two readings of the image differ (first one kept): ${diff.join("; ")}`);
      else if (other.unit !== row.unit) flags.push("Two readings of the image differ on the unit: check it");
    }
    return { ...row, flags };
  });
  for (const x of secondKeyed) {
    if (used.has(x.key)) continue;
    rows.push({ ...x.row, ref: `B${x.row.ref}`, flags: ["Found in only one of two readings of the image: check against it"] });
  }
  return finish("image", rows);
}

// ─── Old .xls ────────────────────────────────────────────────────────────────

function runCmd(cmd: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (e) => (e ? reject(e) : resolve())));
}

/** Old .xls → .xlsx via LibreOffice (in the Docker image); null when it isn't available. */
async function xlsToXlsx(data: Buffer): Promise<Buffer | null> {
  for (const soffice of [env.SOFFICE_PATH, "soffice", "libreoffice"].filter(Boolean)) {
    try {
      return await withTempDir(async (dir, write, readOut) => {
        const input = await write("mis.xls", data);
        await runCmd(soffice, ["--headless", "--norestore", "--convert-to", "xlsx", "--outdir", dir, input], 120000);
        return readOut("mis.xlsx");
      });
    } catch {
      /* try next */
    }
  }
  return null;
}

// ─── Entry ───────────────────────────────────────────────────────────────────

/** Reads a whole MIS or result file (PDF, .xlsx, .xlsm, .xls, PNG, JPG, WebP) into draft rows for review. Nothing is saved. */
export async function readMisHistory(data: Buffer, fileName: string, companyName: string, o: ReadOptions = {}): Promise<MisReadDraft> {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return readPdf(data, fileName, companyName, o);
  if (IMAGE_MIME[ext]) return readImage(data, fileName, companyName, o);
  if (ext === "xlsx" || ext === "xlsm") return readExcel(data, fileName, companyName, o);
  if (ext === "xls") {
    const x = await xlsToXlsx(data);
    if (!x) throw new AiError("failed", "This old .xls file can't be read here. Save it as .xlsx and upload again.");
    return readExcel(x, fileName, companyName, o);
  }
  throw new AiError("failed", "Read figures works on PDF, Excel and image (PNG, JPG) files.");
}
