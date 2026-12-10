-- A derived figure (SPEC §15.20) keeps how it was worked out and the files its inputs came from.
ALTER TABLE "MisValue" ADD COLUMN "derivation" JSONB;
-- DERIVED is a source of its own (held like MANUAL and IMPORT); the check allowed only the reading sources.
ALTER TABLE "MisValue" DROP CONSTRAINT "MisValue_source_check";
ALTER TABLE "MisValue" ADD CONSTRAINT "MisValue_source_check" CHECK ("source" IN ('MIS', 'RESULT', 'STATEMENT', 'MANUAL', 'IMPORT', 'DERIVED'));
