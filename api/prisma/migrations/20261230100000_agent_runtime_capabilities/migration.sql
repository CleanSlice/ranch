-- What an agent's runtime said it can do when it last connected to the hub
-- with its own token (RANCH-126). Empty on every agent until its runtime
-- connects again and names something Ranch knows.

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "runtimeCapabilities" TEXT[] DEFAULT ARRAY[]::TEXT[];
