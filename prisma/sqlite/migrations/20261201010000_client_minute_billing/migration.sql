ALTER TABLE "Client" ADD COLUMN "hourBillingMode" TEXT NOT NULL DEFAULT 'rounded';
ALTER TABLE "Client" ADD COLUMN "hourBillingEffectiveFrom" DATETIME;
ALTER TABLE "Event" ADD COLUMN "clientHourBillingMode" TEXT NOT NULL DEFAULT 'rounded';
ALTER TABLE "Event" ADD COLUMN "clientHourBillingEffectiveFrom" DATETIME;
