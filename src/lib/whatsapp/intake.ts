import "server-only";
import { attachJobToCompany, createJob, matchSector, queueModelSummary } from "@/lib/ai/jobs";
import { newestModelFile } from "@/lib/ai/model";
import type { SummaryOutput } from "@/lib/ai/schema";
import { db } from "@/lib/db";
import { fmtDate, isoToDate, todayISO } from "@/lib/domain/dates";
import { isDuplicateName } from "@/lib/domain/names";
import {
  cleanDisplayName,
  companyInCaption,
  companyInFileName,
  deckExtension,
  deckFileName,
  matchTeamName,
  messageText,
  modelExtension,
  modelFileName,
  parseAddLines,
  parseModelFor,
  parseVia,
  phoneFromJid,
} from "@/lib/domain/whatsapp";
import { aiConfigured, env, maxUploadBytes, whatsappConfigured } from "@/lib/env";
import { readDeckBankersQuietly } from "@/lib/server/bankerIntake";
import { audit, replacePeople } from "@/lib/server/company";
import { sniff } from "@/lib/server/upload";
import { storage } from "@/lib/storage";
import { documentInfo, downloadMedia, groupMessages, sendGroupText, type EvoRecord } from "./evolution";

// WhatsApp deck intake (SPEC §14). Polls the group, turns each shared deck into a pipeline entry,
// and replies in the group. Logs ids and error codes only.

const SINCE_KEY = "whatsapp.since";
const CONTEXT_SECONDS = 300; // texts within 5 minutes of a deck can name the "via" person
const MODEL_NEAR_SECONDS = 600; // a model goes with the same sender's deck within 10 minutes (SPEC §14.1)
const MODEL_WAIT_MS = 24 * 3600_000; // a model kept aside waits a day for "model for <name>"
/** The intake note on a model kept aside until its sender names the company. Never deck contents. */
const MODEL_WAITING = "Waiting for the company name (model for <name>)";
const MAX_PAGES = 10;
const AI_WAIT_MS = 5 * 60_000;
const BOT_EMAIL = "whatsapp@bot.invalid"; // not on the allowed domain, so it can never sign in

const TAB_NAMES = { PIPELINE: "the pipeline", REJECTED: "Rejected", INVESTED: "Invested", LISTED: "IPO" } as const;

async function botUserId(): Promise<string> {
  const u = await db.user.upsert({
    where: { email: BOT_EMAIL },
    create: { email: BOT_EMAIL, name: "WhatsApp", role: "EDITOR" },
    update: {},
  });
  return u.id;
}

async function getSince(): Promise<number | null> {
  const s = await db.appSetting.findUnique({ where: { key: SINCE_KEY } });
  return s ? Number(s.value) : null;
}
async function setSince(ts: number) {
  await db.appSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: String(ts) }, update: { value: String(ts) } });
}

async function reply(text: string) {
  try {
    await sendGroupText(text);
  } catch (e) {
    console.error("[whatsapp] reply failed", (e as { status?: number }).status ?? (e as Error).message);
  }
}

/** Team member for a sender: by stored number, else by display name (and remember the number). */
async function resolveSender(rec: EvoRecord): Promise<{ name: string; number: string | null }> {
  const number = phoneFromJid(rec.key.participantAlt) ?? phoneFromJid(rec.key.participant) ?? phoneFromJid(rec.key.remoteJid);
  if (number) {
    const m = await db.teamMember.findUnique({ where: { whatsappNumber: number } });
    if (m) return { name: m.name, number };
  }
  const display = cleanDisplayName(rec.pushName);
  const team = await db.teamMember.findMany({ select: { id: true, name: true, whatsappNumber: true } });
  const hit = matchTeamName(display, team.map((t) => t.name));
  if (hit) {
    const member = team.find((t) => t.name === hit);
    if (member && number && !member.whatsappNumber) {
      await db.teamMember.update({ where: { id: member.id }, data: { whatsappNumber: number } }).catch(() => undefined);
    }
    return { name: hit, number };
  }
  return { name: display, number };
}

/** Wait for a summary job to finish (or give up and let the worker attach it later). */
async function waitForJob(jobId: string) {
  const until = Date.now() + AI_WAIT_MS;
  while (Date.now() < until) {
    const j = await db.summaryJob.findUnique({ where: { id: jobId } });
    if (!j || j.status === "DONE" || j.status === "FAILED" || j.status === "CANCELLED") return j;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return db.summaryJob.findUnique({ where: { id: jobId } });
}

const senderKey = (r: EvoRecord) => r.key.participantAlt || r.key.participant || (r.key.fromMe ? "me" : r.key.remoteJid) || "";

async function handleDeck(rec: EvoRecord, context: EvoRecord[], botId: string) {
  const info = documentInfo(rec);
  if (!info) return;
  const ext = deckExtension(info.fileName, info.mimetype);
  const sentAt = new Date(rec.messageTimestamp * 1000);

  // Claim the message; if another poll already has it, stop.
  const claimed = await db.whatsAppIntake
    .create({
      data: {
        id: rec.key.id,
        sentAt,
        senderName: cleanDisplayName(rec.pushName),
        fileName: (info.fileName ?? "file").slice(0, 200),
        status: ext ? "PROCESSING" : "SKIPPED",
        error: ext ? null : "Not a PDF or PowerPoint deck",
      },
    })
    .then(() => true)
    .catch(() => false);
  if (!claimed || !ext) return;

  const fileName = deckFileName(info.fileName, ext);
  const fail = async (reason: string) => {
    await db.whatsAppIntake.update({ where: { id: rec.key.id }, data: { status: "FAILED", error: reason } });
    await reply(`Could not add ${fileName}: ${reason}`);
  };

  try {
    if (info.sizeBytes && info.sizeBytes > maxUploadBytes) return fail(`it is over ${env.MAX_UPLOAD_MB} MB.`);
    const sender = await resolveSender(rec);

    // Via: the caption, or a text from the same sender within 5 minutes, else the sender.
    const team = (await db.teamMember.findMany({ select: { name: true } })).map((t) => t.name);
    const nearby = context
      .filter((r) => r.key.id !== rec.key.id && senderKey(r) === senderKey(rec) && Math.abs(r.messageTimestamp - rec.messageTimestamp) <= CONTEXT_SECONDS)
      .sort((a, b) => Math.abs(a.messageTimestamp - rec.messageTimestamp) - Math.abs(b.messageTimestamp - rec.messageTimestamp));
    const via =
      parseVia(info.caption ?? messageText(rec.message), team) ??
      nearby.map((r) => parseVia(messageText(r.message), team)).find(Boolean) ??
      sender.name;

    const buf = await downloadMedia(rec.key.id);
    if (buf.length > maxUploadBytes) return fail(`it is over ${env.MAX_UPLOAD_MB} MB.`);
    const mime = await sniff(fileName, buf);
    if (!mime) return fail("the file could not be read as a PDF or PowerPoint deck.");

    // Store as a staged deck, then summarise (if AI is set up) before deciding the company.
    const key = await storage().put(buf);
    const file = await db.file.create({
      data: { originalName: fileName, kind: "DECK", mime, sizeBytes: buf.length, storageKey: key, uploadedById: botId },
    });
    let jobId: string | null = null;
    let ai: SummaryOutput | null = null;
    if (aiConfigured) {
      const job = await createJob(file.id, null, botId);
      jobId = job.id;
      const done = await waitForJob(job.id);
      if (done?.status === "DONE") ai = done.resultJson as SummaryOutput;
    }

    const fallbackName = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Untitled";
    const name = ai?.company?.trim() || fallbackName;
    const receivedISO = todayISO(sentAt);
    const shared = `shared by ${sender.name}`;

    const existing = (await db.company.findMany({ select: { id: true, name: true, status: true } })).find((c) =>
      isDuplicateName(name, c.name),
    );

    if (existing) {
      await db.$transaction(async (tx) => {
        await tx.file.update({ where: { id: file.id }, data: { companyId: existing.id } });
        await audit(tx, existing.id, botId, [
          { note: `Uploaded ${fileName} (Deck) from WhatsApp, ${shared}` + (via !== sender.name ? `, via ${via}` : "") },
        ]);
      });
      if (jobId) await attachJobToCompany(jobId, existing.id, botId);
      await readDeckBankersQuietly(file.id);
      // The summary above was written before the company was known, so without its model: rewrite it with the model.
      if (aiConfigured && (await newestModelFile(existing.id))) await queueModelSummary(existing.id, botId);
      await db.whatsAppIntake.update({
        where: { id: rec.key.id },
        data: { status: "DONE", companyId: existing.id, senderName: sender.name, senderNumber: sender.number, viaName: via },
      });
      await reply(`Added this deck to *${existing.name}*, already in ${TAB_NAMES[existing.status]} (${shared}).`);
      return;
    }

    const sectors = await db.sector.findMany();
    const sector = ai?.sector ? matchSector(ai.sector, sectors) : null;
    const companyId = await db.$transaction(async (tx) => {
      const c = await tx.company.create({
        data: {
          name,
          sectorId: sector?.id ?? null,
          subSector: ai?.subSector?.trim() || null,
          status: "PIPELINE",
          stage: "NOT_ASSIGNED",
          dateReceived: isoToDate(receivedISO),
          createdById: botId,
        },
      });
      await replacePeople(tx, c.id, "VIA", [via]);
      await tx.file.update({ where: { id: file.id }, data: { companyId: c.id } });
      await audit(tx, c.id, botId, [
        { note: `Added from WhatsApp, ${shared}` + (via !== sender.name ? `, via ${via}` : "") },
        { note: `Uploaded ${fileName} (Deck)` },
      ]);
      return c.id;
    });
    if (jobId) await attachJobToCompany(jobId, companyId, botId);
    await readDeckBankersQuietly(file.id);
    await db.whatsAppIntake.update({
      where: { id: rec.key.id },
      data: { status: "DONE", companyId, senderName: sender.name, senderNumber: sender.number, viaName: via },
    });
    const viaPart = via !== sender.name ? `, via ${via} (${shared})` : `, ${shared}`;
    await reply(`Added *${name}* to the pipeline${viaPart}, received ${fmtDate(receivedISO)}.`);
  } catch (e) {
    console.error("[whatsapp] deck failed", rec.key.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
    await fail("something went wrong. Add it from the dashboard instead.").catch(() => undefined);
  }
}

// ─── Models and add by text (SPEC §14.1) ─────────────────────────────────────

/** The same person sent both: by number when both are known, else by the name the intake stored. */
const sameSender = (a: { number: string | null; name: string }, b: { senderNumber: string | null; senderName: string }) =>
  a.number && b.senderNumber ? a.number === b.senderNumber : a.name === b.senderName;

/** Attaches a stored model to a company, rewrites its summary when it has a deck, and says so in the group. */
async function attachModel(fileId: string, fileName: string, company: { id: string; name: string }, sender: string, botId: string) {
  await db.$transaction(async (tx) => {
    await tx.file.update({ where: { id: fileId }, data: { companyId: company.id } });
    await audit(tx, company.id, botId, [{ note: `Uploaded ${fileName} (Model) from WhatsApp, shared by ${sender}` }]);
  });
  const hasDeck = !!(await db.file.findFirst({ where: { companyId: company.id, kind: "DECK" }, select: { id: true } }));
  const jobId = aiConfigured && hasDeck ? await queueModelSummary(company.id, botId) : null;
  await reply(
    jobId
      ? `Added the model to *${company.name}*, the summary is being rewritten with it.`
      : hasDeck
        ? `Added the model to *${company.name}*.`
        : `Added the model to *${company.name}*, no deck yet, so no summary.`,
  );
}

async function handleModel(rec: EvoRecord, botId: string) {
  const info = documentInfo(rec);
  const ext = info ? modelExtension(info.fileName, info.mimetype) : null;
  if (!info || !ext) return;
  const sentAt = new Date(rec.messageTimestamp * 1000);
  const fileName = modelFileName(info.fileName, ext);
  const claimed = await db.whatsAppIntake
    .create({ data: { id: rec.key.id, sentAt, senderName: cleanDisplayName(rec.pushName), fileName: fileName.slice(0, 200), status: "PROCESSING" } })
    .then(() => true)
    .catch(() => false);
  if (!claimed) return;
  const fail = async (reason: string) => {
    await db.whatsAppIntake.update({ where: { id: rec.key.id }, data: { status: "FAILED", error: reason } });
    await reply(`Could not add ${fileName}: ${reason}`);
  };
  try {
    if (info.sizeBytes && info.sizeBytes > maxUploadBytes) return fail(`it is over ${env.MAX_UPLOAD_MB} MB.`);
    const sender = await resolveSender(rec);
    const buf = await downloadMedia(rec.key.id);
    if (buf.length > maxUploadBytes) return fail(`it is over ${env.MAX_UPLOAD_MB} MB.`);
    const mime = await sniff(fileName, buf);
    if (!mime) return fail("the file could not be read as an Excel workbook.");
    // Stored aside first (no company): one never claimed is removed after a day with the other staged files.
    const key = await storage().put(buf);
    const file = await db.file.create({ data: { originalName: fileName, kind: "MODEL", mime, sizeBytes: buf.length, storageKey: key, uploadedById: botId } });

    // Which company, first match wins: the same sender's deck within 10 minutes, the caption, the file name.
    const near = await db.whatsAppIntake.findMany({
      where: {
        status: "DONE",
        companyId: { not: null },
        sentAt: { gte: new Date(sentAt.getTime() - MODEL_NEAR_SECONDS * 1000), lte: new Date(sentAt.getTime() + MODEL_NEAR_SECONDS * 1000) },
        OR: [{ fileName: { endsWith: ".pdf", mode: "insensitive" } }, { fileName: { endsWith: ".pptx", mode: "insensitive" } }],
      },
      select: { companyId: true, sentAt: true, senderNumber: true, senderName: true },
    });
    const deckCo = near
      .filter((d) => sameSender(sender, d))
      .sort((a, b) => Math.abs(a.sentAt.getTime() - sentAt.getTime()) - Math.abs(b.sentAt.getTime() - sentAt.getTime()))[0]?.companyId;
    const companies = await db.company.findMany({ select: { id: true, name: true } });
    const company =
      (deckCo ? companies.find((c) => c.id === deckCo) : undefined) ??
      companyInCaption(info.caption ?? messageText(rec.message), companies) ??
      companyInFileName(fileName, companies);

    if (!company) {
      await db.whatsAppIntake.update({
        where: { id: rec.key.id },
        data: { status: "SKIPPED", error: MODEL_WAITING, senderName: sender.name, senderNumber: sender.number },
      });
      await reply(`Which company is this model (${fileName}) for? Reply: model for <name>`);
      return;
    }
    await db.whatsAppIntake.update({
      where: { id: rec.key.id },
      data: { status: "DONE", companyId: company.id, senderName: sender.name, senderNumber: sender.number },
    });
    await attachModel(file.id, fileName, company, sender.name, botId);
  } catch (e) {
    console.error("[whatsapp] model failed", rec.key.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
    await fail("something went wrong. Add it from the dashboard instead.").catch(() => undefined);
  }
}

/** "model for <name>": the sender's newest model kept aside in the last day goes to that company. */
async function claimModel(name: string, sender: { name: string; number: string | null }, botId: string): Promise<string> {
  const waiting = (
    await db.whatsAppIntake.findMany({
      where: { status: "SKIPPED", error: MODEL_WAITING, createdAt: { gt: new Date(Date.now() - MODEL_WAIT_MS) } },
      orderBy: { createdAt: "desc" },
      select: { id: true, fileName: true, createdAt: true, senderNumber: true, senderName: true },
    })
  ).find((w) => sameSender(sender, w));
  if (!waiting) return "No model is waiting for a company from you. Send it again with the company name in the caption.";
  const company = (await db.company.findMany({ select: { id: true, name: true } })).find((c) => isDuplicateName(name, c.name));
  if (!company) return `No company called ${name}. Check the name, or add it first: add ${name}`;
  const file = await db.file.findFirst({
    where: { companyId: null, kind: "MODEL", uploadedById: botId, originalName: waiting.fileName, uploadedAt: { gte: new Date(waiting.createdAt.getTime() - 60_000) } },
    orderBy: { uploadedAt: "desc" },
    select: { id: true },
  });
  if (!file) return "That model is no longer here. Send it again with the company name in the caption.";
  await db.whatsAppIntake.update({ where: { id: waiting.id }, data: { status: "DONE", error: null, companyId: company.id } });
  await attachModel(file.id, waiting.fileName, company, sender.name, botId);
  return "";
}

const TAB_LABEL = { PIPELINE: "Pipeline", REJECTED: "Rejected", INVESTED: "Invested", LISTED: "IPO" } as const;

/** "add <name> [via <person>]" lines add Pipeline companies with no deck; "model for <name>" names a model's company. */
async function handleText(rec: EvoRecord, botId: string, phase: "add" | "modelFor") {
  const text = messageText(rec.message);
  const adds = phase === "add" ? parseAddLines(text) : [];
  const modelFor = phase === "modelFor" ? parseModelFor(text) : null;
  if (!adds.length && !modelFor) return;
  const sentAt = new Date(rec.messageTimestamp * 1000);
  const claimed = await db.whatsAppIntake
    .create({ data: { id: rec.key.id, sentAt, senderName: cleanDisplayName(rec.pushName), fileName: "(text)", status: "PROCESSING" } })
    .then(() => true)
    .catch(() => false);
  if (!claimed) return;
  try {
    const sender = await resolveSender(rec);
    if (modelFor) {
      const msg = await claimModel(modelFor, sender, botId);
      if (msg) await reply(msg);
      await db.whatsAppIntake.update({ where: { id: rec.key.id }, data: { status: "DONE", senderName: sender.name, senderNumber: sender.number } });
      return;
    }
    const team = (await db.teamMember.findMany({ select: { name: true } })).map((t) => t.name);
    const companies = await db.company.findMany({ select: { id: true, name: true, status: true } });
    const receivedISO = todayISO(sentAt);
    const lines: string[] = [];
    let firstId: string | null = null;
    for (const a of adds) {
      const existing = companies.find((c) => isDuplicateName(a.name, c.name));
      if (existing) {
        lines.push(`*${existing.name}* is already in ${TAB_LABEL[existing.status]}.`);
        continue;
      }
      const via = (a.via ? parseVia(`via ${a.via}`, team) : null) ?? sender.name;
      const c = await db.$transaction(async (tx) => {
        const created = await tx.company.create({
          data: { name: a.name, status: "PIPELINE", stage: "NOT_ASSIGNED", dateReceived: isoToDate(receivedISO), createdById: botId },
        });
        await replacePeople(tx, created.id, "VIA", [via]);
        await audit(tx, created.id, botId, [{ note: `Added from WhatsApp by text, by ${sender.name}` + (via !== sender.name ? `, via ${via}` : "") }]);
        return created;
      });
      companies.push({ id: c.id, name: c.name, status: "PIPELINE" });
      firstId ??= c.id;
      lines.push(`Added *${c.name}* to the pipeline (no deck yet), via ${via}, received ${fmtDate(receivedISO)}.`);
    }
    await db.whatsAppIntake.update({
      where: { id: rec.key.id },
      data: { status: "DONE", companyId: firstId, senderName: sender.name, senderNumber: sender.number },
    });
    if (lines.length) await reply(lines.join("\n"));
  } catch (e) {
    console.error("[whatsapp] text failed", rec.key.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
    await db.whatsAppIntake.update({ where: { id: rec.key.id }, data: { status: "FAILED", error: "Could not handle the message" } }).catch(() => undefined);
    await reply("Could not handle that message. Add it from the dashboard instead.");
  }
}

/** One poll: read new group messages and handle any decks, oldest first. */
export async function pollOnce(): Promise<{ decks: number }> {
  const since = await getSince();
  const now = Math.floor(Date.now() / 1000);
  if (since === null) {
    await setSince(now); // first run: start from now, don't back-fill old group history
    return { decks: 0 };
  }
  const recs: EvoRecord[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await groupMessages(page);
    recs.push(...batch);
    if (!batch.length || batch[batch.length - 1].messageTimestamp < since - CONTEXT_SECONDS) break;
  }
  const context = recs.filter((r) => r.messageTimestamp >= since - CONTEXT_SECONDS);
  // Documents, and texts that are commands (add <name>, model for <name>; SPEC §14.1).
  const isModelDoc = (r: EvoRecord) => {
    const d = documentInfo(r);
    return !!d && !!modelExtension(d.fileName, d.mimetype);
  };
  const isCommand = (r: EvoRecord) => !documentInfo(r) && (parseAddLines(messageText(r.message)).length > 0 || parseModelFor(messageText(r.message)) !== null);
  const candidates = recs
    .filter((r) => r.messageTimestamp >= since && (documentInfo(r) || isCommand(r)))
    .sort((a, b) => a.messageTimestamp - b.messageTimestamp);
  const seen = new Set(
    (await db.whatsAppIntake.findMany({ where: { id: { in: candidates.map((c) => c.key.id) } }, select: { id: true } })).map((x) => x.id),
  );
  const todo = candidates.filter((c) => !seen.has(c.key.id));
  if (todo.length) {
    const botId = await botUserId();
    // Decks and "add" lines in the order sent; then models, so a deck sent just after its model is already in;
    // then "model for" replies, so a model in the same poll is already kept aside.
    for (const rec of todo) {
      if (isModelDoc(rec)) continue;
      if (documentInfo(rec)) await handleDeck(rec, context, botId);
      else await handleText(rec, botId, "add");
    }
    for (const rec of todo) if (isModelDoc(rec)) await handleModel(rec, botId);
    for (const rec of todo) if (!documentInfo(rec)) await handleText(rec, botId, "modelFor");
  }
  // Move the start point forward, keeping a margin for late-arriving messages.
  const newest = recs.reduce((m, r) => Math.max(m, r.messageTimestamp), since);
  if (newest - CONTEXT_SECONDS > since) await setSince(newest - CONTEXT_SECONDS);
  return { decks: todo.length };
}

const g = globalThis as unknown as { __waPoller?: { timer: NodeJS.Timeout; running: boolean } };

export function startWhatsAppPoller() {
  if (!whatsappConfigured || g.__waPoller) return;
  const state = { running: false, timer: undefined as unknown as NodeJS.Timeout };
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    try {
      const r = await pollOnce();
      if (r.decks) console.log(`[whatsapp] handled ${r.decks} deck(s)`);
    } catch (e) {
      console.error("[whatsapp] poll failed", (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
    } finally {
      state.running = false;
    }
  };
  state.timer = setInterval(tick, env.WHATSAPP_POLL_SECONDS * 1000);
  g.__waPoller = state;
  void tick();
}
