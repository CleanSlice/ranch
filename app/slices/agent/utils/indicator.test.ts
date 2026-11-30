import { describe, expect, test } from 'bun:test';
import { indicatorFor, type IIndicatorInput } from './indicator';

const T0 = 1_000_000;

/** A running agent with nothing going on; a test changes what it is about. */
function input(over: Partial<IIndicatorInput> = {}): IIndicatorInput {
  return { lifecycle: 'running', local: null, feed: null, answering: null, ...over };
}

describe('nothing to show', () => {
  test('a running agent with no turn anywhere', () => {
    expect(indicatorFor(input())).toBe(null);
  });

  test('an open conversation that is idle', () => {
    expect(indicatorFor(input({ local: { phase: 'idle', since: null } }))).toBe(null);
  });
});

describe('lifecycle comes first', () => {
  test('an agent that is not running shows nothing of a turn', () => {
    for (const lifecycle of ['deploying', 'pending', 'stopped', 'failed', 'unreachable']) {
      expect(
        indicatorFor(
          input({
            lifecycle,
            local: { phase: 'writing', since: T0 },
            feed: { kind: 'needs_you', since: T0 },
          }),
        ),
      ).toBe(null);
    }
  });

  test('a record that has not loaded its status yet is not treated as stopped', () => {
    const shown = indicatorFor(input({ lifecycle: undefined, local: { phase: 'writing', since: T0 } }));
    expect(shown?.kind).toBe('writing');
  });
});

describe('the open conversation', () => {
  test('speaks for itself: its phase, its clock', () => {
    const shown = indicatorFor(input({ local: { phase: 'step', since: T0 } }));
    expect(shown?.kind).toBe('analysing');
    expect(shown?.labelKey).toBe('turn.working');
    expect(shown?.since).toBe(T0);
    expect(shown?.source).toBe('local');
    expect(shown?.moves).toBe(true);
  });

  test('wins over a feed that is a moment behind', () => {
    const shown = indicatorFor(
      input({
        local: { phase: 'writing', since: T0 },
        feed: { kind: 'analysing', since: T0 + 50 },
      }),
    );
    expect(shown?.kind).toBe('writing');
    expect(shown?.since).toBe(T0);
  });

  test('a request for the person is its own kind, standing still', () => {
    const shown = indicatorFor(input({ local: { phase: 'needs_you', since: T0 } }));
    expect(shown?.kind).toBe('needs_you');
    expect(shown?.needsPerson).toBe(true);
    expect(shown?.moves).toBe(false);
    expect(shown?.tone).toBe('you');
  });

  test('idle here, a turn on the server: the feed speaks until frames arrive', () => {
    // The agent was reopened in the middle of a turn.
    const shown = indicatorFor(
      input({
        local: { phase: 'idle', since: null },
        feed: { kind: 'analysing', since: T0 },
      }),
    );
    expect(shown?.kind).toBe('analysing');
    expect(shown?.source).toBe('feed');
    expect(shown?.since).toBe(T0);
  });

  test('never shows "new reply": the reply is on the screen', () => {
    expect(
      indicatorFor(
        input({
          local: { phase: 'idle', since: null },
          feed: { kind: 'new_reply', since: T0 },
        }),
      ),
    ).toBe(null);
    // The receipt of the finished turn stays what it is.
    const shown = indicatorFor(
      input({ local: { phase: 'done', since: T0 }, feed: { kind: 'new_reply', since: T0 } }),
    );
    expect(shown?.kind).toBe('done');
  });

  test('learns from the feed that its step is a question to another agent', () => {
    const shown = indicatorFor(
      input({
        local: { phase: 'step', since: T0 },
        feed: { kind: 'asking', since: T0 + 4_000, peer: { agentId: 'b', name: 'Back Office' } },
      }),
    );
    expect(shown?.kind).toBe('asking');
    expect(shown?.labelKey).toBe('turn.asking');
    expect(shown?.labelParams).toEqual({ name: 'Back Office' });
    // The clock stays the conversation's own.
    expect(shown?.since).toBe(T0);
  });

  test('but writing is writing, whatever the feed still says', () => {
    const shown = indicatorFor(
      input({
        local: { phase: 'writing', since: T0 },
        feed: { kind: 'asking', since: T0, peer: { agentId: 'b', name: 'Back Office' } },
      }),
    );
    expect(shown?.kind).toBe('writing');
  });
});

describe('an agent whose chat is closed', () => {
  test('shows what the feed reports', () => {
    const shown = indicatorFor(input({ feed: { kind: 'new_reply', since: T0 } }));
    expect(shown?.kind).toBe('new_reply');
    expect(shown?.needsPerson).toBe(true);
    expect(shown?.form).toBe('dot');
    expect(shown?.source).toBe('feed');
  });

  test('a kind this console has never heard of is general work, with the kind kept', () => {
    const shown = indicatorFor(input({ feed: { kind: 'compacting_memory', since: T0 } }));
    expect(shown?.kind).toBe('compacting_memory');
    expect(shown?.labelKey).toBe('turn.working');
    expect(shown?.form).toBe('dotted');
  });

  test('asking a peer the viewer may see names it', () => {
    const shown = indicatorFor(
      input({ feed: { kind: 'asking', since: T0, peer: { agentId: 'b', name: 'Back Office' } } }),
    );
    expect(shown?.labelKey).toBe('turn.asking');
    expect(shown?.labelParams).toEqual({ name: 'Back Office' });
  });

  test('asking a peer the viewer may not see says so without a name', () => {
    const shown = indicatorFor(
      input({ feed: { kind: 'asking', since: T0, peer: { agentId: null, name: null } } }),
    );
    expect(shown?.labelKey).toBe('turn.asking_unnamed');
    expect(shown?.labelParams).toEqual({});
  });
});

describe('work for another agent', () => {
  test('is shown when the viewer has nothing of their own with this agent', () => {
    const shown = indicatorFor(input({ answering: { agentId: 'a', name: 'Front Desk' } }));
    expect(shown?.kind).toBe('answering');
    expect(shown?.labelParams).toEqual({ name: 'Front Desk' });
    expect(shown?.source).toBe('peer');
    expect(shown?.moves).toBe(false);
  });

  test('comes after the viewer\'s own conversation with it', () => {
    const shown = indicatorFor(
      input({
        feed: { kind: 'new_reply', since: T0 },
        answering: { agentId: 'a', name: 'Front Desk' },
      }),
    );
    expect(shown?.kind).toBe('new_reply');
  });

  test('without a name it is said without one', () => {
    const shown = indicatorFor(input({ answering: { agentId: null, name: null } }));
    expect(shown?.labelKey).toBe('turn.answering_unnamed');
  });
});
