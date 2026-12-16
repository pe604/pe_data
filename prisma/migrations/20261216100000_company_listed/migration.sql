-- Move to IPO (SPEC §10.3). Additive: a status for a deal that listed without us, and the listing date.
-- A company we hold stays INVESTED with listedAt set. The new value is not used in this migration.
ALTER TYPE "CompanyStatus" ADD VALUE IF NOT EXISTS 'LISTED';
ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "listedAt" DATE;
