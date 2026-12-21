import { describe, expect, test } from 'bun:test';
import { signupAccessFrom, signupAccessValue } from './signupAccess';

describe('what a sign-up reaches (RANCH-85)', () => {
  test('reads unset and unreadable values as no agents, as the API does', () => {
    for (const raw of [undefined, null, '', '{', 7, [], { mode: 'x' }]) {
      expect(signupAccessFrom(raw)).toEqual({ mode: 'none', agentIds: [] });
    }
  });

  test('reads every agent and a list', () => {
    expect(signupAccessFrom({ mode: 'all' })).toEqual({ mode: 'all', agentIds: [] });
    expect(signupAccessFrom('{"mode":"only","agentIds":["a","a",""]}')).toEqual({
      mode: 'only',
      agentIds: ['a'],
    });
  });

  test('stores the list only with only', () => {
    expect(signupAccessValue({ mode: 'none', agentIds: ['a'] })).toEqual({ mode: 'none' });
    expect(signupAccessValue({ mode: 'all', agentIds: ['a'] })).toEqual({ mode: 'all' });
    expect(signupAccessValue({ mode: 'only', agentIds: ['a', 'b', 'a'] })).toEqual({
      mode: 'only',
      agentIds: ['a', 'b'],
    });
  });
});
