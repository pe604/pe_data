-- SPEC §15.17 phase 3: a company's dashboard plan. Additive.
CREATE TABLE "DashPlan" (
    "companyId" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "linesKey" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "DashPlan_pkey" PRIMARY KEY ("companyId")
);

ALTER TABLE "DashPlan" ADD CONSTRAINT "DashPlan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
