-- SPEC §15.18, business map (2026-12-03): how a company's lines connect, and its business units. Additive: two new
-- tables, nothing dropped or changed.
CREATE TABLE "LineLink" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "sign" INTEGER NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL,
    "driverKind" TEXT,
    "origin" TEXT,
    "verifiedPeriods" INTEGER NOT NULL DEFAULT 0,
    "worstGap" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessUnitMap" (
    "companyId" TEXT NOT NULL,
    "units" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessUnitMap_pkey" PRIMARY KEY ("companyId")
);

CREATE INDEX "LineLink_companyId_idx" ON "LineLink"("companyId");
CREATE INDEX "LineLink_parentId_idx" ON "LineLink"("parentId");
CREATE INDEX "LineLink_childId_idx" ON "LineLink"("childId");
CREATE UNIQUE INDEX "LineLink_groupId_childId_key" ON "LineLink"("groupId", "childId");

ALTER TABLE "LineLink" ADD CONSTRAINT "LineLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LineLink" ADD CONSTRAINT "LineLink_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "MisLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LineLink" ADD CONSTRAINT "LineLink_childId_fkey" FOREIGN KEY ("childId") REFERENCES "MisLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BusinessUnitMap" ADD CONSTRAINT "BusinessUnitMap_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
