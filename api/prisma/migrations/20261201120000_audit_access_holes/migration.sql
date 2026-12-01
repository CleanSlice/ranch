-- RANCH-8: close the access-control holes found by the security audit.
--
-- 1. Who ticked the custom assistant pick in force (FR-014). The best record
--    of who made each existing pick is its last writer, so grants made by
--    limited Admins before this release follow the Admin's ceiling at once
--    (spec Assumptions; the release note says so).
-- 2. Who started a tool-server sign-in, and through which door (FR-021): the
--    callback re-checks it with today's role and reach.
-- 3. Every pending sign-in state is dropped. Each lives ten minutes
--    (STATE_TTL_MS) and those started before this release name no starter,
--    so none could be re-checked; a person mid-sign-in starts again.

-- AlterTable
ALTER TABLE "AssistantAccountAccess" ADD COLUMN "grantedById" TEXT;

-- Backfill
UPDATE "AssistantAccountAccess" SET "grantedById" = "updatedById" WHERE "level" = 'custom';

-- AlterTable
ALTER TABLE "McpOauthState" ADD COLUMN "startedById" TEXT,
ADD COLUMN "startedVia" TEXT NOT NULL DEFAULT 'runtime';

-- Pending states cannot be re-checked
DELETE FROM "McpOauthState";
