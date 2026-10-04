-- CreateTable
CREATE TABLE `khatams` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `targetJuz` INTEGER NOT NULL DEFAULT 30,
    `targetDays` INTEGER NOT NULL DEFAULT 30,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,
    `completedJuz` INTEGER NOT NULL DEFAULT 0,
    `currentJuz` INTEGER NOT NULL DEFAULT 1,
    `lastAyahRead` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `khatams_userId_idx`(`userId`),
    INDEX `khatams_userId_completedAt_idx`(`userId`, `completedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `khatams` ADD CONSTRAINT `khatams_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
