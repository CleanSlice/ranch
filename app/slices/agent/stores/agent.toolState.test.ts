// The tool state the store keeps for an agent (RANCH-126). The Tool servers
// block renders from it, so it must not outlive the report it came from. The
// store itself runs here, as in agent.listed.test.ts.

import { describe, expect, test as bunTest } from 'bun:test';
import { computed, markRaw, ref, toRaw } from 'vue';
import { createPinia, defineStore, setActivePinia } from 'pinia';
import type { IAgentToolState } from '../domain/agent.types';

const SINCE = '2026-12-29T10:00:00.000Z';
const report: IAgentToolState = {
  phase: 'ready',
  since: SINCE,
  servers: [
    { id: 'mcp-ranch', name: 'Ranch', state: 'connected', since: SINCE, attempts: 0, lastError: null },
  ],
};

/** What the API answers: a report, or null for none. */
let answer: IAgentToolState | null = report;
let failing = false;

const service = {
  async getToolState() {
    if (failing) throw new Error('offline');
    return answer;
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

// An instance of the store module of its own: `bun test slices` runs every
// file in one process, and the module keeps the service it was first given.
const OWN_INSTANCE = './agent?toolState';
const { useAgentStore } = (await import(OWN_INSTANCE)) as typeof import('./agent');

/** Every test starts with a store of its own that holds the agent's report. */
const test = (name: string, body: (store: ReturnType<typeof useAgentStore>) => Promise<void>) =>
  bunTest(name, async () => {
    setActivePinia(createPinia());
    answer = report;
    failing = false;
    const store = useAgentStore();
    await store.fetchToolState('agent-1');
    await body(store);
  });

describe('the tool state of an agent', () => {
  test('is what the API answered', async (store) => {
    expect(store.toolStateFor('agent-1')).toEqual(report);
  });

  test('goes when the API answers that there is no report', async (store) => {
    answer = null;

    await store.fetchToolState('agent-1');

    expect(store.toolStateFor('agent-1')).toBe(undefined);
  });

  test('stays when the request fails: nothing was learned', async (store) => {
    failing = true;

    await store.fetchToolState('agent-1');

    expect(store.toolStateFor('agent-1')).toEqual(report);
  });

  test('goes without asking when its agent left the run', async (store) => {
    failing = true;

    store.dropToolState('agent-1');

    expect(store.toolStateFor('agent-1')).toBe(undefined);
  });

  test('of another agent is left alone', async (store) => {
    await store.fetchToolState('agent-2');
    answer = null;

    await store.fetchToolState('agent-1');

    expect(store.toolStateFor('agent-2')).toEqual(report);
  });
});
