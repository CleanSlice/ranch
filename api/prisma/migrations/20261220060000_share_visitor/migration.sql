-- RANCH-79: a share visitor is proven by a proof, not by the name of their
-- conversation. Additive: two new tables and a foreign key from the first to
-- "AgentShareLink" (cascade). No existing table or row is changed, so the
-- pods of the previous release keep serving while this runs and after it.
--
-- 1. "ShareVisitor": a one-way hash of the proof a browser holds, and the
--    conversation it opens. Empty after this migration: a row is written the
--    first time a browser presents a proof. Conversations from before the
--    change keep their names; a row for one is written when its visitor
--    returns and their old id is exchanged for a proof.
-- 2. "ShareVisitorCutover": one row, the moment this migration ran. Old ids
--    are exchanged for a limited number of days counted from it
--    (SHARE_LEGACY_DOOR_DAYS in the share link slice). Written in UTC on
--    purpose: the column has no time zone, the API reads it as UTC, and the
--    column default would have stored the session's local time.

-- CreateTable
CREATE TABLE "ShareVisitor" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "proofHash" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareVisitorCutover" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareVisitorCutover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShareVisitor_proofHash_key" ON "ShareVisitor"("proofHash");

-- CreateIndex
CREATE UNIQUE INDEX "ShareVisitor_linkId_channel_key" ON "ShareVisitor"("linkId", "channel");

-- AddForeignKey
ALTER TABLE "ShareVisitor" ADD CONSTRAINT "ShareVisitor_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "AgentShareLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The moment the release reached this installation
INSERT INTO "ShareVisitorCutover" ("id", "startedAt") VALUES (1, (now() AT TIME ZONE 'UTC'));
