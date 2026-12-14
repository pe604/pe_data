-- WhatsApp Cloud API: MIS in, result out (SPEC §15.25, 2026-12-14). Additive only.
-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "waCodeExpires" TIMESTAMP(3),
ADD COLUMN     "waCodeHash" TEXT,
ADD COLUMN     "whatsappVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "waAutoSend" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "File" ADD COLUMN     "sha256" TEXT,
ADD COLUMN     "via" TEXT;

-- CreateTable
CREATE TABLE "WaMessage" (
    "id" TEXT NOT NULL,
    "waId" TEXT NOT NULL,
    "fromNumber" TEXT NOT NULL,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "mediaId" TEXT,
    "fileName" TEXT,
    "caption" TEXT,
    "text" TEXT,
    "fileId" TEXT,
    "companyId" TEXT,
    "month" TEXT,
    "readJobId" TEXT,
    "candidates" TEXT[],
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handledAt" TIMESTAMP(3),

    CONSTRAINT "WaMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaUnknown" (
    "id" TEXT NOT NULL,
    "fromNumber" TEXT NOT NULL,
    "fileName" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaUnknown_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaReview" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "fileId" TEXT,
    "senderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "revised" BOOLEAN NOT NULL DEFAULT false,
    "imageKeys" TEXT[],
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "sendAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaGroup" (
    "id" TEXT NOT NULL,
    "waGroupId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "inviteLink" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "companyId" TEXT,
    "step" TEXT NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "WaLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WaMessage_waId_key" ON "WaMessage"("waId");

-- CreateIndex
CREATE INDEX "WaMessage_status_receivedAt_idx" ON "WaMessage"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "WaMessage_fromNumber_receivedAt_idx" ON "WaMessage"("fromNumber", "receivedAt");

-- CreateIndex
CREATE INDEX "WaUnknown_at_idx" ON "WaUnknown"("at");

-- CreateIndex
CREATE INDEX "WaReview_status_sendAt_idx" ON "WaReview"("status", "sendAt");

-- CreateIndex
CREATE INDEX "WaReview_companyId_period_idx" ON "WaReview"("companyId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "WaGroup_waGroupId_key" ON "WaGroup"("waGroupId");

-- CreateIndex
CREATE INDEX "WaLog_at_idx" ON "WaLog"("at");

-- CreateIndex
CREATE INDEX "File_companyId_sha256_idx" ON "File"("companyId", "sha256");

-- AddForeignKey
ALTER TABLE "WaMessage" ADD CONSTRAINT "WaMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaReview" ADD CONSTRAINT "WaReview_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaReview" ADD CONSTRAINT "WaReview_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaReview" ADD CONSTRAINT "WaReview_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

