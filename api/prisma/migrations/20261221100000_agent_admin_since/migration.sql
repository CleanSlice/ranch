-- When the agent became the Ranch assistant (RANCH-79). A token of that
-- agent has the assistant's standing only when it was issued at or after
-- this moment. Null on a row that already is the assistant: promoted before
-- this column, and honoured with any token, so nothing has to be done.

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "adminSince" TIMESTAMP(3);
