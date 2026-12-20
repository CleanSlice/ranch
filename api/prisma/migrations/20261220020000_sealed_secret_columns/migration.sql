-- Sealed secret columns (RANCH-79, K3). Additive: a nullable column, its
-- index and a new table. An API from before this change runs beside it
-- unchanged: it neither reads nor writes any of the three.
--
-- Nothing is sealed here. Values are sealed by the API at its first start
-- with a RANCH_SECRETS_KEY, and an installation that sets none keeps every
-- value as it is.

-- SHA-256 of a pair credential: what a presented token is looked up by once
-- the token itself can be sealed. Null on every existing row; the API fills
-- it at its next start and finds a row without it by the plain token until
-- then. The unique index on "token" stays.

-- AlterTable
ALTER TABLE "AgentPeer" ADD COLUMN     "tokenHash" TEXT;

-- Whether the stored secrets are sealed, and what proves the key. No row
-- until the first sealing pass has finished.

-- CreateTable
CREATE TABLE "SealedState" (
    "id" TEXT NOT NULL,
    "sealedAt" TIMESTAMP(3) NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "keyCheck" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SealedState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentPeer_tokenHash_key" ON "AgentPeer"("tokenHash");
