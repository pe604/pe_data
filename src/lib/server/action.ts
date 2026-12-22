import "server-only";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/session";
import type { ActionResult } from "@/lib/domain/types";
import { callerName, perfOn, traced } from "./perf";

/** A message that is safe to show the user. */
export class UserError extends Error {}

export const SAVE_FAILED = "Something went wrong on the server, so this wasn't saved. It has been logged: try again, and say so if it keeps happening.";
export const LOAD_FAILED = "Something went wrong on the server while loading this. It has been logged: try again, and say so if it keeps happening.";
const DB_DOWN_SAVE = "PE Desk couldn't reach its database, so this wasn't saved. Try again in a minute.";
const DB_DOWN_LOAD = "PE Desk couldn't reach its database. Try again in a minute.";

// Prisma's connection codes (can't reach, timed out, closed, pool timeout), Node's socket codes and Postgres's
// "admin shutdown" / "too many connections"; pg's own wording for the same.
const CONNECTION_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "57P01", "53300"]);
const CONNECTION_TEXT =
  /timeout exceeded when trying to connect|connection terminated|connection (?:refused|reset|timed out|closed)|can't reach database|too many (?:clients|connections)|timed out fetching a new connection|ECONN(?:REFUSED|RESET)|ETIMEDOUT/i;

/** True when the failure is the database connection (pool full, timed out, dropped), not the query itself. */
export function isConnectionError(e: unknown, depth = 0): boolean {
  const err = e as { code?: unknown; message?: unknown; cause?: unknown } | null;
  if (!err || typeof err !== "object" || depth > 3) return false;
  if (typeof err.code === "string" && CONNECTION_CODES.has(err.code)) return true;
  if (typeof err.message === "string" && CONNECTION_TEXT.test(err.message)) return true;
  return err.cause !== undefined ? isConnectionError(err.cause, depth + 1) : false;
}

/** A connection error's text for the log: quoted parts and long numbers (could be values) blanked, cut short. */
export function safeErrorText(e: unknown): string {
  const m = (e as { message?: unknown } | null)?.message;
  if (typeof m !== "string") return "";
  // First line only: a Prisma message's later lines can quote the query's arguments.
  return (m.split("\n")[0] ?? "")
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "…")
    .replace(/\$\d+|\b\d{4,}\b/g, "#")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

async function wrap<T>(fn: () => Promise<T>, failed: string, tag: string): Promise<ActionResult<T>> {
  try {
    // Performance audit: timed when PERF_LOG is set (src/lib/server/perf.ts); otherwise just runs.
    const { result } = await traced(perfOn ? `action:${callerName()}` : "", fn);
    return { ok: true, data: result };
  } catch (e) {
    if (e instanceof AuthError || e instanceof UserError) return { ok: false, error: e.message };
    if (e instanceof ZodError) return { ok: false, error: "That value is not valid. Check it and try again." };
    const code = (e as { code?: string })?.code;
    if (code === "P2025") return { ok: false, error: "That company no longer exists. Reload the page." };
    // Codes only; for a connection failure also its text (no values, no SQL), so pool timeouts show in the logs.
    // The reason in words (2026-12-22, the team): the database couldn't be reached, or something else broke.
    if (isConnectionError(e)) {
      console.error(`[${tag}] failed`, code ?? (e as Error)?.name, "connection:", safeErrorText(e));
      return { ok: false, error: failed === SAVE_FAILED ? DB_DOWN_SAVE : DB_DOWN_LOAD };
    }
    console.error(`[${tag}] failed`, code ?? (e as Error)?.name);
    return { ok: false, error: failed };
  }
}

/** Wraps a server action body: maps known errors to friendly messages, never leaks internals. */
export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  return wrap(fn, SAVE_FAILED, "action");
}

/** run() for actions that only read: the same handling, but a failure says the load failed, not a save. */
export async function runRead<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  return wrap(fn, LOAD_FAILED, "read");
}
