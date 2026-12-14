-- Results v2 (SPEC §15.24, 2026-12-14): versioned company default result formats and per-quarter formats. Additive only.
CREATE TABLE "ResultFormatDefault" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "format" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "setById" TEXT NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isLive" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ResultFormatDefault_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ResultFormatDefault_companyId_version_key" ON "ResultFormatDefault"("companyId", "version");
CREATE INDEX "ResultFormatDefault_companyId_isLive_idx" ON "ResultFormatDefault"("companyId", "isLive");
ALTER TABLE "ResultFormatDefault" ADD CONSTRAINT "ResultFormatDefault_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ResultFormatDefault" ADD CONSTRAINT "ResultFormatDefault_setById_fkey" FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ResultQuarterFormat" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "format" JSONB NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ResultQuarterFormat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ResultQuarterFormat_companyId_period_key" ON "ResultQuarterFormat"("companyId", "period");
ALTER TABLE "ResultQuarterFormat" ADD CONSTRAINT "ResultQuarterFormat_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ResultQuarterFormat" ADD CONSTRAINT "ResultQuarterFormat_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
