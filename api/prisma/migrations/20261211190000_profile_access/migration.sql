-- RANCH-62: per-user template exceptions and agent quotas. No data step:
-- no row means "follows the role", and no role row means quota 0.
-- CreateTable
CREATE TABLE "RoleAgentQuota" (
    "role" TEXT NOT NULL,
    "quota" INTEGER NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoleAgentQuota_pkey" PRIMARY KEY ("role")
);

-- CreateTable
CREATE TABLE "UserAgentQuota" (
    "userId" TEXT NOT NULL,
    "quota" INTEGER NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserAgentQuota_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "UserTemplateAccess" (
    "userId" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserTemplateAccess_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "UserTemplateEntry" (
    "userId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "list" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserTemplateEntry_pkey" PRIMARY KEY ("userId","templateId")
);

-- CreateIndex
CREATE INDEX "UserTemplateEntry_templateId_idx" ON "UserTemplateEntry"("templateId");

-- AddForeignKey
ALTER TABLE "UserTemplateEntry" ADD CONSTRAINT "UserTemplateEntry_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "Template"("id") ON DELETE CASCADE ON UPDATE CASCADE;

