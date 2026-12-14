"use server";

import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { appUrl, waCloudConfigured } from "@/lib/env";
import { run, runRead, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { isLocked } from "@/lib/server/resultDefaults";
import { createGroup, groupMembers, inviteLink, sendTemplate, sendText } from "@/lib/wacloud/client";
import { approveReview, holdReview, waLog } from "@/lib/wacloud/flow";

// Settings · WhatsApp (SPEC §15.25), admin only, and the review buttons on Results (any editor).
// Never returns or logs a code; numbers are shown to admins only.

const id = z.string().min(1).max(40);
const CODE_MS = 15 * 60_000;
const MAX_GROUP = 8;
/** Templates the number needs approved in WhatsApp Manager (names fixed here; shown in Settings). */
const WA_TEMPLATES = ["halo_verify_code", "mis_received"] as const;
const hashCode = (memberId: string, code: string) => createHash("sha256").update(`${memberId}:${code}`).digest("hex");

export interface WaSettings {
  configured: boolean;
  webhookUrl: string | null;
  templates: string[];
  members: { id: string; name: string; number: string | null; verifiedAt: string | null; hasLogin: boolean; codeSent: boolean }[];
  groups: { id: string; subject: string; inviteLink: string | null; members: number | null }[];
  companies: { id: string; name: string; autoSend: boolean; locked: boolean }[];
  autoSendHours: number;
  unknown: { at: string; number: string; fileName: string | null }[];
  log: { at: string; company: string | null; step: string; status: string }[];
}

async function settings(): Promise<WaSettings> {
  const [members, groups, companies, hours, unknown, log] = await Promise.all([
    db.teamMember.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, whatsappNumber: true, whatsappVerifiedAt: true, waCodeExpires: true, login: { select: { id: true } } } }),
    db.waGroup.findMany({ orderBy: { createdAt: "asc" } }),
    db.company.findMany({ where: { status: "INVESTED" }, orderBy: { name: "asc" }, select: { id: true, name: true, waAutoSend: true } }),
    db.appSetting.findUnique({ where: { key: "wa.autoSendHours" } }),
    db.waUnknown.findMany({ orderBy: { at: "desc" }, take: 50 }),
    db.waLog.findMany({ orderBy: { at: "desc" }, take: 100 }),
  ]);
  const ids = [...new Set(log.map((l) => l.companyId).filter((x): x is string => !!x))];
  const names = new Map((await db.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const counts = waCloudConfigured ? await Promise.all(groups.map((g) => groupMembers(g.waGroupId).catch(() => null))) : groups.map(() => null);
  const h = Number(hours?.value);
  return {
    configured: waCloudConfigured,
    webhookUrl: appUrl ? `${appUrl}/api/whatsapp/webhook` : null,
    templates: [...WA_TEMPLATES],
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      number: m.whatsappNumber,
      verifiedAt: m.whatsappVerifiedAt?.toISOString() ?? null,
      hasLogin: !!m.login,
      codeSent: !!m.waCodeExpires && m.waCodeExpires > new Date(),
    })),
    groups: groups.map((g, i) => ({ id: g.id, subject: g.subject, inviteLink: g.inviteLink, members: counts[i] ?? null })),
    companies: await Promise.all(companies.map(async (c) => ({ id: c.id, name: c.name, autoSend: c.waAutoSend, locked: await isLocked(c.id) }))),
    autoSendHours: Number.isFinite(h) && h > 0 ? h : 2,
    unknown: unknown.map((u) => ({ at: u.at.toISOString(), number: u.fromNumber, fileName: u.fileName })),
    log: log.map((l) => ({ at: l.at.toISOString(), company: l.companyId ? (names.get(l.companyId) ?? null) : null, step: l.step, status: l.status })),
  };
}

const needCloud = () => {
  if (!waCloudConfigured) throw new UserError("The WhatsApp number isn't connected yet: WA_TOKEN, WA_PHONE_ID, WA_APP_SECRET and WA_VERIFY_TOKEN go in the server's settings.");
};

export async function getWaSettings() {
  return runRead<WaSettings>(async () => {
    await requireRole("ADMIN");
    return settings();
  });
}

/** Sends a 6-digit code to a person's saved number (template; the 24-hour window is usually closed). */
export async function sendWaCode(memberId: string) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const mid = id.parse(memberId);
    needCloud();
    const m = await db.teamMember.findUnique({ where: { id: mid }, select: { id: true, name: true, whatsappNumber: true } });
    if (!m?.whatsappNumber) throw new UserError("Save a WhatsApp number for this person first (Reminders).");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await db.teamMember.update({ where: { id: mid }, data: { waCodeHash: hashCode(mid, code), waCodeExpires: new Date(Date.now() + CODE_MS) } });
    await sendTemplate({ phone: m.whatsappNumber }, "halo_verify_code", [code]);
    await audit(db, null, me.id, [{ note: `${m.name}: WhatsApp code sent` }]);
    await waLog("verify", "code sent");
    return settings();
  });
}

export async function confirmWaCode(memberId: string, code: string) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const mid = id.parse(memberId);
    const c = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.").parse(code);
    const m = await db.teamMember.findUnique({ where: { id: mid }, select: { name: true, waCodeHash: true, waCodeExpires: true } });
    if (!m?.waCodeHash || !m.waCodeExpires || m.waCodeExpires < new Date()) throw new UserError("The code has expired. Send a new one.");
    if (m.waCodeHash !== hashCode(mid, c)) throw new UserError("That code doesn't match. Check it and try again.");
    await db.$transaction(async (tx) => {
      await tx.teamMember.update({ where: { id: mid }, data: { whatsappVerifiedAt: new Date(), waCodeHash: null, waCodeExpires: null } });
      await audit(tx, null, me.id, [{ note: `${m.name}: WhatsApp number verified` }]);
    });
    await waLog("verify", "verified");
    return settings();
  });
}

/** Stops a number from sending to Halo (the number itself stays saved for reminders). */
export async function removeWaNumber(memberId: string) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const mid = id.parse(memberId);
    const m = await db.teamMember.findUnique({ where: { id: mid }, select: { name: true } });
    if (!m) throw new UserError("That person no longer exists. Reload the page.");
    await db.$transaction(async (tx) => {
      await tx.teamMember.update({ where: { id: mid }, data: { whatsappVerifiedAt: null, waCodeHash: null, waCodeExpires: null } });
      await audit(tx, null, me.id, [{ note: `${m.name}: WhatsApp number removed from sending` }]);
    });
    return settings();
  });
}

/** The internal results group: created invite-only. A second one when the first is full (8). */
export async function createWaGroup(subject: string) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const s = z.string().trim().min(1).max(100).parse(subject);
    needCloud();
    const groups = await db.waGroup.findMany({ select: { waGroupId: true } });
    for (const g of groups) {
      const n = await groupMembers(g.waGroupId).catch(() => MAX_GROUP);
      if (n < MAX_GROUP) throw new UserError("The results group still has room. A second group is made only when it has 8 members.");
    }
    const g = await createGroup(s);
    await db.waGroup.create({ data: { waGroupId: g.id, subject: s, inviteLink: g.inviteLink } });
    await audit(db, null, me.id, [{ note: `WhatsApp results group created: ${s}` }]);
    await waLog("group", "created");
    return settings();
  });
}

/** Sends the group's invite link to a verified team number. */
export async function sendWaInvite(groupId: string, memberId: string) {
  return run<WaSettings>(async () => {
    await requireRole("ADMIN");
    const gid = id.parse(groupId);
    const mid = id.parse(memberId);
    needCloud();
    const g = await db.waGroup.findUnique({ where: { id: gid } });
    const m = await db.teamMember.findUnique({ where: { id: mid }, select: { whatsappNumber: true, whatsappVerifiedAt: true } });
    if (!g) throw new UserError("That group no longer exists. Reload the page.");
    if (!m?.whatsappNumber || !m.whatsappVerifiedAt) throw new UserError("Verify this person's number first.");
    const link = (await inviteLink(g.waGroupId).catch(() => null)) ?? g.inviteLink;
    if (!link) throw new UserError("WhatsApp gave no invite link. Try again in a minute.");
    if (link !== g.inviteLink) await db.waGroup.update({ where: { id: g.id }, data: { inviteLink: link } });
    await sendText({ phone: m.whatsappNumber }, `Join the results group "${g.subject}": ${link}`);
    await waLog("group", "invite sent");
    return settings();
  });
}

export async function setWaAutoSend(companyId: string, on: boolean) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const cid = id.parse(companyId);
    const v = z.boolean().parse(on);
    await db.$transaction(async (tx) => {
      await tx.company.update({ where: { id: cid }, data: { waAutoSend: v } });
      await audit(tx, cid, me.id, [{ note: v ? "Send without review turned on (WhatsApp)" : "Send without review turned off (WhatsApp)" }]);
    });
    return settings();
  });
}

export async function setWaAutoSendHours(hours: number) {
  return run<WaSettings>(async () => {
    const me = await requireRole("ADMIN");
    const h = z.number().min(0.25).max(48).parse(hours);
    await db.appSetting.upsert({ where: { key: "wa.autoSendHours" }, create: { key: "wa.autoSendHours", value: String(h) }, update: { value: String(h) } });
    await audit(db, null, me.id, [{ note: `Auto-send delay set to ${h} h (WhatsApp)` }]);
    return settings();
  });
}

/** Approve and send / Hold, from the desk's Results view (the same as the WhatsApp buttons). */
export async function decideWaReview(reviewId: string, decision: "approve" | "hold") {
  return run<{ status: string }>(async () => {
    const me = await requireRole();
    const rid = id.parse(reviewId);
    const d = z.enum(["approve", "hold"]).parse(decision);
    needCloud();
    if (d === "approve") await approveReview(rid, { id: me.id, name: me.name });
    else await holdReview(rid, { id: me.id, name: me.name });
    const r = await db.waReview.findUnique({ where: { id: rid }, select: { status: true } });
    return { status: r?.status ?? "HELD" };
  });
}
