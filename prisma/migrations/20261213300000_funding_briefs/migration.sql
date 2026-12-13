-- Funding briefs from news articles (SPEC §15.16, 2026-12-13)
ALTER TABLE "FundingDeal" ADD COLUMN "brief" JSONB;
ALTER TABLE "FundingDeal" ADD COLUMN "briefAt" TIMESTAMP(3);
