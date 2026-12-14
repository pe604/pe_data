export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // The funding-only deployment shares the database: the main app runs every job, so it runs none.
    const { fundingOnly, jobsOn } = await import("@/lib/env");
    if (fundingOnly || !jobsOn) return;
    const { ensureSectors } = await import("@/lib/server/bootstrap");
    await ensureSectors().catch((e) => console.error("[bootstrap] sectors failed", (e as { code?: string }).code));
    const { ensureFundingTaxonomy } = await import("@/lib/funding/taxonomy");
    await ensureFundingTaxonomy().catch((e) => console.error("[bootstrap] funding sectors failed", (e as { code?: string }).code));
    const { startWorker } = await import("@/lib/ai/jobs");
    startWorker();
    const { startMisReadWorker } = await import("@/lib/mis/readJobs");
    startMisReadWorker();
    const { startWhatsAppPoller } = await import("@/lib/whatsapp/intake");
    startWhatsAppPoller();
    const { startWaCloudWorker } = await import("@/lib/wacloud/flow");
    startWaCloudWorker();
    const { startReminderScheduler } = await import("@/lib/whatsapp/reminders");
    startReminderScheduler();
    const { startNewsScheduler } = await import("@/lib/news/agent");
    startNewsScheduler();
    const { startEventsScheduler } = await import("@/lib/events/agent");
    startEventsScheduler();
    const { startFundingScheduler } = await import("@/lib/funding/agent");
    startFundingScheduler();
  }
}
