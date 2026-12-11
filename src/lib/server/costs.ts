import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { breakdown, lastMonths, monthTotals, unlogged, type CostLine, type CostRow, type MonthTotal } from "@/lib/domain/costs";
import { todayISO } from "@/lib/domain/dates";
import { aiConfigured, apifyConfigured, env } from "@/lib/env";

// Running costs (SPEC §15.21): the AiCall log summed by month, purpose and model, beside what OpenRouter and Apify
// themselves report. Numbers only; keys never leave the server.

const MONTHS = 12;

/** OpenRouter's own figures for this key (GET /api/v1/key) and the account's credit (GET /api/v1/credits). */
export interface OpenRouterBill {
  monthUsd: number;
  weekUsd: number;
  todayUsd: number;
  allTimeUsd: number;
  /** The key's monthly spending limit, when one is set */
  limitUsd: number | null;
  limitLeftUsd: number | null;
  /** Credit left on the account (bought − used, all keys); null when the key may not read it */
  creditLeftUsd: number | null;
}

/** Apify's own figures for the current billing cycle (GET /v2/users/me/limits). */
export interface ApifyBill {
  cycleUsd: number;
  limitUsd: number | null;
  cycleStart: string | null;
  cycleEnd: string | null;
}

export interface CostPanel {
  month: string;
  months: MonthTotal[];
  byPurpose: CostLine[];
  byModel: CostLine[];
  /** The log's total for `month` */
  loggedUsd: number;
  /** First logged call, ISO date; null when nothing is logged yet */
  since: string | null;
  openRouter: OpenRouterBill | null;
  apify: ApifyBill | null;
  /** This month's OpenRouter bill the log doesn't hold (only for the current month) */
  unloggedUsd: number | null;
  aiOn: boolean;
  apifyOn: boolean;
}

const num = z.coerce.number().catch(0);
const optNum = z.coerce.number().nullable().optional().catch(null);

const orKey = z.object({
  data: z.object({ usage: num, usage_daily: num, usage_weekly: num, usage_monthly: num, limit: optNum, limit_remaining: optNum }),
});
const orCredits = z.object({ data: z.object({ total_credits: num, total_usage: num }) });
const apifyLimits = z.object({
  data: z.object({
    monthlyUsageCycle: z.object({ startAt: z.string(), endAt: z.string() }).partial().optional(),
    limits: z.object({ maxMonthlyUsageUsd: optNum }).partial().optional(),
    current: z.object({ monthlyUsageUsd: num }),
  }),
});

async function getJson(url: string, token: string): Promise<unknown> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000), cache: "no-store" });
    if (!res.ok) {
      console.warn("[costs] provider figures unavailable", new URL(url).host, res.status);
      return null;
    }
    return await res.json();
  } catch {
    console.warn("[costs] provider figures unavailable", new URL(url).host);
    return null;
  }
}

async function openRouterBill(): Promise<OpenRouterBill | null> {
  if (!aiConfigured) return null;
  const [k, c] = await Promise.all([
    getJson("https://openrouter.ai/api/v1/key", env.OPENROUTER_API_KEY),
    getJson("https://openrouter.ai/api/v1/credits", env.OPENROUTER_API_KEY),
  ]);
  const key = orKey.safeParse(k);
  if (!key.success) return null;
  const credits = orCredits.safeParse(c);
  const d = key.data.data;
  return {
    monthUsd: d.usage_monthly,
    weekUsd: d.usage_weekly,
    todayUsd: d.usage_daily,
    allTimeUsd: d.usage,
    limitUsd: d.limit ?? null,
    limitLeftUsd: d.limit_remaining ?? null,
    creditLeftUsd: credits.success ? credits.data.data.total_credits - credits.data.data.total_usage : null,
  };
}

async function apifyBill(): Promise<ApifyBill | null> {
  if (!apifyConfigured) return null;
  const r = apifyLimits.safeParse(await getJson("https://api.apify.com/v2/users/me/limits", env.APIFY_TOKEN));
  if (!r.success) return null;
  const d = r.data.data;
  return {
    cycleUsd: d.current.monthlyUsageUsd,
    limitUsd: d.limits?.maxMonthlyUsageUsd ?? null,
    cycleStart: d.monthlyUsageCycle?.startAt?.slice(0, 10) ?? null,
    cycleEnd: d.monthlyUsageCycle?.endAt?.slice(0, 10) ?? null,
  };
}

/** The log summed by Kolkata calendar month, purpose and model, for the last 12 months. */
async function loggedRows(oldest: string): Promise<CostRow[]> {
  const rows = await db.$queryRaw<{ month: string; purpose: string; model: string; calls: bigint; tin: bigint | null; tout: bigint | null; cost: string | null }[]>`
    SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
           "purpose", "model", count(*) AS calls, sum("tokensIn") AS tin, sum("tokensOut") AS tout, sum("costUsd")::text AS cost
    FROM "AiCall"
    WHERE "createdAt" >= (${oldest + "-01"}::date::timestamp AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC'
    GROUP BY 1, 2, 3`;
  return rows.map((r) => ({
    month: r.month,
    purpose: r.purpose,
    model: r.model,
    calls: Number(r.calls),
    tokensIn: Number(r.tin ?? 0),
    tokensOut: Number(r.tout ?? 0),
    costUsd: Number(r.cost ?? 0),
  }));
}

/** Everything the Costs panel shows for `month` ("YYYY-MM"; the current month when omitted or out of range). */
export async function loadCostPanel(month?: string): Promise<CostPanel> {
  const current = todayISO().slice(0, 7);
  const months = lastMonths(current, MONTHS);
  const pick = month && months.includes(month) ? month : current;
  const isCurrent = pick === current;
  const [rows, first, openRouter, apify] = await Promise.all([
    loggedRows(months[months.length - 1] ?? current),
    db.aiCall.findFirst({ orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    isCurrent ? openRouterBill() : Promise.resolve(null),
    isCurrent ? apifyBill() : Promise.resolve(null),
  ]);
  const totals = monthTotals(rows, months);
  const loggedUsd = totals.find((t) => t.month === pick)?.costUsd ?? 0;
  return {
    month: pick,
    months: totals,
    byPurpose: breakdown(rows, pick, "purpose"),
    byModel: breakdown(rows, pick, "model"),
    loggedUsd,
    since: first ? todayISO(first.createdAt) : null,
    openRouter,
    apify,
    unloggedUsd: openRouter ? unlogged(openRouter.monthUsd, loggedUsd) : null,
    aiOn: aiConfigured,
    apifyOn: apifyConfigured,
  };
}
