import type { UserRoleTypes } from '#/user/user/domain';

/**
 * How a client key begins. `rk_` is an installation's API key, which is a
 * different thing with different rules; the guard tells them apart by this.
 */
export const CLIENT_KEY_PREFIX = 'rmc_';

/**
 * The terms a connection may be given, in days (RANCH-121). The Owner's key
 * is the Owner's power outside the console, so every key ends by itself:
 * 90 days is long enough that nobody pastes a key every month and short
 * enough that one left on a laptop nobody uses any more stops within a
 * quarter; 30 is for a machine that is not the person's own; 365 is the
 * ceiling, for a client somebody uses every day. "Never" is what makes a
 * forgotten key a standing risk, so it is not offered.
 */
export const MCP_CONNECTION_TERMS_DAYS: readonly number[] = [30, 90, 365];
export const MCP_CONNECTION_DEFAULT_DAYS = 90;

/** A label is a few words; more than a line is a mistake. */
export const MCP_CONNECTION_LABEL_MAX = 60;

/**
 * Connections one person may hold at once, expired ones included. Nobody
 * has twenty clients; a script that asks for keys in a loop does.
 */
export const MCP_CONNECTIONS_MAX = 20;

/**
 * How often `lastUsedAt` is written at most. The list shows when a client
 * was last seen to the minute, and a client makes several requests a turn.
 */
export const MCP_CONNECTION_TOUCH_MS = 60_000;

/** How a client got its key: made on the connect page, or by signing in. */
export type McpConnectionKinds = 'key' | 'browser';

/** Where a connection came from, when it was not the connect page. */
export interface IMcpConnectionSource {
  kind: McpConnectionKinds;
  /** Host of the address the client described itself at. */
  clientHost: string | null;
}

export interface IMcpConnectionData {
  id: string;
  userId: string;
  label: string;
  prefix: string;
  lastUsedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  kind: McpConnectionKinds;
  clientHost: string | null;
}

export interface ICreateMcpConnectionData {
  userId: string;
  label: string;
  keyHash: string;
  prefix: string;
  expiresAt: Date;
  kind?: McpConnectionKinds;
  clientHost?: string | null;
}

/** Returned once, by the call that creates the row. Only the hash is kept. */
export interface ICreatedMcpConnection {
  connection: IMcpConnectionData;
  key: string;
}

/** Who a key speaks for, as the account is now. */
export interface IClientKeyPerson {
  userId: string;
  role: UserRoleTypes;
}

export const McpConnectionErrorCodes = {
  Label: 'CONNECTION_LABEL_INVALID',
  Term: 'CONNECTION_TERM_INVALID',
  Limit: 'CONNECTION_LIMIT',
  SessionEnded: 'CONNECTION_SESSION_ENDED',
} as const;

export type McpConnectionErrorCodeTypes =
  (typeof McpConnectionErrorCodes)[keyof typeof McpConnectionErrorCodes];

/** A connection that was not created, in a sentence the person can act on. */
export class McpConnectionError extends Error {
  constructor(
    readonly code: McpConnectionErrorCodeTypes,
    message: string,
  ) {
    super(message);
    this.name = 'McpConnectionError';
  }
}
