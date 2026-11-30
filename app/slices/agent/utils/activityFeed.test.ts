import { describe, expect, test } from 'bun:test';
import { FEED_LOST_MS, fromSnapshot, trimSlash, withFrame, withoutTurns } from './activityFeed';

const AT = '2026-11-30T10:00:00.000Z';
const MS = Date.parse(AT);

describe('a snapshot', () => {
  test('is the whole picture', () => {
    expect(
      fromSnapshot([
        { agentId: 'a1', kind: 'writing', since: AT },
        { agentId: 'a2', kind: 'new_reply', since: AT },
      ]),
    ).toEqual({
      a1: { kind: 'writing', since: MS },
      a2: { kind: 'new_reply', since: MS },
    });
  });

  test('an idle fleet is an empty picture', () => {
    expect(fromSnapshot([])).toEqual({});
  });

  test('a kind this console has never heard of is kept, to be shown as work', () => {
    expect(fromSnapshot([{ agentId: 'a1', kind: 'compacting', since: AT }])).toEqual({
      a1: { kind: 'compacting', since: MS },
    });
  });

  test('a date that cannot be read is no date, not a wrong one', () => {
    expect(fromSnapshot([{ agentId: 'a1', kind: 'writing', since: 'soon' }])).toEqual({
      a1: { kind: 'writing', since: null },
    });
  });
});

describe('a frame', () => {
  const before = fromSnapshot([
    { agentId: 'a1', kind: 'analysing', since: AT },
    { agentId: 'a2', kind: 'new_reply', since: AT },
  ]);

  test('changes one agent and leaves the others', () => {
    const next = withFrame(before, { agentId: 'a1', kind: 'writing', since: AT });
    expect(next.a1?.kind).toBe('writing');
    expect(next.a2).toEqual(before.a2);
  });

  test('with no kind clears that agent', () => {
    const next = withFrame(before, { agentId: 'a2', kind: null, since: null });
    expect(Object.keys(next)).toEqual(['a1']);
  });
});

describe('when the feed has been gone too long', () => {
  test('running turns are dropped; what waits for the person stays', () => {
    const map = fromSnapshot([
      { agentId: 'w', kind: 'waiting', since: AT },
      { agentId: 'a', kind: 'analysing', since: AT },
      { agentId: 'r', kind: 'writing', since: AT },
      { agentId: 'n', kind: 'new_reply', since: AT },
      { agentId: 'u', kind: 'unfinished', since: AT },
    ]);
    expect(Object.keys(withoutTurns(map)).sort()).toEqual(['n', 'u']);
  });

  test('"too long" is ten seconds', () => {
    expect(FEED_LOST_MS).toBe(10_000);
  });
});

test('an address loses one trailing slash and nothing else', () => {
  expect(trimSlash('http://api.test/')).toBe('http://api.test');
  expect(trimSlash('http://api.test')).toBe('http://api.test');
});
