import "server-only";
import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { FIELD_LABELS, STAGES, type PersonRole } from "@/lib/domain/constants";
import { todayISO } from "@/lib/domain/dates";
import { choose, matchKey, noChange, pick, shortText, VIA_CLAUDE, type WriteToolName } from "@/lib/domain/mcpWrite";
import { companyThemes, themeOptions } from "@/lib/domain/thesis";
import { UserError } from "@/lib/server/action";
import { audit, listText, peopleOf, replacePeople } from "@/lib/server/company";
import { fmtPriority, fmtStage } from "@/lib/server/format";
import { currentThesis } from "@/lib/server/thesis";
import { newlyAdded } from "@/lib/domain/reminders";
import { movesToCallPending } from "@/lib/domain/stageRule";
import { notifyResearchAssigned } from "@/lib/whatsapp/assign";
import type { Caller, ToolDef, Touched } from "./tools";

// The connector's write tools (SPEC §18.4.2): owner only, one small change each, no deletes. Each one checks the deal
// exists and the new value is allowed, changes nothing when the value is already set, and writes one history line per
// field ("<field> changed from X to Y, via Claude", as the owner) in the same transaction. The owner check itself is in
// connector.ts (listing and calling); these run only after it passed. Never logs inputs or results.

const deal = z.string().trim().min(1).max(200).describe("The deal: its id, or its exact name (case ignored)");
const text = (max: number) => z.string().trim().min(1).max(max);

/** One field that changed, as the result shows it. */
interface Changed {
  field: string;
  from: string | null;
  to: string | null;
}

interface WriteResult {
  deal: string;
  dealId: string;
  changed: boolean;
  changes: Changed[];
  message: string;
}

const label = (field: string) => FIELD_LABELS[field] ?? field;
const line = (c: Changed) => `${label(c.field)} changed from ${c.from ?? "empty"} to ${c.to ?? "empty"}`;

/** The deal by id, or by exact name (case ignored). Several with that name: none is guessed. */
async function findDeal(tx: Tx, input: string) {
  const select = { id: true, name: true, status: true, stage: true, priority: true, sectorId: true, subSector: true, themeCode: true, sector: { select: { name: true } } } as const;
  const byId = await tx.company.findUnique({ where: { id: input }, select });
  if (byId) return byId;
  const found = await tx.company.findMany({ where: { name: { equals: input.trim(), mode: "insensitive" } }, select, take: 10 });
  if (!found.length) throw new UserError("No deal has that id or exact name. Use search or list_companies to find it.");
  if (found.length > 1) throw new UserError(`Several deals have that name. Ask again with one of these ids: ${found.map((c) => c.id).join(", ")}.`);
  // Exactly one, checked just above.
  return found[0] as (typeof found)[number];
}

/** Writes the changes as history lines (the owner as actor, "via Claude") and builds the result. */
async function record(tx: Tx, c: { id: string; name: string }, userId: string, changes: Changed[], unchanged: string[]): Promise<WriteResult> {
  if (changes.length) {
    await tx.auditLog.createMany({ data: changes.map((x) => ({ companyId: c.id, actorId: userId, field: x.field, fromValue: x.from, toValue: x.to, note: VIA_CLAUDE })) });
  }
  const message = [...changes.map((x) => `${line(x)}, ${VIA_CLAUDE}.`), ...unchanged].join(" ");
  return { deal: c.name, dealId: c.id, changed: changes.length > 0, changes: changes.map((x) => ({ ...x, field: label(x.field) })), message };
}

const out = (r: WriteResult): { data: WriteResult; companies: Touched[] } => ({ data: r, companies: [{ id: r.dealId, name: r.deal }] });

type W = ToolDef & { name: WriteToolName };
const write = <S extends z.ZodType>(t: ToolDef<S> & { name: WriteToolName }): W => ({ ...(t as unknown as ToolDef), name: t.name, readOnly: false, connectorOnly: true, ownerOnly: true });

const CHANGES = "Changes data on the dashboard (owner only).";
const SAME = "Setting the value the deal already has changes nothing and says so. Returns the deal, the field, old → new.";

// ─── set_priority ────────────────────────────────────────────────────────────

const priorityInput = z.object({ deal, priority: z.number().int().min(1).max(5).describe("Team priority, 1 (highest) to 5") });

const setPriority = write({
  name: "set_priority",
  title: "Set a deal's priority",
  description: `${CHANGES} Sets one deal's team priority (1 to 5). ${SAME}`,
  input: priorityInput,
  readOnly: false,
  async run({ deal: d, priority }: z.output<typeof priorityInput>, caller: Caller) {
    return out(
      await db.$transaction(async (tx) => {
        const c = await findDeal(tx, d);
        if (c.priority === priority) return record(tx, c, caller.userId, [], [noChange("Priority", fmtPriority(priority))]);
        await tx.company.update({ where: { id: c.id }, data: { priority } });
        return record(tx, c, caller.userId, [{ field: "priority", from: fmtPriority(c.priority), to: fmtPriority(priority) }], []);
      }),
    );
  },
});

// ─── assign ──────────────────────────────────────────────────────────────────

const person = text(60);
const assignInput = z
  .object({
    deal,
    pe: person.optional().describe("A PE team member to add to the deal's Assigned PE (an existing team member)"),
    research: person.optional().describe("A Research team member to add to the deal's Assigned Research (an existing team member)"),
  })
  .refine((v) => !!v.pe || !!v.research, "Give pe, research or both");

const POOL = { PE: "inPe", RESEARCH: "inResearch" } as const;
const POOL_LABEL = { PE: "PE", RESEARCH: "Research" } as const;

const assign = write({
  name: "assign",
  title: "Assign a PE or Research person",
  description: `${CHANGES} Adds one existing team member to a deal's Assigned PE and/or Assigned Research; nobody is removed. A deal still at Not Assigned moves to Call Pending when someone is added to PE (Research alone leaves it), as on the dashboard. ${SAME}`,
  input: assignInput,
  readOnly: false,
  async run({ deal: d, pe, research }: z.output<typeof assignInput>, caller: Caller) {
    let added: string[] = [];
    let cid = "";
    const r = await db.$transaction(async (tx) => {
      const c = await findDeal(tx, d);
      cid = c.id;
      const before = await peopleOf(tx, c.id);
      const changes: Changed[] = [];
      const unchanged: string[] = [];
      let peAfter: string[] = [];
      const asked: [Exclude<PersonRole, "VIA">, string][] = [];
      if (pe) asked.push(["PE", pe]);
      if (research) asked.push(["RESEARCH", research]);
      // Every name is checked before anything is written: one unknown name changes nothing.
      const members: [Exclude<PersonRole, "VIA">, string][] = [];
      for (const [role, name] of asked) {
        const pool = await tx.teamMember.findMany({ where: { [POOL[role]]: true }, select: { name: true }, orderBy: { name: "asc" } });
        const m = pick(pool, name, (o) => [o.name]);
        if (!m) throw new UserError(choose(`team member in ${POOL_LABEL[role]}`, name, pool.map((p) => p.name)));
        members.push([role, m.name]);
      }
      for (const [role, name] of members) {
        const field = role === "PE" ? "pe" : "research";
        const list = before[role];
        if (list.some((n) => matchKey(n) === matchKey(name))) {
          unchanged.push(`No change: ${name} is already in ${label(field)}.`);
          continue;
        }
        const after = await replacePeople(tx, c.id, role, [...list, name]);
        if (role === "RESEARCH") added = newlyAdded(before.RESEARCH, after);
        else peAfter = after;
        changes.push({ field, from: listText(list), to: listText(after) });
      }
      // SPEC §7.5: the first PE assignee moves Not Assigned → Call Pending (Research alone doesn't). Never back.
      if (peAfter.length && movesToCallPending(c, peAfter)) {
        await tx.company.update({ where: { id: c.id }, data: { stage: "CALL_PENDING" } });
        changes.push({ field: "stage", from: fmtStage("NOT_ASSIGNED"), to: fmtStage("CALL_PENDING") });
      }
      return record(tx, c, caller.userId, changes, unchanged);
    });
    notifyResearchAssigned(cid, added, caller.userId); // SPEC §15.8, after the save, as on the dashboard
    return out(r);
  },
});

// ─── set_stage ───────────────────────────────────────────────────────────────

const stageInput = z.object({ deal, stage: z.enum(STAGES).describe("One of the Pipeline stages") });

const setStage = write({
  name: "set_stage",
  title: "Set a deal's stage",
  description: `${CHANGES} Sets the stage of one Pipeline deal: NOT_ASSIGNED, CALL_PENDING, INTERNAL_DISCUSSION, SCUTTLEBUTT, ALLOCATION or DUE_DILIGENCE. ${SAME}`,
  input: stageInput,
  readOnly: false,
  async run({ deal: d, stage }: z.output<typeof stageInput>, caller: Caller) {
    return out(
      await db.$transaction(async (tx) => {
        const c = await findDeal(tx, d);
        if (c.status !== "PIPELINE") throw new UserError("Restore the company to the pipeline to change its stage.");
        if (c.stage === stage) return record(tx, c, caller.userId, [], [noChange("Stage", fmtStage(stage))]);
        await tx.company.update({ where: { id: c.id }, data: { stage } });
        return record(tx, c, caller.userId, [{ field: "stage", from: fmtStage(c.stage), to: fmtStage(stage) }], []);
      }),
    );
  },
});

// ─── set_sector_theme ────────────────────────────────────────────────────────

const sectorThemeInput = z
  .object({
    deal,
    sector: text(80).optional().describe("An existing sector's name"),
    sub_sector: text(120).optional().describe("A sub-sector already used on a deal in that sector"),
    theme: text(120).optional().describe("A theme of the current thesis: its code (e.g. T06) or its name"),
  })
  .refine((v) => !!v.sector || !!v.sub_sector || !!v.theme, "Give sector, sub_sector, theme or any of them");

const setSectorTheme = write({
  name: "set_sector_theme",
  title: "Set a deal's sector, sub-sector or theme",
  description: `${CHANGES} Sets any of a deal's sector, sub-sector and theme, from existing values only: an unknown value is refused with the valid ones listed, and nothing changes. A sub-sector must already be used in the deal's (new) sector. ${SAME}`,
  input: sectorThemeInput,
  readOnly: false,
  async run({ deal: d, sector, sub_sector, theme }: z.output<typeof sectorThemeInput>, caller: Caller) {
    const themes = theme ? companyThemes(themeOptions(await currentThesis())) : [];
    return out(
      await db.$transaction(async (tx) => {
        const c = await findDeal(tx, d);
        // Every value is checked before anything is written.
        let s: { id: string; name: string } | null = null;
        if (sector) {
          const all = await tx.sector.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: "asc" } });
          s = pick(all, sector, (o) => [o.name]);
          if (!s) throw new UserError(choose("sector", sector, all.map((o) => o.name)));
        }
        const sectorId = s?.id ?? c.sectorId;
        let sub: string | null = null;
        if (sub_sector) {
          if (!sectorId) throw new UserError("This deal has no sector yet: give the sector too.");
          const used = await tx.company.findMany({ where: { sectorId, subSector: { not: null } }, select: { subSector: true }, distinct: ["subSector"], orderBy: { subSector: "asc" } });
          const names = [...new Set(used.map((u) => u.subSector ?? "").filter(Boolean))];
          sub = pick(names, sub_sector, (o) => [o]);
          if (!sub) throw new UserError(choose(`sub-sector in ${s?.name ?? c.sector?.name ?? "this sector"}`, sub_sector, names));
        }
        let t: { code: string; name: string } | null = null;
        if (theme) {
          t = pick(themes, theme, (o) => [o.code, o.name, `${o.code} ${o.name}`]);
          if (!t) throw new UserError(choose("theme", theme, themes.map((o) => `${o.code} ${o.name}`)));
        }

        const data: Record<string, unknown> = {};
        const changes: Changed[] = [];
        const unchanged: string[] = [];
        if (s) {
          if (s.id === c.sectorId) unchanged.push(noChange("Sector", s.name));
          else {
            Object.assign(data, { sectorId: s.id, sectorEdited: true });
            changes.push({ field: "sector", from: c.sector?.name ?? null, to: s.name });
          }
        }
        if (sub) {
          if (sub === c.subSector) unchanged.push(noChange("Sub-sector", sub));
          else {
            Object.assign(data, { subSector: sub, subSectorEdited: true });
            changes.push({ field: "subSector", from: c.subSector, to: sub });
          }
        }
        if (t) {
          const themeName = (code: string | null) => (code ? `${code} ${themes.find((o) => o.code === code)?.name ?? ""}`.trim() : null);
          if (t.code === c.themeCode) unchanged.push(noChange("Theme", themeName(t.code)));
          else {
            Object.assign(data, { themeCode: t.code, themeEdited: true });
            changes.push({ field: "theme", from: themeName(c.themeCode), to: themeName(t.code) });
          }
        }
        if (changes.length) await tx.company.update({ where: { id: c.id }, data });
        return record(tx, c, caller.userId, changes, unchanged);
      }),
    );
  },
});

// ─── add_update ──────────────────────────────────────────────────────────────

const updateInput = z.object({ deal, text: text(1000).describe("The update, up to 1,000 characters") });

const addUpdate = write({
  name: "add_update",
  title: "Add an update to a deal",
  description: `${CHANGES} Adds a short text update to a deal, shown like any other: a comment on a Pipeline or Rejected deal, a company update (dated today) on an Invested one. Adding the same text as the deal's latest update from you changes nothing. Returns the deal and the update.`,
  input: updateInput,
  readOnly: false,
  async run({ deal: d, text: t }: z.output<typeof updateInput>, caller: Caller) {
    return out(
      await db.$transaction(async (tx) => {
        const c = await findDeal(tx, d);
        const invested = c.status === "INVESTED";
        const latest = invested
          ? await tx.companyUpdate.findFirst({ where: { companyId: c.id, createdById: caller.userId }, orderBy: { createdAt: "desc" }, select: { text: true } })
          : await tx.comment.findFirst({ where: { companyId: c.id, authorId: caller.userId }, orderBy: { createdAt: "desc" }, select: { text: true } });
        const field = invested ? "Company update" : "Comment";
        if (latest?.text === t) return { deal: c.name, dealId: c.id, changed: false, changes: [], message: `No change: this ${field.toLowerCase()} is already the deal's latest from you.` };
        if (invested) await tx.companyUpdate.create({ data: { companyId: c.id, date: new Date(todayISO() + "T00:00:00Z"), text: t, createdById: caller.userId } });
        else await tx.comment.create({ data: { companyId: c.id, text: t, authorId: caller.userId } });
        await audit(tx, c.id, caller.userId, [{ note: `Added ${invested ? "a company update" : "a comment"} ${VIA_CLAUDE}: ${shortText(t)}` }]);
        return { deal: c.name, dealId: c.id, changed: true, changes: [{ field, from: null, to: t }], message: `${field} added to ${c.name}, ${VIA_CLAUDE}.` };
      }),
    );
  },
});

/** The write tools (SPEC §18.4.2), in the order Claude sees them. Owner only; never offered to Ask. */
export const WRITE_TOOLS: readonly ToolDef[] = [setPriority, assign, setStage, setSectorTheme, addUpdate];
