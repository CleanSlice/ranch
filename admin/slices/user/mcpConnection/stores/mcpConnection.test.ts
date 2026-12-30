import { describe, expect, test } from 'bun:test';
import { unref, type Ref } from 'vue';
import type { McpConnectionService } from '../domain/mcpConnection.service';
import {
  isMcpConnectionExpired,
  type IMcpConnectionData,
} from '../domain/mcpConnection.types';
import { mcpConnectionStoreSetup } from './mcpConnection';

// The store's setup function is exercised directly, with a hand-made service:
// no Nuxt app, no Pinia instance.

const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const KEY = 'rmc_made-up-key-for-this-test-only-9f3k';

const row = (over: Partial<IMcpConnectionData> = {}): IMcpConnectionData => ({
  id: 'c1',
  userId: 'u1',
  label: 'Laptop, coding agent',
  prefix: '9f3k',
  lastUsedAt: null,
  expiresAt: '2027-03-28T10:00:00.000Z',
  createdAt: '2026-12-28T10:00:00.000Z',
  kind: 'key',
  clientHost: null,
  ...over,
});

const OWN = [row({ id: 'c2', label: 'Desktop, editor' }), row({ id: 'c1' })];
const OTHERS = row({ id: 'c9', userId: 'u2', label: 'Docs Helper' });

function fake(over: Partial<McpConnectionService> = {}) {
  const service = {
    mine: async () => ({
      serverUrl: 'https://api.example.com/mcp/mcp',
      connections: structuredClone(OWN),
    }),
    create: async () => ({ connection: row({ id: 'c3', label: 'New one' }), key: KEY }),
    removeMine: async () => undefined,
    all: async () => structuredClone([OWN[0]!, OTHERS, OWN[1]!]),
    remove: async () => undefined,
    ...over,
  } as unknown as McpConnectionService;
  return mcpConnectionStoreSetup(() => service);
}

/** Everything the store holds, as text: what a key must never be found in. */
function held(store: ReturnType<typeof fake>): string {
  return JSON.stringify(
    Object.values(store).map((value) =>
      typeof value === 'function' ? null : unref(value as Ref<unknown>),
    ),
  );
}

const ids = (list: IMcpConnectionData[]) => list.map((c) => c.id);

/** The message a promise is rejected with, or null when it is not. */
async function failure(pending: Promise<unknown>): Promise<string | null> {
  try {
    await pending;
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

describe('create', () => {
  test('hands the key to its caller and keeps the row without it', async () => {
    const store = fake();
    await store.fetchMine();

    const created = await store.create({ label: 'New one', days: 90 });

    expect(created.key).toBe(KEY);
    expect(ids(store.mine.value)).toEqual(['c3', 'c2', 'c1']);
    expect(store.byId('c3')?.label).toBe('New one');
    expect(held(store).includes(KEY)).toBe(false);
    expect(held(store).includes('rmc_')).toBe(false);
  });

  test('a create that is refused leaves no row', async () => {
    const store = fake({
      create: async () => {
        throw new Error('You already have 20 connections.');
      },
    });
    await store.fetchMine();

    expect(await failure(store.create({ label: 'New one', days: 90 }))).toBe(
      'You already have 20 connections.',
    );
    expect(ids(store.mine.value)).toEqual(['c2', 'c1']);
  });
});

describe('revoke', () => {
  test('the row goes at once and stays gone when the API agrees', async () => {
    let answer!: () => void;
    const store = fake({
      removeMine: () => new Promise<void>((resolve) => (answer = resolve)),
    });
    await store.fetchMine();

    const pending = store.revoke('c2');
    expect(ids(store.mine.value)).toEqual(['c1']);
    answer();
    await pending;
    expect(ids(store.mine.value)).toEqual(['c1']);
  });

  test('a revoke that fails puts the row back where it stood', async () => {
    const store = fake({
      removeMine: async () => {
        throw new Error('offline');
      },
    });
    await store.fetchMine();

    expect(await failure(store.revoke('c2'))).toBe('offline');
    expect(ids(store.mine.value)).toEqual(['c2', 'c1']);
    expect(ids(store.connections.value)).toEqual(['c2', 'c1']);
  });

  test('a row put back for the previous account is not shown to the next', async () => {
    let refuse!: (reason: Error) => void;
    const store = fake({
      removeMine: () => new Promise<void>((_, reject) => (refuse = reject)),
    });
    await store.fetchMine();

    const pending = store.revoke('c2');
    store.resetForAccount();
    refuse(new Error('offline'));

    expect(await failure(pending)).toBe('offline');
    expect(store.connections.value).toEqual([]);
    expect(store.mine.value).toEqual([]);
  });
});

describe('an expired connection', () => {
  test('is kept in the list and reported as expired', async () => {
    const expired = row({ id: 'c0', expiresAt: '2026-12-01T10:00:00.000Z' });
    const store = fake({
      mine: async () => ({
        serverUrl: 'https://api.example.com/mcp/mcp',
        connections: [row({ id: 'c1' }), expired],
      }),
    });
    await store.fetchMine();

    expect(ids(store.mine.value)).toEqual(['c1', 'c0']);
    expect(isMcpConnectionExpired(store.byId('c0')!, NOW)).toBe(true);
    expect(isMcpConnectionExpired(store.byId('c1')!, NOW)).toBe(false);
  });
});

describe('the Owner’s list of everybody’s', () => {
  test('is the same records: a row revoked there is gone from the person’s own', async () => {
    const store = fake();
    await store.fetchMine();
    await store.fetchEveryone();
    expect(ids(store.connections.value)).toEqual(['c2', 'c9', 'c1']);

    await store.revokeAny('c2');

    expect(ids(store.connections.value)).toEqual(['c9', 'c1']);
    expect(ids(store.mine.value)).toEqual(['c1']);
  });

  test('a refused revoke puts the row back in both', async () => {
    const store = fake({
      remove: async () => {
        throw new Error('Connection not found');
      },
    });
    await store.fetchMine();
    await store.fetchEveryone();

    expect(await failure(store.revokeAny('c9'))).toBe('Connection not found');
    expect(ids(store.connections.value)).toEqual(['c2', 'c9', 'c1']);
    expect(ids(store.mine.value)).toEqual(['c2', 'c1']);
  });
});

describe('another account', () => {
  test('is shown nothing of the previous one, an answer on its way included', async () => {
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const store = fake({
      mine: async () => {
        await gate;
        return { serverUrl: 'https://api.example.com/mcp/mcp', connections: OWN };
      },
    });

    const pending = store.fetchMine();
    store.resetForAccount();
    answer();
    await pending;

    expect(store.connections.value).toEqual([]);
    expect(store.serverUrl.value).toBe(null);
  });
});
