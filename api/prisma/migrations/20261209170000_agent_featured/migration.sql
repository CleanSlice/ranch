-- RANCH-53: the landing's demo agent is chosen, not "the newest public one".
--
-- 1. The flag, and at most one agent holding it.
-- 2. The agent the landing shows today keeps its place: the newest public
--    agent is flagged, so a release does not change the landing by itself.

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN "isFeatured" BOOLEAN NOT NULL DEFAULT false;

-- At most one featured agent
CREATE UNIQUE INDEX "Agent_isFeatured_one" ON "Agent"("isFeatured") WHERE "isFeatured";

-- Backfill
UPDATE "Agent" SET "isFeatured" = true
WHERE "id" = (
  SELECT "id" FROM "Agent" WHERE "isPublic" ORDER BY "createdAt" DESC LIMIT 1
);
