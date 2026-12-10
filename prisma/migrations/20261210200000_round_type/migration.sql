-- Rounds: primary or secondary, post-money, round size, valuation (SPEC §15.1). Additive only: no existing value changes.
ALTER TABLE "InvestmentRound" ADD COLUMN "type" TEXT NOT NULL DEFAULT 'PRIMARY';
ALTER TABLE "InvestmentRound" ADD COLUMN "typeChecked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InvestmentRound" ADD COLUMN "postMoney" DECIMAL(16,2);
ALTER TABLE "InvestmentRound" ADD COLUMN "roundSize" DECIMAL(14,2);
ALTER TABLE "InvestmentRound" ADD COLUMN "valuation" DECIMAL(16,2);
ALTER TABLE "InvestmentRound" ADD CONSTRAINT "InvestmentRound_type_check" CHECK ("type" IN ('PRIMARY', 'SECONDARY'));
