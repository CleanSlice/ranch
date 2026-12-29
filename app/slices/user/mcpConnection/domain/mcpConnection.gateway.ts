import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMyMcpConnections,
  ISignInInspection,
  ISignInOutcome,
  ISignInRequest,
} from './mcpConnection.types';

/**
 * Contract for the MCP connections API. Implemented by `McpConnectionGateway`.
 * The Owner's routes (everybody's connections) are the admin console's.
 */
export abstract class IMcpConnectionGateway {
  abstract mine(): Promise<IMyMcpConnections>;
  abstract create(input: ICreateMcpConnectionInput): Promise<ICreatedMcpConnection>;
  abstract removeMine(id: string): Promise<void>;
  /** What the consent page shows for a client's request (RANCH-123). */
  abstract inspectSignIn(request: ISignInRequest): Promise<ISignInInspection>;
  /** The signed-in person's answer to it. */
  abstract decideSignIn(
    request: ISignInRequest,
    answer: { allow: boolean; days?: number },
  ): Promise<ISignInOutcome>;
}
