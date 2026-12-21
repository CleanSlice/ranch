import { signupAccessFrom } from './signupAccess';

describe('what a sign-up reaches, as stored (RANCH-85)', () => {
  it('reads unset, unreadable and unknown values as no agents', () => {
    for (const raw of [
      undefined,
      null,
      '',
      'nonsense',
      '{',
      42,
      [],
      { mode: 'some' },
    ]) {
      expect(signupAccessFrom(raw)).toEqual({ mode: 'none' });
    }
  });

  it('reads every agent', () => {
    expect(signupAccessFrom({ mode: 'all' })).toEqual({ mode: 'all' });
    expect(signupAccessFrom('{"mode":"all"}')).toEqual({ mode: 'all' });
  });

  it('reads a list once each, dropping what is not an id', () => {
    expect(
      signupAccessFrom({ mode: 'only', agentIds: ['a', 'b', 'a', '', 7] }),
    ).toEqual({ mode: 'only', agentIds: ['a', 'b'] });
    expect(signupAccessFrom({ mode: 'only' })).toEqual({
      mode: 'only',
      agentIds: [],
    });
  });
});
