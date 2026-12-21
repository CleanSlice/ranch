import { USER, accessHarness, person } from './__fixtures__/agentAccess';

/**
 * RANCH-85: an account that signed itself up reaches what
 * `auth.signup_agent_access` gives it, and no agent when that is unset.
 * Throughout: agents A, B, C.
 */
describe('what a sign-up reaches (RANCH-85)', () => {
  const reachable = async (
    service: ReturnType<typeof accessHarness>['service'],
  ): Promise<string[]> => {
    const out: string[] = [];
    for (const id of ['A', 'B', 'C']) {
      if (await service.reaches(person(USER), id)) out.push(id);
    }
    return out;
  };

  it('reaches no agent when the setting is unset', async () => {
    const { service } = accessHarness();
    expect(await service.seedSignup(null, USER.id, undefined)).toBe(true);
    expect(await reachable(service)).toEqual([]);
  });

  it('reaches only the listed agents that still exist', async () => {
    const { service } = accessHarness();
    await service.seedSignup(null, USER.id, {
      mode: 'only',
      agentIds: ['A', 'gone'],
    });
    expect(await reachable(service)).toEqual(['A']);
  });

  it('reaches every agent when the Owner chose so, and writes nothing', async () => {
    const { service, gateway } = accessHarness();
    expect(await service.seedSignup(null, USER.id, { mode: 'all' })).toBe(
      false,
    );
    expect(await reachable(service)).toEqual(['A', 'B', 'C']);
    expect((await gateway.load(USER.id)).limited).toBe(false);
  });

  it('keeps an agent the person creates afterwards', async () => {
    const { service, gateway } = accessHarness();
    await service.seedSignup(null, USER.id, undefined);
    await gateway.allowCreated(null, USER.id, 'C');
    expect(await reachable(service)).toEqual(['C']);
  });
});
