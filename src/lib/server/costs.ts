import "server-only";
import { FUNDING_BRIEF_MODEL } from "@/lib/ai/fundingBrief";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { MODEL as eventsModel } from "@/lib/ai/events";
import { VISION_MODEL as eventsVisionModel } from "@/lib/ai/eventLogos";
import { MODEL as fundingCheckModel } from "@/lib/ai/funding";
import { FUNDING_DEALS_MODEL } from "@/lib/ai/fundingDeals";
import { MODEL as fundingFillModel } from "@/lib/ai/fundingFill";
import { CHECK_MODEL as newsModel } from "@/lib/ai/news";
import { AI_PURPOSES, IMPORTED_ID_PREFIX, breakdown, lastMonths, monthTotals, unlogged, type AiPurpose, type CostLine, type CostRow, type MonthTotal } from "@/lib/domain/costs";
import { todayISO } from "@/lib/domain/dates";
import { aiConfigured, aiModel, apifyConfigured, askModel, env, fundingModel, misModel, misPdfModel, numbersModel } from "@/lib/env";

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

/** One AI call, for the "most expensive calls" list. */
export interface CostCall {
  id: string;
  at: string;
  purpose: string;
  model: string;
  company: string | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  ok: boolean;
}

/** One company's AI cost in a month (deck summaries, MIS reads, numbers). */
export interface CompanyCost {
  companyId: string;
  name: string;
  calls: number;
  tokens: number;
  costUsd: number;
  purposes: string[];
}

/** OpenRouter's own record for the account, last 30 days (needs a management key). */
export interface OpenRouterActivity {
  byModel: { model: string; costUsd: number; requests: number; tokensIn: number; tokensOut: number }[];
  byDay: { day: string; costUsd: number }[];
  totalUsd: number;
}

export interface CostPanel {
  month: string;
  months: MonthTotal[];
  byPurpose: CostLine[];
  byModel: CostLine[];
  byCompany: CompanyCost[];
  topCalls: CostCall[];
  /** The month's logged cost per Indian calendar day, oldest first */
  byDay: { day: string; costUsd: number; calls: number }[];
  /** The model each feature is set to now (code and settings), whether or not it has run */
  configured: { purpose: AiPurpose; models: string[] }[];
  activity: OpenRouterActivity | null;
  managementKey: boolean;
  /** True when only calls the dashboard logged itself are counted (no loaded OpenRouter history) */
  liveOnly: boolean;
  /** Calls the dashboard logged itself, whatever the filter: since the first one, and today (IST) */
  live: { since: string | null; calls: number; costUsd: number; todayCalls: number; todayUsd: number };
  /** Rows loaded from OpenRouter's activity export (SPEC §15.21), whatever the filter */
  imported: { calls: number; costUsd: number; from: string | null; to: string | null };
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
async function loggedRows(oldest: string, only: Prisma.Sql): Promise<CostRow[]> {
  const rows = await db.$queryRaw<{ month: string; purpose: string; model: string; calls: bigint; tin: bigint | null; tout: bigint | null; tcache: bigint | null; cost: string | null }[]>`
    SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
           "purpose", "model", count(*) AS calls, sum("tokensIn") AS tin, sum("tokensOut") AS tout, sum("cachedTokens") AS tcache, sum("costUsd")::text AS cost
    FROM "AiCall"
    WHERE "createdAt" >= (${oldest + "-01"}::date::timestamp AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC' ${only}
    GROUP BY 1, 2, 3`;
  return rows.map((r) => ({
    month: r.month,
    purpose: r.purpose,
    model: r.model,
    calls: Number(r.calls),
    tokensIn: Number(r.tin ?? 0),
    tokensOut: Number(r.tout ?? 0),
    cachedTokens: Number(r.tcache ?? 0),
    costUsd: Number(r.cost ?? 0),
  }));
}

/** The [start, end) of a Kolkata calendar month in UTC, for Prisma filters. */
function monthRange(month: string): { gte: Date; lt: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const ist = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1) - 330 * 60_000); // 00:00 IST = 18:30 UTC the day before
  return { gte: ist(y, m), lt: m === 12 ? ist(y + 1, 1) : ist(y, m + 1) };
}

async function monthDetail(month: string, liveOnly: boolean, only: Prisma.Sql) {
  const range = monthRange(month);
  const notImported = liveOnly ? { NOT: { id: { startsWith: IMPORTED_ID_PREFIX } } } : {};
  const [top, comp, days] = await Promise.all([
    db.aiCall.findMany({ where: { createdAt: range, ...notImported }, orderBy: { costUsd: "desc" }, take: 25 }),
    db.aiCall.groupBy({
      by: ["companyId", "purpose"],
      where: { createdAt: range, companyId: { not: null }, ...notImported },
      _sum: { costUsd: true, tokensIn: true, tokensOut: true },
      _count: { _all: true },
    }),
    db.$queryRaw<{ day: string; calls: bigint; cost: string | null }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, count(*) AS calls, sum("costUsd")::text AS cost
      FROM "AiCall" WHERE "createdAt" >= ${range.gte} AND "createdAt" < ${range.lt} ${only} GROUP BY 1 ORDER BY 1`,
  ]);
  const ids = [...new Set([...top.map((c) => c.companyId), ...comp.map((c) => c.companyId)].filter((x): x is string => Boolean(x)))];
  const names = new Map((await db.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const nameOf = (id: string) => names.get(id) ?? "Deleted company";

  const byCo = new Map<string, CompanyCost>();
  for (const g of comp) {
    if (!g.companyId) continue;
    const c = byCo.get(g.companyId) ?? { companyId: g.companyId, name: nameOf(g.companyId), calls: 0, tokens: 0, costUsd: 0, purposes: [] };
    c.calls += g._count._all;
    c.tokens += (g._sum.tokensIn ?? 0) + (g._sum.tokensOut ?? 0);
    c.costUsd += Number(g._sum.costUsd ?? 0);
    c.purposes.push(g.purpose);
    byCo.set(g.companyId, c);
  }
  return {
    topCalls: top.map((c) => ({
      id: c.id,
      at: c.createdAt.toISOString(),
      purpose: c.purpose,
      model: c.model,
      company: c.companyId ? nameOf(c.companyId) : null,
      tokensIn: c.tokensIn,
      tokensOut: c.tokensOut,
      costUsd: Number(c.costUsd),
      ok: c.ok,
    })),
    byCompany: [...byCo.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 15),
    byDay: days.map((d) => ({ day: d.day, calls: Number(d.calls), costUsd: Number(d.cost ?? 0) })),
  };
}

/** What each feature is set to use today. Deck summaries and MIS reads fall back to other models when one is retired. */
function configuredModels(): { purpose: AiPurpose; models: string[] }[] {
  const set: Record<AiPurpose, string[]> = {
    deck_summary: [aiModel],
    mis_read: [...new Set([misModel, misPdfModel])],
    numbers: [numbersModel],
    funding_news: [FUNDING_DEALS_MODEL],
    funding_column: [fundingModel],
    funding_fill: [fundingFillModel],
    funding_brief: [FUNDING_BRIEF_MODEL],
    funding_sectors: [FUNDING_DEALS_MODEL],
    funding_check: [fundingCheckModel],
    news: [newsModel],
    events: [eventsModel],
    events_vision: [eventsVisionModel],
    themes: [newsModel],
    ask: [askModel],
  };
  return AI_PURPOSES.map((purpose) => ({ purpose, models: set[purpose] }));
}

const activityZ = z.object({
  data: z.array(
    z.object({
      date: z.string(),
      model: z.string(),
      usage: num,
      requests: num,
      prompt_tokens: num,
      completion_tokens: num,
    }),
  ),
});

/** OpenRouter's GET /api/v1/activity: the last 30 days by day and model, for the whole account. Management key only. */
async function openRouterActivity(): Promise<OpenRouterActivity | null> {
  if (!env.OPENROUTER_MANAGEMENT_KEY) return null;
  const r = activityZ.safeParse(await getJson("https://openrouter.ai/api/v1/activity", env.OPENROUTER_MANAGEMENT_KEY));
  if (!r.success) return null;
  const models = new Map<string, OpenRouterActivity["byModel"][number]>();
  const days = new Map<string, number>();
  for (const x of r.data.data) {
    const m = models.get(x.model) ?? { model: x.model, costUsd: 0, requests: 0, tokensIn: 0, tokensOut: 0 };
    m.costUsd += x.usage;
    m.requests += x.requests;
    m.tokensIn += x.prompt_tokens;
    m.tokensOut += x.completion_tokens;
    models.set(x.model, m);
    const day = x.date.slice(0, 10);
    days.set(day, (days.get(day) ?? 0) + x.usage);
  }
  const byModel = [...models.values()].sort((a, b) => b.costUsd - a.costUsd);
  return {
    byModel,
    byDay: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, costUsd]) => ({ day, costUsd })),
    totalUsd: byModel.reduce((a, m) => a + m.costUsd, 0),
  };
}

/** Everything the Costs panel shows for `month` ("YYYY-MM"; the current month when omitted or out of range). */
/** Calls the dashboard logged itself, and the rows loaded from OpenRouter's export, whatever the filter. */
async function sources() {
  const dayStart = new Date(Date.parse(todayISO() + "T00:00:00+05:30"));
  const live = { NOT: { id: { startsWith: IMPORTED_ID_PREFIX } } };
  const [all, first, day, imp] = await Promise.all([
    db.aiCall.aggregate({ where: live, _count: { _all: true }, _sum: { costUsd: true } }),
    db.aiCall.findFirst({ where: live, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    db.aiCall.aggregate({ where: { ...live, createdAt: { gte: dayStart } }, _count: { _all: true }, _sum: { costUsd: true } }),
    db.aiCall.aggregate({ where: { id: { startsWith: IMPORTED_ID_PREFIX } }, _count: { _all: true }, _sum: { costUsd: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
  ]);
  return {
    live: {
      since: first ? first.createdAt.toISOString() : null,
      calls: all._count._all,
      costUsd: Number(all._sum.costUsd ?? 0),
      todayCalls: day._count._all,
      todayUsd: Number(day._sum.costUsd ?? 0),
    },
    imported: {
      calls: imp._count._all,
      costUsd: Number(imp._sum.costUsd ?? 0),
      from: imp._min.createdAt ? todayISO(imp._min.createdAt) : null,
      to: imp._max.createdAt ? todayISO(imp._max.createdAt) : null,
    },
  };
}

export async function loadCostPanel(month?: string, liveOnly = false): Promise<CostPanel> {
  const only = liveOnly ? Prisma.sql`AND "id" NOT LIKE ${IMPORTED_ID_PREFIX + "%"}` : Prisma.empty;
  const current = todayISO().slice(0, 7);
  const months = lastMonths(current, MONTHS);
  const pick = month && months.includes(month) ? month : current;
  const isCurrent = pick === current;
  const [rows, first, openRouter, apify, detail, activity, src] = await Promise.all([
    loggedRows(months[months.length - 1] ?? current, only),
    db.aiCall.findFirst({ where: liveOnly ? { NOT: { id: { startsWith: IMPORTED_ID_PREFIX } } } : {}, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    isCurrent ? openRouterBill() : Promise.resolve(null),
    isCurrent ? apifyBill() : Promise.resolve(null),
    monthDetail(pick, liveOnly, only),
    isCurrent ? openRouterActivity() : Promise.resolve(null),
    sources(),
  ]);
  const totals = monthTotals(rows, months);
  const loggedUsd = totals.find((t) => t.month === pick)?.costUsd ?? 0;
  return {
    month: pick,
    months: totals,
    byPurpose: breakdown(rows, pick, "purpose"),
    byModel: breakdown(rows, pick, "model"),
    ...detail,
    configured: configuredModels(),
    activity,
    managementKey: Boolean(env.OPENROUTER_MANAGEMENT_KEY),
    liveOnly,
    ...src,
    loggedUsd,
    since: first ? todayISO(first.createdAt) : null,
    openRouter,
    apify,
    unloggedUsd: openRouter ? unlogged(openRouter.monthUsd, loggedUsd) : null,
    aiOn: aiConfigured,
    apifyOn: apifyConfigured,
  };
}
