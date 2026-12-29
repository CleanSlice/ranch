import type {
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMyMcpConnections,
  ISignInInspection,
  ISignInOutcome,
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

  /** An answer that is not an inspection reads as a request that cannot be answered. */
  toInspection(raw: unknown): ISignInInspection {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const c = (o.client && typeof o.client === 'object' ? o.client : null) as Record<
      string,
      unknown
    > | null;
    const statuses = ['ok', 'off', 'expired', 'bad_redirect', 'bad_client'] as const;
    const status = statuses.find((s) => s === o.status) ?? 'expired';
    return {
      status,
      client:
        c && typeof c.name === 'string'
          ? {
              name: c.name,
              host: str(c.host),
              redirectUri: str(c.redirectUri),
              verified: c.verified === true,
              local: c.local === true,
            }
          : null,
      requested: str(o.requested),
      described: str(o.described),
      terms: Array.isArray(o.terms)
        ? o.terms.filter((d): d is number => typeof d === 'number')
        : [],
      defaultDays: typeof o.defaultDays === 'number' ? o.defaultDays : 90,
      limit: typeof o.limit === 'number' ? o.limit : 20,
    };
  }

  toOutcome(raw: unknown): ISignInOutcome | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (o.status === 'limit') return { status: 'limit' };
    if (o.status === 'refused') {
      return { status: 'refused', inspection: this.toInspection(o.inspection) };
    }
    if (o.status === 'redirect' && typeof o.redirectTo === 'string') {
      return {
        status: 'redirect',
        redirectTo: o.redirectTo,
        until: typeof o.until === 'string' ? o.until : null,
      };
    }
    return null;
  }

  toCreated(raw: unknown): ICreatedMcpConnection | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const connection = this.toEntity(o.connection);
    if (!connection || typeof o.key !== 'string' || !o.key) return null;
    return { connection, key: o.key };
  }
}
