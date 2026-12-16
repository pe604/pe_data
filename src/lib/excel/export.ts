import "server-only";
import ExcelJS from "exceljs";
import { STAGE_LABELS } from "@/lib/domain/constants";
import { daysFor, fmtTime, todayISO } from "@/lib/domain/dates";
import { ROUND_TYPE_LABEL } from "@/lib/domain/portfolio";
import type { CompanyRow, RoundItem } from "@/lib/domain/types";
import { tabOf, type Tab } from "@/lib/domain/view";

// Export to Excel (SPEC §12). Always everything, ignoring filters.

type Col<T = CompanyRow> = {
  h: string;
  w: number;
  t?: "num" | "date" | "c";
  bold?: boolean;
  wrap?: boolean;
  link?: boolean;
  v: (c: T, i: number) => string | number | Date | null;
};

/** One round on the Rounds sheet (SPEC §15.1): the round with its company's name. */
export type ExportRound = RoundItem & { company: string };

const FONT = "Times New Roman";
const DARK_GREEN = "FF004800";
const BLUE = "FF1F4E79";
const GRID = "FFD6DCE4";
const ZEBRA = "FFF4F7F1";

const xDate = (iso: string | null) => (iso ? new Date(iso + "T00:00:00Z") : null);
const list = (a: string[]) => a.join(", ");
const stageAtExit = (c: CompanyRow) =>
  c.directInvested ? "Added directly" : STAGE_LABELS[c.exitStage ?? c.stage];

function columns(tab: Tab, today: string): Col[] {
  const days = (c: CompanyRow) => daysFor(c, today);
  const base: Col[] = [
    { h: "Sr. No.", w: 7, t: "num", v: (_c, i) => i + 1 },
    { h: "Company", w: 30, bold: true, v: (c) => c.name },
    { h: "Sector", w: 24, v: (c) => c.sector ?? "" },
    { h: "Sub-sector", w: 26, v: (c) => c.subSector ?? "" },
  ];
  const people: Col[] = [
    { h: "Priority", w: 9, t: "c", v: (c) => (c.priority ? "P" + c.priority : "") },
    { h: "Assigned PE", w: 22, wrap: true, v: (c) => list(c.pe) },
    { h: "Assigned Research", w: 22, wrap: true, v: (c) => list(c.research) },
  ];
  const od: Col = { h: "OneDrive", w: 14, link: true, v: (c) => (c.oneDriveUrl ? "Open folder" : "") };
  const latest: Col = { h: "Latest comment", w: 48, wrap: true, v: (c) => c.latestComment?.text ?? "" };
  const via: Col = { h: "Via", w: 18, wrap: true, v: (c) => list(c.via) };
  const received: Col = { h: "Date received", w: 15, t: "date", v: (c) => xDate(c.dateReceived) };

  if (tab === "pipeline")
    return [
      ...base,
      { h: "Stage", w: 20, v: (c) => STAGE_LABELS[c.stage] },
      ...people,
      latest,
      { h: "Comments", w: 11, t: "num", v: (c) => c.commentCount },
      via,
      received,
      { h: "Days", w: 8, t: "num", v: (c) => days(c) ?? "" },
      od,
      { h: "Files", w: 8, t: "num", v: (c) => c.fileCount },
    ];
  if (tab === "rejected")
    return [
      ...base,
      { h: "Stage at exit", w: 20, v: stageAtExit },
      ...people,
      { h: "Rejection reason", w: 52, wrap: true, v: (c) => c.rejectReason ?? "" },
      { h: "Rejected on", w: 15, t: "date", v: (c) => xDate(c.exitAt) },
      { h: "Rejected by", w: 20, v: (c) => c.rejectedBy ?? "" },
      via,
      received,
      { h: "Days in pipeline", w: 11, t: "num", v: (c) => days(c) ?? "" },
      od,
    ];
  // Invested: no Priority, Stage at exit or Via (as on the dashboard); Amount invested instead.
  const ipo: Col[] = [
    { h: "Listed on", w: 15, t: "date", v: (c) => xDate(c.listedAt) },
    { h: "Held", w: 8, t: "c", v: (c) => (c.status === "INVESTED" ? "Yes" : "No") },
  ];
  return [
    ...base,
    ...(tab === "ipo" ? ipo : []),
    { h: "Invested (₹ Cr)", w: 14, t: "num", v: (c) => c.holding?.invested ?? "" },
    { h: "Hedgehogs (₹ Cr)", w: 14, t: "num", v: (c) => c.holding?.byFund.Hedgehogs || "" },
    { h: "Sambhav (₹ Cr)", w: 14, t: "num", v: (c) => c.holding?.byFund.Sambhav || "" },
    { h: "Other (₹ Cr)", w: 12, t: "num", v: (c) => c.holding?.byFund.Other || "" },
    { h: "Rounds", w: 8, t: "num", v: (c) => c.holding?.rounds || "" },
    ...people.filter((p) => p.h !== "Priority"),
    { h: "Latest update", w: 48, wrap: true, v: (c) => c.latestUpdate?.text ?? (c.status === "LISTED" ? (c.latestComment?.text ?? "") : "") },
    { h: "Update date", w: 15, t: "date", v: (c) => xDate(c.latestUpdate?.date ?? null) },
    received,
    { h: "Invested on", w: 15, t: "date", v: (c) => xDate(c.status === "INVESTED" ? c.exitAt : null) },
    { h: "Days in pipeline", w: 11, t: "num", v: (c) => days(c) ?? "" },
    od,
  ];
}

function addSheet(wb: ExcelJS.Workbook, all: CompanyRow[], tab: Tab, title: string, today: string) {
  const pr = (c: CompanyRow) => c.priority ?? 9;
  const rows = all
    .filter((c) => tabOf(c) === tab)
    .sort((a, b) => pr(a) - pr(b) || (b.dateReceived ?? "").localeCompare(a.dateReceived ?? ""));
  writeSheet(wb, title, rows, columns(tab, today), ["company", "companies"], "No companies in this list.", (c) => c.oneDriveUrl);
}

/** Rounds sheet (SPEC §15.1): one row per round, the drawer's columns in field order, plus "Type confirmed". */
function roundColumns(): Col<ExportRound>[] {
  const cr = (n: number | null) => n ?? "";
  return [
    { h: "Sr. No.", w: 7, t: "c", v: (_, i) => i + 1 },
    { h: "Company", w: 28, bold: true, v: (r) => r.company },
    { h: "Date", w: 14, t: "date", v: (r) => xDate(r.date) },
    { h: "Fund", w: 12, v: (r) => r.fund ?? "" },
    { h: "Round", w: 14, v: (r) => r.round ?? "" },
    { h: "Type", w: 11, v: (r) => ROUND_TYPE_LABEL[r.type] },
    { h: "Instrument", w: 14, v: (r) => r.instrument ?? "" },
    { h: "Amount (₹ Cr)", w: 12, t: "num", v: (r) => r.amount },
    { h: "Pre-money (₹ Cr)", w: 13, t: "num", v: (r) => cr(r.preMoney) },
    { h: "Post-money (₹ Cr)", w: 13, t: "num", v: (r) => cr(r.postMoney) },
    { h: "Round size (₹ Cr)", w: 13, t: "num", v: (r) => cr(r.roundSize) },
    { h: "Valuation (₹ Cr)", w: 13, t: "num", v: (r) => cr(r.valuation) },
    { h: "Stake (%)", w: 10, t: "num", v: (r) => cr(r.stakePct) },
    { h: "Type confirmed", w: 11, t: "c", v: (r) => (r.typeChecked ? "Yes" : "No") },
  ];
}

function writeSheet<T>(
  wb: ExcelJS.Workbook,
  title: string,
  rows: T[],
  cols: Col<T>[],
  noun: [string, string],
  empty: string,
  href: (c: T) => string | null,
) {
  const ws = wb.addWorksheet(title, { views: [{ state: "frozen", xSplit: 2, ySplit: 3, showGridLines: false }] });
  ws.columns = cols.map((c) => ({ width: c.w }));
  ws.mergeCells(1, 1, 1, cols.length);
  ws.mergeCells(2, 1, 2, cols.length);

  const t = ws.getCell(1, 1);
  t.value = "Niveshaay PE Desk: " + title;
  t.font = { name: FONT, size: 14, bold: true, color: { argb: DARK_GREEN } };
  t.alignment = { vertical: "middle" };
  ws.getRow(1).height = 26;

  const sub = ws.getCell(2, 1);
  sub.value = `${rows.length} ${rows.length === 1 ? noun[0] : noun[1]}. Exported on ${fmtTime(new Date())}.`;
  sub.font = { name: FONT, size: 10, italic: true, color: { argb: "FF595959" } };
  ws.getRow(2).height = 18;

  const border: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: GRID } },
    left: { style: "thin", color: { argb: GRID } },
    bottom: { style: "thin", color: { argb: GRID } },
    right: { style: "thin", color: { argb: GRID } },
  };

  const hr = ws.getRow(3);
  hr.values = cols.map((c) => c.h);
  hr.height = 24;
  cols.forEach((d, ci) => {
    const cell = hr.getCell(ci + 1);
    cell.font = { name: FONT, size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
    cell.alignment = { vertical: "middle", horizontal: d.t === "num" || d.t === "date" ? "center" : "left", wrapText: true };
    cell.border = border;
  });

  rows.forEach((c, i) => {
    const r = ws.addRow(cols.map((d) => d.v(c, i)));
    cols.forEach((d, ci) => {
      const cell = r.getCell(ci + 1);
      cell.font = { name: FONT, size: 11, bold: !!d.bold, color: { argb: "FF000000" } };
      cell.alignment = {
        vertical: "top",
        wrapText: !!d.wrap,
        horizontal: d.t === "num" ? "right" : d.t === "date" || d.t === "c" ? "center" : "left",
      };
      cell.border = border;
      if (i % 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ZEBRA } };
      if (d.t === "date" && cell.value) cell.numFmt = "dd-mmm-yyyy";
      const url = d.link ? href(c) : null;
      if (url) {
        cell.value = { text: "Open folder", hyperlink: url };
        cell.font = { name: FONT, size: 11, color: { argb: "FF0563C1" }, underline: true };
      }
    });
  });

  if (!rows.length) {
    const r = ws.addRow([empty]);
    r.getCell(1).font = { name: FONT, size: 11, italic: true, color: { argb: "FF595959" } };
    ws.mergeCells(4, 1, 4, cols.length);
  } else {
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + rows.length, column: cols.length } };
  }
}

export async function buildWorkbook(all: CompanyRow[], rounds: ExportRound[] = []): Promise<Buffer> {
  const today = todayISO();
  const wb = new ExcelJS.Workbook();
  wb.creator = "Niveshaay PE Desk";
  wb.created = new Date();
  addSheet(wb, all, "pipeline", "Pipeline", today);
  addSheet(wb, all, "rejected", "Rejected", today);
  addSheet(wb, all, "invested", "Invested", today);
  addSheet(wb, all, "ipo", "IPO", today);
  const sorted = [...rounds].sort((a, b) => a.company.localeCompare(b.company) || a.date.localeCompare(b.date));
  writeSheet(wb, "Rounds", sorted, roundColumns(), ["round", "rounds"], "No rounds yet.", () => null);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
