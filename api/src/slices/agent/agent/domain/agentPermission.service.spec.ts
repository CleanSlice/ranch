import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';
import type { IAgentGateway } from './agent.gateway';
import type { IAgentData } from './agent.types';
import {
  AgentPermissionService,
  IAgentReach,
  OpenAgentReach,
  type IManagingPerson,
} from './agentPermission.service';

/**
 * Who may manage one agent (CLEAN-232, contract section 5):
 *
 *   canManage = caller is the Owner
 *            OR (not the Ranch admin agent AND caller is an Admin AND reaches)
 *            OR (not the Ranch admin agent AND caller created it AND reaches)
 */

const agent = (over: Partial<IAgentData> = {}): IAgentData =>
  ({
    id: 'agent-1',
    name: 'Support',
    isAdmin: false,
    createdById: null,
    ...over,
  }) as IAgentData;

const person = (
  role: UserRoleTypes,
  userId = `user-${role}`,
): ICallerParty => ({
  kind: 'person',
  userId,
  role,
});
const owner = person(UserRoleTypes.Owner);
const admin = person(UserRoleTypes.Admin);
const user = person(UserRoleTypes.User);
const trusted: ICallerParty = { kind: 'trusted' };
const guest: ICallerParty = { kind: 'guest' };

/** A reach that says no for the listed `userId:agentId` pairs. */
class ListedReach extends IAgentReach {
  readonly asked: string[] = [];
  constructor(private readonly refused: string[] = []) {
    super();
  }
  reaches(caller: IManagingPerson, agentId: string): Promise<boolean> {
    const key = `${caller.userId}:${agentId}`;
    this.asked.push(key);
    return Promise.resolve(!this.refused.includes(key));
  }
}

function make(
  opts: { agents?: IAgentData[]; reach?: IAgentReach; created?: string[] } = {},
) {
  const rows = opts.agents ?? [];
  const gateway = {
    findById: jest.fn((id: string) =>
      Promise.resolve(rows.find((a) => a.id === id) ?? null),
    ),
    findAdmin: jest.fn(() =>
      Promise.resolve(rows.find((a) => a.isAdmin) ?? null),
    ),
    hasCreatedBy: jest.fn((userId: string) =>
      Promise.resolve(
        (opts.created ?? []).includes(userId) ||
          rows.some((a) => a.createdById === userId),
      ),
    ),
  };
  const reach = opts.reach ?? new OpenAgentReach();
  const service = new AgentPermissionService(
    gateway as unknown as IAgentGateway,
    reach,
  );
  return { service, gateway, reach };
}

describe('canManage: line one, the Owner', () => {
  it('manages any agent, the Ranch admin agent included', async () => {
    const { service } = make();
    expect(await service.canManage(owner, agent())).toBe(true);
    expect(await service.canManage(owner, agent({ isAdmin: true }))).toBe(true);
    expect(
      await service.canManage(owner, agent({ createdById: 'someone-else' })),
    ).toBe(true);
  });

  it('is not asked whether they reach it', async () => {
    const reach = new ListedReach(['user-Owner:agent-1']);
    const { service } = make({ reach });
    expect(await service.canManage(owner, agent())).toBe(true);
    expect(reach.asked).toEqual([]);
  });
});

describe('canManage: line two, an Admin', () => {
  it('manages an ordinary agent they reach, whoever created it', async () => {
    const { service } = make();
    expect(await service.canManage(admin, agent())).toBe(true);
    expect(
      await service.canManage(admin, agent({ createdById: 'someone-else' })),
    ).toBe(true);
  });

  it('does not manage an agent they do not reach', async () => {
    const reach = new ListedReach(['user-Admin:agent-1']);
    const { service } = make({ reach });
    expect(await service.canManage(admin, agent())).toBe(false);
    expect(reach.asked).toEqual(['user-Admin:agent-1']);
    // Another agent, which they do reach.
    expect(await service.canManage(admin, agent({ id: 'agent-2' }))).toBe(true);
  });
});

describe('canManage: line three, the creator', () => {
  it('a User manages the agent they created', async () => {
    const { service } = make();
    expect(
      await service.canManage(user, agent({ createdById: 'user-User' })),
    ).toBe(true);
  });

  it('and nobody else’s', async () => {
    const { service } = make();
    expect(
      await service.canManage(user, agent({ createdById: 'user-other' })),
    ).toBe(false);
  });

  it('a creator refused by reaches does not manage their own agent', async () => {
    const reach = new ListedReach(['user-User:agent-1']);
    const { service } = make({ reach });
    expect(
      await service.canManage(user, agent({ createdById: 'user-User' })),
    ).toBe(false);
    expect(reach.asked).toEqual(['user-User:agent-1']);
  });

  it('an agent with no recorded creator belongs to no User', async () => {
    const { service } = make();
    expect(await service.canManage(user, agent({ createdById: null }))).toBe(
      false,
    );
    // An empty id on either side is not a match.
    expect(
      await service.canManage(
        person(UserRoleTypes.User, ''),
        agent({ createdById: '' }),
      ),
    ).toBe(false);
    expect(
      await service.canManage(
        person(UserRoleTypes.User, ''),
        agent({ createdById: null }),
      ),
    ).toBe(false);
  });

  it('is not asked about reach for somebody who is neither Admin nor creator', async () => {
    const reach = new ListedReach();
    const { service } = make({ reach });
    expect(await service.canManage(user, agent())).toBe(false);
    expect(reach.asked).toEqual([]);
  });
});

describe('canManage: the Ranch admin agent is the Owner’s alone', () => {
  const ranch = agent({ id: 'agent-ranch', isAdmin: true });

  it('an Admin does not manage it', async () => {
    const { service } = make();
    expect(await service.canManage(admin, ranch)).toBe(false);
  });

  it('not even the Admin who created it', async () => {
    const { service } = make();
    expect(
      await service.canManage(admin, { ...ranch, createdById: 'user-Admin' }),
    ).toBe(false);
  });

  it('nor a User who created it', async () => {
    const { service } = make();
    expect(
      await service.canManage(user, { ...ranch, createdById: 'user-User' }),
    ).toBe(false);
  });

  it('the Owner does', async () => {
    const { service } = make();
    expect(await service.canManage(owner, ranch)).toBe(true);
  });

  it('the moment an agent stops being the admin agent, the ordinary rule is back', async () => {
    const { service } = make();
    expect(await service.canManage(admin, { ...ranch, isAdmin: false })).toBe(
      true,
    );
  });
});

describe('canManage: parties that are not a person', () => {
  it('a trusted party is allowed, as before', async () => {
    const { service } = make();
    expect(await service.canManage(trusted, agent())).toBe(true);
    expect(await service.canManage(trusted, agent({ isAdmin: true }))).toBe(
      true,
    );
  });

  it('a guest never is', async () => {
    const { service } = make();
    expect(await service.canManage(guest, agent())).toBe(false);
    expect(
      await service.canManage(guest, agent({ createdById: 'anyone' })),
    ).toBe(false);
  });

  it('an agent’s own role is not a person’s', async () => {
    const { service } = make();
    expect(
      await service.canManage(person(UserRoleTypes.Agent, 'agent:x'), agent()),
    ).toBe(false);
  });
});

describe('manageable: one answer for "no such agent" and "not yours"', () => {
  const rows = [
    agent({ id: 'agent-1' }),
    agent({ id: 'agent-ranch', isAdmin: true }),
    agent({ id: 'agent-mine', createdById: 'user-User' }),
  ];

  it('hands back the agent when the caller may manage it', async () => {
    const { service } = make({ agents: rows });
    expect((await service.manageable(admin, 'agent-1'))?.id).toBe('agent-1');
    expect((await service.manageable(user, 'agent-mine'))?.id).toBe(
      'agent-mine',
    );
    expect((await service.manageable(owner, 'agent-ranch'))?.id).toBe(
      'agent-ranch',
    );
  });

  it('null for an agent that does not exist and for one out of reach, alike', async () => {
    const { service } = make({ agents: rows });
    expect(await service.manageable(admin, 'agent-nope')).toBeNull();
    expect(await service.manageable(admin, 'agent-ranch')).toBeNull();
    expect(await service.manageable(user, 'agent-1')).toBeNull();
    expect(await service.manageable(user, 'agent-nope')).toBeNull();
  });

  it('does not even look for a guest, or without an id', async () => {
    const { service, gateway } = make({ agents: rows });
    expect(await service.manageable(guest, 'agent-1')).toBeNull();
    expect(await service.manageable(owner, '')).toBeNull();
    expect(gateway.findById).not.toHaveBeenCalled();
  });
});

describe('managesAny: who is shown the manage-agent tools', () => {
  it('an Owner and an Admin, without asking the database', async () => {
    const { service, gateway } = make();
    expect(
      await service.managesAny({ userId: 'o', role: UserRoleTypes.Owner }),
    ).toBe(true);
    expect(
      await service.managesAny({ userId: 'a', role: UserRoleTypes.Admin }),
    ).toBe(true);
    expect(gateway.hasCreatedBy).not.toHaveBeenCalled();
  });

  it('a User who created an agent', async () => {
    const { service } = make({ created: ['user-1'] });
    expect(
      await service.managesAny({ userId: 'user-1', role: UserRoleTypes.User }),
    ).toBe(true);
  });

  it('not a User who created none', async () => {
    const { service } = make({ created: ['user-1'] });
    expect(
      await service.managesAny({ userId: 'user-2', role: UserRoleTypes.User }),
    ).toBe(false);
  });
});

describe('callerOfBearer: the caller behind a console request', () => {
  it('a person’s own token is that person, with their strongest role', () => {
    expect(
      AgentPermissionService.callerOfBearer({
        sub: 'user-1',
        roles: [UserRoleTypes.User, UserRoleTypes.Admin],
      }),
    ).toEqual({ kind: 'person', userId: 'user-1', role: UserRoleTypes.Admin });
  });

  it('an agent runtime’s token is a guest, though it carries Owner', () => {
    expect(
      AgentPermissionService.callerOfBearer({
        sub: 'agent:ranch',
        roles: [UserRoleTypes.Owner],
      }),
    ).toEqual({ kind: 'guest' });
  });

  it('no bearer, no subject or no person role is a guest', () => {
    expect(AgentPermissionService.callerOfBearer(undefined)).toEqual({
      kind: 'guest',
    });
    expect(
      AgentPermissionService.callerOfBearer({
        sub: '',
        roles: [UserRoleTypes.Owner],
      }),
    ).toEqual({ kind: 'guest' });
    expect(
      AgentPermissionService.callerOfBearer({ sub: 'user-1', roles: [] }),
    ).toEqual({ kind: 'guest' });
  });
});

describe('the default reach', () => {
  it('answers yes for everybody, until access lists replace it', async () => {
    expect(await new OpenAgentReach().reaches()).toBe(true);
  });
});

/**
 * CLEAN-236. A list scoped by reach answers "may they use the agent". Some
 * questions are about managing it, such as reading what other people said
 * to it, and the Ranch admin agent is one an Admin may reach without
 * managing.
 */
describe('ownerOnlyIds: the agents a caller reaches and still does not manage', () => {
  const ranch = agent({ id: 'agent-ranch', isAdmin: true });
  const agents = [agent(), ranch];

  it('is the Ranch admin agent, for an Admin, a User, a guest and another agent’s question', async () => {
    const { service } = make({ agents });

    for (const caller of [
      admin,
      user,
      guest,
      { kind: 'peer', chain: ['a'], connectionId: 'c' } as ICallerParty,
    ]) {
      expect(await service.ownerOnlyIds(caller)).toEqual(['agent-ranch']);
    }
  });

  it('is nothing for the Owner, and for that agent acting for itself', async () => {
    const { service, gateway } = make({ agents });

    expect(await service.ownerOnlyIds(owner)).toEqual([]);
    expect(await service.ownerOnlyIds(trusted)).toEqual([]);
    expect(gateway.findAdmin).not.toHaveBeenCalled();
  });

  it('is nothing on an installation with no Ranch admin agent', async () => {
    const { service } = make({ agents: [agent()] });

    expect(await service.ownerOnlyIds(admin)).toEqual([]);
  });
});

/**
 * The same agents, for work that has no caller (CLEAN-270, review): the
 * summary batch runs on a timer, for nobody, and still has to know which
 * conversations are the Owner's alone, so that no topic is coined from one.
 * The answer is the one anybody but the Owner gets.
 */
describe('ownerOnlyAgentIds: the agents only the Owner manages, whoever asks', () => {
  const ranch = agent({ id: 'agent-ranch', isAdmin: true });

  it('is the Ranch admin agent, with no caller named', async () => {
    const { service } = make({ agents: [agent(), ranch] });

    expect(await service.ownerOnlyAgentIds()).toEqual(['agent-ranch']);
    // What a person who is not the Owner is answered, to the letter.
    expect(await service.ownerOnlyAgentIds()).toEqual(
      await service.ownerOnlyIds(admin),
    );
  });

  it('is nothing on an installation with no Ranch admin agent', async () => {
    const { service } = make({ agents: [agent()] });

    expect(await service.ownerOnlyAgentIds()).toEqual([]);
  });
});

/**
 * The one refusal that is told apart (CLEAN-263): the Ranch admin agent, for
 * a person who reaches it and is not the Owner. It explains a refusal and
 * allows nothing, so it is asked beside `manageable`, never in place of it.
 */
describe('ownerOnlyAgentFor: the assistant, for a person who has it and does not manage it', () => {
  const ranch = agent({ id: 'agent-ranch', name: 'Rancher', isAdmin: true });
  const agents = [agent(), ranch];

  it('is the Ranch admin agent, by id and name, for an Admin and a User who reach it', async () => {
    const reach = new ListedReach();
    const { service } = make({ agents, reach });

    for (const caller of [admin, user]) {
      expect(await service.ownerOnlyAgentFor(caller)).toEqual({
        id: 'agent-ranch',
        name: 'Rancher',
      });
      // And it stays one they do not manage.
      expect(await service.manageable(caller, 'agent-ranch')).toBeNull();
    }
    expect(reach.asked).toEqual([
      'user-Admin:agent-ranch',
      'user-User:agent-ranch',
    ]);
  });

  it('is nothing for a person the assistant is switched off for: it does not exist for them', async () => {
    const { service } = make({
      agents,
      reach: new ListedReach(['user-User:agent-ranch']),
    });

    expect(await service.ownerOnlyAgentFor(user)).toBeNull();
    expect(await service.ownerOnlyAgentFor(admin)).not.toBeNull();
  });

  it('is nothing for the Owner and the agent itself, who manage it, and for nobody', async () => {
    const { service, gateway } = make({ agents });

    for (const caller of [
      owner,
      trusted,
      guest,
      { kind: 'peer', chain: ['a'], connectionId: 'c' } as ICallerParty,
    ]) {
      expect(await service.ownerOnlyAgentFor(caller)).toBeNull();
    }
    expect(gateway.findAdmin).not.toHaveBeenCalled();
  });

  it('is nothing on an installation with no Ranch admin agent', async () => {
    const { service } = make({ agents: [agent()] });

    expect(await service.ownerOnlyAgentFor(admin)).toBeNull();
  });

  it('a tool the assistant setting gave changes nothing about it', async () => {
    const { service } = make({ agents });
    const granted: ICallerParty = {
      kind: 'person',
      userId: 'user-User',
      role: UserRoleTypes.User,
      grantedThroughAssistant: true,
    };

    expect(await service.ownerOnlyAgentFor(granted)).toEqual({
      id: 'agent-ranch',
      name: 'Rancher',
    });
    expect(await service.manageable(granted, 'agent-ranch')).toBeNull();
  });
});

/**
 * Line four (CLEAN-254): the tool this call runs was given to the caller
 * through the assistant setting. `manageCaller` says so on the party; here
 * it is one more way past "neither Admin nor creator", and no way past
 * anything else.
 */
describe('canManage: line four, a tool the assistant setting gave', () => {
  const granted: ICallerParty = {
    kind: 'person',
    userId: 'user-User',
    role: UserRoleTypes.User,
    grantedThroughAssistant: true,
  };

  it('a User manages an agent they reach, though they created none', async () => {
    const reach = new ListedReach();
    const { service } = make({ reach });
    expect(
      await service.canManage(granted, agent({ createdById: 'someone-else' })),
    ).toBe(true);
    expect(reach.asked).toEqual(['user-User:agent-1']);
  });

  it('not an agent they do not reach', async () => {
    const { service } = make({
      reach: new ListedReach(['user-User:agent-1']),
    });
    expect(await service.canManage(granted, agent())).toBe(false);
  });

  it('never the Ranch admin agent, reached or not', async () => {
    const reach = new ListedReach();
    const { service } = make({ reach });
    expect(await service.canManage(granted, agent({ isAdmin: true }))).toBe(
      false,
    );
    expect(reach.asked).toEqual([]);
  });

  it('the same User without it manages nothing, as before', async () => {
    const { service } = make();
    expect(await service.canManage(user, agent())).toBe(false);
    expect(
      await service.canManage(
        { ...granted, grantedThroughAssistant: undefined },
        agent(),
      ),
    ).toBe(false);
    // Only a plain `true` is the fact.
    expect(
      await service.canManage(
        { ...granted, grantedThroughAssistant: 'yes' as never },
        agent(),
      ),
    ).toBe(false);
  });

  it('manageable answers one null for out of reach, unknown and the Ranch admin agent', async () => {
    const { service } = make({
      agents: [
        agent(),
        agent({ id: 'agent-hidden' }),
        agent({ id: 'agent-ranch', isAdmin: true }),
      ],
      reach: new ListedReach(['user-User:agent-hidden']),
    });
    expect((await service.manageable(granted, 'agent-1'))?.id).toBe('agent-1');
    expect(await service.manageable(granted, 'agent-hidden')).toBeNull();
    expect(await service.manageable(granted, 'agent-ghost')).toBeNull();
    expect(await service.manageable(granted, 'agent-ranch')).toBeNull();
  });

  it('means nothing on a party that is not a person', async () => {
    const { service } = make();
    expect(
      await service.canManage(
        { kind: 'guest', grantedThroughAssistant: true } as never,
        agent(),
      ),
    ).toBe(false);
  });

  it('a console bearer never carries it, whatever the token holds', () => {
    expect(
      AgentPermissionService.callerOfBearer({
        sub: 'user-User',
        roles: [UserRoleTypes.User],
        grantedThroughAssistant: true,
      } as never),
    ).toEqual(user);
  });

  it('does not list the manage-agent tools by itself: managesAny is about created agents', async () => {
    const { service } = make();
    expect(
      await service.managesAny({
        userId: 'user-User',
        role: UserRoleTypes.User,
      }),
    ).toBe(false);
  });
});

// RANCH-79: the row alone made every token of the agent an assistant's token
// at promotion, the ones printed while it was an ordinary agent included,
// and the pod still running on its old token between the flag and the
// restart. The standing needs both: the row, and a token issued since.
describe('standingOf: the row says assistant, and the token was issued since it was promoted', () => {
  const PROMOTED = new Date('2026-12-21T10:00:00.000Z');
  const at = (ms: number) => Math.floor((PROMOTED.getTime() + ms) / 1000);
  const promoted = () =>
    make({ agents: [agent({ isAdmin: true, adminSince: PROMOTED })] }).service;

  it('a token issued before the promotion is an ordinary agent’s', async () => {
    expect(await promoted().standingOf('agent-1', at(-1000))).toBe('agent');
    expect(await promoted().standingOf('agent-1', at(-86_400_000))).toBe(
      'agent',
    );
  });

  it('a token issued at that second or later is the assistant’s', async () => {
    expect(await promoted().standingOf('agent-1', at(0))).toBe('assistant');
    expect(await promoted().standingOf('agent-1', at(60_000))).toBe(
      'assistant',
    );
  });

  it('a token that does not say when it was issued has no standing once the row says when it was promoted', async () => {
    expect(await promoted().standingOf('agent-1')).toBe('agent');
    expect(await promoted().standingOf('agent-1', Number.NaN)).toBe('agent');
  });

  it('an assistant promoted before this rule has no moment on its row, and keeps its standing with any token', async () => {
    const { service } = make({
      agents: [agent({ isAdmin: true, adminSince: null })],
    });
    expect(await service.standingOf('agent-1')).toBe('assistant');
    expect(await service.standingOf('agent-1', at(-86_400_000))).toBe(
      'assistant',
    );
  });

  it('an ordinary agent and a deleted one are what they were, whatever the token says', async () => {
    const { service } = make({ agents: [agent()] });
    expect(await service.standingOf('agent-1', at(60_000))).toBe('agent');
    expect(await service.standingOf('agent-gone', at(60_000))).toBeNull();
  });
});
