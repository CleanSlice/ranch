import type { IMcpConnectionGateway } from './mcpConnection.gateway';
import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMyMcpConnections,
  ISignInInspection,
  ISignInOutcome,
  ISignInRequest,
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

  inspectSignIn(request: ISignInRequest): Promise<ISignInInspection> {
    return this.gateway.inspectSignIn(request);
  }

  decideSignIn(
    request: ISignInRequest,
    answer: { allow: boolean; days?: number },
  ): Promise<ISignInOutcome> {
    return this.gateway.decideSignIn(request, answer);
  }
}
