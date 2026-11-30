-- DropIndex
DROP INDEX "MisLine_companyId_section_key_key";

-- AlterTable
ALTER TABLE "MisLine" ADD COLUMN     "entity" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "std" TEXT;

-- AlterTable
ALTER TABLE "MisValue" ADD COLUMN     "pinned" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MisReading" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "value" DECIMAL(24,6) NOT NULL,
    "source" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "rowLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MisReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MisIssue" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "lineId" TEXT,
    "period" TEXT,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MisIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MisReading_fileId_idx" ON "MisReading"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "MisReading_lineId_period_fileId_key" ON "MisReading"("lineId", "period", "fileId");

-- CreateIndex
CREATE INDEX "MisIssue_companyId_status_idx" ON "MisIssue"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MisIssue_companyId_key_key" ON "MisIssue"("companyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "MisLine_companyId_entity_section_key_key" ON "MisLine"("companyId", "entity", "section", "key");

-- AddForeignKey
ALTER TABLE "MisReading" ADD CONSTRAINT "MisReading_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "MisLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MisReading" ADD CONSTRAINT "MisReading_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MisIssue" ADD CONSTRAINT "MisIssue_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MisIssue" ADD CONSTRAINT "MisIssue_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "MisLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
