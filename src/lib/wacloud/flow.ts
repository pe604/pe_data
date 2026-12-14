import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { carryForward } from "@/lib/domain/resultDefaults";
import { parseFormat, type ResultFormatV2 } from "@/lib/domain/resultFormat";
import { buildSheet, imageNames, type Sheet } from "@/lib/domain/resultSheet";
import { sheetToBuilt } from "@/lib/domain/resultSheetExcel";
import { isReadableFigures } from "@/lib/domain/misHistory";
import { quarterLabel } from "@/lib/domain/quarters";
import { quarterOfMonth } from "@/lib/domain/statements";
import { buttonOf, closesPeriod, commandOf, companyFrom, isMisFileName, monthFrom, say, type CompanyName, type Inbound } from "@/lib/domain/waCloud";
import { aiConfigured, appUrl, maxUploadBytes, runsWaCloud, waCloudConfigured } from "@/lib/env";
import { queueRead, type SavedRead } from "@/lib/mis/readJobs";
import { buildResultWorkbook } from "@/lib/results/excel";
import { audit } from "@/lib/server/company";
import { defaultVersions, isLocked, makerData } from "@/lib/server/resultDefaults";
import { sniff } from "@/lib/server/upload";
import { storage } from "@/lib/storage";
import { downloadMedia, sendButtons, sendImage, sendList, sendText, WaError, type To } from "./client";
import { renderSheet } from "./images";

// WhatsApp Cloud API: MIS in, result out (SPEC §15.25). Inbound messages are stored once (by WhatsApp message id) and
// handled here, in the background worker. Logs: ids, steps and statuses only (WaLog and console), never figures,
// captions, message text or file contents.

const UNDO_MS = 10 * 60_000;
const ASK_MS = 24 * 60 * 60_000;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const dayWords = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

export async function waLog(step: string, status: string, companyId: string | null = null) {
  await db.waLog.create({ data: { step: step.slice(0, 60), status: status.slice(0, 60), companyId } }).catch(() => undefined);
}

/** Stores the webhook's messages, once each (Meta retries are safe). Returns how many were new. */
export async function storeInbound(msgs: readonly Inbound[]): Promise<number> {
  if (!msgs.length) return 0;
  const r = await db.waMessage.createMany({
    data: msgs.map((m) => ({ waId: m.waId, fromNumber: m.from, kind: m.kind, mediaId: m.mediaId, fileName: m.fileName?.slice(0, 200) ?? null, caption: m.caption?.slice(0, 1000) ?? null, text: m.text?.slice(0, 500) ?? null })),
    skipDuplicates: true,
  });
  return r.count;
}

/** A verified team number with a desk login, else null. */
async function senderOf(number: string) {
  const m = await db.teamMember.findFirst({ where: { whatsappNumber: number, whatsappVerifiedAt: { not: null } }, select: { name: true, login: { select: { id: true, name: true } } } });
  return m?.login ?? null;
}

async function investedNames(): Promise<CompanyName[]> {
  const cs = await db.company.findMany({ where: { status: "INVESTED" }, select: { id: true, name: true } });
  // Companies have no stored aliases: names are matched normalised (domain/waCloud companyFrom).
  return cs.map((c) => ({ id: c.id, name: c.name, aliases: [] }));
}

const done = (id: string, status: string, extra: Record<string, unknown> = {}) =>
  db.waMessage.update({ where: { id }, data: { status, handledAt: new Date(), caption: null, text: null, ...extra } });

/** Handles one stored message. Never throws: a failure is logged and the message marked FAILED. */
export async function handleMessage(id: string): Promise<void> {
  const m = await db.waMessage.findUnique({ where: { id } });
  if (!m || m.status !== "QUEUED") return;
  const to: To = { phone: m.fromNumber };
  try {
    const user = await senderOf(m.fromNumber);
    if (!user) {
      // Not a team member: not downloaded, not read, not answered (listed for admins for 7 days).
      if (m.kind === "document") await db.waUnknown.create({ data: { fromNumber: m.fromNumber, fileName: m.fileName } });
      await done(m.id, "IGNORED", { mediaId: null });
      await waLog("inbound", "unknown number");
      return;
    }
    await db.waMessage.update({ where: { id: m.id }, data: { userId: user.id } });
    if (m.kind === "image" || m.kind === "audio") {
      await sendText(to, say.notAFile);
      return void (await done(m.id, "DONE"));
    }
    if (m.kind === "button") return void (await onButton(m.id, m.text ?? "", user, to));
    if (m.kind === "text" || m.kind === "other") return void (await onText(m.id, m.text ?? "", user, to));
    if (m.kind === "document") return void (await onDocument(m.id, user, to));
    await done(m.id, "DONE");
  } catch (e) {
    console.error("[wa-cloud] message failed", m.id, e instanceof WaError ? e.code : (e as { code?: string })?.code ?? (e as Error)?.name);
    await done(m.id, "FAILED", { error: e instanceof WaError ? `api ${e.status}` : "failed", mediaId: null }).catch(() => undefined);
    await waLog("inbound", "failed");
  }
}

async function onDocument(id: string, user: { id: string; name: string }, to: To) {
  const m = await db.waMessage.findUniqueOrThrow({ where: { id } });
  const name = (m.fileName ?? "MIS").replace(/[\\/]/g, "_").slice(0, 200);
  if (!isMisFileName(name) || !m.mediaId) {
    await sendText(to, say.wrongType);
    return void (await done(id, "DONE", { mediaId: null }));
  }
  // Downloaded at once (the media URL expires); the media id is dropped from our records after.
  const { bytes } = await downloadMedia(m.mediaId, maxUploadBytes);
  const mime = await sniff(name, bytes);
  if (!mime) {
    await sendText(to, say.wrongType);
    return void (await done(id, "DONE", { mediaId: null }));
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const key = await storage().put(bytes);
  // Staged (no company) until the company is known: nothing is filed before that.
  const file = await db.file.create({ data: { companyId: null, originalName: name, kind: "MIS", mime, sizeBytes: bytes.length, storageKey: key, uploadedById: user.id, via: "WHATSAPP", sha256 } });
  const month = monthFrom(m.caption, today()) ?? monthFrom(name, today());
  const names = await investedNames();
  const byCaption = companyFrom(m.caption, names);
  const pick = byCaption.sure ? byCaption : companyFrom(name, names);
  await db.waMessage.update({ where: { id }, data: { mediaId: null, fileId: file.id, month } });
  if (pick.sure) return fileIt(id, pick.sure, to);
  const candidates = [...new Set([...byCaption.candidates, ...pick.candidates])].slice(0, 3);
  await db.waMessage.update({ where: { id }, data: { status: "ASK_COMPANY", candidates } });
  const rows = names.filter((c) => candidates.includes(c.id)).map((c) => ({ id: `co:${c.id}:${id}`, title: c.name }));
  await sendList(to, say.whichCompany, "Choose company", [...rows, { id: `co-other:${id}`, title: "Other" }]);
  await waLog("identify", "asked for company");
}

/** Files a staged WhatsApp file for a company: duplicate check, revision, tracker, the MIS read, the acknowledgement. */
async function fileIt(id: string, companyId: string, to: To) {
  const m = await db.waMessage.findUniqueOrThrow({ where: { id } });
  const file = m.fileId ? await db.file.findUnique({ where: { id: m.fileId } }) : null;
  const c = await db.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, status: true } });
  if (!file || !c || c.status !== "INVESTED" || !m.userId) {
    await done(id, "FAILED", { error: "no file or company" });
    return;
  }
  const dup = file.sha256 ? await db.file.findFirst({ where: { companyId, sha256: file.sha256, id: { not: file.id } }, select: { uploadedAt: true } }) : null;
  if (dup) {
    await db.file.delete({ where: { id: file.id } });
    await storage().delete(file.storageKey).catch(() => undefined);
    await sendText(to, say.duplicate(dayWords(dup.uploadedAt)));
    await waLog("file", "duplicate", companyId);
    return void (await done(id, "DONE", { companyId, fileId: null }));
  }
  const quarter = m.month ? quarterOfMonth(m.month) : null;
  const userId = m.userId;
  await db.$transaction(async (tx) => {
    await tx.file.update({ where: { id: file.id }, data: { companyId, quarter } });
    await audit(tx, companyId, userId, [{ note: `Uploaded ${file.originalName} (MIS${quarter ? `, ${quarterLabel(quarter)}` : ""}) via WhatsApp` }]);
  });
  let readJobId: string | null = null;
  if (aiConfigured && isReadableFigures(file.originalName)) readJobId = (await queueRead(companyId, file.id, userId))?.id ?? null;
  await db.waMessage.update({ where: { id }, data: { companyId, status: readJobId ? "READING" : "FILED", readJobId, candidates: [], handledAt: new Date(), caption: null } });
  await sendText(to, m.month ? say.ack(c.name, m.month, !!readJobId) : say.ackNoMonth(c.name, !!readJobId));
  await waLog("file", readJobId ? "filed, reading" : "filed", companyId);
}

async function onButton(id: string, buttonId: string, user: { id: string; name: string }, to: To) {
  const b = buttonOf(buttonId);
  if (b?.kind === "company") {
    const asked = await db.waMessage.findFirst({ where: { id: b.messageId, userId: user.id, status: "ASK_COMPANY" } });
    await done(id, "DONE");
    if (asked) await fileIt(asked.id, b.companyId, to);
    return;
  }
  if (b?.kind === "other") {
    await done(id, "DONE");
    await sendText(to, say.otherCompany);
    return;
  }
  if (b?.kind === "review") {
    await done(id, "DONE");
    if (b.action === "approve") await approveReview(b.reviewId, user);
    else await holdReview(b.reviewId, user);
    return;
  }
  if (buttonId === "open") {
    await done(id, "DONE");
    await sendText(to, appUrl ? `Open the result maker: ${appUrl}/?tab=invested&view=results` : "Open the result maker on the desk.");
    return;
  }
  await done(id, "DONE");
  await sendText(to, say.help);
}

async function onText(id: string, text: string, user: { id: string; name: string }, to: To) {
  const cmd = commandOf(text);
  await done(id, "DONE");
  if (cmd?.kind === "undo") return undo(user, to);
  if (cmd?.kind === "status") {
    const waiting = await db.waReview.findMany({ where: { status: { in: ["WAITING", "AUTO_PENDING"] } }, select: { period: true, company: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 20 });
    return void (await sendText(to, say.status(waiting.map((w) => `${w.company.name} ${quarterLabel(w.period)}`))));
  }
  if (cmd?.kind === "resend") {
    const pick = companyFrom(cmd.company, await investedNames());
    const cid = pick.sure ?? pick.candidates[0];
    const r = cid ? await db.waReview.findFirst({ where: { companyId: cid, status: "SENT" }, orderBy: { sentAt: "desc" }, include: { company: { select: { name: true } } } }) : null;
    if (!r) return void (await sendText(to, say.noResult(cmd.company)));
    await sendImages(to, r.imageKeys, imageNames(r.company.name, quarterLabel(r.period), r.imageKeys.length === 2 ? 2 : 1, r.revised), say.review(r.company.name, r.period, r.revised).replace(" for review.", "."));
    return;
  }
  // A company's name, answering "Which company?" (Other).
  const asked = await db.waMessage.findFirst({ where: { userId: user.id, status: "ASK_COMPANY", receivedAt: { gt: new Date(Date.now() - ASK_MS) } }, orderBy: { receivedAt: "desc" } });
  if (asked && !cmd) {
    const pick = companyFrom(text, await investedNames());
    if (pick.sure) return fileIt(asked.id, pick.sure, to);
  }
  await sendText(to, say.help);
}

async function undo(user: { id: string; name: string }, to: To) {
  const m = await db.waMessage.findFirst({
    where: { userId: user.id, status: { in: ["FILED", "READING"] }, handledAt: { gt: new Date(Date.now() - UNDO_MS) } },
    orderBy: { handledAt: "desc" },
  });
  if (!m?.fileId) return void (await sendText(to, say.undoNone));
  if (m.readJobId) {
    // Only a read that hasn't started can be stopped; a running or finished read has written figures.
    const stopped = await db.misReadJob.deleteMany({ where: { id: m.readJobId, status: "QUEUED" } });
    if (!stopped.count) return void (await sendText(to, say.undoLate));
  }
  const f = await db.file.findUnique({ where: { id: m.fileId }, select: { id: true, storageKey: true, companyId: true, originalName: true } });
  if (f) {
    await db.$transaction(async (tx) => {
      await tx.file.delete({ where: { id: f.id } });
      if (f.companyId) await audit(tx, f.companyId, user.id, [{ note: `Removed ${f.originalName} (undo on WhatsApp)` }]);
    });
    await storage().delete(f.storageKey).catch(() => undefined);
  }
  await db.waMessage.update({ where: { id: m.id }, data: { status: "UNDONE", fileId: null } });
  await sendText(to, say.undone);
  await waLog("undo", "done", m.companyId);
}

// ─── After the read (step 3) ───

/** A finished read for a WhatsApp file: a result to review when the month closes a period, else a one-line summary. */
export async function afterRead(id: string): Promise<void> {
  const m = await db.waMessage.findUnique({ where: { id } });
  if (!m || m.status !== "READING" || !m.readJobId || !m.companyId || !m.userId) return;
  const job = await db.misReadJob.findUnique({ where: { id: m.readJobId }, select: { status: true, error: true, result: true } });
  if (!job || job.status === "QUEUED" || job.status === "RUNNING") return;
  await db.waMessage.update({ where: { id }, data: { status: "DONE" } });
  const to: To = { phone: m.fromNumber };
  if (job.status !== "DONE") {
    await sendText(to, say.readFailed(job.error ?? "the file could not be read.", appUrl ?? "the desk"));
    return void (await waLog("read", "failed", m.companyId));
  }
  const c = await db.company.findUniqueOrThrow({ where: { id: m.companyId }, select: { name: true } });
  const month = m.month;
  // Half-yearly companies (grain "half" in the format in use) get a result only for Sep and Mar.
  const half = month ? (await formatFor(m.companyId, (await makerData(m.companyId, c.name, quarterOfMonth(month))).built.format, quarterOfMonth(month))).grain === "half" : false;
  const close = month ? closesPeriod(month, half) : null;
  if (!month || !close?.closes) {
    const saved = (job.result as unknown as SavedRead | null)?.saved;
    const p = month ? quarterOfMonth(month) : "";
    await sendText(to, month ? say.readSummary(month, saved?.lines ?? 0, saved?.issues ?? 0, p) : `Read: ${saved?.lines ?? 0} lines, ${saved?.issues ?? 0} data flags. No result: the month was not in the caption or file name.`);
    return void (await waLog("read", "summary sent", m.companyId));
  }
  // A revision: another file for the same company and month came in before.
  const revised = (await db.waMessage.count({ where: { companyId: m.companyId, month, id: { not: m.id }, status: { in: ["DONE", "READING", "FILED"] }, fileId: { not: null } } })) > 0;
  await makeReview(m.companyId, close.period, month, m.fileId, m.userId, revised);
}

async function formatFor(cid: string, map: ResultFormatV2, period: string): Promise<ResultFormatV2> {
  const q = await db.resultQuarterFormat.findUnique({ where: { companyId_period: { companyId: cid, period } }, select: { format: true } });
  const own = q ? parseFormat(q.format) : null;
  if (own) return own;
  const live = (await defaultVersions(cid)).find((v) => v.isLive);
  return carryForward(live?.format ?? map);
}

async function sheetFor(cid: string, period: string): Promise<{ sheet: Sheet; name: string }> {
  const c = await db.company.findUniqueOrThrow({ where: { id: cid }, select: { name: true, subSector: true } });
  const d = await makerData(cid, c.name, period);
  const format = await formatFor(cid, d.built.format, period);
  const sheet = buildSheet({ format, company: c.name, business: c.subSector, lines: d.lines, links: d.links, base: period, issueKeys: new Set(d.issueKeys), basis: d.basis });
  return { sheet, name: c.name };
}

async function sendImages(to: To, keys: readonly string[], names: readonly string[], caption: string) {
  for (const [i, k] of keys.entries()) await sendImage(to, await storage().read(k), names[i] ?? "result.png", i === 0 ? caption : "");
}

/** The people who review: the sender, and the company's PE owner when different (verified numbers only). */
async function reviewers(cid: string, senderId: string): Promise<string[]> {
  const sender = await db.user.findUnique({ where: { id: senderId }, select: { teamMember: { select: { whatsappNumber: true, whatsappVerifiedAt: true } } } });
  const owner = await db.companyPerson.findFirst({ where: { companyId: cid, role: "PE" }, orderBy: { position: "asc" }, select: { teamMember: { select: { whatsappNumber: true, whatsappVerifiedAt: true } } } });
  const out = [sender?.teamMember, owner?.teamMember].filter((t) => t?.whatsappNumber && t.whatsappVerifiedAt).map((t) => t?.whatsappNumber as string);
  return [...new Set(out)];
}

/** Builds the result in the company's default format, draws it, and sends it for review (or schedules auto-send). */
export async function makeReview(cid: string, period: string, month: string, fileId: string | null, senderId: string, revised: boolean): Promise<string> {
  const { sheet } = await sheetFor(cid, period);
  const imageKeys = await drawAndStore(sheet);
  const c = await db.company.findUniqueOrThrow({ where: { id: cid }, select: { waAutoSend: true } });
  const auto = c.waAutoSend && !revised && sheet.flags.count === 0 && sheet.mixes.every((x) => x.ties) && (await isLocked(cid));
  const hours = await autoSendHours();
  const r = await db.waReview.create({
    data: { companyId: cid, period, month, fileId, senderId, revised, imageKeys, status: auto ? "AUTO_PENDING" : "WAITING", sendAt: auto ? new Date(Date.now() + hours * 3600_000) : null },
  });
  await askReview(r.id, sheet, auto, hours, false);
  await waLog("review", auto ? "auto-send scheduled" : "sent for review", cid);
  return r.id;
}

async function drawAndStore(sheet: Sheet): Promise<string[]> {
  const keys: string[] = [];
  for (const p of await renderSheet(sheet)) keys.push(await storage().put(p));
  return keys;
}

async function askReview(reviewId: string, sheet: Sheet, auto: boolean, hours: number, updated: boolean) {
  const r = await db.waReview.findUniqueOrThrow({ where: { id: reviewId }, include: { company: { select: { name: true } } } });
  const names = imageNames(r.company.name, sheet.periodLabel, sheet.layout.images, r.revised);
  for (const phone of await reviewers(r.companyId, r.senderId)) {
    const to: To = { phone };
    if (auto) {
      await sendButtons(to, say.autoNotice(r.company.name, r.period, hours), [{ id: `rv:hold:${r.id}`, title: "Hold" }]);
      continue;
    }
    const head = say.review(r.company.name, r.period, r.revised);
    await sendImages(to, r.imageKeys, names, updated ? head.replace(" for review.", " (changed on the desk) for review.") : head);
    await sendButtons(to, say.flags(sheet.flags.lines), [
      { id: `rv:approve:${r.id}`, title: "Approve and send" },
      { id: "open", title: "Open in Halo" },
      { id: `rv:hold:${r.id}`, title: "Hold" },
    ]);
  }
}

/**
 * After a change on the desk (SPEC §15.25 step 4): a result still waiting for review is drawn again in the new format and
 * sent again for review (an auto-send waiting falls back to review: the format changed). Without a period: every waiting
 * result of the company (a new default).
 */
export async function refreshReviews(cid: string, period?: string): Promise<void> {
  if (!waCloudConfigured) return;
  const waiting = await db.waReview.findMany({ where: { companyId: cid, ...(period ? { period } : {}), status: { in: ["WAITING", "AUTO_PENDING"] } } });
  for (const r of waiting) {
    const { sheet } = await sheetFor(cid, r.period);
    const keys = await drawAndStore(sheet);
    await db.waReview.update({ where: { id: r.id }, data: { imageKeys: keys, status: "WAITING", sendAt: null } });
    for (const k of r.imageKeys) await storage().delete(k).catch(() => undefined);
    await askReview(r.id, sheet, false, 0, true);
    await waLog("review", "redrawn after a desk change", cid);
  }
}

export async function approveReview(reviewId: string, approver: { id: string; name: string } | null): Promise<void> {
  const r = await db.waReview.findUnique({ where: { id: reviewId }, include: { company: { select: { name: true } }, sender: { select: { teamMember: { select: { whatsappNumber: true } } } } } });
  if (!r || !["WAITING", "AUTO_PENDING"].includes(r.status)) return;
  const claimed = await db.waReview.updateMany({ where: { id: r.id, status: r.status }, data: { status: "APPROVED", approvedById: approver?.id ?? null, approvedAt: new Date() } });
  if (!claimed.count) return;
  const groups = await db.waGroup.findMany({ select: { waGroupId: true } });
  const caption = say.groupCaption(r.company.name, r.period, r.month, approver?.name ?? "auto-send", r.revised);
  const names = imageNames(r.company.name, quarterLabel(r.period), r.imageKeys.length === 2 ? 2 : 1, r.revised);
  for (const g of groups) await sendImages({ group: g.waGroupId }, r.imageKeys, names, caption);
  await saveNote(r.companyId, r.period, r.imageKeys, names, r.revised, approver?.id ?? r.senderId);
  await db.waReview.update({ where: { id: r.id }, data: groups.length ? { status: "SENT", sentAt: new Date() } : {} });
  const back = r.sender.teamMember?.whatsappNumber;
  if (back) await sendText({ phone: back }, groups.length ? say.sent : "Approved. There is no results group yet: an admin sets it up in Settings · WhatsApp.");
  await waLog("approve", groups.length ? "sent to group" : "approved, no group", r.companyId);
}

export async function holdReview(reviewId: string, user: { id: string; name: string }): Promise<void> {
  const r = await db.waReview.updateMany({ where: { id: reviewId, status: { in: ["WAITING", "AUTO_PENDING"] } }, data: { status: "HELD" } });
  if (!r.count) return;
  const me = await db.user.findUnique({ where: { id: user.id }, select: { teamMember: { select: { whatsappNumber: true } } } });
  if (me?.teamMember?.whatsappNumber) await sendText({ phone: me.teamMember.whatsappNumber }, say.held);
  await waLog("hold", "held");
}

/** Save as result note (§15.12): the images and the Excel, filed for the quarter. */
async function saveNote(cid: string, period: string, keys: readonly string[], names: readonly string[], revised: boolean, userId: string) {
  const { sheet, name } = await sheetFor(cid, period);
  const xlsx = await buildResultWorkbook(sheetToBuilt(sheet), quarterLabel(period));
  const xKey = await storage().put(xlsx);
  const files = [
    ...(await Promise.all(keys.map(async (k, i) => ({ key: await storage().put(await storage().read(k)), name: names[i] ?? "result.png", mime: "image/png", size: (await storage().read(k)).length })))),
    { key: xKey, name: `${name} result ${quarterLabel(period)}${revised ? " (revised)" : ""}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: xlsx.length },
  ];
  await db.$transaction(async (tx) => {
    for (const f of files) await tx.file.create({ data: { companyId: cid, originalName: f.name, kind: "RESULT_NOTE", mime: f.mime, sizeBytes: f.size, storageKey: f.key, uploadedById: userId, quarter: period, via: "WHATSAPP" } });
    await audit(tx, cid, userId, [{ note: `Saved ${quarterLabel(period)}'s result note from WhatsApp (${files.length} files)` }]);
  });
}

export async function autoSendHours(): Promise<number> {
  const s = await db.appSetting.findUnique({ where: { key: "wa.autoSendHours" } });
  const n = Number(s?.value);
  return Number.isFinite(n) && n >= 0.25 && n <= 48 ? n : 2;
}

// ─── The worker ───

let running = false;

/** One pass: new messages, finished reads, due auto-sends, and the 7-day / log clean-up. */
export async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const queued = await db.waMessage.findMany({ where: { status: "QUEUED" }, orderBy: { receivedAt: "asc" }, take: 20, select: { id: true } });
    for (const q of queued) await handleMessage(q.id);
    const reading = await db.waMessage.findMany({ where: { status: "READING" }, take: 20, select: { id: true } });
    for (const r of reading) await afterRead(r.id).catch((e) => console.error("[wa-cloud] after read failed", r.id, (e as Error)?.name));
    const due = await db.waReview.findMany({ where: { status: "AUTO_PENDING", sendAt: { lte: new Date() } }, take: 10, select: { id: true } });
    for (const d of due) await approveReview(d.id, null).catch((e) => console.error("[wa-cloud] auto-send failed", d.id, (e as Error)?.name));
    await db.waUnknown.deleteMany({ where: { at: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
    const old = await db.waLog.findMany({ orderBy: { at: "desc" }, skip: 1000, take: 1, select: { at: true } });
    if (old[0]) await db.waLog.deleteMany({ where: { at: { lte: old[0].at } } });
  } finally {
    running = false;
  }
}

// One worker per process, kept on globalThis so dev reloads don't start a second one.
const g = globalThis as unknown as { __waCloudWorker?: ReturnType<typeof setInterval> };

/** Started with the other jobs (instrumentation.ts), in the process that runs them (the worker service). */
export function startWaCloudWorker() {
  if (g.__waCloudWorker || !waCloudConfigured) return;
  g.__waCloudWorker = setInterval(() => void tick().catch((e) => console.error("[wa-cloud] tick failed", (e as Error)?.name)), 5_000);
  g.__waCloudWorker.unref?.();
}

/**
 * The webhook stored something: handle it now rather than at the next tick. With jobs off here (web service) the
 * message waits in the database for the worker service's next tick (5 s).
 */
export function kickWaCloud() {
  if (!runsWaCloud()) return;
  startWaCloudWorker();
  if (waCloudConfigured) void tick().catch((e) => console.error("[wa-cloud] tick failed", (e as Error)?.name));
}
