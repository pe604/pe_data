import "server-only";
import { db } from "@/lib/db";
import { emptyVisionMonth, istMonth, type VisionMonth } from "@/lib/domain/eventRadar";

// The events radar's image step, by month (SPEC §15.14.1): counts in AppSetting, spend from the AI call log.

const VISION_KEY = (month: string) => `events:vision:${month}`;
/** This month's spend on reading logos (IST calendar month), from the AI call log. */
export async function visionSpend(now = new Date()): Promise<number> {
  const month = istMonth(now);
  const start = new Date(Date.parse(`${month}-01T00:00:00+05:30`));
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next = new Date(Date.parse(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01T00:00:00+05:30`));
  const r = await db.aiCall.aggregate({ where: { purpose: "events_vision", createdAt: { gte: start, lt: next } }, _sum: { costUsd: true } });
  return Number(r._sum.costUsd ?? 0);
}

export async function visionMonth(now = new Date()): Promise<VisionMonth> {
  const month = istMonth(now);
  const row = await db.appSetting.findUnique({ where: { key: VISION_KEY(month) } });
  return row ? { ...emptyVisionMonth(month), ...(JSON.parse(row.value) as Partial<VisionMonth>) } : emptyVisionMonth(month);
}

/** Adds to this month's counts (events checked, images sent, cache hits, not read). */
export async function countVision(add: Partial<Omit<VisionMonth, "month">>, now = new Date()): Promise<void> {
  const cur = await visionMonth(now);
  const next: VisionMonth = { ...cur };
  for (const k of ["checked", "viewed", "imagesSent", "cacheHits", "notRead"] as const) next[k] = cur[k] + (add[k] ?? 0);
  const value = JSON.stringify(next);
  await db.appSetting.upsert({ where: { key: VISION_KEY(cur.month) }, create: { key: VISION_KEY(cur.month), value }, update: { value } });
}

