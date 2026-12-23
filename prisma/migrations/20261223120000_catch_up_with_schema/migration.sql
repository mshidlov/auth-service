-- Brings a database built by the earlier migrations up to schema.prisma without losing data.
-- MySQL commits each statement on its own, so the ones that depend on existing data come first
-- and `user`, which login reads, is changed last. Stop the old version of the app first: a user
-- it adds while this runs could end up without a `user_email` row.
-- If a statement after the first one fails, run it and the ones after it by hand and then
-- `prisma migrate resolve --applied 20261223120000_catch_up_with_schema`.

-- AlterTable
-- Renames `saltIterations` and adds the unique index. If this fails on duplicate
-- (`userId`, `password`) rows, nothing has been changed yet: remove the duplicates, run
-- `prisma migrate resolve --rolled-back 20261223120000_catch_up_with_schema` and deploy again.
-- '1' is the pepper version of hashes made without a pepper, which all existing rows are.
ALTER TABLE `password_history`
    MODIFY `id` BIGINT NOT NULL,
    CHANGE COLUMN `saltIterations` `iterations` INTEGER NOT NULL,
    ADD COLUMN `pepperVersion` VARCHAR(191) NOT NULL DEFAULT '1',
    ALTER COLUMN `createdAt` DROP DEFAULT,
    ADD UNIQUE INDEX `password_history_userId_password_key`(`userId`, `password`);

-- AlterTable
-- The default was only needed to fill the existing rows
ALTER TABLE `password_history` ALTER COLUMN `pepperVersion` DROP DEFAULT;

-- CreateTable
CREATE TABLE `user_email` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `userId` BIGINT NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `isVerified` BOOLEAN NOT NULL DEFAULT false,
    `isPrimary` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_email_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `user_email` ADD CONSTRAINT `user_email_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep every user's address as their primary email
INSERT INTO `user_email` (`userId`, `email`, `isVerified`, `isPrimary`, `createdAt`, `updatedAt`)
SELECT `id`, `email`, `isVerified`, true, `createdAt`, `updatedAt` FROM `user`;

-- AlterTable
-- Users signed in with their email address, so it becomes their username
ALTER TABLE `user`
    DROP INDEX `user_email_key`,
    CHANGE COLUMN `email` `username` VARCHAR(191) NOT NULL,
    ADD UNIQUE INDEX `user_username_key`(`username`);
