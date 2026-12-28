import "server-only";
import { summarySchema } from "@/lib/ai/schema";
import { db } from "@/lib/db";
import { nameKey } from "@/lib/domain/names";
import { type AssignmentBrief, assignmentText, filesToSend, headAlertText, SENT_KINDS, TEAM_LABELS, TEAMS } from "@/lib/domain/reminders";
import { whatsappConfigured } from "@/lib/env";
import { audit, peopleOf } from "@/lib/server/company";
import { storage } from "@/lib/storage";
import { sendDocument, sendText } from "./evolution";

// WhatsApp to Research people newly assigned to a company, with all its files (SPEC §15.8), and to the head of their
// team (e.g. Scuttlebutt) when team members are assigned (SPEC §15.9).
// Runs after the assignment is saved and never blocks or fails it. Logs ids and error codes only; the outcome for
// each person goes in the company's History.

/** Fire-and-forget: message each newly assigned Research person. */
export function notifyResearchAssigned(companyId: string, names: string[], actorId: string): void {
  if (!whatsappConfigured || !names.length) return;
  void send(companyId, names, actorId).catch((e) =>
    console.error("[assign] failed", companyId, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40)),
  );
}

async function send(companyId: string, names: string[], actorId: string) {
  const c = await db.company.findUnique({
    where: { id: companyId },
    select: { name: true, sector: { select: { name: true } }, activeSummary: { select: { json: true } } },
  });
  if (!c) return;
  // The brief comes from the active deck summary's AI output; a hand-written or invalid one gives no brief.
  const parsed = summarySchema.safeParse(c.activeSummary?.json ?? null);
  const brief: AssignmentBrief | null = parsed.success ? parsed.data : null;
  const people = await peopleOf(db, companyId);
  // Every deck, model and other file (SPEC §15.8, 2026-12-28): a person gets all of them, not just the newest deck.
  const files = filesToSend(await db.file.findMany({ where: { companyId, kind: { in: [...SENT_KINDS] } } }));
  const deck = files.some((f) => f.kind === "DECK");
  const members = await db.teamMember.findMany({ where: { nameKey: { in: names.map(nameKey) } } });
  // Each file is read from storage once, however many people get it.
  const bytes = new Map<string, Promise<Buffer>>();
  const read = (f: (typeof files)[number]) => {
    let b = bytes.get(f.id);
    if (!b) bytes.set(f.id, (b = storage().read(f.storageKey)));
    return b;
  };
  /** Sends every file; the names that went and the names that failed, for History. */
  const sendAll = async (to: string, who: string) => {
    const sent: string[] = [];
    const failed: string[] = [];
    for (const f of files) {
      try {
        await sendDocument(to, { data: await read(f), fileName: f.originalName, mime: f.mime });
        sent.push(f.originalName);
      } catch (e) {
        console.error("[assign] file failed", companyId, who, f.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
        failed.push(f.originalName);
      }
    }
    return { sent, failed };
  };
  const filesNote = (r: { sent: string[]; failed: string[] }) =>
    (r.sent.length ? ` and ${andNames(r.sent)}` : "") + (r.failed.length ? `, but ${andNames(r.failed)} failed to send` : "");

  const notes: string[] = [];
  for (const name of names) {
    const m = members.find((x) => x.nameKey === nameKey(name));
    if (!m?.whatsappNumber) {
      notes.push(`No WhatsApp sent to ${name}: no number saved`);
      continue;
    }
    if (!m.remindersOn) continue;
    try {
      await sendText(m.whatsappNumber, assignmentText({ name: m.name, company: c.name, sector: c.sector?.name ?? null, pe: people.PE, deck, files: files.length, brief }));
    } catch (e) {
      console.error("[assign] text failed", companyId, m.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
      notes.push(`WhatsApp to ${m.name} failed`);
      continue;
    }
    notes.push(`WhatsApp sent to ${m.name}: assignment message${filesNote(await sendAll(m.whatsappNumber, m.id))}`);
  }

  // SPEC §15.9: tell each team's head when members of their team are newly assigned (not about themselves).
  for (const team of TEAMS) {
    const assigned = members.filter((m) => m.team === team && !m.teamHead).map((m) => m.name);
    if (!assigned.length) continue;
    const head = await db.teamMember.findFirst({ where: { team, teamHead: true } });
    if (!head) continue;
    const label = `${head.name} (head of ${TEAM_LABELS[team]})`;
    if (!head.whatsappNumber) {
      notes.push(`No WhatsApp sent to ${label}: no number saved`);
      continue;
    }
    if (!head.remindersOn) continue;
    // A head who is also on this company already has (or is getting) the files.
    const withFiles = files.length > 0 && !people.RESEARCH.some((n) => nameKey(n) === head.nameKey);
    try {
      await sendText(
        head.whatsappNumber,
        headAlertText({ head: head.name, team, members: assigned, company: c.name, sector: c.sector?.name ?? null, pe: people.PE, deck: withFiles && deck, files: withFiles ? files.length : 0 }),
      );
    } catch (e) {
      console.error("[assign] head text failed", companyId, head.id, (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40));
      notes.push(`WhatsApp to ${label} failed`);
      continue;
    }
    if (!withFiles) {
      notes.push(`WhatsApp sent to ${label}: ${andNames(assigned)} assigned`);
      continue;
    }
    const r = await sendAll(head.whatsappNumber, head.id);
    notes.push(`WhatsApp sent to ${label}: ${andNames(assigned)} assigned` + (r.sent.length ? `, with ${andNames(r.sent)}` : "") + (r.failed.length ? `, but ${andNames(r.failed)} failed to send` : ""));
  }
  // Plain insert, not a transaction: after a long send the pool can be slow to start one.
  if (notes.length) await audit(db, companyId, actorId, notes.map((note) => ({ note })));
}

const andNames = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);
