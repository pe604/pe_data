import "server-only";
import { db, type Tx } from "@/lib/db";
import { bsSettingZ, type BsSetting } from "@/lib/domain/balanceSheet";
import { audit } from "@/lib/server/company";

// A company's balance sheet setting (SPEC §15.17, 2026-12-11): the entity that is its group balance sheet, each line's
// bucket and which balance tiles read the memo block. One JSON per company in AppSetting; it holds line ids and codes
// only, never figures or labels. Logs nothing.

export const bsSettingKey = (companyId: string) => `numbers:bs-map:${companyId}`;

/** The stored setting, or null (none yet, or one that no longer parses: the page then keeps today's balance sheet). */
export async function loadBsSetting(companyId: string): Promise<BsSetting | null> {
  const s = await db.appSetting.findUnique({ where: { key: bsSettingKey(companyId) } });
  if (!s) return null;
  try {
    const p = bsSettingZ.safeParse(JSON.parse(s.value));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** Saves the setting with a History row, in the caller's transaction. */
export async function storeBsSetting(tx: Tx, companyId: string, setting: BsSetting, actorId: string, note: string): Promise<void> {
  const value = JSON.stringify(bsSettingZ.parse(setting));
  const key = bsSettingKey(companyId);
  await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await audit(tx, companyId, actorId, [{ note }]);
}
