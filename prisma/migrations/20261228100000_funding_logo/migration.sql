-- Letters v3.1 (Prompt 19.1): logos cached as PNG, one row a domain. Additive only.
CREATE TABLE "FundingLogo" (
    "domain" TEXT NOT NULL,
    "png" BYTEA,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FundingLogo_pkey" PRIMARY KEY ("domain")
);
