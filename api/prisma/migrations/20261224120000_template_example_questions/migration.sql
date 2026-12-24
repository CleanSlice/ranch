-- Questions an empty chat offers, set on the template (RANCH-108).

-- AlterTable
ALTER TABLE "Template" ADD COLUMN     "exampleQuestions" TEXT[] DEFAULT ARRAY[]::TEXT[];
