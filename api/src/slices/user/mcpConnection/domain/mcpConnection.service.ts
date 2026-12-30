import { Injectable, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { SessionService } from '#/user/session/domain/session.service';
import { IMcpConnectionGateway } from './mcpConnection.gateway';
import {
  CLIENT_KEY_PREFIX,
  IClientKeyPerson,
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMcpConnectionSource,
  MCP_CONNECTIONS_MAX,
  MCP_CONNECTION_DEFAULT_DAYS,
  MCP_CONNECTION_LABEL_MAX,
  MCP_CONNECTION_TERMS_DAYS,
  MCP_CONNECTION_TOUCH_MS,
  McpConnectionError,
  McpConnectionErrorCodes,
} from './mcpConnection.types';

/** 32 random bytes: nothing to guess, and the hash needs no salt. */
const KEY_BYTES = 32;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A person's own MCP clients (RANCH-121). A connection is a key the person
 * creates in the console and pastes into a client; the client then calls the
 * tool server as that person.
 *
 * - The key is made here, returned once, and kept as a SHA-256 only.
 * - It speaks for the account as it is at each request: the role is read
 *   then, and a disabled or deleted account has no key that works.
 * - It ends by itself (`MCP_CONNECTION_TERMS_DAYS`), and removing the row is
 *   revoking it.
 *
 * Where a key is accepted is the guard's to say (`JwtAuthGuard`, on routes
 * marked `@AcceptsClientKey()`): the tool server's endpoints and no other.
 */
@Injectable()
export class McpConnectionService implements OnModuleInit {
  constructor(
    private readonly gateway: IMcpConnectionGateway,
    private readonly access: AgentAccessService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * An account's connections end with its sessions: when it is deleted or
   * disabled, and when it is given a new password. Whoever knew the old
   * password may have made a key, and an account switched back on must not
   * find its old keys working. `SessionService` waits for this and fails
   * the call when the rows could not be removed.
   *
   * The second listener is for a deletion that reaches the access lists by
   * another road; by then the account is gone and its keys already speak
   * for nobody.
   */
  onModuleInit(): void {
    this.sessions.onStandingCredentialsEnded((userId) =>
      this.gateway.deleteByUser(userId),
    );
    this.access.onRemoved((userId) => {
      void this.gateway.deleteByUser(userId).catch(() => undefined);
    });
  }

  static isClientKey(token: unknown): token is string {
    return typeof token === 'string' && token.startsWith(CLIENT_KEY_PREFIX);
  }

  async create(
    userId: string,
    input: { label: unknown; days?: unknown },
    now = new Date(),
    /** The console session the person is making it in, when it is known. */
    sessionId?: string,
    /** Set by the browser sign-in (RANCH-123); the connect page gives none. */
    source?: IMcpConnectionSource,
  ): Promise<ICreatedMcpConnection> {
    const label = typeof input.label === 'string' ? input.label.trim() : '';
    if (!label || label.length > MCP_CONNECTION_LABEL_MAX) {
      throw new McpConnectionError(
        McpConnectionErrorCodes.Label,
        `A connection needs a label of 1 to ${MCP_CONNECTION_LABEL_MAX} characters.`,
      );
    }
    const days = input.days ?? MCP_CONNECTION_DEFAULT_DAYS;
    if (typeof days !== 'number' || !MCP_CONNECTION_TERMS_DAYS.includes(days)) {
      throw new McpConnectionError(
        McpConnectionErrorCodes.Term,
        `A connection lasts ${MCP_CONNECTION_TERMS_DAYS.join(', ')} days; pick one of them.`,
      );
    }
    if ((await this.gateway.countByUser(userId)) >= MCP_CONNECTIONS_MAX) {
      throw new McpConnectionError(
        McpConnectionErrorCodes.Limit,
        `An account holds at most ${MCP_CONNECTIONS_MAX} connections. Remove one that is no longer used, then create this one.`,
      );
    }
    const key = `${CLIENT_KEY_PREFIX}${randomBytes(KEY_BYTES).toString('base64url')}`;
    const connection = await this.gateway.create({
      userId,
      label,
      keyHash: this.hash(key),
      prefix: key.slice(-4),
      expiresAt: new Date(now.getTime() + days * DAY_MS),
      ...(source ? { kind: source.kind, clientHost: source.clientHost } : {}),
    });
    // A request that was let in a moment before its session was ended (a
    // new password, a disabled account) must not leave a key behind: the
    // step that ended the session has already removed the account's keys,
    // and this one came after. Asked once the row exists, so there is no
    // gap between the question and the insert.
    if (sessionId && this.sessions.isEnded(sessionId)) {
      await this.gateway.delete(connection.id);
      throw new McpConnectionError(
        McpConnectionErrorCodes.SessionEnded,
        'This session has ended. Sign in again, then create the connection.',
      );
    }
    return { connection, key };
  }

  /** How many rows the account holds, expired ones included: what the limit counts. */
  countOwn(userId: string): Promise<number> {
    return this.gateway.countByUser(userId);
  }

  listOwn(userId: string): Promise<IMcpConnectionData[]> {
    return this.gateway.findByUser(userId);
  }

  listAll(): Promise<IMcpConnectionData[]> {
    return this.gateway.findAll();
  }

  /** The row when it is this person's, else null: somebody else's is not found. */
  async findOwn(
    userId: string,
    id: string,
  ): Promise<IMcpConnectionData | null> {
    const row = await this.gateway.findById(id);
    return row && row.userId === userId ? row : null;
  }

  findAny(id: string): Promise<IMcpConnectionData | null> {
    return this.gateway.findById(id);
  }

  async remove(id: string): Promise<void> {
    await this.gateway.delete(id);
  }

  /**
   * Who `rawKey` speaks for now, or null: not a client key, no such row, a
   * row past its end, or an account that is disabled or gone. The role is
   * the account's at this moment, never one stored with the key.
   */
  async personOf(
    rawKey: string,
    now = new Date(),
  ): Promise<IClientKeyPerson | null> {
    if (!McpConnectionService.isClientKey(rawKey)) return null;
    const row = await this.gateway.findByHash(this.hash(rawKey));
    if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
    const account = await this.access.liveAccount(row.userId);
    if (!account) return null;
    const seen = row.lastUsedAt?.getTime() ?? 0;
    if (now.getTime() - seen >= MCP_CONNECTION_TOUCH_MS) {
      void this.gateway.touchLastUsed(row.id, now).catch(() => undefined);
    }
    return { userId: account.id, role: account.role };
  }

  private hash(rawKey: string): string {
    return createHash('sha256').update(rawKey).digest('hex');
  }
}
