-- SPEC §17.13, data model changed on 2026-11-28: the AI view replaces the score. Additive: no table, column or row is
-- dropped, and no stored value changes. Schema 1 reads keep their overall; their stage and reason stay null.
ALTER TABLE "AnalystRead" ALTER COLUMN "overall" DROP NOT NULL;
ALTER TABLE "AnalystRead" ADD COLUMN "stage" TEXT;
ALTER TABLE "AnalystRead" ADD COLUMN "reason" TEXT;
