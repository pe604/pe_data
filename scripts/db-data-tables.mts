// Which tables scripts/db-data.mts copies, and in what order. Kept apart from the script so a unit test
// (tests/unit/dbDataTables.test.ts) checks every model in prisma/schema.prisma is listed here: a new table fails
// `npm test` instead of the next backup.

// Parent tables first. Company.activeSummaryId, activeFitId and activeReadId are cycles, so they are
// set after those tables are loaded. Export refuses a table missing from this list, so a new table can't be left out.
export const ORDER = [
  "User", "TeamMember", "Sector", "AppSetting", "Company", "CompanyPerson", "Comment", "File", "Summary",
  "SummaryJob", "Rejection", "AuditLog", "WhatsAppIntake", "DeletionLog",
  // Portfolio, news and reminders (SPEC §15)
  "InvestmentRound", "QuarterSetting", "QuarterCheck", "Meeting", "CompanyContact", "CompanyUpdate", "ReminderRun",
  "ReminderLog", "NewsWatch", "NewsItem", "MisLine", "MisValue", "MisReading", "MisIssue", "DashPlan", "MisFigure", "MisReadJob", "ResultFormat",
  // Business map (SPEC §15.18)
  "LineLink", "BusinessUnitMap",
  // Events and funding (SPEC §15.14–15.16.1; the radar's watchlist, funds, sources and logos §15.14.1). Rows are copied with `select *`, so new FundingDeal columns travel too.
  "EventSector", "Event", "EventSeen", "WatchFund", "EventFund", "EventSource", "EventLogo", "FundingDeal", "FundingSeen", "FundingNote", "FundingSector", "FundingSubSector", "FundingTaxonomyChange",
  // Thesis and fit rating (SPEC §17)
  "ThesisVersion", "ThesisRow", "FitRating", "FitInput", "FitJob", "AnalystRead",
  // Claude connector and Ask (SPEC §18.7)
  "AskThread", "AskLog", "ConnectorCall",
  // Running costs (SPEC §15.21)
  "AiCall",
  // Bankers (SPEC §15.23)
  "BankerFirm", "Banker", "DealFirm", "DealBanker", "BankerCheck",
  // Results v2 (company defaults, a quarter's own format) and the WhatsApp results number (SPEC §15.25), 2026-12-14
  "ResultFormatDefault", "ResultQuarterFormat", "WaGroup", "WaMessage", "WaUnknown", "WaReview", "WaLog",
  // Timing lines (SPEC §15.27), 2026-12-23
  "PerfLog",
  // Funding letter logos (Prompt 19.1), 2026-12-28
  "FundingLogo",
];

// Sign-in (SPEC §3.1): sessions and codes are short-lived secrets, never copied between databases. After an import
// everyone signs in again; the allow list (User.canLogin) travels with User. The connector's OAuth rows (SPEC §18.4.1)
// are tokens and grants of the same kind: after an import each person connects Claude again.
export const SKIP = ["Session", "LoginCode", "OAuthClient", "OAuthRequest", "OAuthGrant", "OAuthToken"];

export const ACTIVE = [
  ["activeSummaryId", "Summary"],
  ["activeFitId", "FitRating"],
  ["activeReadId", "AnalystRead"],
] as const;

/** Tables in the database that are on neither list, sorted. */
export function unknownTables(present: string[]): string[] {
  return present.filter((t) => t !== "_prisma_migrations" && !ORDER.includes(t) && !SKIP.includes(t)).sort();
}

/** The message for unknown tables: what they are and where to add them. */
export function unknownMessage(unknown: string[]): string {
  return [
    `db-data.mts doesn't know ${unknown.length} table${unknown.length === 1 ? "" : "s"} in this database, so it copied nothing:`,
    ...unknown.map((t) => `  - ${t}`),
    "Add each to ORDER (after the tables it points to) or SKIP (secrets that must not be copied) in scripts/db-data-tables.mts.",
  ].join("\n");
}
