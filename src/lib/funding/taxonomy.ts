import "server-only";
import { systemUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { planSector, nameSubSectors, type RoundBrief } from "@/lib/ai/fundingTaxonomy";
import { aiUsage } from "@/lib/ai/provider";
import { todayISO } from "@/lib/domain/dates";
import {
  activeSectors,
  checkNewNames,
  changesLeft,
  isOtherSub,
  liveSubs,
  NEW_DAYS,
  NEW_SECTOR_ICON,
  nextFreeToken,
  normSubSector,
  OTHER,
  otherSub,
  reasonFor,
  resolveSector,
  resolveSub,
  REVIEW,
  reviewTaxonomy,
  SEED_TAXONOMY,
  seedTaxonomy,
  sentenceCase,
  subKey,
  type ReviewChange,
  type ReviewDeal,
  type Taxonomy,
} from "@/lib/domain/fundingTaxonomy";
import { audit } from "@/lib/server/company";
import { UserError } from "@/lib/server/action";

// Funding sectors and sub-sectors (SPEC §15.16.1): loading, seeding, the monthly review and the Admin changes.
// Logs counts, ids, tokens and cost only: never company names or AI output.

const day = (iso: string) => new Date(iso + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(day(s).getTime() + n * 86_400_000));
const errCode = (e: unknown) => (e as { status?: number }).status ?? (e as Error).message?.slice(0, 40);

/** The taxonomy as stored; the seed list (not saved) when the tables are still empty. */
export async function loadTaxonomy(): Promise<Taxonomy> {
  const [sectors, subs] = await Promise.all([db.fundingSector.findMany(), db.fundingSubSector.findMany()]);
  if (!sectors.length) return seedTaxonomy();
  return {
    sectors: sectors.map((s) => ({ id: s.id, name: s.name, slug: s.slug, icon: s.icon, status: s.status, mergedInto: s.mergedInto, locked: s.locked, order: s.order })),
    subs: subs.map((s) => ({ id: s.id, name: s.name, sectorId: s.sectorId, status: s.status, mergedInto: s.mergedInto, parentId: s.parentId, locked: s.locked, firstSeen: iso(s.firstSeen), createdBy: s.createdBy })),
  };
}

/** Seeds the 14 sectors plus "Other" and their sub-sectors once, when the table is empty (startup and the seed). */
export async function ensureFundingTaxonomy(): Promise<number> {
  if (await db.fundingSector.count()) return 0;
  const today = todayISO();
  await db.$transaction(async (tx) => {
    for (const [i, s] of SEED_TAXONOMY.entries()) {
      const sec = await tx.fundingSector.create({ data: { name: s.name, slug: s.slug, icon: s.icon, order: s.name === OTHER ? 1000 : i, locked: s.name === OTHER } });
      await tx.fundingSubSector.createMany({
        data: [...s.subs, otherSub(s.name)].map((name) => ({ name, sectorId: sec.id, status: "ACTIVE", locked: isOtherSub(name), firstSeen: day(today), createdBy: "SEED" })),
        skipDuplicates: true,
      });
    }
  });
  console.log(`[funding] taxonomy seeded: ${SEED_TAXONOMY.length} sectors`);
  return SEED_TAXONOMY.length;
}

async function claim(key: string): Promise<boolean> {
  const r = await db.appSetting.createMany({ data: [{ key, value: new Date().toISOString() }], skipDuplicates: true });
  return r.count > 0;
}

type Lite = ReviewDeal & { company: string; what: string | null; businessModel: string | null };

/** Tagged, visible equity rounds of both regions from the last 6 months, with current names. */
async function reviewDeals(t: Taxonomy, today: string): Promise<Lite[]> {
  const rows = await db.fundingDeal.findMany({
    where: { kind: "EQUITY", hidden: false, origin: { not: "FORM_D" }, subSector: { not: null }, date: { gte: day(addDays(today, -183)) } },
    select: { id: true, sector: true, subSector: true, date: true, edited: true, company: true, what: true, businessModel: true },
  });
  return rows.map((r) => {
    const sector = resolveSector(r.sector, t);
    return { id: r.id, sector, subSector: resolveSub(sector, r.subSector, t) ?? otherSub(sector), date: iso(r.date), edited: r.edited, company: r.company, what: r.what, businessModel: r.businessModel };
  });
}

/** On the 1st after 10:00 IST, once a month. */
export async function taxonomyTick(today: string, hour: number): Promise<void> {
  if (today.slice(8) !== "01" || hour < 10) return;
  if (!(await claim(`funding:taxonomy:${today.slice(0, 7)}`))) return;
  try {
    await runReview(today);
  } catch (e) {
    console.error("[funding] taxonomy review failed", errCode(e));
  }
}

/** The monthly review (SPEC §15.16.1). Returns how many changes were applied and proposed. */
export async function runReview(today: string): Promise<{ applied: number; proposed: number }> {
  const costBefore = aiUsage.costUsd;
  const tokensBefore = aiUsage.tokensIn + aiUsage.tokensOut;
  const month = today.slice(0, 7);
  // NEW sub-sectors older than 60 days become ACTIVE.
  await db.fundingSubSector.updateMany({ where: { status: "NEW", firstSeen: { lt: day(addDays(today, -NEW_DAYS)) } }, data: { status: "ACTIVE" } });
  const t = await loadTaxonomy();
  const deals = await reviewDeals(t, today);
  const done = await db.fundingTaxonomyChange.count({ where: { month, kind: { not: "SECTOR_PROPOSAL" }, appliedAt: { not: null } } });
  const all = reviewTaxonomy(t, deals, today);
  const changes = all.filter((c) => c.kind !== "SECTOR_PROPOSAL").slice(0, changesLeft(done));
  const proposals = all.filter((c) => c.kind === "SECTOR_PROPOSAL");

  // One cheap call per sector with a split or an addition, to name the new sub-sectors and assign rounds.
  const named = new Map<string, Awaited<ReturnType<typeof nameSubSectors>>>();
  for (const sector of new Set(changes.filter((c) => c.kind === "SPLIT" || c.kind === "ADD").map((c) => c.sector))) {
    const splits = changes.flatMap((c) => (c.kind === "SPLIT" && c.sector === sector ? [c.sub] : []));
    const adding = changes.some((c) => c.kind === "ADD" && c.sector === sector);
    const since3 = addDays(today, -91);
    const since60 = addDays(today, -REVIEW.addDays);
    const pick = (f: (d: Lite) => boolean): RoundBrief[] => deals.filter(f).map((d) => ({ id: d.id, company: d.company, what: d.what }));
    try {
      named.set(
        sector,
        await nameSubSectors({
          sector,
          existing: liveSubs(t, sector).map((s) => s.name),
          splits: splits.map((sub) => ({ sub, rounds: pick((d) => d.sector === sector && d.subSector === sub && d.date >= since3) })),
          add: adding ? pick((d) => d.sector === sector && d.subSector === otherSub(sector) && d.date >= since60) : null,
        }),
      );
    } catch (e) {
      console.error("[funding] taxonomy naming failed", errCode(e)); // those changes wait for next month
    }
  }

  const me = await systemUser();
  let applied = 0;
  await db.$transaction(async (tx) => {
    const subId = (sector: string, name: string) => {
      const sec = t.sectors.find((s) => s.name === sector);
      return t.subs.find((s) => s.sectorId === sec?.id && s.name === name);
    };
    const secId = (sector: string) => t.sectors.find((s) => s.name === sector)?.id;
    /** Non-edited rounds re-tagged; edited ones get a suggestion. Returns how many moved. */
    const retag = async (ids: string[], sector: string, sub: string, changeId: string) => {
      const ds = deals.filter((d) => ids.includes(d.id));
      const plain = ds.filter((d) => !d.edited).map((d) => d.id);
      if (plain.length) await tx.fundingDeal.updateMany({ where: { id: { in: plain } }, data: { sector, subSector: sub } });
      for (const d of ds.filter((x) => x.edited)) await tx.fundingDeal.update({ where: { id: d.id }, data: { suggestion: { sector, subSector: sub, businessModel: d.businessModel, changeId } } });
      return ds.length;
    };
    const record = (c: ReviewChange, from: string[], to: string[]) =>
      tx.fundingTaxonomyChange.create({ data: { month, kind: c.kind, from, to, reason: reasonFor(c), appliedAt: new Date(), appliedBy: "REVIEW" } });

    for (const c of changes) {
      const sid = secId(c.sector);
      if (!sid) continue;
      if (c.kind === "RETIRE") {
        const s = subId(c.sector, c.sub);
        if (!s || s.locked) continue;
        await tx.fundingSubSector.update({ where: { id: s.id }, data: { status: "RETIRED" } });
        await record(c, [c.sub], []);
        applied++;
      } else if (c.kind === "MERGE") {
        const a = subId(c.sector, c.from);
        const b = subId(c.sector, c.into);
        if (!a || !b || a.locked || b.locked) continue;
        await tx.fundingSubSector.update({ where: { id: a.id }, data: { status: "MERGED", mergedInto: b.id } });
        const ch = await record(c, [c.from], [c.into]);
        const moved = await retag(deals.filter((d) => d.sector === c.sector && d.subSector === c.from).map((d) => d.id), c.sector, c.into, ch.id);
        await tx.fundingTaxonomyChange.update({ where: { id: ch.id }, data: { roundsMoved: moved } });
        applied++;
      } else if (c.kind === "SPLIT") {
        const s = subId(c.sector, c.sub);
        const plan = named.get(c.sector)?.splits.find((x) => x.sub === c.sub);
        const names = plan ? checkNewNames(plan.names, liveSubs(t, c.sector).filter((x) => x.name !== c.sub).map((x) => x.name)) : null;
        if (!s || s.locked || !plan || !names || names.length !== 2) continue;
        const created = [];
        for (const n of names) created.push(await tx.fundingSubSector.create({ data: { name: n, sectorId: sid, status: "NEW", parentId: s.id, firstSeen: day(today), createdBy: "REVIEW" } }));
        // Older rounds not assigned follow the first new name.
        await tx.fundingSubSector.update({ where: { id: s.id }, data: { status: "MERGED", mergedInto: created[0].id } });
        const ch = await record(c, [c.sub], names);
        let moved = 0;
        for (const n of names) {
          const ids = plan.assign.filter((a) => normSubSector(a.name) === n).map((a) => a.id);
          moved += await retag(ids.filter((id) => deals.some((d) => d.id === id && d.sector === c.sector && d.subSector === c.sub)), c.sector, n, ch.id);
        }
        await tx.fundingTaxonomyChange.update({ where: { id: ch.id }, data: { roundsMoved: moved } });
        applied++;
      } else if (c.kind === "ADD") {
        const plan = named.get(c.sector)?.add;
        const names = plan ? checkNewNames([plan.name], liveSubs(t, c.sector).map((x) => x.name)) : null;
        const ids = (plan?.ids ?? []).filter((id) => deals.some((d) => d.id === id && d.sector === c.sector && d.subSector === otherSub(c.sector)));
        if (!names || ids.length < REVIEW.addMin) continue; // no shared theme: nothing added
        await tx.fundingSubSector.create({ data: { name: names[0], sectorId: sid, status: "NEW", firstSeen: day(today), createdBy: "REVIEW" } });
        const ch = await record(c, [otherSub(c.sector)], names);
        const moved = await retag(ids, c.sector, names[0], ch.id);
        await tx.fundingTaxonomyChange.update({ where: { id: ch.id }, data: { roundsMoved: moved } });
        applied++;
      }
    }
    for (const p of proposals) {
      if (p.kind !== "SECTOR_PROPOSAL") continue;
      const open = await tx.fundingTaxonomyChange.findFirst({ where: { kind: "SECTOR_PROPOSAL", appliedAt: null, appliedBy: null, from: { equals: [p.type, p.sector] } } });
      if (!open) await tx.fundingTaxonomyChange.create({ data: { month, kind: "SECTOR_PROPOSAL", from: [p.type, p.sector], to: [], reason: reasonFor(p) } });
    }
    if (applied) await audit(tx, null, me.id, [{ note: `Funding sub-sector review ${month}: ${applied} changes applied` }]);
  });
  const tokens = aiUsage.tokensIn + aiUsage.tokensOut - tokensBefore;
  console.log(`[funding] taxonomy ${month}: ${applied} applied, ${proposals.length} proposed, ${tokens} tokens, US$${(aiUsage.costUsd - costBefore).toFixed(3)}`);
  return { applied, proposed: proposals.length };
}

// ─── Admin changes (called from actions/fundingTaxonomy.ts after requireRole) ───

const count6 = (deals: Lite[], sector: string, sub?: string) => deals.filter((d) => d.sector === sector && (sub === undefined || d.subSector === sub)).length;

/** Applies a sector proposal: one model call plans it; code checks it against the guardrails. */
export async function applyProposal(id: string, actorId: string): Promise<void> {
  const p = await db.fundingTaxonomyChange.findUnique({ where: { id } });
  if (!p || p.kind !== "SECTOR_PROPOSAL") throw new UserError("That proposal no longer exists. Reload the page.");
  if (p.appliedAt || p.appliedBy) throw new UserError("That proposal was already dealt with.");
  const [type, sector] = p.from as [string, string];
  if (type !== "SPLIT" && type !== "MERGE" && type !== "NEW") throw new UserError("That proposal can't be applied.");
  const today = todayISO();
  const t = await loadTaxonomy();
  const active = activeSectors(t);
  const sec = active.find((s) => s.name === sector);
  if (!sec) throw new UserError(`${sector} is no longer a sector.`);
  if (sec.locked && sector !== OTHER) throw new UserError(`${sector} is locked.`);
  if (type !== "MERGE" && active.length >= REVIEW.maxSectors) throw new UserError(`There are already ${REVIEW.maxSectors} sectors.`);
  if (type === "MERGE" && active.length <= REVIEW.minSectors) throw new UserError(`There must be at least ${REVIEW.minSectors} sectors.`);
  const deals = await reviewDeals(t, today);
  const subs = liveSubs(t, sector);
  const costBefore = aiUsage.costUsd;
  const plan = await planSector({
    type,
    sector,
    sectors: active.map((s) => s.name),
    subs: subs.map((s) => ({ name: s.name, rounds: count6(deals, sector, s.name) })),
    rounds: type === "NEW" ? deals.filter((d) => d.sector === OTHER).slice(0, 200).map((d) => ({ id: d.id, company: d.company, what: d.what })) : [],
  });

  await db.$transaction(async (tx) => {
    let moved = 0;
    let to: string[] = [];
    const newSector = async (rawName: string | null) => {
      const name = rawName ? sentenceCase(rawName.replace(/\s+/g, " ").trim()) : "";
      if (!name || name.split(" ").length > 5 || /^other\b/i.test(name) || t.sectors.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new UserError("The suggested sector name didn't pass the checks. Try again.");
      const slug = nextFreeToken(t.sectors.map((s) => s.slug));
      if (!slug) throw new UserError("No colour is left for a new sector.");
      const created = await tx.fundingSector.create({ data: { name, slug, icon: NEW_SECTOR_ICON, order: Math.max(0, ...active.filter((s) => s.name !== OTHER).map((s) => s.order)) + 1 } });
      await tx.fundingSubSector.create({ data: { name: otherSub(name), sectorId: created.id, locked: true, firstSeen: day(today), createdBy: actorId } });
      return created;
    };
    const retag = async (ids: string[], toSector: string, sub: (d: Lite) => string) => {
      for (const d of deals.filter((x) => ids.includes(x.id))) {
        if (d.edited) await tx.fundingDeal.update({ where: { id: d.id }, data: { suggestion: { sector: toSector, subSector: sub(d), businessModel: d.businessModel, changeId: p.id } } });
        else await tx.fundingDeal.update({ where: { id: d.id }, data: { sector: toSector, subSector: sub(d) } });
        moved++;
      }
    };
    if (type === "SPLIT") {
      const moving = subs.filter((s) => !isOtherSub(s.name) && plan.moveSubs.some((m) => subKey(m) === subKey(s.name)));
      const staying = subs.filter((s) => !isOtherSub(s.name) && !moving.includes(s));
      if (!moving.length || !staying.length) throw new UserError("The plan would leave one side empty. Try again.");
      const created = await newSector(plan.name);
      for (const s of moving) await tx.fundingSubSector.update({ where: { id: s.id }, data: { sectorId: created.id } });
      await retag(deals.filter((d) => d.sector === sector && moving.some((s) => s.name === d.subSector)).map((d) => d.id), created.name, (d) => d.subSector);
      to = [sector, created.name];
    } else if (type === "MERGE") {
      const target = active.find((s) => s.name === plan.target && s.name !== sector && s.name !== OTHER);
      if (!target) throw new UserError("The plan named no sector to join. Try again.");
      const targetNamed = liveSubs(t, target.name).filter((s) => !isOtherSub(s.name));
      const incoming = subs.filter((s) => !isOtherSub(s.name) && !targetNamed.some((x) => subKey(x.name) === subKey(s.name)));
      if (targetNamed.length + incoming.length > REVIEW.maxSubs) throw new UserError(`${target.name} would have more than ${REVIEW.maxSubs} sub-sectors. Merge some first.`);
      const targetOther = liveSubs(t, target.name).find((s) => s.name === otherSub(target.name));
      for (const s of subs) {
        const same = targetNamed.find((x) => subKey(x.name) === subKey(s.name)) ?? (isOtherSub(s.name) ? targetOther : undefined);
        if (same) await tx.fundingSubSector.update({ where: { id: s.id }, data: { status: "MERGED", mergedInto: same.id } });
        else await tx.fundingSubSector.update({ where: { id: s.id }, data: { sectorId: target.id } });
      }
      await tx.fundingSector.update({ where: { id: sec.id }, data: { status: "MERGED", mergedInto: target.id } });
      await retag(deals.filter((d) => d.sector === sector).map((d) => d.id), target.name, (d) => (isOtherSub(d.subSector) ? otherSub(target.name) : d.subSector));
      to = [target.name];
    } else {
      const ids = plan.ids.filter((x) => deals.some((d) => d.id === x && d.sector === OTHER));
      if (ids.length < REVIEW.addMin) throw new UserError("Fewer than 5 rounds share a theme. Dismiss it or try again next month.");
      const created = await newSector(plan.name);
      await retag(ids, created.name, () => otherSub(created.name));
      to = [created.name];
    }
    await tx.fundingTaxonomyChange.update({ where: { id: p.id }, data: { to, roundsMoved: moved, appliedAt: new Date(), appliedBy: actorId } });
    await audit(tx, null, actorId, [{ note: `Funding sector proposal applied (${type}): ${sector} → ${to.join(", ")}, ${moved} rounds` }]);
  });
  console.log(`[funding] proposal ${id} applied, US$${(aiUsage.costUsd - costBefore).toFixed(3)}`);
}

export async function dismissProposal(id: string, actorId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const r = await tx.fundingTaxonomyChange.updateMany({ where: { id, kind: "SECTOR_PROPOSAL", appliedAt: null, appliedBy: null }, data: { appliedBy: `DISMISSED:${actorId}` } });
    if (!r.count) throw new UserError("That proposal was already dealt with. Reload the page.");
    await audit(tx, null, actorId, [{ note: `Funding sector proposal ${id} dismissed` }]);
  });
}

export async function lockItem(kind: "sector" | "sub", id: string, locked: boolean, actorId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const row = kind === "sector" ? await tx.fundingSector.findUnique({ where: { id } }) : await tx.fundingSubSector.findUnique({ where: { id } });
    if (!row) throw new UserError("That no longer exists. Reload the page.");
    if (kind === "sub" && isOtherSub(row.name)) throw new UserError("Other sub-sectors are always locked.");
    if (kind === "sector") await tx.fundingSector.update({ where: { id }, data: { locked } });
    else await tx.fundingSubSector.update({ where: { id }, data: { locked } });
    await audit(tx, null, actorId, [{ field: `funding ${kind} lock: ${row.name}`, from: String(!locked), to: String(locked) }]);
  });
}

export async function renameSubSector(id: string, raw: string, actorId: string): Promise<void> {
  const name = normSubSector(raw);
  if (!name || isOtherSub(name)) throw new UserError("Use at most 5 words, and not a name starting with Other.");
  await db.$transaction(async (tx) => {
    const s = await tx.fundingSubSector.findUnique({ where: { id }, include: { sector: true } });
    if (!s || (s.status !== "ACTIVE" && s.status !== "NEW")) throw new UserError("That sub-sector no longer exists. Reload the page.");
    if (isOtherSub(s.name)) throw new UserError("Other sub-sectors keep their name.");
    const clash = await tx.fundingSubSector.findMany({ where: { sectorId: s.sectorId, id: { not: id } }, select: { name: true } });
    if (clash.some((c) => subKey(c.name) === subKey(name))) throw new UserError(`${s.sector.name} already has ${name}.`);
    await tx.fundingSubSector.update({ where: { id }, data: { name } });
    // Every round under the old name follows (the same sub-sector, renamed).
    await tx.fundingDeal.updateMany({ where: { sector: s.sector.name, subSector: s.name }, data: { subSector: name } });
    await audit(tx, null, actorId, [{ field: `funding sub-sector name (${s.sector.name})`, from: s.name, to: name }]);
  });
}

export async function mergeSubSectors(fromId: string, intoId: string, actorId: string): Promise<void> {
  if (fromId === intoId) throw new UserError("Pick two different sub-sectors.");
  await db.$transaction(async (tx) => {
    const [a, b] = await Promise.all([tx.fundingSubSector.findUnique({ where: { id: fromId }, include: { sector: true } }), tx.fundingSubSector.findUnique({ where: { id: intoId } })]);
    if (!a || !b || a.sectorId !== b.sectorId) throw new UserError("Both sub-sectors must be in the same sector.");
    if (a.locked || b.locked) throw new UserError("A locked sub-sector can't be merged.");
    if (![a.status, b.status].every((s) => s === "ACTIVE" || s === "NEW")) throw new UserError("That sub-sector no longer exists. Reload the page.");
    const left = await tx.fundingSubSector.count({ where: { sectorId: a.sectorId, status: { in: ["ACTIVE", "NEW"] }, locked: false } });
    if (left - 1 < REVIEW.minSubs) throw new UserError(`${a.sector.name} needs at least ${REVIEW.minSubs} sub-sectors.`);
    await tx.fundingSubSector.update({ where: { id: a.id }, data: { status: "MERGED", mergedInto: b.id } });
    const plain = await tx.fundingDeal.updateMany({ where: { sector: a.sector.name, subSector: a.name, edited: false }, data: { subSector: b.name } });
    const edited = await tx.fundingDeal.findMany({ where: { sector: a.sector.name, subSector: a.name, edited: true }, select: { id: true, businessModel: true } });
    for (const d of edited) await tx.fundingDeal.update({ where: { id: d.id }, data: { suggestion: { sector: a.sector.name, subSector: b.name, businessModel: d.businessModel, changeId: null } } });
    await tx.fundingTaxonomyChange.create({ data: { month: todayISO().slice(0, 7), kind: "MERGE", from: [a.name], to: [b.name], roundsMoved: plain.count + edited.length, reason: `Merged by hand in ${a.sector.name}.`, appliedAt: new Date(), appliedBy: actorId } });
    await audit(tx, null, actorId, [{ note: `Funding sub-sectors merged in ${a.sector.name}: ${a.name} into ${b.name}` }]);
  });
}

/** A suggestion on an edited round: accept writes it, reject clears it. */
export async function settleSuggestion(dealId: string, accept: boolean, actorId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const d = await tx.fundingDeal.findUnique({ where: { id: dealId }, select: { suggestion: true, sector: true, subSector: true, businessModel: true, company: true } });
    const s = d?.suggestion as { sector?: unknown; subSector?: unknown; businessModel?: unknown } | null | undefined;
    if (!d || !s || typeof s.sector !== "string") throw new UserError("That suggestion is no longer there. Reload the page.");
    const data = accept
      ? { sector: s.sector, subSector: typeof s.subSector === "string" ? s.subSector : null, businessModel: typeof s.businessModel === "string" ? s.businessModel : d.businessModel, suggestion: Prisma.DbNull }
      : { suggestion: Prisma.DbNull };
    await tx.fundingDeal.update({ where: { id: dealId }, data });
    await audit(tx, null, actorId, [{ note: `Funding re-tag suggestion ${accept ? "accepted" : "rejected"} on round ${dealId}` }]);
  });
}
