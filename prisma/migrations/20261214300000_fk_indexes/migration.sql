-- Foreign-key columns without a leading index (load-reliability Stage 1): deletes that cascade or set null,
-- and the filters on them, no longer scan the whole table. Plain CREATE INDEX: the tables are small.
-- CreateIndex
CREATE INDEX "Company_sectorId_idx" ON "Company"("sectorId");

-- CreateIndex
CREATE INDEX "Summary_sourceFileId_idx" ON "Summary"("sourceFileId");

-- CreateIndex
CREATE INDEX "SummaryJob_sourceFileId_idx" ON "SummaryJob"("sourceFileId");

-- CreateIndex
CREATE INDEX "MisFigure_sourceFileId_idx" ON "MisFigure"("sourceFileId");

-- CreateIndex
CREATE INDEX "MisValue_sourceFileId_idx" ON "MisValue"("sourceFileId");

-- CreateIndex
CREATE INDEX "MisIssue_lineId_idx" ON "MisIssue"("lineId");

-- CreateIndex
CREATE INDEX "MisReadJob_fileId_idx" ON "MisReadJob"("fileId");

-- CreateIndex
CREATE INDEX "WaMessage_userId_receivedAt_idx" ON "WaMessage"("userId", "receivedAt");

-- CreateIndex
CREATE INDEX "OAuthRequest_clientId_idx" ON "OAuthRequest"("clientId");

-- CreateIndex
CREATE INDEX "OAuthGrant_clientId_idx" ON "OAuthGrant"("clientId");

-- CreateIndex
CREATE INDEX "DealFirm_fileId_idx" ON "DealFirm"("fileId");

-- CreateIndex
CREATE INDEX "DealBanker_fileId_idx" ON "DealBanker"("fileId");

-- CreateIndex
CREATE INDEX "BankerCheck_fileId_idx" ON "BankerCheck"("fileId");

