"use server";

// The business map's line menu (SPEC §15.18): Part of…, Driver of…, Unlink. Saved as MANUAL, which no rebuild (a new
// read, the rollout script) replaces; Unlink leaves a marker so the same link is never made again. Every action starts
// with requireRole() and a zod schema, and writes a History row in the same transaction.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { LINK_KINDS } from "@/lib/domain/lineLinks";
import { run, UserError } from "@/lib/server/action";
import { audit } from "@/lib/server/company";
import { investedCompany } from "@/lib/server/results";

const id = z.string().min(1).max(40);
const linkZ = z.discriminatedUnion("as", [
  z.object({ as: z.literal("PART"), childId: id, parentId: id, sign: z.union([z.literal(1), z.literal(-1)]).default(1) }),
  z.object({ as: z.literal("DRIVER"), childId: id, parentId: id, kind: z.enum(LINK_KINDS) }),
]);

async function twoLines(cid: string, a: string, b: string) {
  if (a === b) throw new UserError("A line can't be a part of itself.");
  const lines = await db.misLine.findMany({ where: { companyId: cid, id: { in: [a, b] } }, select: { id: true, label: true, entity: true } });
  const x = lines.find((l) => l.id === a);
  const y = lines.find((l) => l.id === b);
  if (!x || !y) throw new UserError("One of the lines no longer exists. Reload the page.");
  if (x.entity !== y.entity) throw new UserError("Both lines must be of the same entity.");
  return [x, y] as const;
}

/** Makes a line a part (or a driver) of another, as the team's own link. */
export async function linkLine(companyId: string, input: z.input<typeof linkZ>) {
  return run<null>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const f = linkZ.parse(input);
    await investedCompany(cid);
    const [child, parent] = await twoLines(cid, f.childId, f.parentId);
    await db.$transaction(async (tx) => {
      // A person's link replaces their earlier "not a part of" for the same two lines.
      await tx.lineLink.deleteMany({ where: { companyId: cid, op: "UNLINK", parentId: parent.id, childId: child.id } });
      if (f.as === "PART") {
        // Parts a person adds to one line make one breakdown.
        const group = await tx.lineLink.findFirst({ where: { companyId: cid, parentId: parent.id, op: "SUM", source: "MANUAL" }, select: { groupId: true } });
        const groupId = group?.groupId ?? randomUUID();
        const there = await tx.lineLink.findUnique({ where: { groupId_childId: { groupId, childId: child.id } } });
        if (there) throw new UserError(`"${child.label}" is already a part of "${parent.label}".`);
        await tx.lineLink.create({ data: { companyId: cid, groupId, parentId: parent.id, childId: child.id, op: "SUM", sign: f.sign, source: "MANUAL", origin: "Set by the team" } });
        await audit(tx, cid, me.id, [{ note: `Business map: "${child.label}" set as a part of "${parent.label}"` }]);
      } else {
        const there = await tx.lineLink.findFirst({ where: { companyId: cid, parentId: parent.id, childId: child.id, op: "DRIVER" } });
        if (there) throw new UserError(`"${child.label}" is already a driver of "${parent.label}".`);
        await tx.lineLink.create({ data: { companyId: cid, groupId: randomUUID(), parentId: parent.id, childId: child.id, op: "DRIVER", sign: 1, source: "MANUAL", driverKind: f.kind, origin: "Set by the team" } });
        await audit(tx, cid, me.id, [{ note: `Business map: "${child.label}" set as a driver of "${parent.label}"` }]);
      }
    });
    return null;
  });
}

/**
 * Unlinks a line from every line it is a part or driver of. An equation from the files loses the whole breakdown (a
 * sum without one of its parts no longer ties); a breakdown the team made loses just this line. A marker keeps a
 * rebuild from linking them again.
 */
export async function unlinkLine(companyId: string, lineId: string) {
  return run<null>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const lid = id.parse(lineId);
    await investedCompany(cid);
    await db.$transaction(async (tx) => {
      const line = await tx.misLine.findFirst({ where: { id: lid, companyId: cid }, select: { id: true, label: true } });
      if (!line) throw new UserError("That line no longer exists. Reload the page.");
      const links = await tx.lineLink.findMany({ where: { companyId: cid, childId: lid, op: { not: "UNLINK" } }, include: { parent: { select: { label: true } } } });
      if (!links.length) throw new UserError(`"${line.label}" is not a part or driver of any line.`);
      for (const l of links) {
        if (l.source === "MANUAL" || l.op === "DRIVER") await tx.lineLink.deleteMany({ where: { id: l.id } });
        else await tx.lineLink.deleteMany({ where: { groupId: l.groupId } });
      }
      const parents = [...new Map(links.map((l) => [l.parentId, l.parent.label])).entries()];
      await tx.lineLink.createMany({
        data: parents.map(([parentId]) => ({ companyId: cid, groupId: randomUUID(), parentId, childId: lid, op: "UNLINK", sign: 1, source: "MANUAL", origin: "Unlinked by the team" })),
        skipDuplicates: true,
      });
      await audit(tx, cid, me.id, [{ note: `Business map: "${line.label}" unlinked from ${parents.map(([, p]) => `"${p}"`).join(", ")}` }]);
    });
    return null;
  });
}
