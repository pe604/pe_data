-- Claude connector and Ask (SPEC §18). Additive: three new tables, their indexes and foreign keys. Nothing dropped or changed.

-- CreateTable
CREATE TABLE "AskThread" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AskThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AskLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "lookedAt" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "costUsd" DECIMAL(10,6) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AskLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectorCall" (
    "id" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "companyId" TEXT,
    "bytes" INTEGER NOT NULL,
    "ms" INTEGER NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectorCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AskThread_userId_updatedAt_idx" ON "AskThread"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "AskLog_userId_createdAt_idx" ON "AskLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AskLog_createdAt_idx" ON "AskLog"("createdAt");

-- CreateIndex
CREATE INDEX "AskLog_threadId_createdAt_idx" ON "AskLog"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "ConnectorCall_createdAt_idx" ON "ConnectorCall"("createdAt");

-- AddForeignKey
ALTER TABLE "AskThread" ADD CONSTRAINT "AskThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AskLog" ADD CONSTRAINT "AskLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AskLog" ADD CONSTRAINT "AskLog_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "AskThread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

