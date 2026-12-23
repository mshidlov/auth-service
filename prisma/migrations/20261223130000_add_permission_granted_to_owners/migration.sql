-- MySQL commits the ALTER on its own. If the UPDATE fails after it, new account owners get no
-- permissions until you run the UPDATE by hand and then
-- `prisma migrate resolve --applied 20261223130000_add_permission_granted_to_owners`.

-- AlterTable
ALTER TABLE `permission` ADD COLUMN `grantedToOwners` BOOLEAN NOT NULL DEFAULT false;

-- Until now every permission was granted to new account owners: keep that for the existing rows
UPDATE `permission` SET `grantedToOwners` = true;
