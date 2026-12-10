// Fill of past rounds (SPEC §15.1, Part B): a sheet to type each round's primary/secondary type, post-money, round
// size and valuation from the documents, then a checked import.
//
//   npx tsx --conditions=react-server scripts/rounds-sheet.mts export [thesis/rounds-fill.xlsx]
//   npx tsx --conditions=react-server scripts/rounds-sheet.mts import [thesis/rounds-fill.xlsx]           (dry run)
//   npx tsx --conditions=react-server scripts/rounds-sheet.mts import [thesis/rounds-fill.xlsx] --write   (writes)
//
// The sheet holds real figures: keep it in thesis/ (git-ignored), never commit it. Import matches by roundId only,
// runs the round form's checks on each row and prints ok, warning or refused per row and the counts, never the Note.
// --write writes nothing if any row is refused; otherwise one transaction, as the shared Team user, one AuditLog row
// per round ("Round filled from <Source>"). It never changes date, fund, amount, pre-money or stake.
import "dotenv/config";
import { existsSync } from "node:fs";
import ExcelJS from "exceljs";
import { systemUser } from "../src/lib/auth/session";
import { db } from "../src/lib/db";
import { dateToISO } from "../src/lib/domain/dates";
import { ROUND_TYPE_LABEL } from "../src/lib/domain/portfolio";
import { checkFillRow, FILL_SOURCES, type FillResult, type FillRow, type StoredRound } from "../src/lib/domain/roundsFill";
import { asRoundType, audit } from "../src/lib/server/company";

const [cmd, ...rest] = process.argv.slice(2);
const write = rest.includes("--write");
const file = rest.find((a) => !a.startsWith("--")) ?? "thesis/rounds-fill.xlsx";

const SHEET = "Rounds";
const GREY = "FFE7E6E6";
const HEAD = "FF1F4E79";
const READ_ONLY = ["roundId", "Company", "Date", "Fund", "Round", "Instrument", "Amount (₹ Cr)", "Pre-money (₹ Cr)", "Stake (%)"] as const;
const TO_FILL = ["Type", "Post-money (₹ Cr)", "Round size (₹ Cr)", "Valuation (₹ Cr)", "Source", "Note"] as const;
const HEADERS = [...READ_ONLY, ...TO_FILL];
const HOW_TO = [
  "Fill the white columns only; the grey ones are the round as stored and the import never changes them.",
  "Type: Primary (new shares from the company) or Secondary (existing shares from a shareholder).",
  "Primary: round size and post-money (leave post-money blank to use pre-money + round size). Secondary: valuation only.",
  "Source is required on every row you fill: SHA, SSA, SPA, term sheet, cap table, PE workbook or other.",
  "Leave a row blank to skip it. Note is for you: the import never reads it out.",
];

/** A cell's plain value: formulas give their result, rich text its text. */
function cellValue(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v) return v.result ?? null;
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return v.text;
    return null;
  }
  return v;
}

async function exportSheet() {
  if (existsSync(file)) throw new Error(`${file} already exists: move it away first, so a filled sheet is never overwritten.`);
  const rounds = await db.investmentRound.findMany({
    include: { company: { select: { name: true } } },
    orderBy: [{ company: { name: "asc" } }, { date: "asc" }, { createdAt: "asc" }],
  });
  const wb = new ExcelJS.Workbook();
  wb.creator = "Niveshaay PE Desk";
  const ws = wb.addWorksheet(SHEET, { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  ws.columns = HEADERS.map((h) => ({ header: h, width: h === "roundId" ? 28 : h === "Company" ? 26 : h === "Note" ? 40 : 14 }));
  const hr = ws.getRow(1);
  hr.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  hr.height = 30;
  const n = (d: unknown) => (d === null || d === undefined ? null : Number(d));
  for (const r of rounds) {
    const row = ws.addRow([
      r.id,
      r.company.name,
      r.date ? new Date((dateToISO(r.date) ?? "") + "T00:00:00Z") : null,
      r.fund ?? "",
      r.round ?? "",
      r.instrument ?? "",
      n(r.amount),
      n(r.preMoney),
      n(r.stakePct),
    ]);
    for (let i = 1; i <= HEADERS.length; i++) {
      const c = row.getCell(i);
      if (i <= READ_ONLY.length) {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREY } };
        c.protection = { locked: true };
      } else c.protection = { locked: false };
    }
    row.getCell(3).numFmt = "dd-mmm-yyyy";
    const at = (h: (typeof TO_FILL)[number]) => row.getCell(HEADERS.indexOf(h) + 1);
    at("Type").dataValidation = { type: "list", allowBlank: true, formulae: [`"${Object.values(ROUND_TYPE_LABEL).join(",")}"`] };
    at("Source").dataValidation = { type: "list", allowBlank: true, formulae: [`"${FILL_SOURCES.join(",")}"`] };
    for (const h of ["Post-money (₹ Cr)", "Round size (₹ Cr)", "Valuation (₹ Cr)"] as const)
      at(h).dataValidation = { type: "decimal", operator: "greaterThanOrEqual", allowBlank: true, formulae: [0], showErrorMessage: true, error: "Enter ₹ Cr as a number of 0 or more." };
  }
  // Grey columns read-only in Excel too (no password: it guards against slips, not people).
  await ws.protect("", { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, autoFilter: true, sort: true });
  const how = wb.addWorksheet("How to fill");
  how.getColumn(1).width = 110;
  HOW_TO.forEach((l, i) => (how.getCell(i + 1, 1).value = `${i + 1}. ${l}`));
  await wb.xlsx.writeFile(file);
  const unchecked = rounds.filter((r) => !r.typeChecked).length;
  console.log(`Wrote ${file}: ${rounds.length} round${rounds.length === 1 ? "" : "s"} (${unchecked} with type not confirmed).`);
}

async function importSheet() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet(SHEET);
  if (!ws) throw new Error(`No "${SHEET}" sheet in ${file}.`);
  const col = new Map<string, number>();
  ws.getRow(1).eachCell((c, i) => col.set(String(cellValue(c.value) ?? "").trim(), i));
  const missing = HEADERS.filter((h) => h !== "Note" && !col.has(h));
  if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}.`);
  const get = (row: ExcelJS.Row, h: string) => cellValue(row.getCell(col.get(h) ?? 0).value);

  const all = await db.investmentRound.findMany({ select: { id: true, amount: true, preMoney: true, stakePct: true, type: true, companyId: true } });
  const orNull = (d: unknown) => (d === null ? null : Number(d));
  const stored = new Map<string, StoredRound>(
    all.map((r) => [r.id, { id: r.id, amount: Number(r.amount), preMoney: orNull(r.preMoney), stakePct: orNull(r.stakePct), type: asRoundType(r.type) }]),
  );
  const companyOf = new Map(all.map((r) => [r.id, r.companyId]));

  const seen = new Set<string>();
  const results: { line: number; r: FillResult }[] = [];
  for (let i = 2; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const fill: FillRow = {
      roundId: get(row, "roundId"),
      type: get(row, "Type"),
      postMoney: get(row, "Post-money (₹ Cr)"),
      roundSize: get(row, "Round size (₹ Cr)"),
      valuation: get(row, "Valuation (₹ Cr)"),
      source: get(row, "Source"),
    };
    // A wholly blank line (no id, nothing filled) is not a row.
    if (Object.values(fill).every((v) => v === null || v === "")) continue;
    results.push({ line: i, r: checkFillRow(fill, stored, seen) });
  }

  const count = { ok: 0, warning: 0, refused: 0, empty: 0 };
  for (const { line, r } of results) {
    count[r.status]++;
    if (r.status === "empty") continue;
    const detail = r.status === "refused" ? r.reasons.join(" ") : r.warnings.join(" ");
    console.log(`row ${line}\t${r.roundId ?? "-"}\t${r.status}${detail ? "\t" + detail : ""}`);
  }
  console.log(`${count.ok} ok, ${count.warning} warning, ${count.refused} refused, ${count.empty} left blank (of ${results.length} row${results.length === 1 ? "" : "s"}).`);

  if (!write) {
    console.log("Dry run: nothing written. Add --write to save the ok and warning rows.");
    return;
  }
  if (count.refused) {
    console.log("Not written: fix the refused rows first (--write saves all rows or none).");
    process.exitCode = 1;
    return;
  }
  const me = await systemUser();
  if (!me) throw new Error("No Team user");
  const toWrite = results.flatMap(({ r }) => (r.status === "ok" || r.status === "warning" ? [r] : []));
  await db.$transaction(async (tx) => {
    for (const r of toWrite) {
      await tx.investmentRound.update({ where: { id: r.roundId }, data: r.update });
      await audit(tx, companyOf.get(r.roundId) ?? null, me.id, [{ note: `Round filled from ${r.source}` }]);
    }
  });
  console.log(`Written: ${toWrite.length} round${toWrite.length === 1 ? "" : "s"}, ${toWrite.filter((r) => r.update.typeChecked).length} now with type confirmed.`);
}

try {
  if (cmd === "export") await exportSheet();
  else if (cmd === "import") await importSheet();
  else {
    console.error("Usage: scripts/rounds-sheet.mts export|import [file.xlsx] [--write]");
    process.exitCode = 1;
  }
} catch (e) {
  // Messages only: no stack, no figures.
  console.error((e as Error)?.message ?? "Failed");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
