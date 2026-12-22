import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ActionResult } from "@/lib/domain/types";
import { APP_UPDATED, LOAD_THREW, RETRY_DELAY_MS, isAppUpdated, loadFail, loadWithRetry, whyFailed } from "@/lib/domain/retry";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({
  AuthError: class AuthError extends Error {},
}));
vi.mock("@/lib/server/perf", () => ({
  perfOn: false,
  callerName: () => "",
  traced: async <T>(_name: string, fn: () => Promise<T>) => ({ result: await fn() }),
}));

const { AuthError } = await import("@/lib/auth/session");
const { LOAD_FAILED, SAVE_FAILED, UserError, isConnectionError, run, runRead, safeErrorText } = await import("@/lib/server/action");

const fail = (err: unknown) => async (): Promise<never> => {
  throw err;
};

describe("runRead messages", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says the load failed, where run() says the save failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runRead(fail(new Error("boom")))).toEqual({ ok: false, error: LOAD_FAILED });
    expect(LOAD_FAILED).toMatch(/^Something went wrong on the server while loading this/);
    expect(SAVE_FAILED).toMatch(/so this wasn't saved/);
    expect(await run(fail(new Error("boom")))).toEqual({ ok: false, error: SAVE_FAILED });
  });

  it("keeps the sign-in, user, invalid-value and gone-company messages", async () => {
    expect(await runRead(fail(new UserError("That read no longer exists.")))).toEqual({ ok: false, error: "That read no longer exists." });
    const auth = new (AuthError as unknown as new (m: string) => Error)("Sign in again.");
    expect(await runRead(fail(auth))).toEqual({ ok: false, error: "Sign in again." });
    const zod = (() => {
      try {
        z.string().parse(1);
      } catch (e) {
        return e;
      }
    })();
    expect(await runRead(fail(zod))).toEqual({ ok: false, error: "That value is not valid. Check it and try again." });
    expect(await runRead(fail(Object.assign(new Error("x"), { code: "P2025" })))).toEqual({
      ok: false,
      error: "That company no longer exists. Reload the page.",
    });
  });

  it("passes data through", async () => {
    expect(await runRead(async () => 7)).toEqual({ ok: true, data: 7 });
  });

  it("logs a pool timeout's text, without values", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await runRead(fail(new Error("timeout exceeded when trying to connect")));
    expect(log).toHaveBeenCalledWith("[read] failed", "Error", "connection:", "timeout exceeded when trying to connect");
    log.mockClear();
    await runRead(fail(new Error('value "Secret Co" too long for 123456')));
    expect(log).toHaveBeenCalledWith("[read] failed", "Error"); // not a connection failure: code only
  });
});

describe("connection errors", () => {
  it("knows Prisma's and pg's wording, and looks into the cause", () => {
    expect(isConnectionError({ code: "P2024" })).toBe(true);
    expect(isConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isConnectionError(Object.assign(new Error("Driver adapter error"), { cause: { code: "ECONNRESET" } }))).toBe(true);
    expect(isConnectionError(new Error("Unique constraint failed"))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });

  it("blanks quoted parts and long numbers, keeps the first line only", () => {
    expect(safeErrorText(new Error('can\'t reach database at "db.example" port 54321\nargs: { name: "X" }'))).toBe("can't reach database at … port #");
  });
});

describe("loadWithRetry (the drawer and numbers panel)", () => {
  const ok: ActionResult<number> = { ok: true, data: 1 };
  const bad: ActionResult<number> = { ok: false, error: LOAD_FAILED };
  const noWait = vi.fn(async () => {});

  afterEach(() => noWait.mockClear());

  it("retries once after 1.5 s, then gives the failure (the Retry state)", async () => {
    const load = vi.fn(async () => bad);
    expect(await loadWithRetry(load, () => true, RETRY_DELAY_MS, noWait)).toEqual(bad);
    expect(load).toHaveBeenCalledTimes(2);
    expect(noWait).toHaveBeenCalledWith(1500);
  });

  it("a retry that works wins", async () => {
    const load = vi.fn<() => Promise<ActionResult<number>>>().mockResolvedValueOnce(bad).mockResolvedValueOnce(ok);
    expect(await loadWithRetry(load, () => true, RETRY_DELAY_MS, noWait)).toEqual(ok);
  });

  it("no retry when the first load works", async () => {
    const load = vi.fn(async () => ok);
    expect(await loadWithRetry(load, () => true, RETRY_DELAY_MS, noWait)).toEqual(ok);
    expect(load).toHaveBeenCalledTimes(1);
    expect(noWait).not.toHaveBeenCalled();
  });

  it("a thrown call counts as a failure", async () => {
    const load = vi.fn(async (): Promise<ActionResult<number>> => {
      throw new TypeError("Failed to fetch");
    });
    // The reason, not a bare "try again" (2026-12-22): here the server didn't answer.
    expect(await loadWithRetry(load, () => true, RETRY_DELAY_MS, noWait)).toEqual({ ok: false, error: whyFailed(null, "load", true) });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a newer company opened during the wait drops the answer and skips the retry", async () => {
    let current = true;
    const load = vi.fn(async () => bad);
    const wait = vi.fn(async () => {
      current = false; // another company was opened meanwhile
    });
    expect(await loadWithRetry(load, () => current, RETRY_DELAY_MS, wait)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("waits 1500 ms by default", async () => {
    vi.useFakeTimers();
    try {
      const load = vi.fn<() => Promise<ActionResult<number>>>().mockResolvedValueOnce(bad).mockResolvedValueOnce(ok);
      const p = loadWithRetry(load, () => true);
      await vi.advanceTimersByTimeAsync(1499);
      expect(load).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual(ok);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("an old tab after a deploy", () => {
  // What Next throws in the browser when the server no longer has the action's id (Next 16).
  class UnrecognizedActionError extends Error {
    constructor(m: string) {
      super(m);
      this.name = "UnrecognizedActionError";
    }
  }
  const gone = new UnrecognizedActionError('Server Action "7f3a" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action');

  it("is told apart from other failures", () => {
    expect(isAppUpdated(gone)).toBe(true);
    expect(isAppUpdated(new Error("Failed to find Server Action. This request might be from an older or newer deployment."))).toBe(true);
    expect(isAppUpdated(Object.assign(new Error("x"), { name: "UnrecognizedActionError" }))).toBe(true);
    expect(isAppUpdated(new TypeError("Failed to fetch"))).toBe(false);
    expect(isAppUpdated(new Error("An unexpected response was received from the server."))).toBe(false);
    expect(isAppUpdated(null)).toBe(false);
    expect(isAppUpdated("Server Action was not found")).toBe(false);
  });

  it("gives PE Desk was updated at once, with no retry", async () => {
    const load = vi.fn(async (): Promise<ActionResult<number>> => {
      throw gone;
    });
    const wait = vi.fn(async () => {});
    const r = await loadWithRetry(load, () => true, RETRY_DELAY_MS, wait);
    expect(r).toEqual({ ok: false, error: APP_UPDATED });
    expect(load).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("the panel shows Reload for it, Retry for any other failure", () => {
    expect(loadFail({ ok: false, error: APP_UPDATED })).toBe("updated");
    expect(loadFail({ ok: false, error: LOAD_THREW })).toBe("failed");
    expect(loadFail({ ok: false, error: "Couldn't load this. Try again." })).toBe("failed");
    expect(loadFail({ ok: true, data: 1 })).toBeNull();
  });
});

describe("whyFailed: every failure says its reason", () => {
  const gone2 = Object.assign(new Error('Server Action "x" was not found on the server.'), { name: "UnrecognizedActionError" });
  it("names a deploy, being offline, or no answer", () => {
    expect(whyFailed(gone2, "save", true)).toBe("PE Desk was updated. Reload the page, then make that change again.");
    expect(whyFailed(new TypeError("Failed to fetch"), "save", false)).toMatch(/^You're offline/);
    expect(whyFailed(new TypeError("Failed to fetch"), "save", true)).toMatch(/didn't answer, so this wasn't saved/);
    expect(whyFailed(new TypeError("Failed to fetch"), "load", true)).toMatch(/^PE Desk didn't answer\. It may be restarting/);
    for (const m of [whyFailed(gone2, "load", true), whyFailed(null, "save", true)]) expect(m).not.toMatch(/connection/);
  });
});
