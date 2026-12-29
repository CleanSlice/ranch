-- What people choosing a template read on its card (RANCH-117).

-- AlterTable
ALTER TABLE "Template" ADD COLUMN     "longDescription" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "needs" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "useCase" TEXT;
