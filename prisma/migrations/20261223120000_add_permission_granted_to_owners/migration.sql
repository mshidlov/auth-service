-- AlterTable
ALTER TABLE `permission` ADD COLUMN `grantedToOwners` BOOLEAN NOT NULL DEFAULT false;

-- Until now every permission was granted to new account owners: keep that for the existing rows
UPDATE `permission` SET `grantedToOwners` = true;
