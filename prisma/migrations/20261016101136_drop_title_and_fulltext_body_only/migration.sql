/*
  Warnings:

  - You are about to drop the column `title` on the `public_questions` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX `public_questions_title_body_idx` ON `public_questions`;

-- AlterTable
ALTER TABLE `public_questions` DROP COLUMN `title`;

-- CreateIndex
CREATE FULLTEXT INDEX `public_questions_body_idx` ON `public_questions`(`body`);
