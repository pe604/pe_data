-- SPEC §15.17: figures can come from financial statements too. Widens the check only (no rows change).
ALTER TABLE "MisValue" DROP CONSTRAINT "MisValue_source_check";
ALTER TABLE "MisValue" ADD CONSTRAINT "MisValue_source_check" CHECK ("source" IN ('MIS', 'RESULT', 'STATEMENT', 'MANUAL', 'IMPORT'));
