-- Bankers (SPEC §15.23): a check can be a LinkedIn profile to confirm for a stored person, not tied to a deal.
ALTER TABLE "BankerCheck" ALTER COLUMN "companyId" DROP NOT NULL;
ALTER TABLE "BankerCheck" ADD COLUMN "bankerId" TEXT;
ALTER TABLE "BankerCheck" ADD COLUMN "linkedinUrl" TEXT;
CREATE INDEX "BankerCheck_bankerId_idx" ON "BankerCheck"("bankerId");
ALTER TABLE "BankerCheck" ADD CONSTRAINT "BankerCheck_bankerId_fkey" FOREIGN KEY ("bankerId") REFERENCES "Banker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
