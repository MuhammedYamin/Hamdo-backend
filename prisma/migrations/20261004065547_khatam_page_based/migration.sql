/*
  Warnings:

  - You are about to drop the column `lastAyahRead` on the `khatams` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE `khatams` DROP COLUMN `lastAyahRead`,
    ADD COLUMN `lastPage` INTEGER NULL;
