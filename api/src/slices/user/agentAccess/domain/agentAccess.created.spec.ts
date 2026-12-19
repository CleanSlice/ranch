import { UserRoleTypes } from '#/user/user/domain/user.types';
import {
  ADMIN,
  ADMIN2,
  OWNER,
  USER,
  USER2,
  accessHarness,
  person,
} from './__fixtures__/agentAccess';
import { AgentAccessError } from './agentAccess.types';

/**
 * RANCH-8 (audit §1, owner decision C10): an Admin never hands out more than
 * their own ceiling, through a new account included. A limited Admin's new
 * account is created with a copy of the Admin's lists in the same
 * transaction; a password or sign-in email is not changed on an account that
 * reaches beyond the Admin; widening a copied account stays refused.
 *
 * Throughout: agents A, B, C; the Admin is limited to A and B.
 */

function limitedAdmin(agentIds?: string[]) {
  const h = accessHarness(agentIds);
  h.gateway.seed(ADMIN.id, true, [
    { agentId: 'A', list: 'allowed' },
    { agentId: 'B', list: 'allowed' },
  ]);
  return h;
}

const refusal = async (run: Promise<unknown>): Promise<string> => {
  try {
    await run;
  } catch (e) {
    if (e instanceof AgentAccessError) return e.code;
    throw e;
  }
  return 'saved';
};

const admin = person(ADMIN);
const owner = person(OWNER);
const created = { id: USER2.id, role: UserRoleTypes.User };

describe('a limited Admin creates no account wider than themselves (FR-001)', () => {
  it('a new account gets a copy of the creator’s allowed list, and reaches exactly that', async () => {
    const { service, gateway } = limitedAdmin();
    expect(await service.seedCreated(null, admin, created)).toBe(true);
    const copy = await gateway.load(USER2.id);
    expect(copy.limited).toBe(true);
    expect(copy.entries.map((e) => `${e.list}:${e.agentId}`).sort()).toEqual([
      'allowed:A',
      'allowed:B',
    ]);
    gateway.agents.add('NEW');
    for (const id of ['A', 'B', 'C', 'NEW']) {
      expect(await service.reaches(person(USER2), id)).toBe(
        await service.reaches(admin, id),
      );
    }
    expect(await service.outcome(USER2.id)).toEqual({
      kind: 'only',
      needsReview: false,
    });
  });

  it('a denied-list creator is copied as a denied list: a new agent is reached as the creator reaches it', async () => {
    const { service, gateway } = accessHarness();
    gateway.seed(ADMIN.id, false, [{ agentId: 'C', list: 'denied' }]);
    expect(await service.seedCreated(null, admin, created)).toBe(true);
    gateway.agents.add('NEW');
    expect(await service.reaches(person(USER2), 'C')).toBe(false);
    expect(await service.reaches(person(USER2), 'NEW')).toBe(true);
    expect((await service.outcome(USER2.id)).kind).toBe('all_except');
  });

  it('a creator limited to nothing creates an account that reaches nothing', async () => {
    const { service, gateway } = accessHarness();
    gateway.seed(ADMIN.id, true, []);
    expect(await service.seedCreated(null, admin, created)).toBe(true);
    expect(await service.reaches(person(USER2), 'A')).toBe(false);
    expect(await service.outcome(USER2.id)).toEqual({
      kind: 'none',
      needsReview: true,
    });
  });

  it('the Owner, a trusted party and an Admin with no lists create accounts as before (FR-002)', async () => {
    for (const creator of [owner, { kind: 'trusted' as const }]) {
      const { service, gateway } = limitedAdmin();
      expect(await service.seedCreated(null, creator, created)).toBe(false);
      expect(gateway.copies).toEqual([]);
      expect(await service.reaches(person(USER2), 'C')).toBe(true);
    }
    const { service, gateway } = accessHarness();
    expect(await service.seedCreated(null, admin, created)).toBe(false);
    expect(gateway.copies).toEqual([]);
    expect((await service.outcome(USER2.id)).kind).toBe('all');
  });

  it('the copy is not linked: narrowing the creator later leaves the account as it was', async () => {
    const { service, gateway } = limitedAdmin();
    await service.seedCreated(null, admin, created);
    gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    expect(await service.reaches(person(USER2), 'B')).toBe(true);
  });

  it('withholds the assistant when the limited creator does not have it', async () => {
    const { service } = limitedAdmin();
    const withheld: string[] = [];
    service.attachAssistant({
      assistantId: () => Promise.resolve('R'),
      forPerson: ({ userId }) =>
        Promise.resolve({ id: 'R', enabled: userId !== ADMIN.id }),
      withholdFor: (_tx, who, by) => {
        withheld.push(`${who.userId} by ${by}`);
        return Promise.resolve(true);
      },
    });
    await service.seedCreated(null, admin, created);
    expect(withheld).toEqual([`${USER2.id} by ${ADMIN.id}`]);
  });

  it('leaves the assistant to the role setting when the creator has it', async () => {
    const { service } = limitedAdmin();
    const withholdFor = jest.fn(() => Promise.resolve(true));
    service.attachAssistant({
      assistantId: () => Promise.resolve('R'),
      forPerson: () => Promise.resolve({ id: 'R', enabled: true }),
      withholdFor,
    });
    await service.seedCreated(null, admin, created);
    expect(withholdFor).not.toHaveBeenCalled();
  });
});

describe('widening a copied account stays refused (FR-005)', () => {
  it('a limited Admin cannot clear the lists of a User seeded from their ceiling', async () => {
    const { service } = limitedAdmin();
    await service.seedCreated(null, admin, { id: USER.id, role: USER.role });
    expect(
      await refusal(
        service.replace(
          admin,
          USER.id,
          { allowed: [], denied: [] },
          { confirmOpen: true },
        ),
      ),
    ).toBe('ACCESS_EXCEEDS_CEILING');
    expect(
      await refusal(service.adjust(admin, USER.id, { allow: ['C'] })),
    ).toBe('AGENT_NOT_FOUND');
    expect(await service.reaches(person(USER), 'C')).toBe(false);
  });

  it('and cannot edit the lists of an Admin they created at all', async () => {
    const { service } = limitedAdmin();
    await service.seedCreated(null, admin, {
      id: ADMIN2.id,
      role: ADMIN2.role,
    });
    expect(
      await refusal(
        service.replace(
          admin,
          ADMIN2.id,
          { allowed: [], denied: [] },
          { confirmOpen: true },
        ),
      ),
    ).toBe('ACCESS_NOT_EDITABLE');
    expect(await service.reaches(person(ADMIN2), 'C')).toBe(false);
  });
});

describe('reachesBeyond: whose sign-in a limited Admin may change (FR-003)', () => {
  it('an account that reaches an agent outside the Admin’s view is beyond', async () => {
    const { service } = limitedAdmin();
    // USER has no lists: A, B and C.
    expect(await service.reachesBeyond(admin, USER.id)).toBe(true);
  });

  it('an account within the ceiling, or exactly at it, is not', async () => {
    const { service, gateway } = limitedAdmin();
    gateway.seed(USER.id, true, [{ agentId: 'A', list: 'allowed' }]);
    expect(await service.reachesBeyond(admin, USER.id)).toBe(false);
    gateway.seed(USER.id, true, [
      { agentId: 'A', list: 'allowed' },
      { agentId: 'B', list: 'allowed' },
    ]);
    expect(await service.reachesBeyond(admin, USER.id)).toBe(false);
  });

  it('the assistant counts: an account that has it reaches beyond an Admin who does not', async () => {
    const { service, gateway } = limitedAdmin(['A', 'B', 'C', 'R']);
    gateway.seed(USER.id, true, [{ agentId: 'A', list: 'allowed' }]);
    service.attachAssistant({
      assistantId: () => Promise.resolve('R'),
      forPerson: ({ userId }) =>
        Promise.resolve({ id: 'R', enabled: userId !== ADMIN.id }),
    });
    expect(await service.reachesBeyond(admin, USER.id)).toBe(true);
  });

  it('never for the Owner, a trusted party, an Admin with no lists, or the Admin’s own account', async () => {
    const { service } = limitedAdmin();
    expect(await service.reachesBeyond(owner, USER.id)).toBe(false);
    expect(await service.reachesBeyond({ kind: 'trusted' }, USER.id)).toBe(
      false,
    );
    expect(await service.reachesBeyond(admin, ADMIN.id)).toBe(false);
    const open = accessHarness();
    expect(await open.service.reachesBeyond(admin, USER.id)).toBe(false);
  });
});

describe('an account seeded from a ceiling cannot be opened afterwards (RANCH-79)', () => {
  it('not even while the Admin reaches every agent that exists', async () => {
    // Agents A and B only: the Admin's two allowed agents are all there is.
    const { service, gateway } = limitedAdmin(['A', 'B']);
    await service.seedCreated(null, admin, { id: USER.id, role: USER.role });
    expect(
      await refusal(
        service.replace(
          admin,
          USER.id,
          { allowed: [], denied: [] },
          { confirmOpen: true },
        ),
      ),
    ).toBe('ACCESS_EXCEEDS_CEILING');
    expect(
      await refusal(
        service.adjust(
          admin,
          USER.id,
          { clear: ['A', 'B'] },
          { confirmOpen: true },
        ),
      ),
    ).toBe('ACCESS_EXCEEDS_CEILING');
    // The account still follows its creator when an agent is added.
    gateway.agents.add('NEW');
    expect(await service.reaches(person(USER), 'NEW')).toBe(false);
    expect((await service.outcome(USER.id)).kind).toBe('only');
  });
});
