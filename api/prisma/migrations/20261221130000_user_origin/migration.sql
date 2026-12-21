-- How an account came to be (RANCH-86): `self` signed up through the app,
-- `admin` was created by an Owner or Admin, `setup` is the Owner made by
-- first-run setup. And who created it, when a person did.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'admin',
ADD COLUMN     "createdById" TEXT;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Accounts stored before the column existed are `admin`, as agreed for
-- RANCH-86, whatever way they really came: until now nothing kept it. The
-- Owner is the one made by setup. Who created an older account is not known,
-- so `createdById` stays empty for all of them.
UPDATE "User" SET "origin" = 'setup' WHERE "role" = 'Owner';
