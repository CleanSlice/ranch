import type {
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMyMcpConnections,
} from '../domain/mcpConnection.types';

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Maps the MCP connections API onto domain shapes; reads defensively. */
export class McpConnectionMapper {
  toEntity(raw: unknown): IMcpConnectionData | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') return null;
    return {
      id: o.id,
      userId: str(o.userId),
      label: str(o.label),
      prefix: str(o.prefix),
      lastUsedAt: typeof o.lastUsedAt === 'string' ? o.lastUsedAt : null,
      expiresAt: str(o.expiresAt),
      createdAt: str(o.createdAt),
      kind: o.kind === 'browser' ? 'browser' : 'key',
      clientHost: typeof o.clientHost === 'string' ? o.clientHost : null,
    };
  }

  toList(raw: unknown): IMcpConnectionData[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toEntity(item))
      .filter((c): c is IMcpConnectionData => c !== null);
  }

  toMine(raw: unknown): IMyMcpConnections | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.serverUrl !== 'string') return null;
    return { serverUrl: o.serverUrl, connections: this.toList(o.connections) };
  }

  toCreated(raw: unknown): ICreatedMcpConnection | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const connection = this.toEntity(o.connection);
    if (!connection || typeof o.key !== 'string' || !o.key) return null;
    return { connection, key: o.key };
  }
}
