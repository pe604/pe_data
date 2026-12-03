-- Funding v2 (SPEC §15.16.1): US view, sub-sectors and business model, theme radar.
-- Additive only: new nullable columns, columns with defaults and new tables. No drops, no stored value changes.

-- AlterTable
ALTER TABLE "FundingDeal" ADD COLUMN     "businessModel" TEXT,
ADD COLUMN     "hq" TEXT,
ADD COLUMN     "indiaNote" TEXT,
ADD COLUMN     "indiaPull" TEXT,
ADD COLUMN     "legacySector" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'NEWS',
ADD COLUMN     "region" TEXT NOT NULL DEFAULT 'IN',
ADD COLUMN     "secAccession" TEXT,
ADD COLUMN     "subSector" TEXT,
ADD COLUMN     "suggestion" JSONB;

-- CreateTable
CREATE TABLE "FundingSector" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "mergedInto" TEXT,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingSector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundingSubSector" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sectorId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "mergedInto" TEXT,
    "parentId" TEXT,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "firstSeen" DATE NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingSubSector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundingTaxonomyChange" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "from" TEXT[],
    "to" TEXT[],
    "roundsMoved" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "appliedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingTaxonomyChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FundingSector_name_key" ON "FundingSector"("name");

-- CreateIndex
CREATE UNIQUE INDEX "FundingSector_slug_key" ON "FundingSector"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "FundingSubSector_sectorId_name_key" ON "FundingSubSector"("sectorId", "name");

-- CreateIndex
CREATE INDEX "FundingTaxonomyChange_month_idx" ON "FundingTaxonomyChange"("month");

-- CreateIndex
CREATE UNIQUE INDEX "FundingDeal_secAccession_key" ON "FundingDeal"("secAccession");

-- CreateIndex
CREATE INDEX "FundingDeal_region_date_idx" ON "FundingDeal"("region", "date");

-- AddForeignKey
ALTER TABLE "FundingSubSector" ADD CONSTRAINT "FundingSubSector_sectorId_fkey" FOREIGN KEY ("sectorId") REFERENCES "FundingSector"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
