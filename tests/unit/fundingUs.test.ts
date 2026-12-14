import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The worker's US step (backfillUsWeek, then readFormD) with the database, the AI and the network stubbed: it must run
// through without a ReferenceError ("weekOf is not defined" was logged on every worker run, 2026-12-14).

const store = vi.hoisted(() => ({ settings: new Map<string, string>() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ secUserAgent: "Test client test@example.com", env: { NODE_ENV: "test" } }));
vi.mock("@/lib/ai/fundingDeals", () => ({ extractDeals: vi.fn(async () => ({ deals: [] })) }));
vi.mock("@/lib/ai/provider", () => ({ aiUsage: { tokensIn: 0, tokensOut: 0, costUsd: 0 } }));
vi.mock("@/lib/db", () => ({
  db: {
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (store.settings.has(where.key) ? { key: where.key, value: "x" } : null)),
      createMany: vi.fn(async ({ data }: { data: { key: string; value: string }[] }) => {
        let count = 0;
        for (const d of data) {
          if (store.settings.has(d.key)) continue;
          store.settings.set(d.key, d.value);
          count++;
        }
        return { count };
      }),
    },
    fundingSeen: { findMany: vi.fn(async () => []), createMany: vi.fn(async () => ({ count: 0 })) },
    fundingDeal: { findMany: vi.fn(async () => []), create: vi.fn(), update: vi.fn() },
  },
}));

const { backfillUsWeek, readFormD, forgetFullIndex, BACKFILL_WEEKS } = await import("@/lib/funding/us");
const taxonomy = { sectors: [] } as never;

describe("US funding step of the worker", () => {
  beforeEach(() => {
    store.settings.clear();
    // Google News: an empty feed. sec.gov: no index for the day (a holiday).
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("sec.gov") ? new Response("", { status: 404 }) : new Response("<rss><channel></channel></rss>", { status: 200 }))));
    // No 300 ms pauses between news requests or 550 ms between sec.gov requests in a test.
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => {
      fn();
      return 0;
    }) as never);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("backfillUsWeek reads the newest unread week, then the next one", async () => {
    expect(await backfillUsWeek("2026-12-14", taxonomy)).toBe(true);
    expect([...store.settings.keys()]).toEqual(["funding:us-backfill:2026-W50"]);
    expect(await backfillUsWeek("2026-12-14", taxonomy)).toBe(true);
    expect([...store.settings.keys()]).toContain("funding:us-backfill:2026-W49");
  });

  it("backfillUsWeek stops once all 13 weeks are read", async () => {
    for (let i = 0; i < BACKFILL_WEEKS; i++) expect(await backfillUsWeek("2026-12-14", taxonomy)).toBe(true);
    expect(await backfillUsWeek("2026-12-14", taxonomy)).toBe(false);
  });

  it("readFormD runs only after 09:00, and an unreadable sec.gov marks no day done", async () => {
    expect(await readFormD("2026-12-14", 8, taxonomy)).toBe(false);
    expect(await readFormD("2026-12-14", 10, taxonomy)).toBe(true); // daily and full index both 404: stop, retry later
    expect(formdKeys()).toEqual([]);
  });
});

// Made-up filings in the quarter's full index (dates written 2026-12-04). Daily index files answer 403, as sec.gov
// does for every day after 4 Dec 2026.
const fullLine = (cik: number, date: string) =>
  `D           MADE-UP ISSUER ${cik} INC                                     ${cik}     ${date}  edgar/data/${cik}/000${cik}-26-000001.txt`;
const formdKeys = () => [...store.settings.keys()].filter((k) => k.startsWith("funding:formd:")).sort();

describe("Form D when the daily index is missing", () => {
  let fullIndex = "";
  beforeEach(() => {
    store.settings.clear();
    forgetFullIndex();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = String(url);
        if (u.includes("/daily-index/")) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
        if (u.includes("/full-index/")) return new Response(fullIndex, { status: 200 });
        return new Response("", { status: 404 }); // a filing's document: marked seen, the day still finishes
      }),
    );
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => {
      fn();
      return 0;
    }) as never);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the day from the quarter's full index and marks it done", async () => {
    fullIndex = [fullLine(7000001, "2026-12-10"), fullLine(7000002, "2026-12-11")].join("\n");
    expect(await readFormD("2026-12-14", 10, taxonomy)).toBe(true);
    expect(formdKeys()).toEqual(["funding:formd:2026-12-11"]);
    expect(await readFormD("2026-12-14", 10, taxonomy)).toBe(true);
    expect(formdKeys()).toEqual(["funding:formd:2026-12-10", "funding:formd:2026-12-11"]);
  });

  it("a day no index reaches yet doesn't hold up older days, and isn't marked done", async () => {
    fullIndex = [fullLine(7000003, "2026-12-03"), fullLine(7000004, "2026-12-04")].join("\n");
    expect(await readFormD("2026-12-14", 10, taxonomy)).toBe(true);
    expect(formdKeys()).toEqual(["funding:formd:2026-12-04"]); // 7–11 Dec passed over, read once they're listed
  });

  it("a weekday with no filings before a listed later day is a holiday: done", async () => {
    fullIndex = [fullLine(7000005, "2026-12-09"), fullLine(7000006, "2026-12-11")].join("\n");
    for (let i = 0; i < 3; i++) await readFormD("2026-12-14", 10, taxonomy);
    expect(formdKeys()).toEqual(["funding:formd:2026-12-09", "funding:formd:2026-12-10", "funding:formd:2026-12-11"]);
  });
});

describe("the US windows", async () => {
  const { daysBack, weeksBack, lastFullWeek, weekOf, weekRange } = await import("@/lib/domain/funding");
  it("weeksBack: the 13 weeks the old loop stepped through, newest first", () => {
    const old: string[] = [];
    let w = lastFullWeek("2026-12-14");
    for (let i = 0; i < 13; i++) {
      old.push(w);
      w = weekOf(new Date(Date.parse(weekRange(w)[0] + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10));
    }
    expect(weeksBack("2026-12-14", 13)).toEqual(old);
    expect(weeksBack("2026-12-14", 13)[0]).toBe("2026-W50");
    expect(weeksBack("2026-01-05", 2)).toEqual(["2026-W01", "2025-W52"]);
  });
  it("daysBack: yesterday back to n days ago", () => {
    expect(daysBack("2026-03-02", 3)).toEqual(["2026-03-01", "2026-02-28", "2026-02-27"]);
    expect(daysBack("2026-12-14", 91).at(-1)).toBe("2026-09-14");
  });
});
