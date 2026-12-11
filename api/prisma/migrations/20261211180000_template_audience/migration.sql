-- RANCH-61: a template's creator and audience.
-- Every template that exists now becomes 'admins': nobody loses one, and no
-- User gains one. Only then does the default turn to 'private' for new ones.
ALTER TABLE "Template" ADD COLUMN "audience" TEXT NOT NULL DEFAULT 'admins';
ALTER TABLE "Template" ALTER COLUMN "audience" SET DEFAULT 'private';
ALTER TABLE "Template" ADD COLUMN "createdById" TEXT;

CREATE INDEX "Template_audience_idx" ON "Template"("audience");
CREATE INDEX "Template_createdById_idx" ON "Template"("createdById");
