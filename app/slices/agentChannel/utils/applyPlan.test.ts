import { describe, expect, test } from 'bun:test';
import { applyPlan, type IApplyActions } from './applyPlan';

// RANCH-126, User Story 5: the person presses one button, and the change
// applies itself. What is pinned here is the order, and what is left alone.

/** The plan run against hand-made actions; `calls` is what it did, in order. */
function run(over: {
  status?: string;
  /** What each state read answers, in turn. */
  states?: (string | null)[];
  save?: IApplyActions['save'] | null;
  restart?: IApplyActions['restart'];
}) {
  const calls: string[] = [];
  const states = [...(over.states ?? ['connected'])];
  const outcome = applyPlan({
    ...(over.save === null
      ? {}
      : {
          save: async () => {
            calls.push('save');
            await over.save?.();
          },
        }),
    status: () => over.status ?? 'running',
    restart: async () => {
      calls.push('restart');
      await over.restart?.();
    },
    settled: async () => {
      calls.push('follow');
    },
    readState: async () => {
      calls.push('read');
      return states.shift() ?? null;
    },
  });
  return { calls, outcome };
}

describe('applying a change to a running agent', () => {
  test('saves, restarts, follows the restart, then reads the state', async () => {
    const { calls, outcome } = run({});

    expect(await outcome).toEqual({ kind: 'applied', state: 'connected' });
    expect(calls).toEqual(['save', 'restart', 'follow', 'read']);
  });

  test('says where it is as each step begins', async () => {
    const steps: string[] = [];
    await applyPlan({
      save: async () => {},
      status: () => 'running',
      restart: async () => {},
      settled: async () => {},
      readState: async () => 'connected',
      at: (step) => steps.push(step),
    });

    expect(steps).toEqual(['save', 'restart', 'follow', 'read']);
  });
});

describe('a refused token', () => {
  test('stops at the first step: nothing is restarted and nothing is read', async () => {
    const refusal = new Error('Telegram does not accept this bot token.');
    const { calls, outcome } = run({
      save: async () => {
        throw refusal;
      },
    });

    expect(await outcome).toEqual({ kind: 'refused', error: refusal });
    expect(calls).toEqual(['save']);
  });
});

describe('an agent that does not run', () => {
  test('a stopped agent is not restarted: the change is saved and the state read', async () => {
    const { calls, outcome } = run({ status: 'stopped', states: ['stopped'] });

    expect(await outcome).toEqual({ kind: 'applied', state: 'stopped' });
    expect(calls).toEqual(['save', 'read']);
  });

  test('neither is a failed one, which the state reads as stopped too', async () => {
    const { calls, outcome } = run({ status: 'failed', states: ['stopped'] });

    expect(await outcome).toEqual({ kind: 'applied', state: 'stopped' });
    expect(calls).toEqual(['save', 'read']);
  });
});

describe('an agent that is already starting', () => {
  test('is followed and not restarted when that start took the change', async () => {
    for (const status of ['pending', 'deploying']) {
      const { calls, outcome } = run({ status, states: ['connected'] });

      expect(await outcome).toEqual({ kind: 'applied', state: 'connected' });
      expect(calls).toEqual(['save', 'follow', 'read']);
    }
  });

  test('is restarted only if the state then says waiting', async () => {
    const { calls, outcome } = run({
      status: 'deploying',
      states: ['waiting', 'connected'],
    });

    expect(await outcome).toEqual({ kind: 'applied', state: 'connected' });
    expect(calls).toEqual(['save', 'follow', 'read', 'restart', 'follow', 'read']);
  });
});

describe('a restart that could not be asked for', () => {
  test('ends there, with the change saved and the state not read', async () => {
    const offline = new Error('offline');
    const { calls, outcome } = run({
      restart: async () => {
        throw offline;
      },
    });

    expect(await outcome).toEqual({ kind: 'restart_failed', error: offline });
    expect(calls).toEqual(['save', 'restart']);
  });
});

describe('a change that is saved already and waits for the agent', () => {
  test('is applied without a second save', async () => {
    const { calls, outcome } = run({ save: null });

    expect(await outcome).toEqual({ kind: 'applied', state: 'connected' });
    expect(calls).toEqual(['restart', 'follow', 'read']);
  });
});
