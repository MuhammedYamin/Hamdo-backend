-- DropIndex
DROP INDEX `users_emailVerificationToken_key` ON `users`;

-- AlterTable
ALTER TABLE `users` ADD COLUMN `dob` VARCHAR(191) NULL,
    ADD COLUMN `gender` VARCHAR(191) NULL,
    ADD COLUMN `phone` VARCHAR(191) NULL;
