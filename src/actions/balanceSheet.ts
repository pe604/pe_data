"use server";

// The balance sheet setting (SPEC §15.17, 2026-12-11): a person corrects a line's bucket, the entity, or which balance
// tiles read the memo block. requireRole(), a zod schema and a History row in the same transaction. Never logs figures.
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { bsSettingZ } from "@/lib/domain/balanceSheet";
import { storeBsSetting } from "@/lib/numbers/bsMap";
import { run, UserError } from "@/lib/server/action";
import { investedCompany } from "@/lib/server/results";

const id = z.string().min(1).max(40);

export async function saveBalanceSheetSetting(companyId: string, setting: z.input<typeof bsSettingZ>) {
  return run<null>(async () => {
    const me = await requireRole();
    const cid = id.parse(companyId);
    const s = bsSettingZ.safeParse(setting);
    if (!s.success) throw new UserError("That balance sheet setting is not valid.");
    await investedCompany(cid);
    const ids = [...new Set([...Object.keys(s.data.map), ...Object.keys(s.data.other)])];
    const found = ids.length ? await db.misLine.count({ where: { companyId: cid, id: { in: ids } } }) : 0;
    if (found !== ids.length) throw new UserError("Some of those lines no longer exist. Reload the page.");
    if (s.data.entity && !(await db.misLine.findFirst({ where: { companyId: cid, entity: s.data.entity }, select: { id: true } })))
      throw new UserError("That entity has no lines. Reload the page.");
    await db.$transaction((tx) => storeBsSetting(tx, cid, s.data, me.id, `Balance sheet: setting saved (${Object.keys(s.data.map).length} lines mapped)`));
    return null;
  });
}
