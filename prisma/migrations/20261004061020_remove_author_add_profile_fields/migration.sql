/*
  Warnings:

  - You are about to drop the column `createdById` on the `articles` table. All the data in the column will be lost.
  - You are about to drop the `authors` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE `articles` DROP FOREIGN KEY `articles_authorId_fkey`;

-- DropForeignKey
ALTER TABLE `articles` DROP FOREIGN KEY `articles_createdById_fkey`;

-- DropIndex
DROP INDEX `articles_authorId_fkey` ON `articles`;

-- DropIndex
DROP INDEX `articles_createdById_fkey` ON `articles`;

-- AlterTable
ALTER TABLE `articles` DROP COLUMN `createdById`;

-- AlterTable
ALTER TABLE `users` ADD COLUMN `bio` VARCHAR(200) NULL,
    ADD COLUMN `isPremium` BOOLEAN NOT NULL DEFAULT false;

-- DropTable
DROP TABLE `authors`;

-- CreateIndex
CREATE INDEX `articles_authorId_status_publishedAt_idx` ON `articles`(`authorId`, `status`, `publishedAt`);

-- CreateIndex
CREATE INDEX `users_role_scholarStatus_idx` ON `users`(`role`, `scholarStatus`);

-- AddForeignKey
ALTER TABLE `articles` ADD CONSTRAINT `articles_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
