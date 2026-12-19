-- A source's handle in the shared pool, kept while its base moves to its own
-- index (RANCH-79). The re-ingest overwrites "lightragDocId" with the own
-- index's handle; without this column a deletion during the move could not
-- name the copy the base still answers from. Null on every existing row: the
-- move writes it when it begins, and nothing can fill it in for a source that
-- was re-ingested before the column existed.

-- AlterTable
ALTER TABLE "Source" ADD COLUMN     "sharedPoolHandle" TEXT;
