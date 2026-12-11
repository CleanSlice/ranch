-- A template names the model its agents run on (RANCH-64). Null leaves the
-- choice to the agent creation; deleting the credential clears it.

-- AlterTable
ALTER TABLE "Template" ADD COLUMN     "llmCredentialId" TEXT;

-- AddForeignKey
ALTER TABLE "Template" ADD CONSTRAINT "Template_llmCredentialId_fkey" FOREIGN KEY ("llmCredentialId") REFERENCES "LlmCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;
