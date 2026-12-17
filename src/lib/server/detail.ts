import "server-only";
import { db } from "@/lib/db";
import { dateToISO } from "@/lib/domain/dates";
import { failedSince } from "@/lib/domain/summaryWait";
import type { CompanyDetail, FileItem, HistoryItem, RoundItem } from "@/lib/domain/types";
import type { ExportRound } from "@/lib/excel/export";
import type { InvestmentRound } from "@/generated/prisma/client";
import { asFund, asRoundType, fileItemSelect, getRow, num, toFileItem } from "@/lib/server/company";

// The company file's loaders (the actions in src/actions check the role and the input, then call these).

/**
 * The company file. Each part is its own query, side by side: one round trip or two in all, rather than one per
 * relation in turn. Only the summary shown carries its text; history loads in the History section (loadHistory).
 */
export async function loadCompanyDetail(cid: string): Promise<CompanyDetail> {
  const where = { companyId: cid };
  const [row, co, files, summaries, activeText, latestText, comments, job, lastJob, rounds, contacts] = await Promise.all([
    getRow(cid),
    db.company.findUniqueOrThrow({ where: { id: cid }, select: { activeSummaryId: true } }),
    loadCompanyFiles(cid),
    db.summary.findMany({
      where,
      select: { id: true, version: true, sourceFileName: true, edited: true, editedAt: true, createdAt: true, editedBy: { select: { name: true } } },
      orderBy: { version: "asc" },
    }),
    db.summary.findFirst({ where: { ...where, activeFor: { isNot: null } }, select: { id: true, markdown: true } }),
    db.summary.findFirst({ where, select: { id: true, markdown: true }, orderBy: { version: "desc" } }),
    db.comment.findMany({ where, include: { author: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    db.summaryJob.findFirst({
      where: { companyId: cid, status: { in: ["QUEUED", "RUNNING"] } },
      include: { sourceFile: { select: { originalName: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.summaryJob.findFirst({ where, orderBy: { createdAt: "desc" }, select: { status: true, createdAt: true, heartbeatAt: true, error: true } }),
    db.investmentRound.findMany({ where, orderBy: [{ date: "asc" }, { createdAt: "asc" }] }),
    db.companyContact.findMany({ where, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] }),
  ]);
  const shown = activeText ?? latestText;
  return {
    row,
    files,
    summaries: summaries.map((s) => ({
      id: s.id,
      version: s.version,
      sourceFileName: s.sourceFileName,
      markdown: s.id === shown?.id ? shown.markdown : "",
      edited: s.edited,
      editedBy: s.editedBy?.name ?? null,
      editedAt: s.editedAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
    activeSummaryId: co.activeSummaryId,
    comments: comments.map((x) => ({
      id: x.id,
      text: x.text,
      author: x.author.name,
      authorId: x.authorId,
      createdAt: x.createdAt.toISOString(),
      editedAt: x.editedAt?.toISOString() ?? null,
    })),
    activeJob: job
      ? {
          id: job.id,
          status: job.status,
          step: job.step,
          error: job.error,
          sourceFileName: job.sourceFile?.originalName ?? null,
        }
      : null,
    summaryError: failedSince(lastJob, summaries) ? (lastJob?.error ?? "The last summary could not be written.") : null,
    rounds: rounds.map(toRoundItem),
    contacts: contacts.map((x) => ({
      id: x.id,
      name: x.name,
      designation: x.designation,
      email: x.email,
      phone: x.phone,
      isPrimary: x.isPrimary,
    })),
  };
}

export function toRoundItem(r: InvestmentRound): RoundItem {
  return {
    id: r.id,
    date: dateToISO(r.date) ?? "",
    round: r.round,
    instrument: r.instrument as RoundItem["instrument"],
    amount: Number(r.amount),
    preMoney: num(r.preMoney),
    stakePct: num(r.stakePct),
    fund: asFund(r.fund),
    type: asRoundType(r.type),
    typeChecked: r.typeChecked,
    postMoney: num(r.postMoney),
    roundSize: num(r.roundSize),
    valuation: num(r.valuation),
  };
}

/** Every round of an Invested company, for the Excel Rounds sheet (SPEC §15.1). */
export async function loadExportRounds(): Promise<ExportRound[]> {
  const rows = await db.investmentRound.findMany({
    where: { company: { status: "INVESTED" } },
    include: { company: { select: { name: true } } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({ ...toRoundItem(r), company: r.company.name }));
}

/** A company's files only, newest first. */
export async function loadCompanyFiles(cid: string): Promise<FileItem[]> {
  const files = await db.file.findMany({ where: { companyId: cid }, select: fileItemSelect, orderBy: { uploadedAt: "desc" } });
  return files.map(toFileItem);
}

export const HISTORY_PAGE = 50;

/** A company's change history, newest first, 50 at a time: `after` is the last id already shown. */
export async function loadHistory(cid: string, after: string | null): Promise<{ items: HistoryItem[]; more: boolean }> {
  const rows = await db.auditLog.findMany({
    where: { companyId: cid },
    include: { actor: { select: { name: true } } },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: HISTORY_PAGE + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  });
  return {
    items: rows.slice(0, HISTORY_PAGE).map((a) => ({
      id: a.id,
      actor: a.actor.name,
      field: a.field,
      fromValue: a.fromValue,
      toValue: a.toValue,
      note: a.note,
      at: a.at.toISOString(),
    })),
    more: rows.length > HISTORY_PAGE,
  };
}
