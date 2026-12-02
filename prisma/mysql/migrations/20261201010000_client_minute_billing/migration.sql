ALTER TABLE `Client`
  ADD COLUMN `hourBillingMode` VARCHAR(20) NOT NULL DEFAULT 'rounded',
  ADD COLUMN `hourBillingEffectiveFrom` DATETIME(3) NULL;
ALTER TABLE `Event`
  ADD COLUMN `clientHourBillingMode` VARCHAR(20) NOT NULL DEFAULT 'rounded',
  ADD COLUMN `clientHourBillingEffectiveFrom` DATETIME(3) NULL;
