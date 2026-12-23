-- Timing lines kept in the database (PERF_LOG): a new table only.
CREATE TABLE "PerfLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "name" TEXT NOT NULL,
    "totalMs" INTEGER NOT NULL,
    "dbMs" INTEGER NOT NULL,
    "queries" INTEGER NOT NULL,
    "chain" INTEGER NOT NULL,
    "slowest" TEXT,
    "slowestMs" INTEGER,
    "repeats" TEXT,
    "kb" DOUBLE PRECISION,
    "failed" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "PerfLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PerfLog_at_idx" ON "PerfLog"("at");
CREATE INDEX "PerfLog_name_at_idx" ON "PerfLog"("name", "at");
