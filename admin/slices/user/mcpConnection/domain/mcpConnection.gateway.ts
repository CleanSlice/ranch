import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMyMcpConnections,
} from './mcpConnection.types';

/** Contract for the MCP connections API. Implemented by `McpConnectionGateway`. */
export abstract class IMcpConnectionGateway {
  abstract mine(): Promise<IMyMcpConnections>;
  abstract create(input: ICreateMcpConnectionInput): Promise<ICreatedMcpConnection>;
  abstract removeMine(id: string): Promise<void>;
  /** Everybody's connections: the Owner's route. */
  abstract all(): Promise<IMcpConnectionData[]>;
  /** Anybody's connection: the Owner's route. */
  abstract remove(id: string): Promise<void>;
}
