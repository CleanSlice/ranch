import { UNFINISHED_AFTER_MS, activityOf } from './activityKind';

describe('activityOf', () => {
  const NOW = 1_000_000_000;
  const base = { agentId: 'a1', turn: null, unseen: null, now: NOW };

  it('is null when nothing is happening and nothing is unseen', () => {
    expect(activityOf(base)).toBeNull();
  });

  it('an open turn is the state, with the moment it began', () => {
    expect(
      activityOf({ ...base, turn: { phase: 'writing', since: NOW - 4000 } }),
    ).toEqual({ agentId: 'a1', kind: 'writing', since: NOW - 4000 });
  });

  it('an open turn comes before an older unseen reply', () => {
    const shown = activityOf({
      ...base,
      turn: { phase: 'analysing', since: NOW - 1000 },
      unseen: { lastRole: 'assistant', lastMessageAt: NOW - 60_000 },
    });
    expect(shown?.kind).toBe('analysing');
  });

  it('an unseen answer is a new reply, since the answer', () => {
    expect(
      activityOf({
        ...base,
        unseen: { lastRole: 'assistant', lastMessageAt: NOW - 120_000 },
      }),
    ).toEqual({ agentId: 'a1', kind: 'new_reply', since: NOW - 120_000 });
  });

  it('an unanswered message is unfinished only once the turn was given up', () => {
    const asked = (ago: number) =>
      activityOf({
        ...base,
        unseen: { lastRole: 'user', lastMessageAt: NOW - ago },
      });
    expect(asked(UNFINISHED_AFTER_MS - 1)).toBeNull();
    expect(asked(UNFINISHED_AFTER_MS)?.kind).toBe('unfinished');
    expect(asked(10 * 60_000)?.kind).toBe('unfinished');
  });

  it('a turn with a question to another agent open is asking, whatever its phase', () => {
    const turn = { phase: 'analysing' as const, since: NOW - 4000 };
    expect(activityOf({ ...base, turn, asking: true })).toEqual({
      agentId: 'a1',
      kind: 'asking',
      since: NOW - 4000,
    });
    expect(
      activityOf({ ...base, turn: { ...turn, phase: 'writing' }, asking: true })?.kind,
    ).toBe('asking');
  });

  it('an open question without an open turn is not a state', () => {
    expect(activityOf({ ...base, asking: true })).toBeNull();
  });

  it('a conversation whose last speaker is unknown says nothing', () => {
    expect(
      activityOf({ ...base, unseen: { lastRole: null, lastMessageAt: NOW - 500_000 } }),
    ).toBeNull();
  });
});
