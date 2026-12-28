"use server";

// Funding tracker. SPEC §15.16, §15.16.1, §15.16.2.
import { z } from "zod";
import { audit } from "@/lib/server/company";
import { currentUser, requireFundingViewer, requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { DEAL_KINDS, fundingKey, stageFor } from "@/lib/domain/funding";
import { fundingPeriodZ } from "@/lib/domain/fundingRange";
import { activeSectors, BUSINESS_MODELS, liveSubs, otherSub, REGIONS, subKey } from "@/lib/domain/fundingTaxonomy";
import { applyProposal, dismissProposal, loadTaxonomy, lockItem, mergeSubSectors, renameSubSector, settleSuggestion } from "@/lib/funding/taxonomy";
import { buildView, type FundingView } from "@/lib/funding/view";
import { run, runRead, UserError } from "@/lib/server/action";

export type { FundingPeriod, FundingView } from "@/lib/funding/view";

// A month, a week, or a range (SPEC §15.16.2).
const PERIOD = fundingPeriodZ;
const REGION = z.enum(REGIONS);
const ID = z.string().min(1).max(40);

async function viewFor(period: string | null, region: string): Promise<FundingView> {
  const { shareable } = await requireFundingViewer();
  const me = shareable ? null : await currentUser();
  return buildView(period === null ? null : PERIOD.parse(period), REGION.parse(region), { shareable, isAdmin: me?.role === "ADMIN" });
}

export async function getFunding(period: string | null, region: string = "IN") {
  return runRead<FundingView>(async () => viewFor(period, region));
}

const patch = z
  .object({
    company: z.string().trim().min(1).max(80),
    sector: z.string().trim().min(1).max(60),
    subSector: z.string().trim().min(1).max(60).nullable(),
    businessModel: z.enum(BUSINESS_MODELS).nullable(),
    kind: z.enum(DEAL_KINDS),
    amountUsdM: z.number().positive().max(100_000).nullable(),
    round: z.string().trim().min(1).max(40),
    lead: z.string().trim().max(80).nullable(),
    hidden: z.boolean(),
  })
  .partial();

/** A correction by the team. The deal is then marked edited, so later reads only add sources to it. */
export async function updateFundingDeal(id: string, data: z.input<typeof patch>, period: string, region: string = "IN") {
  return run<FundingView>(async () => {
    const me = await requireRole();
    const p = patch.parse(data);
    const dealId = ID.parse(id);
    // Sector and sub-sector must be on the current list (SPEC §15.16.1).
    let tags = {};
    if (p.sector !== undefined || p.subSector !== undefined) {
      const t = await loadTaxonomy();
      const cur = p.sector === undefined ? await db.fundingDeal.findUnique({ where: { id: dealId }, select: { sector: true } }) : null;
      const sector = p.sector ?? cur?.sector ?? "";
      if (!activeSectors(t).some((s) => s.name === sector)) throw new UserError("Pick a sector from the list.");
      const sub = p.subSector ? liveSubs(t, sector).find((s) => subKey(s.name) === subKey(p.subSector ?? "")) : undefined;
      if (p.subSector && !sub) throw new UserError("Pick a sub-sector from the list for that sector.");
      tags = { sector, subSector: sub ? sub.name : otherSub(sector) };
    }
    const extra = {
      ...tags,
      ...(p.company ? { key: fundingKey(p.company) } : {}),
      ...(p.round ? { stage: stageFor(p.round) } : {}),
      ...(p.lead !== undefined ? { lead: p.lead || null } : {}),
    };
    // An edit by a person also settles a hold (SPEC §15.16.3, "Fix").
    const was = await db.fundingDeal.findUnique({ where: { id: dealId }, select: { held: true } });
    const r = await db.fundingDeal.updateMany({ where: { id: dealId }, data: { ...p, ...extra, edited: true, held: null, ...(was?.held ? { checkedAt: new Date() } : {}) } });
    if (!r.count) throw new UserError("That deal no longer exists. Reload the page.");
    if (was?.held) await db.$transaction((tx) => audit(tx, null, me.id, [{ note: `Funding round ${dealId} hold settled by an edit (was: ${was.held})` }]));
    return viewFor(PERIOD.parse(period), region);
  });
}

/** "Looks right" on a held round (SPEC §15.16.3): the hold is cleared for good and the round counts again. */
export async function clearFundingHold(id: string, period: string, region: string = "IN") {
  return run<FundingView>(async () => {
    const me = await requireRole();
    const dealId = ID.parse(id);
    const row = await db.fundingDeal.findUnique({ where: { id: dealId }, select: { held: true } });
    if (!row) throw new UserError("That deal no longer exists. Reload the page.");
    if (row.held)
      await db.$transaction(async (tx) => {
        await tx.fundingDeal.update({ where: { id: dealId }, data: { held: null, checkedAt: new Date() } });
        await audit(tx, null, me.id, [{ note: `Funding round ${dealId} hold cleared: looks right (was: ${row.held})` }]);
      });
    return viewFor(PERIOD.parse(period), region);
  });
}

/**
 * "Same company" on a near-duplicate pair (Prompt 19.1): the second row's sources join the first, and the second is
 * left out of every figure. Both are marked checked. Audit-logged.
 */
export async function mergeFundingDuplicate(keepId: string, dropId: string, period: string, region: string = "IN") {
  return run<FundingView>(async () => {
    const me = await requireRole();
    const keep = ID.parse(keepId);
    const drop = ID.parse(dropId);
    if (keep === drop) throw new UserError("Pick two different rounds.");
    const [k, d] = await Promise.all([db.fundingDeal.findUnique({ where: { id: keep }, select: { sources: true } }), db.fundingDeal.findUnique({ where: { id: drop }, select: { sources: true } })]);
    if (!k || !d) throw new UserError("That deal no longer exists. Reload the page.");
    const sources = [...((k.sources as unknown[]) ?? []), ...((d.sources as unknown[]) ?? [])];
    const now = new Date();
    await db.$transaction(async (tx) => {
      await tx.fundingDeal.update({ where: { id: keep }, data: { sources: sources as object[], checkedAt: now } });
      await tx.fundingDeal.update({ where: { id: drop }, data: { hidden: true, edited: true, held: null, checkedAt: now } });
      await audit(tx, null, me.id, [{ note: `Funding round ${drop} merged into ${keep}: same company` }]);
    });
    return viewFor(PERIOD.parse(period), region);
  });
}

/** "Not the same" on a near-duplicate pair (Prompt 19.1): both rows are marked checked and not flagged again. */
export async function dismissFundingDuplicate(aId: string, bId: string, period: string, region: string = "IN") {
  return run<FundingView>(async () => {
    const me = await requireRole();
    const ids = [ID.parse(aId), ID.parse(bId)];
    await db.$transaction(async (tx) => {
      await tx.fundingDeal.updateMany({ where: { id: { in: ids } }, data: { checkedAt: new Date() } });
      await audit(tx, null, me.id, [{ note: `Funding rounds ${ids.join(" and ")}: not the same company` }]);
    });
    return viewFor(PERIOD.parse(period), region);
  });
}

// ─── Sub-sectors and sector proposals (SPEC §15.16.1) ───

const after = (period: string, region: string) => viewFor(PERIOD.parse(period), region);

/** Accept or reject a re-tag suggestion on an edited round (any editor). */
export async function settleFundingSuggestion(dealId: string, accept: boolean, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole();
    await settleSuggestion(ID.parse(dealId), z.boolean().parse(accept), me.id);
    return after(period, region);
  });
}

export async function applyFundingProposal(id: string, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole("ADMIN");
    await applyProposal(ID.parse(id), me.id);
    return after(period, region);
  });
}

export async function dismissFundingProposal(id: string, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole("ADMIN");
    await dismissProposal(ID.parse(id), me.id);
    return after(period, region);
  });
}

export async function lockFundingItem(kind: "sector" | "sub", id: string, locked: boolean, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole("ADMIN");
    await lockItem(z.enum(["sector", "sub"]).parse(kind), ID.parse(id), z.boolean().parse(locked), me.id);
    return after(period, region);
  });
}

export async function renameFundingSubSector(id: string, name: string, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole("ADMIN");
    await renameSubSector(ID.parse(id), z.string().trim().min(1).max(60).parse(name), me.id);
    return after(period, region);
  });
}

export async function mergeFundingSubSectors(fromId: string, intoId: string, period: string, region: string) {
  return run<FundingView>(async () => {
    const me = await requireRole("ADMIN");
    await mergeSubSectors(ID.parse(fromId), ID.parse(intoId), me.id);
    return after(period, region);
  });
}
