-- CreateTable
CREATE TABLE "GrowthGoal" (
    "id" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "target" INTEGER NOT NULL,
    "timeZone" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthGoal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrowthWeek" (
    "monday" TEXT NOT NULL,
    "plan" INTEGER,
    "note" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthWeek_pkey" PRIMARY KEY ("monday")
);

-- CreateTable
CREATE TABLE "GrowthDay" (
    "date" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "stars" INTEGER,
    "views" INTEGER,
    "uniques" INTEGER,
    "visitors" INTEGER,
    "githubClicks" JSONB,
    "videoOpened" INTEGER,
    "videoFinished" INTEGER,
    "demoQuestions" INTEGER,
    "installCopied" INTEGER,
    "sources" JSONB,
    "downloads" INTEGER,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrowthDay_pkey" PRIMARY KEY ("date","source")
);

-- CreateTable
CREATE TABLE "GrowthReferrers" (
    "date" TEXT NOT NULL,
    "rows" JSONB NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrowthReferrers_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "GrowthActivity" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "link" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrowthCollectRun" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "ok" BOOLEAN,
    "error" TEXT,
    "retryAt" TIMESTAMP(3),

    CONSTRAINT "GrowthCollectRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GrowthDay_source_date_idx" ON "GrowthDay"("source", "date");

-- CreateIndex
CREATE INDEX "GrowthActivity_date_idx" ON "GrowthActivity"("date");

-- CreateIndex
CREATE INDEX "GrowthCollectRun_source_startedAt_idx" ON "GrowthCollectRun"("source", "startedAt");

