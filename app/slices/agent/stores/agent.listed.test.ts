// `listed` (RANCH-117): whether the list of agents was read for this account.
// The way into the console chooses an agent by it before anything is painted.
// The store itself runs here, as in chat.test.ts: what Nuxt would auto-import
// is put on `globalThis` first, and the store is loaded after.

import { describe, expect, test as bunTest } from 'bun:test';
import { computed, markRaw, ref, toRaw } from 'vue';
import { createPinia, defineStore, setActivePinia } from 'pinia';

const docsHelper = { id: 'agent-1', name: 'Docs Helper', status: 'running' };

/** What the server holds, and whether it answers. */
let onServer: (typeof docsHelper)[] = [];
let failing = false;
/** When set, the list answer waits for it. */
let gate: Promise<void> | null = null;

const service = {
  async findAll() {
    const fail = failing;
    if (gate) await gate;
    if (fail) throw new Error('offline');
    return onServer;
  },
  async findById(id: string) {
    return onServer.find((a) => a.id === id) ?? null;
  },
};

Object.assign(globalThis, {
  ref,
  computed,
  markRaw,
  toRaw,
  defineStore,
  useNuxtApp: () => ({ $agentService: service }),
});

const { useAgentStore } = await import('./agent');

/** Every test starts with one agent on the server and a store of its own. */
const test = (name: string, body: () => Promise<void>) =>
  bunTest(name, async () => {
    setActivePinia(createPinia());
    onServer = [docsHelper];
    failing = false;
    gate = null;
    await body();
  });

describe('listed', () => {
  test('is false until the list has been read', async () => {
    const store = useAgentStore();
    expect(store.listed).toBe(false);

    await store.fetchAll();
    expect(store.listed).toBe(true);
  });

  test('is true after an empty list as well: there is nothing, and it is known', async () => {
    onServer = [];
    const store = useAgentStore();

    await store.fetchAll();

    expect(store.listed).toBe(true);
    expect(store.agents).toEqual([]);
  });

  test('stays false when the first request fails', async () => {
    failing = true;
    const store = useAgentStore();

    await store.fetchAll();

    expect(store.listed).toBe(false);
  });

  test('stays false when a single agent was loaded: that is not a list', async () => {
    const store = useAgentStore();

    await store.fetchById('agent-1');

    expect(store.agents.length).toBe(1);
    expect(store.listed).toBe(false);
  });

  test('survives a later request that fails', async () => {
    const store = useAgentStore();
    await store.fetchAll();

    failing = true;
    await store.fetchAll();

    expect(store.listed).toBe(true);
    expect(store.agents.length).toBe(1);
  });

  test('goes with the account', async () => {
    const store = useAgentStore();
    await store.fetchAll();

    store.resetForAccount();

    expect(store.listed).toBe(false);
  });

  test('is not set by an answer to the previous account', async () => {
    let open!: () => void;
    gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const store = useAgentStore();
    const late = store.fetchAll();

    store.resetForAccount();
    open();
    await late;

    expect(store.listed).toBe(false);
    expect(store.agents).toEqual([]);
  });
});
