import "server-only";
import { prepareDeck, isDeckFile } from "@/lib/ai/deck";
import { saveSummaryVersion } from "@/lib/ai/jobs";
import { loadModel } from "@/lib/ai/model";
import { systemPrompt } from "@/lib/ai/prompt";
import { responseJsonSchema, summarySchema } from "@/lib/ai/schema";
import { finishSummary, tidySummary, withModelSource } from "@/lib/ai/summarise";
import { db } from "@/lib/db";
import { beingWritten, SUMMARY_WAIT_LABELS, summaryWait } from "@/lib/domain/summaryWait";
import { storage } from "@/lib/storage";
import { hasTextLayer, tableSource, unverifiedAcross } from "@/lib/summary/verify";
import { UserError } from "./action";

// A deck summary written by Claude through the connector (SPEC §9.8): the same rules, the same figure checks and the
// same versions as the automatic one, with no AI call from the dashboard. Never logs the deck, the model or the summary.

/** The company's newest deck a summary can be written from. */
const newestDeck = <F extends { originalName: string; uploadedAt: Date }>(files: readonly F[]): F | null =>
  [...files].filter((f) => isDeckFile(f.originalName)).sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())[0] ?? null;

export interface WaitingSummary {
  companyId: string;
  deck: { id: string; name: string; uploadedOn: string };
  /** The Excel model the Financials table is taken from, when the company has one */
  hasModel: boolean;
  why: string;
  error: string | null;
}

/** Of these companies, the ones whose newest deck has no summary or whose last summary failed. */
export async function waitingForSummary(companyIds: readonly string[], now = new Date()): Promise<WaitingSummary[]> {
  if (!companyIds.length) return [];
  const where = { companyId: { in: [...companyIds] } };
  const [files, summaries, jobs] = await Promise.all([
    db.file.findMany({ where: { ...where, kind: { in: ["DECK", "MODEL"] } }, select: { id: true, companyId: true, kind: true, originalName: true, uploadedAt: true } }),
    db.$queryRaw<{ companyId: string; sourceFileId: string | null; edited: boolean; editedAt: Date | null; createdAt: Date; byHand: boolean }[]>`
      SELECT "companyId", "sourceFileId", edited, "editedAt", "createdAt", (json IS NULL) AS "byHand" FROM "Summary" WHERE "companyId" = ANY(${[...companyIds]})`,
    db.summaryJob.findMany({ where, orderBy: { createdAt: "desc" }, distinct: ["companyId"], select: { companyId: true, status: true, createdAt: true, heartbeatAt: true, error: true } }),
  ]);
  return companyIds.flatMap((companyId) => {
    const own = files.filter((f) => f.companyId === companyId);
    const deck = newestDeck(own.filter((f) => f.kind === "DECK"));
    const wait = summaryWait({ deck, summaries: summaries.filter((s) => s.companyId === companyId), job: jobs.find((j) => j.companyId === companyId) ?? null }, now);
    if (!deck || !wait) return [];
    return [{
      companyId,
      deck: { id: deck.id, name: deck.originalName, uploadedOn: deck.uploadedAt.toISOString().slice(0, 10) },
      hasModel: own.some((f) => f.kind === "MODEL"),
      why: SUMMARY_WAIT_LABELS[wait.why],
      error: wait.error,
    }];
  });
}

/** How a summary is written: the automatic one's own rules and format, so both read the same. */
export async function summaryRules(): Promise<{ rules: string; format: unknown }> {
  const sectors = (await db.sector.findMany({ orderBy: { sortOrder: "asc" }, select: { name: true } })).map((s) => s.name);
  return { rules: systemPrompt(sectors, true), format: responseJsonSchema(sectors) };
}

export interface LoadSummaryInput {
  companyId: string;
  /** A deck of this company; its newest when not given */
  fileId?: string;
  summary: unknown;
  /** The writer checked that the Financials table is the company's own (the automatic summary asks a second AI call) */
  ownFigures: boolean;
  /** Save although some figures were not found, listed under the table as the automatic summary lists them */
  keepUnverified: boolean;
}

export type LoadSummaryResult =
  | { ok: true; company: { id: string; name: string }; version: number; showing: boolean; changed: boolean; unverified: string[]; checked: boolean }
  | { ok: false; company: { id: string; name: string }; reasons: string[]; unverified?: string[] };

/**
 * Checks and stores one summary as a new version (SPEC §9.8). Nothing is saved when it is refused. A version a person
 * edited stays the one showing (§9.5). The same summary sent twice is stored once.
 */
export async function loadSummary(input: LoadSummaryInput, actorId: string): Promise<LoadSummaryResult> {
  const company = await db.company.findUnique({ where: { id: input.companyId }, select: { id: true, name: true } });
  if (!company) throw new UserError("No company has that id.");
  const decks = (await db.file.findMany({ where: { companyId: company.id, kind: "DECK" }, select: { id: true, originalName: true, mime: true, storageKey: true, uploadedAt: true } })).filter((f) => isDeckFile(f.originalName));
  const deckFile = input.fileId ? decks.find((f) => f.id === input.fileId) : newestDeck(decks);
  if (!deckFile) throw new UserError(input.fileId ? "This company has no PDF or PowerPoint deck with that id." : "This company has no PDF or PowerPoint deck. A summary is always of a deck.");

  const p = summarySchema.strict().safeParse(input.summary);
  if (!p.success) return { ok: false, company, reasons: p.error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "summary"}: ${i.message}`) };
  let parsed = tidySummary(p.data);
  if (!parsed.business?.some((b) => b?.trim())) return { ok: false, company, reasons: ["business: at least one sentence is needed."] };
  if (parsed.sector && !(await db.sector.findFirst({ where: { name: parsed.sector }, select: { id: true } }))) {
    return { ok: false, company, reasons: ["sector: not in the dashboard's list. Use one exactly as the rules list it, or null."] };
  }

  const deck = await prepareDeck(await storage().read(deckFile.storageKey), deckFile.originalName, deckFile.mime);
  const model = await loadModel(company.id);
  const found = unverifiedAcross(parsed, deck.text, model?.text ?? null);
  const unverified = found ?? [];
  if (unverified.length && !input.keepUnverified) {
    return {
      ok: false,
      company,
      reasons: ["Some figures are not in the text of the deck or the model, or not on a page with their year. Correct them. If you read one off a picture and it is right, send again with keepUnverified: true; it is then listed under the table to check."],
      unverified,
    };
  }
  const source = tableSource(parsed, deck.text, model?.text ?? null);
  // A table found in the company's own model needs no ownership check, as for the automatic summary.
  if (parsed.financials && !source && !input.ownFigures) {
    return { ok: false, company, reasons: ["financials: check that every figure is the company's own (not a peer, market size, order value or funding), then send again with ownFigures: true, or set financials to null."] };
  }
  parsed = withModelSource(parsed, source, model);
  const done = finishSummary(parsed, unverified, deck.text);

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"summary:" + company.id}))`;
    const job = await tx.summaryJob.findFirst({ where: { companyId: company.id }, orderBy: { createdAt: "desc" }, select: { status: true, createdAt: true, heartbeatAt: true, error: true } });
    if (beingWritten(job, new Date())) throw new UserError("The dashboard is writing a summary for this company now. Try again in two minutes.");
    const checked = found !== null && (hasTextLayer(deck.text) || !!model);
    const last = await tx.summary.findFirst({ where: { companyId: company.id }, orderBy: { version: "desc" }, select: { id: true, version: true, markdown: true, sourceFileId: true, company: { select: { activeSummaryId: true } } } });
    if (last && last.sourceFileId === deckFile.id && last.markdown === done.markdown) {
      return { ok: true, company, version: last.version, showing: last.company.activeSummaryId === last.id, changed: false, unverified, checked };
    }
    // This deck's own queued job would only write it again.
    await tx.summaryJob.updateMany({ where: { companyId: company.id, sourceFileId: deckFile.id, status: "QUEUED" }, data: { status: "CANCELLED", finishedAt: new Date() } });
    const saved = await saveSummaryVersion(tx, {
      companyId: company.id,
      fileId: deckFile.id,
      json: done.parsed,
      markdown: done.markdown,
      createdById: actorId,
      actorId,
      modelName: source ? (model?.fileName ?? null) : null,
      note: "Wrote summary with Claude, version",
    });
    return { ok: true, company, version: saved.version, showing: saved.showing, changed: true, unverified, checked };
  });
}
