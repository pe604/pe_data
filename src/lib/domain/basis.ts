// The accounting basis a company's columns are on (SPEC §15.20, 2026-12-11): "IGAAP standalone" up to Mar-25,
// "Ind AS consolidated" from Apr-25. Stored per company as AppSetting `numbers:basis:<company>`; shown as a small
// caption under a column heading where the basis starts or changes, so a run of columns on one basis says it once.
import { z } from "zod";
import { endMonth } from "./statements";

const monthZ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const basisZ = z.object({
  rules: z
    .array(z.object({ from: monthZ.optional(), to: monthZ.optional(), label: z.string().trim().min(1).max(40) }))
    .min(1)
    .max(6),
});
export type BasisSetting = z.infer<typeof basisZ>;

/** The basis of one column: the first rule whose months hold the column's last month; null when none does. */
export function basisOf(setting: BasisSetting | null, period: string): string | null {
  const end = endMonth(period);
  if (!setting || !end) return null;
  const rule = setting.rules.find((r) => (!r.from || end >= r.from) && (!r.to || end <= r.to));
  return rule?.label ?? null;
}

/** The caption per column, in the order given: the basis where it starts or changes, else null. */
export function basisCaptions(setting: BasisSetting | null, periods: readonly string[]): (string | null)[] {
  let prev: string | null = null;
  return periods.map((p) => {
    const b = basisOf(setting, p);
    const show = b !== null && b !== prev;
    prev = b;
    return show ? b : null;
  });
}

/** Parses a stored setting; anything that doesn't fit is no setting (the page shows no captions). */
export function parseBasis(raw: string | null | undefined): BasisSetting | null {
  if (!raw) return null;
  try {
    const p = basisZ.safeParse(JSON.parse(raw));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}
