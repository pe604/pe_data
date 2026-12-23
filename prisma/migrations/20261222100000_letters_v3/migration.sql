-- Letters v3 (SPEC §15.16.3): additive, nullable columns only.
ALTER TABLE "FundingDeal" ADD COLUMN "briefTries" INTEGER;
ALTER TABLE "FundingDeal" ADD COLUMN "briefTriedAt" TIMESTAMP(3);
ALTER TABLE "FundingDeal" ADD COLUMN "held" TEXT;
ALTER TABLE "FundingDeal" ADD COLUMN "checkedAt" TIMESTAMP(3);
ALTER TABLE "FundingDeal" ADD COLUMN "domain" TEXT;
