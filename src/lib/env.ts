import "server-only";
import { z } from "zod";
import { dbConfig } from "@/lib/db-config";
import { MIS_PDF_MODEL } from "@/lib/ai/models";
import { parseOwners } from "@/lib/domain/mcpWrite";

// The only place that reads process.env. Never log these values.
const schema = z.object({
  // Postgres (SPEC §2): DB_* parts, or one DATABASE_URL. Checked by dbConfig() below.
  DB_HOST: z.string().optional(),
  DB_PORT: z.string().optional(),
  DB_USER: z.string().optional(),
  DB_PASS: z.string().optional(),
  DB_NAME: z.string().optional(),
  DB_SSL: z.enum(["disable", "require", "verify-full"]).default("verify-full"),
  DB_SSL_CA: z.string().optional(),
  DB_SCHEMA: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
  DATABASE_URL: z.string().optional(),
  // Connection pool per process (web and worker each have their own). The sum of all pools (web + worker + the
  // funding-only app, which shares this database) must stay under the database's max_connections.
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).optional().default(10),
  // How long a query waits for a free pooled connection before it fails (ms).
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).optional().default(20_000),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_MODEL: z.string().optional().default(""), // no longer read (SPEC §15.22); OPENROUTER_SUMMARY_MODEL instead
  OPENROUTER_SUMMARY_MODEL: z.string().optional().default(""),
  // Optional OpenRouter management key: only to read the account's last 30 days by model for the Costs panel (SPEC §15.21)
  OPENROUTER_MANAGEMENT_KEY: z.string().optional().default(""),
  // Reading MIS figures (SPEC §15.11): cheaper models; PDFs need one that reads PDFs
  OPENROUTER_MIS_MODEL: z.string().optional().default(""),
  OPENROUTER_MIS_PDF_MODEL: z.string().optional().default(""),
  // How much AI one script run may spend, in US$ (SPEC §15.21). Not applied inside the app's server.
  AI_RUN_CAP_USD: z.coerce.number().positive().optional().default(2),
  // The model that writes the funding column and weekly note (SPEC §15.16)
  OPENROUTER_FUNDING_MODEL: z.string().optional().default(""),
  // The model that plans each company's numbers dashboard (SPEC §15.17 phase 3)
  OPENROUTER_NUMBERS_MODEL: z.string().optional().default(""),
  // S3-compatible file storage (SPEC §2). All files are encrypted before upload.
  AWS_S3_ENDPOINT_URL: z.string().url(),
  AWS_S3_BUCKET_NAME: z.string().min(1),
  AWS_S3_FOLDER: z.string().min(1).regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/, "folder without leading/trailing slashes"),
  AWS_ACCESS_KEY_ID: z.string().min(1),
  AWS_SECRET_ACCESS_KEY: z.string().min(1),
  AWS_REGION: z.string().min(1).default("us-east-1"),
  STORAGE_ENCRYPTION_KEY: z
    .string()
    .refine((s) => Buffer.from(s, "base64").length === 32, "must be 32 random bytes, base64-encoded"),
  STORAGE_NAMESPACE: z.string().regex(/^[a-z0-9-]+$/).default("files"),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(50),
  SOFFICE_PATH: z.string().optional().default(""),
  // WhatsApp intake via Evolution API (SPEC §14)
  EVOLUTION_API_URL: z.string().optional().default(""),
  EVOLUTION_API_KEY: z.string().optional().default(""),
  EVOLUTION_INSTANCE: z.string().optional().default(""),
  EVOLUTION_Receiver: z.string().optional().default(""),
  WHATSAPP_POLL_SECONDS: z.coerce.number().int().min(15).default(60),
  // WhatsApp Business Platform Cloud API, MIS in and result out (SPEC §15.25). A separate number from Evolution (§14).
  // All four set = on. WA_API_BASE is the Graph API root (tests point it at a local mock; never a real call in tests).
  WA_TOKEN: z.string().optional().default(""),
  WA_PHONE_ID: z.string().regex(/^\d*$/).optional().default(""),
  WA_APP_SECRET: z.string().optional().default(""),
  WA_VERIFY_TOKEN: z.string().optional().default(""),
  WA_API_BASE: z.string().url().default("https://graph.facebook.com/v21.0"),
  // Portfolio news agent (SPEC §15.10): LinkedIn posts via Apify; WhatsApp group for news (default: the intake group)
  APIFY_TOKEN: z.string().optional().default(""),
  NEWS_WHATSAPP_GROUP: z.string().optional().default(""),
  // The WhatsApp group for new events (SPEC §15.14). Unset = no event messages
  EVENTS_WHATSAPP_GROUP: z.string().optional().default(""),
  // Events radar (SPEC §15.14.1): the monthly cap for reading logos from images, in US$, and the model that reads them
  EVENTS_VISION_CAP_USD: z.coerce.number().min(0).optional().default(3),
  EVENTS_VISION_MODEL: z.string().optional().default(""),
  // The WhatsApp group for the weekly and monthly funding notes (SPEC §15.16). Unset = no funding messages
  FUNDING_WHATSAPP_GROUP: z.string().optional().default(""),
  // SEC EDGAR asks every automated client to name itself (SPEC §15.16.1): "Firm name contact@example.com".
  // Unset = the Form D reader doesn't run.
  SEC_USER_AGENT: z.string().optional().default(""),
  // The dashboard's public address (e.g. https://pe.example.com), for short news links in WhatsApp (APP_URL/n/<code>)
  APP_URL: z.string().url().optional(),
  // "funding" = a separate, read-only deployment showing only the Funding tab (SPEC §15.16): every other page, action
  // and file route is refused and no background jobs run. Default "full" = the whole dashboard.
  APP_MODE: z.enum(["full", "funding"]).optional().default("full"),
  // "off" = start no background jobs (no workers, pollers or schedulers): for a local preview against the real
  // database while the deployed app runs them. Default "on".
  JOBS: z.enum(["on", "off"]).optional().default("on"),
  // Test server only (playwright.config.ts): handle a webhook's WhatsApp message in this process even with JOBS=off,
  // without starting the other jobs. Never set in production: there the worker service handles it.
  WA_IN_PROCESS: z.enum(["on", "off"]).optional().default("off"),
  // Sign-in codes by email (SPEC §3.1): the firm's Microsoft 365 mailbox over SMTP (STARTTLS on 587)
  MAIL_SERVER: z.string().optional().default(""),
  MAIL_PORT: z.coerce.number().int().positive().optional().default(587),
  MAIL_USE_TLS: z.string().optional().default("true"),
  MAIL_USERNAME: z.string().optional().default(""),
  MAIL_PASSWORD: z.string().optional().default(""),
  MAIL_DEFAULT_SENDER: z.string().optional().default(""),
  NODE_ENV: z.string().optional().default("development"),
  // Performance audit: "1" logs a timing line per action, page and route (and a Server-Timing header on routes);
  // "sql" also logs each query's SQL with its duration (for EXPLAIN). Off when unset. Never logs values.
  PERF_LOG: z.enum(["", "1", "sql"]).optional().default(""),
  // Claude connector (SPEC §18.4.1): people sign in with OAuth. The shared token (32+ characters) is a second way in,
  // for Claude Code only, and works only with MCP_TOKEN_ENABLED=true (off by default)
  MCP_TOKEN: z.string().optional().default(""),
  MCP_TOKEN_ENABLED: z.enum(["", "true", "false"]).optional().default(""),
  // Who may change data from Claude (SPEC §18.4.2): comma-separated emails of signed-in people. Everyone else is read
  // only. Empty = nobody can write.
  MCP_WRITE_OWNERS: z.string().optional().default(""),
  // The model Ask uses (SPEC §18.5)
  OPENROUTER_ASK_MODEL: z.string().optional().default(""),
  // Ask's monthly cap in US$ (SPEC §18.5). Read leniently below: an unreadable value falls back to the default
  ASK_MONTHLY_CAP_USD: z.string().optional().default(""),
});

const blankToUndefined = Object.fromEntries(
  Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v]),
);

export const env = schema.parse(blankToUndefined);

/** Resolved Postgres connection settings (throws at startup when the database isn't configured). */
export const dbSettings = dbConfig(env);

export const maxUploadBytes = env.MAX_UPLOAD_MB * 1024 * 1024;

export const whatsappConfigured = Boolean(
  env.EVOLUTION_API_URL && env.EVOLUTION_API_KEY && env.EVOLUTION_INSTANCE && env.EVOLUTION_Receiver,
);

/** The WhatsApp Cloud API results number (SPEC §15.25). */
export const waCloudConfigured = Boolean(env.WA_TOKEN && env.WA_PHONE_ID && env.WA_APP_SECRET && env.WA_VERIFY_TOKEN);

/** LinkedIn posts for the news agent need an Apify token. */
export const apifyConfigured = Boolean(env.APIFY_TOKEN);
/**
 * The WhatsApp group for portfolio news. Only NEWS_WHATSAPP_GROUP: never the deck-intake group, which isn't for news.
 * Unset = no news messages (news is still saved to company updates).
 */
export const newsWhatsappTo = env.NEWS_WHATSAPP_GROUP;
/** The WhatsApp group for new events. Unset = no event messages: they wait until it is set. */
export const eventsWhatsappTo = env.EVENTS_WHATSAPP_GROUP;
/** The events radar's monthly cap for the image step, US$ (SPEC §15.14.1). 0 turns the image step off. */
export const eventsVisionCapUsd = env.EVENTS_VISION_CAP_USD;
/** The model that reads logos; empty = the basic tier (which reads images). */
export const eventsVisionModel = env.EVENTS_VISION_MODEL.trim();
/** The WhatsApp group for funding notes: the portfolio updates group unless FUNDING_WHATSAPP_GROUP names another. */
export const fundingWhatsappTo = env.FUNDING_WHATSAPP_GROUP || env.NEWS_WHATSAPP_GROUP;
/** The User-Agent for sec.gov requests; empty = no Form D reading. */
export const secUserAgent = env.SEC_USER_AGENT.trim();
/** True in the funding-only deployment (APP_MODE=funding). */
export const fundingOnly = env.APP_MODE === "funding";
/** False when JOBS=off: no background jobs in this process. */
export const jobsOn = env.JOBS === "on";
/**
 * True when this process runs the background jobs: JOBS=on and not the funding-only app. False on the web service
 * (JOBS=off): there a queued job just waits in the database for the worker service's next tick.
 */
export function runsJobs(): boolean {
  return jobsOn && !fundingOnly;
}
/** True when this process handles WhatsApp Cloud messages: the jobs process, or the test server (WA_IN_PROCESS=on). */
export function runsWaCloud(): boolean {
  return runsJobs() || (env.WA_IN_PROCESS === "on" && !fundingOnly);
}
/** The dashboard's address without a trailing slash, or null. */
export const appUrl = env.APP_URL ? env.APP_URL.replace(/\/+$/, "") : null;

/** Short link for a news item (SPEC §15.10), or the original link when APP_URL isn't set. */
export const newsLink = (code: string | null, url: string) => (env.APP_URL && code ? `${env.APP_URL.replace(/\/+$/, "")}/n/${code}` : url);

/** Sign-in codes can be sent (SPEC §3.1). Without them nobody can sign in; there is no open-access fallback. */
export const mailConfigured = Boolean(env.MAIL_SERVER && env.MAIL_USERNAME && env.MAIL_PASSWORD);
/** The sign-in email's From address: MAIL_DEFAULT_SENDER, else the mailbox itself. */
export const mailFrom = env.MAIL_DEFAULT_SENDER || env.MAIL_USERNAME;

/** AI summaries are on when an OpenRouter key is set. */
export const aiConfigured = Boolean(env.OPENROUTER_API_KEY);

/**
 * Deck summaries (SPEC §15.22): Claude Sonnet 5.5, the top tier, because summaries are sensitive. Reads PDFs natively.
 * OPENROUTER_SUMMARY_MODEL overrides it. OPENROUTER_MODEL is no longer read: it still named the retired
 * google/gemini-2.5-pro in places.
 */
export const aiModel = env.OPENROUTER_SUMMARY_MODEL || "anthropic/claude-sonnet-5.5";

/**
 * Reading MIS figures (SPEC §15.11): a cheap, fast model for Excel (it only maps the layout; figures come from the
 * cells) and images, and one that reads PDFs natively for PDFs. Both checked against real MIS files.
 */
// SPEC §15.22: the basic tier for Excel (DeepSeek 4.1 Flash, 17 Oct version), the reader tier for PDFs and images
// (Claude Haiku 5.5; Gemini 3 Flash, the model it replaced, is its fallback).
export const misModel = env.OPENROUTER_MIS_MODEL || "deepseek/deepseek-v4.1-flash-1017";
// MIS PDFs and images: Gemini 3 Flash (SPEC §15.22). Tested 2026-12-11 on 4 PDFs against Haiku 5.5: 81% of saved
// figures reproduced vs 62% (Haiku left a third of the rows unread), about US$0.06 more a file.
export const misPdfModel = env.OPENROUTER_MIS_PDF_MODEL || MIS_PDF_MODEL;
/**
 * How much AI one script run may spend (SPEC §15.21): AI_RUN_CAP_USD, US$2 unless set. Null inside the app's server,
 * whose jobs are steady and small. Bulk runs from laptops made 57% of December's bill: a bigger run is a decision,
 * made by raising the cap for that run.
 */
// NEXT_RUNTIME ("nodejs" or "edge") is written into the server build by Next.js, so it is read by name, not from `env`.
export const aiRunCapUsd = process.env.NEXT_RUNTIME ? null : env.AI_RUN_CAP_USD;
/** The funding column and weekly note (SPEC §15.16, §15.22): the top tier, Sonnet 5.5 (was Opus 5.5, twice the price). */
export const fundingModel = env.OPENROUTER_FUNDING_MODEL || "anthropic/claude-sonnet-5.5";
/** The funding letters from v3 (SPEC §15.16.3): pinned, not overridable, so the letters stay comparable week to week. */
export const letterModel = "anthropic/claude-sonnet-5.5";
/**
 * The dashboard plan (SPEC §15.17 phase 3): how a company makes money and how its numbers should be shown. A strong
 * model, once per company and when its lines change; it reads line names only, never figures.
 */
export const numbersModel = env.OPENROUTER_NUMBERS_MODEL || "anthropic/claude-sonnet-5.5"; // SPEC §15.22 (was Opus 5.5)

/** The connector's token must be at least this long (SPEC §18.4). */
export const MCP_TOKEN_MIN = 32;
/**
 * The shared token path (SPEC §18.4.1): only with MCP_TOKEN_ENABLED=true and a token of 32+ characters. Off by default;
 * the connector itself is on either way (people sign in with OAuth).
 */
export const sharedTokenOn = env.MCP_TOKEN_ENABLED === "true" && env.MCP_TOKEN.length >= MCP_TOKEN_MIN;
if (env.MCP_TOKEN_ENABLED === "true" && !sharedTokenOn) console.warn("shared connector token off: MCP_TOKEN is shorter than 32 characters");
/** The shared token (never logged, never in a URL); empty when that path is off. */
export const mcpToken = sharedTokenOn ? env.MCP_TOKEN : "";

/** The connector's write owners (SPEC §18.4.2): lower-cased emails. Checked on the server only, never from the client. */
export const mcpWriteOwners = parseOwners(env.MCP_WRITE_OWNERS);

/**
 * Ask's model (SPEC §18.5): a fixed model, not the `~anthropic/claude-sonnet-latest` alias, so a silent model change
 * can't break the Ask eval (scripts/ask-eval.mts). Tool calling with data_collection "deny" checked on OpenRouter.
 */
export const askModel = env.OPENROUTER_ASK_MODEL || "anthropic/claude-sonnet-5.5";

/** Ask's monthly cap in US$ (SPEC §18.5), default 25. A blank, unreadable or non-positive value uses the default. */
export const ASK_CAP_DEFAULT = 25;
export const askMonthlyCapUsd = (() => {
  const n = Number(env.ASK_MONTHLY_CAP_USD);
  return env.ASK_MONTHLY_CAP_USD && Number.isFinite(n) && n > 0 ? n : ASK_CAP_DEFAULT;
})();
