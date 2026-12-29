import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { SessionService } from '#/user/session/domain/session.service';
import { UserRoleTypes } from '#/user/user/domain';
import { IMcpConnectionGateway } from './mcpConnection.gateway';
import { McpConnectionService } from './mcpConnection.service';
import {
  CLIENT_KEY_PREFIX,
  ICreateMcpConnectionData,
  IMcpConnectionData,
  MCP_CONNECTIONS_MAX,
  MCP_CONNECTION_TOUCH_MS,
  McpConnectionError,
} from './mcpConnection.types';

/**
 * A person's own MCP client holds a key that acts as them (RANCH-121). What
 * matters more than any happy path: the key is kept as a hash only, it ends
 * by itself, and whom it speaks for is read from the account at each
 * request, never from the row.
 */
type Stored = IMcpConnectionData & { keyHash: string };

class MemoryGateway extends IMcpConnectionGateway {
  rows = new Map<string, Stored>();
  touched: string[] = [];
  private next = 1;

  private strip = ({ keyHash: _hash, ...row }: Stored): IMcpConnectionData =>
    row;

  findAll = () => Promise.resolve([...this.rows.values()].map(this.strip));
  findByUser = (userId: string) =>
    Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.userId === userId)
        .map(this.strip),
    );
  countByUser = (userId: string) =>
    Promise.resolve(
      [...this.rows.values()].filter((r) => r.userId === userId).length,
    );
  findById = (id: string) => {
    const row = this.rows.get(id);
    return Promise.resolve(row ? this.strip(row) : null);
  };
  findByHash = (keyHash: string) => {
    const row = [...this.rows.values()].find((r) => r.keyHash === keyHash);
    return Promise.resolve(row ? this.strip(row) : null);
  };
  create = (data: ICreateMcpConnectionData) => {
    const row: Stored = {
      id: `mcpconn-${this.next++}`,
      lastUsedAt: null,
      createdAt: new Date('2026-12-28T10:00:00.000Z'),
      ...data,
      kind: data.kind ?? 'key',
      clientHost: data.clientHost ?? null,
    };
    this.rows.set(row.id, row);
    return Promise.resolve(this.strip(row));
  };
  delete = (id: string) => {
    this.rows.delete(id);
    return Promise.resolve();
  };
  deleteByUser = (userId: string) => {
    for (const row of [...this.rows.values()]) {
      if (row.userId === userId) this.rows.delete(row.id);
    }
    return Promise.resolve();
  };
  touchLastUsed = (id: string, at: Date) => {
    this.touched.push(id);
    const row = this.rows.get(id);
    if (row) row.lastUsedAt = at;
    return Promise.resolve();
  };
}

const NOW = new Date('2026-12-28T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function build() {
  const gateway = new MemoryGateway();
  const accounts = new Map<string, { id: string; role: UserRoleTypes }>([
    ['user-1', { id: 'user-1', role: UserRoleTypes.Admin }],
    ['user-2', { id: 'user-2', role: UserRoleTypes.User }],
  ]);
  const removed: Array<(userId: string) => void> = [];
  const access = {
    liveAccount: (userId: string) =>
      Promise.resolve(accounts.get(userId) ?? null),
    onRemoved: (listener: (userId: string) => void) => {
      removed.push(listener);
      return () => undefined;
    },
  } as unknown as AgentAccessService;
  const credentialsEnded: Array<(userId: string) => Promise<void>> = [];
  const endedSessions = new Set<string>();
  const sessions = {
    isEnded: (sessionId: string) => endedSessions.has(sessionId),
    onStandingCredentialsEnded: (
      listener: (userId: string) => Promise<void>,
    ) => {
      credentialsEnded.push(listener);
      return () => undefined;
    },
  } as unknown as SessionService;
  const service = new McpConnectionService(gateway, access, sessions);
  return {
    service,
    gateway,
    accounts,
    removed,
    credentialsEnded,
    endedSessions,
  };
}

describe('McpConnectionService: creating a connection', () => {
  it('returns the key once and keeps only its hash', async () => {
    const { service, gateway } = build();
    const created = await service.create('user-1', { label: 'Laptop' }, NOW);

    expect(created.key.startsWith(CLIENT_KEY_PREFIX)).toBe(true);
    expect(created.connection.prefix).toBe(created.key.slice(-4));
    const stored = [...gateway.rows.values()][0];
    expect(stored.keyHash).not.toBe(created.key);
    expect(JSON.stringify(stored)).not.toContain(created.key);
    // And nothing that is read afterwards carries it, or the hash.
    const listed = JSON.stringify(await service.listOwn('user-1'));
    expect(listed).not.toContain(created.key);
    expect(listed).not.toContain(stored.keyHash);
  });

  it('never makes the same key twice', async () => {
    const { service } = build();
    const a = await service.create('user-1', { label: 'A' }, NOW);
    const b = await service.create('user-1', { label: 'B' }, NOW);

    expect(a.key).not.toBe(b.key);
  });

  it('ends after 90 days unless the person chose 30 or 365', async () => {
    const { service } = build();
    const days = async (given?: number) => {
      const made = await service.create(
        'user-1',
        { label: 'Laptop', ...(given === undefined ? {} : { days: given }) },
        NOW,
      );
      return (made.connection.expiresAt.getTime() - NOW.getTime()) / DAY;
    };

    expect(await days()).toBe(90);
    expect(await days(30)).toBe(30);
    expect(await days(365)).toBe(365);
  });

  it('refuses any other term, and has no connection without an end', async () => {
    const { service, gateway } = build();
    // A null is "not chosen" and gets the default, like an absent one.
    for (const bad of [0, 7, 366, -1, '90', Number.POSITIVE_INFINITY]) {
      await expect(
        service.create('user-1', { label: 'Laptop', days: bad }, NOW),
      ).rejects.toBeInstanceOf(McpConnectionError);
    }
    expect(gateway.rows.size).toBe(0);
  });

  it('trims the label and refuses one that is empty or too long', async () => {
    const { service } = build();
    const made = await service.create('user-1', { label: '  Laptop  ' }, NOW);
    expect(made.connection.label).toBe('Laptop');

    for (const bad of ['', '   ', 'x'.repeat(61), 7, undefined]) {
      await expect(
        service.create('user-1', { label: bad }, NOW),
      ).rejects.toBeInstanceOf(McpConnectionError);
    }
  });

  it('leaves no key behind a session that was ended while it was being made', async () => {
    // A new password ended the session and removed the account's keys; a
    // create request already past the guard must not put one back.
    const { service, gateway, endedSessions } = build();
    endedSessions.add('session-old');

    await expect(
      service.create('user-1', { label: 'Laptop' }, NOW, 'session-old'),
    ).rejects.toMatchObject({ code: 'CONNECTION_SESSION_ENDED' });
    expect(gateway.rows.size).toBe(0);

    await expect(
      service.create('user-1', { label: 'Laptop' }, NOW, 'session-live'),
    ).resolves.toBeDefined();
  });

  it('holds an account to a number of connections', async () => {
    const { service } = build();
    for (let i = 0; i < MCP_CONNECTIONS_MAX; i++) {
      await service.create('user-1', { label: `Client ${i}` }, NOW);
    }

    await expect(
      service.create('user-1', { label: 'One more' }, NOW),
    ).rejects.toMatchObject({ code: 'CONNECTION_LIMIT' });
    // Another account is not affected.
    await expect(
      service.create('user-2', { label: 'Mine' }, NOW),
    ).resolves.toBeDefined();
  });
});

describe('McpConnectionService: whom a key speaks for', () => {
  it('is the account, with the role it has now', async () => {
    const { service, accounts } = build();
    const { key } = await service.create('user-1', { label: 'Laptop' }, NOW);

    expect(await service.personOf(key, NOW)).toEqual({
      userId: 'user-1',
      role: UserRoleTypes.Admin,
    });

    // Lowered since the key was made: the key follows, with no reconnect.
    accounts.set('user-1', { id: 'user-1', role: UserRoleTypes.User });
    expect(await service.personOf(key, NOW)).toEqual({
      userId: 'user-1',
      role: UserRoleTypes.User,
    });
  });

  it('is nobody once the account is disabled or gone', async () => {
    const { service, accounts } = build();
    const { key } = await service.create('user-1', { label: 'Laptop' }, NOW);
    accounts.delete('user-1');

    expect(await service.personOf(key, NOW)).toBeNull();
  });

  it('is nobody once the connection is removed', async () => {
    const { service } = build();
    const { key, connection } = await service.create(
      'user-1',
      { label: 'Laptop' },
      NOW,
    );
    await service.remove(connection.id);

    expect(await service.personOf(key, NOW)).toBeNull();
  });

  it('is nobody from the moment the term runs out', async () => {
    const { service } = build();
    const { key } = await service.create(
      'user-1',
      { label: 'Laptop', days: 30 },
      NOW,
    );
    const end = NOW.getTime() + 30 * DAY;

    expect(await service.personOf(key, new Date(end - 1))).not.toBeNull();
    expect(await service.personOf(key, new Date(end))).toBeNull();
  });

  it('is nobody for a key that was never made, and for another kind of token', async () => {
    const { service, gateway } = build();
    await service.create('user-1', { label: 'Laptop' }, NOW);
    const lookups = jest.spyOn(gateway, 'findByHash');

    expect(
      await service.personOf(`${CLIENT_KEY_PREFIX}guessed`, NOW),
    ).toBeNull();
    expect(await service.personOf('rk_an-installation-key', NOW)).toBeNull();
    // Not a client key: not even looked up.
    expect(lookups).toHaveBeenCalledTimes(1);
  });

  it('notes when it was last used, once a minute at most', async () => {
    const { service, gateway } = build();
    const { key } = await service.create('user-1', { label: 'Laptop' }, NOW);

    await service.personOf(key, NOW);
    await service.personOf(key, new Date(NOW.getTime() + 1000));
    expect(gateway.touched).toHaveLength(1);

    await service.personOf(
      key,
      new Date(NOW.getTime() + MCP_CONNECTION_TOUCH_MS),
    );
    expect(gateway.touched).toHaveLength(2);
  });
});

describe('McpConnectionService: whose a connection is', () => {
  it('finds a person’s own connection and not somebody else’s', async () => {
    const { service } = build();
    const mine = await service.create('user-1', { label: 'Mine' }, NOW);
    const theirs = await service.create('user-2', { label: 'Theirs' }, NOW);

    expect(await service.findOwn('user-1', mine.connection.id)).not.toBeNull();
    expect(await service.findOwn('user-1', theirs.connection.id)).toBeNull();
    expect(await service.listOwn('user-1')).toHaveLength(1);
    expect(await service.listAll()).toHaveLength(2);
  });

  it('removes an account’s connections when its sessions end for good', async () => {
    // A new password, a disabled account, a deletion: `SessionService` says
    // which, and waits for the rows to be gone.
    const { service, gateway, credentialsEnded } = build();
    const mine = await service.create('user-1', { label: 'Mine' }, NOW);
    await service.create('user-2', { label: 'Theirs' }, NOW);
    service.onModuleInit();

    await Promise.all(credentialsEnded.map((listener) => listener('user-1')));

    expect([...gateway.rows.values()].map((r) => r.userId)).toEqual(['user-2']);
    expect(await service.personOf(mine.key, NOW)).toBeNull();
  });

  it('removes an account’s connections when the account is deleted', async () => {
    const { service, gateway, removed } = build();
    await service.create('user-1', { label: 'Mine' }, NOW);
    await service.create('user-2', { label: 'Theirs' }, NOW);
    service.onModuleInit();

    removed.forEach((listener) => listener('user-1'));
    await Promise.resolve();

    expect([...gateway.rows.values()].map((r) => r.userId)).toEqual(['user-2']);
  });
});
