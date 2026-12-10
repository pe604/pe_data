-- A derived figure (SPEC §15.20) keeps how it was worked out and the files its inputs came from.
ALTER TABLE "MisValue" ADD COLUMN "derivation" JSONB;
