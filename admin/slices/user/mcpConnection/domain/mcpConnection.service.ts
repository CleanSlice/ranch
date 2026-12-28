import type { IMcpConnectionGateway } from './mcpConnection.gateway';
import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMyMcpConnections,
} from './mcpConnection.types';

/** Domain service for MCP connections. The store keeps the rows. */
export class McpConnectionService {
  constructor(private gateway: IMcpConnectionGateway) {}

  mine(): Promise<IMyMcpConnections> {
    return this.gateway.mine();
  }

  create(input: ICreateMcpConnectionInput): Promise<ICreatedMcpConnection> {
    return this.gateway.create(input);
  }

  removeMine(id: string): Promise<void> {
    return this.gateway.removeMine(id);
  }

  all(): Promise<IMcpConnectionData[]> {
    return this.gateway.all();
  }

  remove(id: string): Promise<void> {
    return this.gateway.remove(id);
  }
}
