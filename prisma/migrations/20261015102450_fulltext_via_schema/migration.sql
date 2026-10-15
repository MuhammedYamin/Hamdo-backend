/*
  Warnings:

  - A unique constraint covering the columns `[askerAlias]` on the table `public_questions` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE FULLTEXT INDEX `public_answers_body_idx` ON `public_answers`(`body`);

-- CreateIndex
CREATE UNIQUE INDEX `public_questions_askerAlias_key` ON `public_questions`(`askerAlias`);

-- CreateIndex
CREATE FULLTEXT INDEX `public_questions_title_body_idx` ON `public_questions`(`title`, `body`);
