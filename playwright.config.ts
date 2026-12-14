import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { e2eSlot, lockRun, testDbName } from "./tests/e2e/slot";

// E2E runs against its OWN disposable database and its own dev server (:3100 by default), never real data.
// Set E2E_DATABASE_URL to an empty Postgres database whose name ends in "_test" or "_test_<n>" (E2E_DB_SSL:
// disable|require|verify-full, default require). tests/e2e/auth.setup.ts wipes it before every run.
// Several folders at once: each sets its own slot in .env (E2E_DATABASE_URL, E2E_PORT, E2E_MAIL_PORT,
// E2E_STORAGE_NAMESPACE; scripts/e2e-slot.mts prints them). With none set, a folder is slot 0, as before.
export const E2E_DB = process.env.E2E_DATABASE_URL ?? "";
export const SLOT = e2eSlot();
// The run locks its database and ports before Playwright starts the app server (globalSetup runs after the server, too
// late to guard the port), so a second run on the same slot stops at once. Only the runner takes them: workers load
// this file again (TEST_WORKER_INDEX is set) and hold nothing.
if (E2E_DB && process.env.TEST_WORKER_INDEX === undefined) {
  testDbName(E2E_DB, { host: process.env.DB_HOST, name: process.env.DB_NAME });
  const release = lockRun(E2E_DB, SLOT);
  process.on("exit", release);
}
export const E2E_DB_ENV = {
  DB_HOST: " ", // blank, so the app uses DATABASE_URL below instead of the real DB_* server
  DATABASE_URL: E2E_DB,
  DB_SSL: process.env.E2E_DB_SSL || "require",
  DB_SCHEMA: "",
};
const PORT = SLOT.port;
/** The mock WhatsApp Cloud API (tests/e2e/wa-mock.ts), started by wacloud.spec.ts; never the real Graph API. */
export const WA_MOCK_PORT = SLOT.port + 50;
/** Made-up WhatsApp settings for the test server only (the spec signs its webhook calls with the same secret). */
export const WA_TEST = { WA_TOKEN: "e2e-made-up-wa-token", WA_PHONE_ID: "1000", WA_APP_SECRET: "e2e-made-up-app-secret", WA_VERIFY_TOKEN: "e2e-verify" } as const;

/** Touch projects (mobile Phase 0): name, width, height. tests/phone/layouts.ts says which layout each must get. */
export const TOUCH = [
  ["phone-390", 390, 844],
  ["phone-360", 360, 740],
  ["duo-outer", 382, 618],
  ["duo-outer-land", 594, 406],
  ["duo-split", 385, 609],
  ["duo-inner", 669, 902],
  ["duo-inner-land", 951, 620],
  ["fold-inner", 984, 1092],
  ["ipad-mini", 744, 1133],
  ["ipad-11", 820, 1180],
  ["ipad-11-land", 1180, 820],
  ["ipad-13", 1032, 1376],
  ["ipad-13-land", 1376, 1032],
  ["android-tab", 800, 1280],
] as const;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  // A local mail catcher: sign-in codes go there, never to a real mailbox (tests/e2e/mail-sink.ts).
  globalSetup: "./tests/e2e/mail-sink.ts",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, storageState: "tests/e2e/.auth.json" },
      dependencies: ["setup"],
    },
    // Phones, foldables and tablets (docs/mobile-progress.md): touch projects that run tests/phone only. The Duo sizes
    // are WebKit's published Safari viewports; tablet sizes are the common ones. Confirm on real devices too.
    ...TOUCH.map(([name, width, height]) => ({
      name,
      testDir: "tests/phone",
      use: { ...devices["Desktop Chrome"], viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState: "tests/e2e/.auth.json" },
      dependencies: ["setup"],
    })),
    // Desktop with a mouse, for the phone tests that check nothing changed there.
    ...([["desk-1280", 1280, 800], ["desk-900", 900, 800]] as const).map(([name, width, height]) => ({
      name,
      testDir: "tests/phone",
      use: { ...devices["Desktop Chrome"], viewport: { width, height }, storageState: "tests/e2e/.auth.json" },
      dependencies: ["setup"],
    })),
  ],
  webServer: {
    command: `npx next dev -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/robots.txt`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      // The dev badge would cover the phone tab bar (next.config.ts).
      E2E_NO_DEV_BADGE: "1",
      ...E2E_DB_ENV,
      // Uploads go to the real bucket under a separate, test-only sub-folder (e2e-tests, or this slot's e2e-tests-<n>).
      STORAGE_NAMESPACE: SLOT.namespace,
      // No WhatsApp polling or paid AI calls during tests.
      EVOLUTION_API_URL: "",
      OPENROUTER_API_KEY: "",
      // Sign-in codes go to the local mail catcher (tests/e2e/mail-sink.ts), never the firm's mailbox.
      MAIL_SERVER: "127.0.0.1",
      MAIL_PORT: String(SLOT.mailPort),
      MAIL_USE_TLS: "false",
      MAIL_USERNAME: "e2e",
      MAIL_PASSWORD: "e2e",
      MAIL_DEFAULT_SENDER: "desk@e2e.invalid",
      // The Claude connector (SPEC §18.4) with a made-up token for the test server only. Never a real token.
      MCP_TOKEN: "e2e-made-up-connector-token-0000000000",
      // The shared-token path is off by default since OAuth (SPEC §18.4.1); the shared-token test needs it on.
      MCP_TOKEN_ENABLED: "true",
      // WhatsApp Cloud API (SPEC §15.25) against the local mock only: made-up secrets, no real WhatsApp call.
      ...WA_TEST,
      // .env's JOBS=off would leave a webhook's message for a worker the test server doesn't run: handle it here,
      // without starting the news, events or funding schedulers.
      WA_IN_PROCESS: "on",
      WA_API_BASE: `http://127.0.0.1:${WA_MOCK_PORT}/v21.0`,
      // The connector's write owner (SPEC §18.4.2): a made-up address, used by connector-write.spec.ts only.
      MCP_WRITE_OWNERS: "e2e.owner@niveshaay.com",
    },
  },
});
