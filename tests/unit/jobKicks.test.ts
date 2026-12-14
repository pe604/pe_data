import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The web service runs with JOBS=off: queuing a deck summary, an MIS read or a WhatsApp message there must not start
// a worker in that process; the job waits in the database for the worker service's next tick.

const state = vi.hoisted(() => ({ jobs: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { NODE_ENV: "test", PERF_LOG: "", OPENROUTER_API_KEY: "", MAX_UPLOAD_MB: 50 },
  runsJobs: () => state.jobs,
  runsWaCloud: () => state.jobs, // WA_IN_PROCESS off, as in production
  jobsOn: false,
  fundingOnly: false,
  aiConfigured: true,
  waCloudConfigured: true,
  appUrl: null,
  maxUploadBytes: 50 * 1024 * 1024,
}));
vi.mock("@/lib/db", () => ({
  db: {
    summaryJob: { create: vi.fn(async () => ({ id: "job1" })) },
    misReadJob: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: "read1" })) },
  },
}));
// Heavy neighbours the kicks never reach: stubbed so the modules load without storage, AI or WhatsApp set up.
vi.mock("@/lib/storage", () => ({ storage: {} }));
vi.mock("@/lib/ai/costLog", () => ({ forCompany: () => ({}), logAiCall: async () => {} }));
vi.mock("@/lib/ai/provider", () => ({ AiError: class extends Error {}, aiProvider: () => null, aiUsage: () => null }));
vi.mock("@/lib/ai/summarise", () => ({ summarise: async () => null }));
vi.mock("@/lib/ai/deck", () => ({ isDeckFile: () => false, prepareDeck: async () => null }));
vi.mock("@/lib/ai/model", () => ({ loadModel: async () => null }));
vi.mock("@/lib/ai/misRead", () => ({ readMisHistory: async () => null }));
vi.mock("@/lib/server/company", () => ({ audit: async () => {} }));
vi.mock("@/lib/numbers/businessMap", () => ({ refreshBusinessMap: async () => {} }));
vi.mock("@/lib/numbers/latestFormat", () => ({ applyLatestFormat: async () => {} }));
vi.mock("@/lib/numbers/misLayout", () => ({ refreshMisLayout: async () => {} }));
vi.mock("@/lib/numbers/readingProfile", () => ({ loadReadingProfile: async () => null }));
vi.mock("@/lib/mis/store", () => ({ saveRead: async () => null, tidyLines: async () => {} }));
vi.mock("@/lib/results/excel", () => ({ buildResultWorkbook: async () => null }));
vi.mock("@/lib/server/resultDefaults", () => ({ defaultVersions: async () => [], isLocked: async () => false, makerData: async () => null }));
vi.mock("@/lib/server/upload", () => ({ sniff: () => null }));
vi.mock("@/lib/wacloud/client", () => ({ downloadMedia: async () => null, sendButtons: async () => {}, sendImage: async () => {}, sendList: async () => {}, sendText: async () => {}, WaError: class extends Error {} }));
vi.mock("@/lib/wacloud/images", () => ({ renderSheet: async () => null }));

const g = globalThis as unknown as { __summaryWorker?: unknown; __misReadWorker?: unknown; __waCloudWorker?: unknown };

describe("job kicks with jobs off in this process", () => {
  let interval: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    state.jobs = false;
    interval = vi.spyOn(globalThis, "setInterval");
  });
  afterEach(() => interval.mockRestore());

  it("a queued deck summary starts no summary worker", async () => {
    const { createJob, kickWorker } = await import("@/lib/ai/jobs");
    await createJob("file1", "co1", "user1");
    kickWorker();
    expect(g.__summaryWorker).toBeUndefined();
    expect(interval).not.toHaveBeenCalled();
  });

  it("a queued MIS read starts no read worker", async () => {
    const { queueRead } = await import("@/lib/mis/readJobs");
    expect(await queueRead("co1", "file1", "user1")).toEqual({ id: "read1" });
    expect(g.__misReadWorker).toBeUndefined();
    expect(interval).not.toHaveBeenCalled();
  });

  it("a WhatsApp webhook starts no WhatsApp worker", async () => {
    const { kickWaCloud } = await import("@/lib/wacloud/flow");
    kickWaCloud();
    expect(g.__waCloudWorker).toBeUndefined();
    expect(interval).not.toHaveBeenCalled();
  });

  it("with jobs on, the WhatsApp kick still starts its worker (today's behaviour)", async () => {
    state.jobs = true;
    const flow = await import("@/lib/wacloud/flow");
    vi.spyOn(console, "error").mockImplementation(() => {}); // its immediate tick hits the stubbed database
    flow.kickWaCloud();
    expect(g.__waCloudWorker).toBeDefined();
    clearInterval(g.__waCloudWorker as ReturnType<typeof setInterval>);
    delete g.__waCloudWorker;
  });
});
