-- RANCH-154: a browser session row names its own profile folder in the pool.
-- Null for the rows that exist: they keep the folder they always had.
ALTER TABLE "BrowserSession" ADD COLUMN "profileKey" TEXT;
