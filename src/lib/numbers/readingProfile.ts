import "server-only";
import { db } from "@/lib/db";
import { readingProfileZ, type ReadingProfile } from "@/lib/domain/readRules";

// A company's reading profile (SPEC §15.19): how to read its MIS where the rules for every company can't decide (the
// sheet to use, sheets and columns to skip, units, lines to drop, basis labels). One JSON per company in AppSetting,
// so company details stay in the database. Logs nothing.

export const readingProfileKey = (companyId: string) => `numbers:reading-profile:${companyId}`;

/** The saved profile, or null (none, or one that no longer parses). */
export async function loadReadingProfile(companyId: string): Promise<ReadingProfile | null> {
  const s = await db.appSetting.findUnique({ where: { key: readingProfileKey(companyId) } });
  if (!s) return null;
  try {
    const p = readingProfileZ.safeParse(JSON.parse(s.value));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}
