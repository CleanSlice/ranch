// Domain types for a person's own MCP clients (RANCH-121).

/**
 * The terms a connection may be given, in days, the one the dialog starts
 * on, the longest label and how a client key begins. The rules are the API's
 * (`api/src/slices/user/mcpConnection/domain/mcpConnection.types.ts`); this
 * copy decides what the dialog offers, and `mcpConnection.types.test.ts`
 * fails when the two stop matching.
 */
export const MCP_CONNECTION_TERMS_DAYS = [30, 90, 365] as const;
export type McpConnectionTermDays = (typeof MCP_CONNECTION_TERMS_DAYS)[number];
export const MCP_CONNECTION_DEFAULT_DAYS: McpConnectionTermDays = 90;
export const MCP_CONNECTION_LABEL_MAX = 60;
export const CLIENT_KEY_PREFIX = 'rmc_';

/** A key as a list shows it: how it begins, and the four characters that are kept. */
export function maskedClientKey(prefix: string): string {
  return `${CLIENT_KEY_PREFIX}••••${prefix}`;
}

export interface IMcpConnectionData {
  id: string;
  /** The account the connection acts as. */
  userId: string;
  label: string;
  /** The key's last four characters: all of it that is kept. */
  prefix: string;
  lastUsedAt: string | null;
  expiresAt: string;
  createdAt: string;
  /** How the client got its key: made on the connect page, or by signing in (RANCH-123). */
  kind: 'key' | 'browser';
  /** For `browser`: the host of the address the client described itself at. */
  clientHost: string | null;
}

/** The signed-in person's connections, and the address a client connects to. */
export interface IMyMcpConnections {
  serverUrl: string;
  connections: IMcpConnectionData[];
}

export interface ICreateMcpConnectionInput {
  label: string;
  days: McpConnectionTermDays;
}

export interface ICreatedMcpConnection {
  connection: IMcpConnectionData;
  /** The key itself: in the answer that creates the row and in no other. */
  key: string;
}

/** Past its end: its key is refused, and the row stays until it is removed. */
export function isMcpConnectionExpired(
  connection: Pick<IMcpConnectionData, 'expiresAt'>,
  now: number = Date.now(),
): boolean {
  const end = Date.parse(connection.expiresAt);
  return Number.isFinite(end) && end <= now;
}

/**
 * An address only this machine can open: what an installation with no public
 * address answers. A client on another machine cannot reach it.
 */
export function isLocalServerUrl(serverUrl: string): boolean {
  try {
    const host = new URL(serverUrl).hostname;
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '127.0.0.1' ||
      host === '[::1]'
    );
  } catch {
    return false;
  }
}
