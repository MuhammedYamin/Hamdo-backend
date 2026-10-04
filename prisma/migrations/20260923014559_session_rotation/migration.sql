-- AlterTable
ALTER TABLE `sessions` ADD COLUMN `revokedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `sessions_expiresAt_idx` ON `sessions`(`expiresAt`);
