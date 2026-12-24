-- Every existing refresh token becomes a session of its own, which ends after 7 days without a refresh.
-- The app must not run during this migration: the previous version cannot use the new columns.

-- CreateTable
CREATE TABLE `refresh_session` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `userId` BIGINT NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `refresh_session_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `refresh_session` (`userId`, `expiresAt`, `createdAt`, `updatedAt`)
SELECT `userId`, UTC_TIMESTAMP(3) + INTERVAL 7 DAY, `createdAt`, UTC_TIMESTAMP(3) FROM `refresh_token`;

-- AlterTable
ALTER TABLE `refresh_token`
    ADD COLUMN `sessionId` BIGINT NULL,
    ADD COLUMN `tokenHash` CHAR(64) NULL,
    ADD COLUMN `expiresAt` DATETIME(3) NULL,
    ADD COLUMN `usedAt` DATETIME(3) NULL;

-- `userId` was unique, so each user has exactly one session here
UPDATE `refresh_token` `t` JOIN `refresh_session` `s` ON `s`.`userId` = `t`.`userId`
SET `t`.`sessionId` = `s`.`id`, `t`.`tokenHash` = SHA2(`t`.`token`, 256), `t`.`expiresAt` = `s`.`expiresAt`;

-- DropForeignKey
ALTER TABLE `refresh_token` DROP FOREIGN KEY `refresh_token_userId_fkey`;

-- DropIndex
DROP INDEX `refresh_token_userId_key` ON `refresh_token`;

-- AlterTable
ALTER TABLE `refresh_token`
    DROP COLUMN `userId`,
    DROP COLUMN `token`,
    MODIFY `sessionId` BIGINT NOT NULL,
    MODIFY `tokenHash` CHAR(64) NOT NULL,
    MODIFY `expiresAt` DATETIME(3) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX `refresh_token_tokenHash_key` ON `refresh_token`(`tokenHash`);

-- CreateIndex
CREATE INDEX `refresh_token_sessionId_idx` ON `refresh_token`(`sessionId`);

-- AddForeignKey
ALTER TABLE `refresh_session` ADD CONSTRAINT `refresh_session_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_token` ADD CONSTRAINT `refresh_token_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `refresh_session`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
