-- Additive (CLEAN-285): when the person a conversation belongs to last had it
-- on screen. The agent list marks a conversation whose last message is later
-- than this as "new reply".
--
-- Existing rows are given the moment of the migration, on purpose: without it
-- every conversation ever answered would light up as unseen on release day.
-- A row created after this starts as NULL, which reads "never seen".

-- AlterTable
ALTER TABLE "ChatSession" ADD COLUMN "lastSeenAt" TIMESTAMP(3);

-- Backfill
UPDATE "ChatSession" SET "lastSeenAt" = (now() AT TIME ZONE 'utc');
