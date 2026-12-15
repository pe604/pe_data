-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "logosNotRead" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "radarAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "WatchFund" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "aliases" TEXT[],
    "group" TEXT,
    "star" BOOLEAN NOT NULL DEFAULT false,
    "size" TEXT,
    "sizeDate" TEXT,
    "source" TEXT,
    "stage" TEXT,
    "sectors" TEXT,
    "whyGood" TEXT,
    "flag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WatchFund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventFund" (
    "eventId" TEXT NOT NULL,
    "fundId" TEXT NOT NULL,
    "how" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "foundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventFund_pkey" PRIMARY KEY ("eventId","fundId")
);

-- CreateTable
CREATE TABLE "EventSource" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "site" TEXT,
    "foundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventLogo" (
    "url" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "names" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventLogo_pkey" PRIMARY KEY ("url")
);

-- CreateIndex
CREATE UNIQUE INDEX "WatchFund_name_key" ON "WatchFund"("name");

-- CreateIndex
CREATE INDEX "EventFund_fundId_idx" ON "EventFund"("fundId");

-- CreateIndex
CREATE UNIQUE INDEX "EventSource_eventId_url_key" ON "EventSource"("eventId", "url");

-- CreateIndex
CREATE INDEX "EventLogo_hash_idx" ON "EventLogo"("hash");

-- AddForeignKey
ALTER TABLE "EventFund" ADD CONSTRAINT "EventFund_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventFund" ADD CONSTRAINT "EventFund_fundId_fkey" FOREIGN KEY ("fundId") REFERENCES "WatchFund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventSource" ADD CONSTRAINT "EventSource_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

