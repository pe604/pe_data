-- SPEC §15.14.2: the organiser check. Additive only.
ALTER TABLE "Event" ADD COLUMN "checkedAt" TIMESTAMP(3);
ALTER TABLE "Event" ADD COLUMN "checkNote" TEXT;
CREATE INDEX "Event_checkedAt_idx" ON "Event"("checkedAt");
