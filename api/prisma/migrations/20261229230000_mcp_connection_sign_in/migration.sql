-- Browser sign-in for an MCP client (RANCH-123): how a connection's key
-- reached its client, and for a signed-in client the host it described
-- itself at. Rows that exist were all made on the connect page.

-- AlterTable
ALTER TABLE "McpConnection" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'key',
ADD COLUMN "clientHost" TEXT;
