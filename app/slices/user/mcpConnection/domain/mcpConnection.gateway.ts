import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMyMcpConnections,
} from './mcpConnection.types';

/**
 * Contract for the MCP connections API. Implemented by `McpConnectionGateway`.
 * The Owner's routes (everybody's connections) are the admin console's.
 */
export abstract class IMcpConnectionGateway {
  abstract mine(): Promise<IMyMcpConnections>;
  abstract create(input: ICreateMcpConnectionInput): Promise<ICreatedMcpConnection>;
  abstract removeMine(id: string): Promise<void>;
}
