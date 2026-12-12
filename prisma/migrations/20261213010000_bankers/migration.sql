-- Bankers (SPEC §15.23): firms, their people, deal links and checks. New tables only; nothing existing changes.
-- CreateTable
CREATE TABLE "BankerFirm" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "domain" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "linkedinUrl" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankerFirm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Banker" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "title" TEXT,
    "firmId" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "linkedinUrl" TEXT,
    "notes" TEXT,
    "teamMemberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Banker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealFirm" (
    "companyId" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "fileId" TEXT,
    "page" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealFirm_pkey" PRIMARY KEY ("companyId","firmId")
);

-- CreateTable
CREATE TABLE "DealBanker" (
    "companyId" TEXT NOT NULL,
    "bankerId" TEXT NOT NULL,
    "firmId" TEXT,
    "title" TEXT,
    "source" TEXT NOT NULL,
    "fileId" TEXT,
    "page" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealBanker_pkey" PRIMARY KEY ("companyId","bankerId")
);

-- CreateTable
CREATE TABLE "BankerCheck" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fileId" TEXT,
    "page" INTEGER,
    "name" TEXT,
    "title" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "firmName" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,

    CONSTRAINT "BankerCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankerFirm_nameKey_key" ON "BankerFirm"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "BankerFirm_domain_key" ON "BankerFirm"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "Banker_email_key" ON "Banker"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Banker_teamMemberId_key" ON "Banker"("teamMemberId");

-- CreateIndex
CREATE INDEX "Banker_nameKey_idx" ON "Banker"("nameKey");

-- CreateIndex
CREATE INDEX "Banker_firmId_idx" ON "Banker"("firmId");

-- CreateIndex
CREATE INDEX "DealFirm_firmId_idx" ON "DealFirm"("firmId");

-- CreateIndex
CREATE INDEX "DealBanker_bankerId_idx" ON "DealBanker"("bankerId");

-- CreateIndex
CREATE INDEX "DealBanker_firmId_idx" ON "DealBanker"("firmId");

-- CreateIndex
CREATE UNIQUE INDEX "BankerCheck_key_key" ON "BankerCheck"("key");

-- CreateIndex
CREATE INDEX "BankerCheck_status_createdAt_idx" ON "BankerCheck"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BankerCheck_companyId_idx" ON "BankerCheck"("companyId");

-- AddForeignKey
ALTER TABLE "Banker" ADD CONSTRAINT "Banker_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "BankerFirm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Banker" ADD CONSTRAINT "Banker_teamMemberId_fkey" FOREIGN KEY ("teamMemberId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealFirm" ADD CONSTRAINT "DealFirm_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealFirm" ADD CONSTRAINT "DealFirm_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "BankerFirm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealFirm" ADD CONSTRAINT "DealFirm_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealBanker" ADD CONSTRAINT "DealBanker_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealBanker" ADD CONSTRAINT "DealBanker_bankerId_fkey" FOREIGN KEY ("bankerId") REFERENCES "Banker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealBanker" ADD CONSTRAINT "DealBanker_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "BankerFirm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealBanker" ADD CONSTRAINT "DealBanker_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankerCheck" ADD CONSTRAINT "BankerCheck_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankerCheck" ADD CONSTRAINT "BankerCheck_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE SET NULL ON UPDATE CASCADE;

