-- Who named the url of a source (RANCH-79). Null: a person typed it, and the
-- Owner's internal host list applies to it. Set: the address of the sitemap
-- that named it; the page is then fetched without the list, unless that
-- sitemap is itself on a listed host and the page is on that same host.

-- AlterTable
ALTER TABLE "Source" ADD COLUMN     "announcedBy" TEXT;

-- Rows stored before the column existed. A sitemap has always stored its
-- pages under their own address as the name, and nothing else says where a
-- row came from, so every url row of that shape is marked as named by a
-- sitemap that is no longer known: no host vouches for it, and it is fetched
-- without the list. A public page is fetched exactly as before. A page on a
-- host inside the installation is refused at its next index run until the
-- sitemap is added again from the listed host (which vouches for the rows it
-- names and creates none), or the page is added by its own address. A url a
-- person typed and named by its own address is marked too: the two cannot be
-- told apart, and the narrower judgement is the safe one.
UPDATE "Source"
   SET "announcedBy" = 'unknown'
 WHERE "type" = 'url'
   AND "url" IS NOT NULL
   AND "name" = "url";
