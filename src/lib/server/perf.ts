import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { aiUsage } from "@/lib/ai/provider";
import { env } from "@/lib/env";

// Performance audit (2026-12-03). Off unless PERF_LOG is set. One line per action, page or route:
//   [perf] <name> total=<ms> db=<ms summed> queries=<n> chain=<longest run of awaits one after another>
//          slowest=<model.op ms> repeats=<model.op×n> ai=<calls, $> kb=<response JSON size>
// Ids, model names, counts and durations only: never a value, a filter or a row.

export const perfOn = env.PERF_LOG === "1" || env.PERF_LOG === "sql";
export const perfSql = env.PERF_LOG === "sql";

/** A query slower than this is logged on its own line. */
export const SLOW_QUERY_MS = 100;

interface Query {
  what: string;
  start: number;
  end: number;
}
interface Trace {
  name: string;
  start: number;
  queries: Query[];
  aiCalls: number;
  aiCost: number;
}

const als = new AsyncLocalStorage<Trace>();

/** Called by the Prisma timing extension (src/lib/db.ts) for every operation. */
export function recordQuery(what: string, start: number, end: number): void {
  const t = als.getStore();
  t?.queries.push({ what, start, end });
  const ms = end - start;
  if (ms > SLOW_QUERY_MS) console.warn(`[perf] slow query ${what} ${ms.toFixed(0)}ms${t ? ` in ${t.name}` : ""}`);
}

/** The longest run of queries where each starts only after the one before ended (a waterfall). */
function longestChain(qs: Query[]): number {
  const s = [...qs].sort((a, b) => a.start - b.start);
  let best = 0;
  let run = 0;
  let lastEnd = -Infinity;
  for (const q of s) {
    run = q.start >= lastEnd ? run + 1 : 1;
    lastEnd = Math.max(lastEnd, q.end);
    best = Math.max(best, run);
  }
  return best;
}

export interface PerfResult {
  totalMs: number;
  /** For a Server-Timing header */
  header: string;
}

function report(t: Trace, kb: number | null): PerfResult {
  const total = performance.now() - t.start;
  const dbMs = t.queries.reduce((s, q) => s + (q.end - q.start), 0);
  const slow = t.queries.reduce<Query | null>((m, q) => (!m || q.end - q.start > m.end - m.start ? q : m), null);
  const counts = new Map<string, number>();
  for (const q of t.queries) counts.set(q.what, (counts.get(q.what) ?? 0) + 1);
  const repeats = [...counts].filter(([, n]) => n > 2).map(([w, n]) => `${w}×${n}`);
  const ai = aiUsage.calls - t.aiCalls;
  const parts = [
    `total=${total.toFixed(0)}ms`,
    `db=${dbMs.toFixed(0)}ms`,
    `queries=${t.queries.length}`,
    `chain=${longestChain(t.queries)}`,
    slow ? `slowest=${slow.what} ${(slow.end - slow.start).toFixed(0)}ms` : null,
    repeats.length ? `repeats=${repeats.join(",")}` : null,
    ai ? `ai=${ai} $${(aiUsage.costUsd - t.aiCost).toFixed(3)}` : null,
    kb !== null ? `kb=${kb.toFixed(1)}` : null,
  ].filter(Boolean);
  console.log(`[perf] ${t.name} ${parts.join(" ")}`);
  const header = [
    `total;dur=${total.toFixed(1)}`,
    `db;dur=${dbMs.toFixed(1)};desc="${t.queries.length} queries"`,
    slow ? `slowest;dur=${(slow.end - slow.start).toFixed(1)};desc="${slow.what}"` : null,
    ai ? `ai;desc="${ai} call(s)"` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return { totalMs: total, header };
}

const sizeKb = (v: unknown): number | null => {
  if (v === undefined) return null; // nothing to measure (a file stream)
  try {
    return Buffer.byteLength(JSON.stringify(v) ?? "") / 1024;
  } catch {
    return null;
  }
};

/**
 * Runs `fn` as one traced unit (an action, a page load, a route). With PERF_LOG off it just runs `fn`.
 * `sized` is measured as JSON (the response size); pass null when there is nothing to measure.
 */
export async function traced<T>(name: string, fn: () => Promise<T>, sized: (r: T) => unknown = (r) => r): Promise<{ result: T; perf: PerfResult | null }> {
  if (!perfOn) return { result: await fn(), perf: null };
  const t: Trace = { name, start: performance.now(), queries: [], aiCalls: aiUsage.calls, aiCost: aiUsage.costUsd };
  return als.run(t, async () => {
    try {
      const result = await fn();
      return { result, perf: report(t, sizeKb(sized(result))) };
    } catch (e) {
      report(t, null);
      throw e;
    }
  });
}

/** The calling function's name, for actions (run() has no label). Only used with PERF_LOG on. */
export function callerName(depth = 3): string {
  const line = new Error().stack?.split("\n")[depth] ?? "";
  return line.trim().match(/^at (?:async )?([\w$.]+)/)?.[1] ?? "action";
}
