-- CreateTable
CREATE TABLE `public_questions` (
    `id` VARCHAR(191) NOT NULL,
    `askerId` VARCHAR(191) NOT NULL,
    `askerAlias` VARCHAR(20) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `status` ENUM('OPEN', 'CLAIMED', 'ANSWERED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `claimedById` VARCHAR(191) NULL,
    `claimedAt` DATETIME(3) NULL,
    `claimedExpiresAt` DATETIME(3) NULL,
    `answeredAt` DATETIME(3) NULL,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `public_questions_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `public_questions_askerId_idx`(`askerId`),
    INDEX `public_questions_claimedById_claimedExpiresAt_idx`(`claimedById`, `claimedExpiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `public_answers` (
    `id` VARCHAR(191) NOT NULL,
    `questionId` VARCHAR(191) NOT NULL,
    `scholarId` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `public_answers_questionId_key`(`questionId`),
    INDEX `public_answers_scholarId_idx`(`scholarId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `private_threads` (
    `id` VARCHAR(191) NOT NULL,
    `askerId` VARCHAR(191) NOT NULL,
    `askerAlias` VARCHAR(20) NOT NULL,
    `scholarId` VARCHAR(191) NOT NULL,
    `status` ENUM('OPEN', 'ACTIVE', 'EXPIRED', 'CLOSED', 'DECLINED') NOT NULL DEFAULT 'OPEN',
    `scholarFirstRepliedAt` DATETIME(3) NULL,
    `timerExpiresAt` DATETIME(3) NULL,
    `extensionUsed` BOOLEAN NOT NULL DEFAULT false,
    `declineReason` ENUM('BUSY', 'OUT_OF_SCOPE', 'UNABLE_TO_HELP', 'OTHER') NULL,
    `declinedAt` DATETIME(3) NULL,
    `lastActivityAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `private_threads_askerId_status_idx`(`askerId`, `status`),
    INDEX `private_threads_scholarId_status_idx`(`scholarId`, `status`),
    INDEX `private_threads_timerExpiresAt_idx`(`timerExpiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `private_messages` (
    `id` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `senderId` VARCHAR(191) NOT NULL,
    `senderRole` ENUM('ASKER', 'SCHOLAR') NOT NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `private_messages_threadId_createdAt_idx`(`threadId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `type` ENUM('PUBLIC_QUESTION_ANSWERED', 'PUBLIC_QUESTION_CLAIMED', 'PRIVATE_QUESTION_RECEIVED', 'PRIVATE_MESSAGE_RECEIVED') NOT NULL,
    `relatedId` VARCHAR(191) NOT NULL,
    `relatedType` VARCHAR(30) NOT NULL,
    `title` VARCHAR(100) NOT NULL,
    `body` VARCHAR(200) NOT NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_userId_readAt_idx`(`userId`, `readAt`),
    INDEX `notifications_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `push_tokens` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `token` VARCHAR(200) NOT NULL,
    `platform` ENUM('IOS', 'ANDROID') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `push_tokens_token_key`(`token`),
    INDEX `push_tokens_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `reports` (
    `id` VARCHAR(191) NOT NULL,
    `reportedById` VARCHAR(191) NOT NULL,
    `targetType` ENUM('PUBLIC_QUESTION', 'PUBLIC_ANSWER', 'PRIVATE_MESSAGE') NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `reason` ENUM('SPAM', 'ABUSE', 'OFF_TOPIC', 'PII', 'OTHER') NOT NULL,
    `notes` TEXT NULL,
    `status` ENUM('PENDING', 'REVIEWED', 'RESOLVED', 'DISMISSED') NOT NULL DEFAULT 'PENDING',
    `reviewedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,

    INDEX `reports_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `reports_targetType_targetId_idx`(`targetType`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `public_questions` ADD CONSTRAINT `public_questions_askerId_fkey` FOREIGN KEY (`askerId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_questions` ADD CONSTRAINT `public_questions_claimedById_fkey` FOREIGN KEY (`claimedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_answers` ADD CONSTRAINT `public_answers_questionId_fkey` FOREIGN KEY (`questionId`) REFERENCES `public_questions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `public_answers` ADD CONSTRAINT `public_answers_scholarId_fkey` FOREIGN KEY (`scholarId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `private_threads` ADD CONSTRAINT `private_threads_askerId_fkey` FOREIGN KEY (`askerId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `private_threads` ADD CONSTRAINT `private_threads_scholarId_fkey` FOREIGN KEY (`scholarId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `private_messages` ADD CONSTRAINT `private_messages_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `private_threads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `private_messages` ADD CONSTRAINT `private_messages_senderId_fkey` FOREIGN KEY (`senderId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `push_tokens` ADD CONSTRAINT `push_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_reportedById_fkey` FOREIGN KEY (`reportedById`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_reviewedById_fkey` FOREIGN KEY (`reviewedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
