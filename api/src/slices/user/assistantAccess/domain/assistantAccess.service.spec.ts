import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { IUserGateway } from '#/user/user/domain';
import type { IAgentGateway } from '#/agent/agent/domain';
import type { McpRegistryService } from '#/mcp/services/mcp-registry.service';
import { AssistantAccessService } from './assistantAccess.service';
import {
  IAssistantAccessGateway,
  IAssistantSettingWrite,
} from './assistantAccess.gateway';
import {
  ASSISTANT_ACCESS_REFUSALS,
  AssistantAccessError,
  AssistantAccessErrorCodes,
  AssistantRole,
  IAssistantAccountData,
  IAssistantEditor,
  IAssistantSettingData,
} from './assistantAccess.types';

// A small installation: the tools are enough to tell the levels and the two
// role ceilings apart.
const TOOLS: [string, string, 'read' | 'write', string, boolean?][] = [
  ['list_agents', 'agents', 'read', 'reader'],
  ['pin_agent', 'agents', 'write', 'person'],
  ['restart_agent', 'agents', 'write', 'manage-agent'],
  ['delete_agent', 'agents', 'write', 'manage-agent', true],
  ['list_knowledges', 'knowledge', 'read', 'admin'],
  ['create_knowledge', 'knowledge', 'write', 'admin'],
  ['list_users', 'users_keys', 'read', 'admin'],
  ['create_user', 'users_keys', 'write', 'admin'],
  ['delete_user', 'users_keys', 'write', 'owner', true],
  ['query_knowledge', 'knowledge', 'read', 'everyone'],
  ['ask_agent', 'peers', 'write', 'agent'],
];

const OWNER = {
  id: 'owner',
  role: UserRoleTypes.Owner,
  name: 'Olga',
  email: 'o@x',
};
const ADMIN = {
  id: 'admin-1',
  role: UserRoleTypes.Admin,
  name: 'Ann',
  email: 'a@x',
};
const ADMIN_2 = {
  id: 'admin-2',
  role: UserRoleTypes.Admin,
  name: 'Abe',
  email: 'b@x',
};
const USER = {
  id: 'user-1',
  role: UserRoleTypes.User,
  name: 'Uma',
  email: 'u@x',
};
const USER_2 = {
  id: 'user-2',
  role: UserRoleTypes.User,
  name: 'Udo',
  email: 'v@x',
};

const asOwner: IAssistantEditor = {
  kind: 'person',
  userId: 'owner',
  role: UserRoleTypes.Owner,
};
const asAdmin: IAssistantEditor = {
  kind: 'person',
  userId: 'admin-1',
  role: UserRoleTypes.Admin,
};
const asUser: IAssistantEditor = {
  kind: 'person',
  userId: 'user-1',
  role: UserRoleTypes.User,
};

function harness(tools = TOOLS) {
  const roles = new Map<AssistantRole, IAssistantSettingData>();
  const accounts = new Map<string, IAssistantAccountData>();
  let tick = 0;
  const stamp = () => new Date(Date.UTC(2026, 10, 20, 12, 0, tick++));

  const spies = {
    findRole: jest.fn(async (role: AssistantRole) => roles.get(role) ?? null),
    saveRole: jest.fn(
      async (role: AssistantRole, data: IAssistantSettingWrite) => {
        const row = { ...data, updatedAt: stamp() };
        roles.set(role, row);
        return row;
      },
    ),
    findAccount: jest.fn(async (id: string) => accounts.get(id) ?? null),
    listAccounts: jest.fn(async () => [...accounts.values()]),
    saveAccount: jest.fn(
      async (userId: string, data: IAssistantSettingWrite) => {
        const row = { userId, ...data, updatedAt: stamp() };
        accounts.set(userId, row);
        return row;
      },
    ),
    deleteAccount: jest.fn(async (id: string) => accounts.delete(id)),
  };
  const gateway = spies as unknown as IAssistantAccessGateway;

  const people = [OWNER, ADMIN, ADMIN_2, USER, USER_2];
  const users = {
    findById: jest.fn(
      async (id: string) => people.find((p) => p.id === id) ?? null,
    ),
    findAll: jest.fn(async () => people),
  } as unknown as IUserGateway;

  const createdBy: (string | null)[] = [];
  const agents = {
    findAdmin: jest.fn(async () => ({ id: 'assistant', name: 'Rancher' })),
    findAll: jest.fn(async () =>
      createdBy.map((createdById, i) => ({ id: `agent-${i}`, createdById })),
    ),
  } as unknown as IAgentGateway;

  const registry = {
    getTools: () =>
      tools.map(([name, topic, effect, audience, destructive]) => ({
        metadata: {
          name,
          title: `Title of ${name}`,
          topic,
          effect,
          destructive,
        },
        audience,
      })),
  } as unknown as McpRegistryService;

  const service = new AssistantAccessService(gateway, users, agents, registry);
  return { service, roles, accounts, gateway, spies, createdBy };
}

const person = (p: { id: string; role: UserRoleTypes }) => ({
  kind: 'person' as const,
  userId: p.id,
  role: p.role,
});

const names = (set: ReadonlySet<string> | null) =>
  set ? [...set].sort() : null;

async function refusal(
  run: () => Promise<unknown>,
): Promise<AssistantAccessError> {
  try {
    await run();
  } catch (e) {
    return e as AssistantAccessError;
  }
  throw new Error('expected a refusal');
}

describe('what a person gets with nothing configured', () => {
  it('an Admin has the assistant with everything an Admin can do', async () => {
    const { service } = harness();
    const grant = await service.grantFor(person(ADMIN));
    expect(grant.enabled).toBe(true);
    expect(grant.level).toBe('full');
    expect(names(grant.names)).toEqual([
      'create_knowledge',
      'create_user',
      'delete_agent',
      'list_agents',
      'list_knowledges',
      'list_users',
      'pin_agent',
      'restart_agent',
    ]);
  });

  it('a User has it to see and ask', async () => {
    const { service } = harness();
    const grant = await service.grantFor(person(USER));
    expect(grant.enabled).toBe(true);
    expect(grant.level).toBe('basic');
    expect(names(grant.names)).toEqual(['list_agents', 'pin_agent']);
  });

  it('no setting applies to the Owner, a trusted party or a guest', async () => {
    const { service, spies } = harness();
    for (const party of [
      person(OWNER),
      { kind: 'trusted' as const },
      { kind: 'guest' as const },
    ]) {
      const grant = await service.grantFor(party);
      expect(grant.enabled).toBe(true);
      expect(grant.names).toBeNull();
    }
    expect((await service.grantFor(person(OWNER))).level).toBe('owner');
    expect(spies.findAccount).not.toHaveBeenCalled();
    expect(spies.findRole).not.toHaveBeenCalled();
  });

  it('never grants a name the role cannot have, whatever the level', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'full' });
    const grant = await service.grantFor(person(USER));
    // Full for a User is the manage-agent work, not an Admin's.
    expect(names(grant.names)).toEqual([
      'delete_agent',
      'list_agents',
      'pin_agent',
      'restart_agent',
    ]);
  });
});

describe('role settings', () => {
  it('a role row replaces the default for everyone of that role', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    const grant = await service.grantFor(person(ADMIN_2));
    expect(grant.level).toBe('standard');
    expect(grant.names?.has('create_knowledge')).toBe(true);
    expect(grant.names?.has('create_user')).toBe(false);
  });

  it('off is off for the role', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { enabled: false });
    expect((await service.grantFor(person(USER))).enabled).toBe(false);
    expect((await service.grantFor(person(ADMIN))).enabled).toBe(true);
  });

  it('keeps what was not mentioned', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    await service.setRole(asOwner, UserRoleTypes.Admin, { enabled: false });
    const view = await service.roleView(UserRoleTypes.Admin);
    expect(view.enabled).toBe(false);
    expect(view.level).toBe('standard');
  });

  it('only the Owner, or a trusted party, sets a role', async () => {
    const { service } = harness();
    for (const editor of [asAdmin, asUser]) {
      const err = await refusal(() =>
        service.setRole(editor, UserRoleTypes.User, { level: 'standard' }),
      );
      expect(err.code).toBe(AssistantAccessErrorCodes.NotAllowed);
    }
    await expect(
      service.setRole({ kind: 'trusted' }, UserRoleTypes.User, {
        level: 'standard',
      }),
    ).resolves.toBeDefined();
  });

  it('there is no setting for the Owner role', async () => {
    const { service } = harness();
    const err = await refusal(() =>
      service.setRole(asOwner, UserRoleTypes.Owner as never, {
        level: 'basic',
      }),
    );
    expect(err.code).toBe(AssistantAccessErrorCodes.BadRole);
  });

  it('refuses a change made on a stale version', async () => {
    const { service } = harness();
    const first = await service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'standard',
    });
    await service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'basic',
      version: first.version,
    });
    const err = await refusal(() =>
      service.setRole(asOwner, UserRoleTypes.Admin, {
        level: 'full',
        version: first.version,
      }),
    );
    expect(err.code).toBe(AssistantAccessErrorCodes.Stale);
  });

  it('reports offered and available within the role, and who follows it', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    await service.setAccount(asOwner, ADMIN.id, { level: 'basic' });
    const view = await service.roleView(UserRoleTypes.Admin);
    expect(view).toMatchObject({ source: 'role', offered: 7, available: 8 });
    const overview = await service.overview(asOwner);
    expect(overview.roles.Admin.accounts).toBe(1);
    expect(overview.roles.User.accounts).toBe(2);
  });
});

describe('an account that differs from its role', () => {
  it('wins over the role in both directions', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    await service.setAccount(asOwner, ADMIN.id, { level: 'full' });
    await service.setAccount(asOwner, ADMIN_2.id, { enabled: false });

    expect(
      (await service.grantFor(person(ADMIN))).names?.has('create_user'),
    ).toBe(true);
    expect((await service.grantFor(person(ADMIN_2))).enabled).toBe(false);

    // The role moves; the exception stays.
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
    expect((await service.grantFor(person(ADMIN))).level).toBe('full');
  });

  it('starts from the role when only one thing is changed', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    await service.setAccount(asOwner, ADMIN.id, { enabled: false });
    const view = await service.accountView(asOwner, ADMIN.id);
    expect(view).toMatchObject({
      enabled: false,
      level: 'standard',
      source: 'account',
    });
  });

  it('says where the setting comes from', async () => {
    const { service } = harness();
    expect((await service.accountView(asOwner, ADMIN.id)).source).toBe('role');
    await service.setAccount(asOwner, ADMIN.id, { level: 'basic' });
    expect((await service.accountView(asOwner, ADMIN.id)).source).toBe(
      'account',
    );
    expect((await service.accountView(asOwner, OWNER.id)).source).toBe('owner');
  });

  it('reset drops the exception, and is fine with nothing to drop', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, ADMIN.id, { level: 'basic' });
    await service.resetAccount(asOwner, ADMIN.id);
    expect((await service.grantFor(person(ADMIN))).level).toBe('full');
    await expect(
      service.resetAccount(asOwner, ADMIN.id),
    ).resolves.toBeDefined();
  });

  it('goes with the account', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, USER.id, { enabled: false });
    await service.removeUser(USER.id);
    expect(accounts.has(USER.id)).toBe(false);
  });

  describe('who may change it', () => {
    it.each([
      ['the Owner account', asOwner, OWNER.id],
      ['their own account', asAdmin, ADMIN.id],
      ['another Admin, as an Admin', asAdmin, ADMIN_2.id],
      ['anybody, as a User', asUser, USER_2.id],
    ])('nobody changes %s', async (_label, editor, targetId) => {
      const { service, accounts } = harness();
      const err = await refusal(() =>
        service.setAccount(editor, targetId, { level: 'basic' }),
      );
      expect(err.code).toBe(AssistantAccessErrorCodes.NotAllowed);
      expect(accounts.size).toBe(0);
    });

    it('an unknown account is not found', async () => {
      const { service } = harness();
      const err = await refusal(() =>
        service.setAccount(asOwner, 'nobody', { level: 'basic' }),
      );
      expect(err.code).toBe(AssistantAccessErrorCodes.UserNotFound);
    });

    it('an Admin gives a User no more than the Admin has', async () => {
      const { service, accounts } = harness();
      // Admins on Basic: an Admin has no agent management through the assistant.
      await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });

      const err = await refusal(() =>
        service.setAccount(asAdmin, USER.id, { level: 'standard' }),
      );
      expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
      expect(err.names).toEqual(['delete_agent', 'restart_agent']);
      expect(accounts.size).toBe(0);

      await expect(
        service.setAccount(asAdmin, USER.id, { level: 'basic' }),
      ).resolves.toMatchObject({ level: 'basic', source: 'account' });
      await expect(
        service.setAccount(asAdmin, USER.id, { enabled: false }),
      ).resolves.toBeDefined();
    });

    it('tells an Admin editor what their own ceiling is, and nobody else', async () => {
      const { service } = harness();
      await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
      const forAdmin = await service.accountView(asAdmin, USER.id);
      expect(forAdmin.ceiling?.sort()).toEqual([
        'list_agents',
        'list_knowledges',
        'list_users',
        'pin_agent',
      ]);
      expect(forAdmin.editable).toBe(true);
      expect((await service.accountView(asOwner, USER.id)).ceiling).toBeNull();
      expect((await service.accountView(asOwner, OWNER.id)).editable).toBe(
        false,
      );
    });
  });
});

describe('a custom pick', () => {
  it('offers exactly the names picked, within the role', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'custom',
      on: ['restart_agent', 'list_agents', 'list_agents'],
    });
    const grant = await service.grantFor(person(ADMIN));
    expect(grant.level).toBe('custom');
    expect(names(grant.names)).toEqual(['list_agents', 'restart_agent']);
  });

  it('refuses a name the assistant does not have, or does not govern', async () => {
    const { service } = harness();
    for (const on of [['fly_to_moon'], ['query_knowledge'], ['ask_agent']]) {
      const err = await refusal(() =>
        service.setRole(asOwner, UserRoleTypes.Admin, { level: 'custom', on }),
      );
      expect(err.code).toBe(AssistantAccessErrorCodes.UnknownAbility);
      expect(err.names).toEqual(on);
    }
  });

  it('refuses a name above the role, rather than storing what cannot apply', async () => {
    const { service, roles } = harness();
    const err = await refusal(() =>
      service.setRole(asOwner, UserRoleTypes.User, {
        level: 'custom',
        on: ['list_agents', 'create_user', 'delete_user'],
      }),
    );
    expect(err.code).toBe(AssistantAccessErrorCodes.AboveRole);
    expect(err.names).toEqual(['create_user', 'delete_user']);
    expect(roles.size).toBe(0);
  });

  it('stores the pick sorted, with every governed name it knew', async () => {
    const { service, roles } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'custom',
      on: ['restart_agent', 'list_agents'],
    });
    const stored = roles.get(UserRoleTypes.Admin)!.custom!;
    expect(stored.on).toEqual(['list_agents', 'restart_agent']);
    expect(stored.known).toEqual(
      TOOLS.filter(([, , , a]) => a !== 'everyone' && a !== 'agent')
        .map(([n]) => n)
        .sort(),
    );
  });

  it('says when it equals a level', async () => {
    const { service } = harness();
    const view = await service.setRole(asOwner, UserRoleTypes.User, {
      level: 'custom',
      on: ['list_agents', 'pin_agent'],
    });
    expect(view.level).toBe('custom');
    expect(view.matchesLevel).toBe('basic');
  });

  it('a tool that appears later is off, and reported as new', async () => {
    const before = harness();
    await before.service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'custom',
      on: ['list_agents'],
    });
    const stored = before.roles.get(UserRoleTypes.Admin)!;

    const after = harness([
      ...TOOLS,
      ['list_backups', 'platform', 'read', 'admin'],
    ]);
    after.roles.set(UserRoleTypes.Admin, stored);
    const grant = await after.service.grantFor(person(ADMIN));
    expect(grant.names?.has('list_backups')).toBe(false);
    expect((await after.service.rolePick(UserRoleTypes.Admin))?.new).toEqual([
      'list_backups',
    ]);
  });

  it('a tool that is gone drops out of the pick', async () => {
    const before = harness();
    await before.service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'custom',
      on: ['list_agents', 'restart_agent'],
    });
    const stored = before.roles.get(UserRoleTypes.Admin)!;

    const after = harness(TOOLS.filter(([n]) => n !== 'restart_agent'));
    after.roles.set(UserRoleTypes.Admin, stored);
    expect(names((await after.service.grantFor(person(ADMIN))).names)).toEqual([
      'list_agents',
    ]);
    expect((await after.service.rolePick(UserRoleTypes.Admin))?.on).toEqual([
      'list_agents',
    ]);
  });

  it('going back to a level forgets the pick', async () => {
    const { service, roles } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, {
      level: 'custom',
      on: ['list_agents'],
    });
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    expect(roles.get(UserRoleTypes.Admin)!.custom).toBeNull();
  });

  it('custom with nothing picked is allowed, and offers nothing', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, {
      level: 'custom',
      on: [],
    });
    const grant = await service.grantFor(person(USER));
    expect(grant.enabled).toBe(true);
    expect(names(grant.names)).toEqual([]);
  });
});

describe('the overview', () => {
  it('is the Owner’s', async () => {
    const { service } = harness();
    const err = await refusal(() => service.overview(asAdmin));
    expect(err.code).toBe(AssistantAccessErrorCodes.NotAllowed);
  });

  it('names the assistant and lists who differs from their role', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, ADMIN.id, { level: 'standard' });
    await service.setAccount(asAdmin, USER.id, { enabled: false });
    const overview = await service.overview(asOwner);

    expect(overview.assistant).toEqual({ id: 'assistant', name: 'Rancher' });
    expect(
      overview.exceptions.map((e) => [
        e.userId,
        e.name,
        e.role,
        e.resolved.level,
        e.resolved.enabled,
        e.updatedBy,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [ADMIN.id, 'Ann', UserRoleTypes.Admin, 'standard', true, 'Olga'],
        [USER.id, 'Uma', UserRoleTypes.User, 'basic', false, 'Ann'],
      ]),
    );
    expect(overview.exceptions).toHaveLength(2);
  });

  it('marks a pick that the account’s present role cuts down', async () => {
    const { service, accounts } = harness();
    // Picked while the account was an Admin; it is a User now.
    accounts.set(USER.id, {
      userId: USER.id,
      enabled: true,
      level: 'custom',
      custom: {
        on: ['list_agents', 'create_user'],
        known: ['list_agents', 'create_user'],
      },
      updatedById: OWNER.id,
      updatedAt: new Date(),
    });
    const [exception] = (await service.overview(asOwner)).exceptions;
    expect(exception.reducedByRole).toBe(true);
    expect(exception.resolved.offered).toBe(1);
    expect(names((await service.grantFor(person(USER))).names)).toEqual([
      'list_agents',
    ]);
  });

  it('drops an exception whose account is gone from the list', async () => {
    const { service, accounts } = harness();
    accounts.set('ghost', {
      userId: 'ghost',
      enabled: false,
      level: 'basic',
      custom: null,
      updatedById: null,
      updatedAt: new Date(),
    });
    expect((await service.overview(asOwner)).exceptions).toEqual([]);
  });
});

describe('the notice about Users starting on Basic', () => {
  it('counts the Users who created an agent, until the Owner decides', async () => {
    const { service, createdBy } = harness();
    createdBy.push(USER.id, USER.id, USER_2.id, ADMIN.id, null);
    expect((await service.overview(asOwner)).notice).toEqual({
      usersManagingAgents: 2,
    });
  });

  it('is gone once the Users’ setting was saved, to anything', async () => {
    const { service, createdBy } = harness();
    createdBy.push(USER.id);
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'basic' });
    expect((await service.overview(asOwner)).notice).toBeNull();
  });

  it('says nothing when no User manages an agent', async () => {
    const { service, createdBy } = harness();
    createdBy.push(ADMIN.id, null);
    expect((await service.overview(asOwner)).notice).toBeNull();
  });

  it('a change to Admins is not a decision about Users', async () => {
    const { service, createdBy } = harness();
    createdBy.push(USER.id);
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    expect((await service.overview(asOwner)).notice).toEqual({
      usersManagingAgents: 1,
    });
  });
});

describe('explaining the levels', () => {
  it('counts each level area by area for a role', async () => {
    const { service } = harness();
    const levels = service.levelsFor(UserRoleTypes.Admin);
    expect(levels.map((l) => l.key)).toEqual(['basic', 'standard', 'full']);
    const area = (level: number, key: string) =>
      levels[level].areas.find((a) => a.key === key);
    expect(area(0, 'agents')).toMatchObject({ offered: 2, available: 4 });
    expect(area(1, 'agents')).toMatchObject({ offered: 4, available: 4 });
    expect(area(1, 'users_keys')).toMatchObject({ offered: 1, available: 2 });
    expect(area(2, 'users_keys')).toMatchObject({ offered: 2, available: 2 });
    expect(levels[0].summary).toMatch(/See and ask/);
  });

  it('shows a User nothing of an area only Admins have', async () => {
    const { service } = harness();
    const levels = service.levelsFor(UserRoleTypes.User);
    for (const level of levels) {
      expect(level.areas.map((a) => a.key)).toEqual(['agents']);
    }
  });

  it('follows the tools: a new one changes the counts and nothing else is touched', async () => {
    const { service } = harness([
      ...TOOLS,
      ['archive_agent', 'agents', 'write', 'manage-agent'],
    ]);
    const standard = service.levelsFor(UserRoleTypes.Admin)[1];
    expect(standard.areas.find((a) => a.key === 'agents')).toMatchObject({
      offered: 5,
      available: 5,
    });
  });
});

describe('what a person is told about themselves', () => {
  it('their level, their areas, and what their role has that they were not given', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
    const mine = await service.myAccess(person(ADMIN));
    expect(mine).toMatchObject({ enabled: true, level: 'basic' });
    expect(mine.areas.find((a) => a.key === 'agents')).toMatchObject({
      offered: 2,
      available: 4,
    });
    expect(mine.leftOut.map((a) => a.name).sort()).toEqual([
      'create_knowledge',
      'create_user',
      'delete_agent',
      'restart_agent',
    ]);
    // Never what the role could not do anyway.
    expect(mine.leftOut.map((a) => a.name)).not.toContain('delete_user');
  });

  it('the Owner has everything and nothing is left out', async () => {
    const { service } = harness();
    const mine = await service.myAccess(person(OWNER));
    expect(mine).toMatchObject({ enabled: true, level: 'owner', leftOut: [] });
  });

  it('off is off, with nothing listed', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { enabled: false });
    const mine = await service.myAccess(person(USER));
    expect(mine).toMatchObject({ enabled: false, areas: [], leftOut: [] });
  });
});

describe('each ability of a person’s role, and how it stands for them', () => {
  const states = (mine: { abilities: { name: string; state: string }[] }) =>
    Object.fromEntries(mine.abilities.map((a) => [a.name, a.state]));

  /** The counts are the list counted, area by area: never a second rule. */
  const expectCountsToFollow = (mine: {
    areas: { key: string; offered: number; available: number }[];
    abilities: { area: string; state: string }[];
  }) => {
    for (const area of mine.areas) {
      const here = mine.abilities.filter((a) => a.area === area.key);
      expect(area.available).toBe(here.length);
      expect(area.offered).toBe(
        here.filter((a) => a.state === 'included').length,
      );
    }
    expect(new Set(mine.abilities.map((a) => a.area))).toEqual(
      new Set(mine.areas.map((a) => a.key)),
    );
  };

  it('a User on Basic: what reads and what is personal, the rest not included', async () => {
    const { service } = harness();
    const mine = await service.myAccess(person(USER));
    expect(mine.level).toBe('basic');
    expect(states(mine)).toEqual({
      list_agents: 'included',
      pin_agent: 'included',
      restart_agent: 'not_included',
      delete_agent: 'not_included',
    });
    expect(mine.abilities[0]).toEqual({
      name: 'list_agents',
      title: 'Title of list_agents',
      area: 'agents',
      state: 'included',
      onAgent: false,
    });
    // Which abilities act on one agent is the tool's audience, not a list a
    // console keeps (CLEAN-259): the manage-agent ones, whatever their state.
    expect(mine.abilities.filter((a) => a.onAgent).map((a) => a.name)).toEqual(
      TOOLS.filter(([, , , audience]) => audience === 'manage-agent').map(
        ([name]) => name,
      ),
    );
    expectCountsToFollow(mine);
  });

  it('a User on a built-in level above Basic: agent abilities on their own agents only', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    const mine = await service.myAccess(person(USER));
    expect(states(mine)).toEqual({
      list_agents: 'included',
      pin_agent: 'included',
      restart_agent: 'own_agents_only',
      delete_agent: 'own_agents_only',
    });
    expectCountsToFollow(mine);
  });

  it('a User with a custom pick: what was ticked is included, the rest is not', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['list_agents', 'restart_agent'],
    });
    const mine = await service.myAccess(person(USER));
    expect(states(mine)).toEqual({
      list_agents: 'included',
      pin_agent: 'not_included',
      restart_agent: 'included',
      delete_agent: 'not_included',
    });
    expectCountsToFollow(mine);
  });

  it('never names what is above the role, or not a setting’s to give', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'full' });
    const user = await service.myAccess(person(USER));
    expect(user.abilities.map((a) => a.name).sort()).toEqual([
      'delete_agent',
      'list_agents',
      'pin_agent',
      'restart_agent',
    ]);
    const admin = await service.myAccess(person(ADMIN));
    const adminNames = admin.abilities.map((a) => a.name);
    expect(adminNames).not.toContain('delete_user');
    expect(adminNames).not.toContain('query_knowledge');
    expect(adminNames).not.toContain('ask_agent');
  });

  it('an Admin: everything an Admin can have, nothing held back to their own agents', async () => {
    const { service } = harness();
    const full = await service.myAccess(person(ADMIN));
    expect(new Set(Object.values(states(full)))).toEqual(new Set(['included']));
    expect(full.abilities).toHaveLength(8);
    expectCountsToFollow(full);

    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    const standard = await service.myAccess(person(ADMIN));
    expect(states(standard)).toEqual({
      list_agents: 'included',
      pin_agent: 'included',
      restart_agent: 'included',
      delete_agent: 'included',
      list_knowledges: 'included',
      create_knowledge: 'included',
      list_users: 'included',
      create_user: 'not_included',
    });
    expectCountsToFollow(standard);
  });

  it('the Owner: every governed ability, all included', async () => {
    const { service } = harness();
    const mine = await service.myAccess(person(OWNER));
    expect(mine.abilities).toHaveLength(9);
    expect(states(mine).delete_user).toBe('included');
    expect(new Set(Object.values(states(mine)))).toEqual(new Set(['included']));
    expectCountsToFollow(mine);
  });

  it('the two lists the assistant explains from are this list, told apart', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
    for (const who of [USER, ADMIN]) {
      const mine = await service.myAccess(person(who));
      const of = (state: string) =>
        mine.abilities.filter((a) => a.state === state).map((a) => a.name);
      expect(mine.leftOut.map((a) => a.name)).toEqual(of('not_included'));
      expect(mine.ownAgentsOnly.map((a) => a.name)).toEqual(
        of('own_agents_only'),
      );
    }
  });

  it('off is off: nothing is listed', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { enabled: false });
    expect((await service.myAccess(person(USER))).abilities).toEqual([]);
  });
});

describe('an ability that stays with the agent’s creator, whatever is ticked', () => {
  const WITH_LOGS: typeof TOOLS = [
    ...TOOLS,
    ['get_agent_logs', 'agents', 'read', 'manage-agent'],
  ];
  const states = (mine: { abilities: { name: string; state: string }[] }) =>
    Object.fromEntries(mine.abilities.map((a) => [a.name, a.state]));
  const agentsOf = (areas: { key: string; offered: number }[]) =>
    areas.find((a) => a.key === 'agents')?.offered;

  it('a User’s custom pick: it is theirs on agents they created, and not counted', async () => {
    const { service } = harness(WITH_LOGS);
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['restart_agent', 'get_agent_logs'],
    });
    const mine = await service.myAccess(person(USER));

    expect(states(mine)).toEqual({
      list_agents: 'not_included',
      pin_agent: 'not_included',
      restart_agent: 'included',
      delete_agent: 'not_included',
      get_agent_logs: 'own_agents_only',
    });
    // Ticked, and still not something to ask for about any agent.
    expect(agentsOf(mine.areas)).toBe(1);
    expect(mine.ownAgentsOnly).toEqual([
      {
        name: 'get_agent_logs',
        title: 'Title of get_agent_logs',
        area: 'agents',
        openedByTick: false,
      },
    ]);
    expect(mine.leftOut.map((a) => a.name)).not.toContain('get_agent_logs');
    // The tool stays in their grant: the refusal is made by the tool.
    expect(names((await service.grantFor(person(USER))).names)).toEqual([
      'get_agent_logs',
      'restart_agent',
    ]);
  });

  it('a User on a built-in level: both kinds are for their own agents only, told apart', async () => {
    const { service } = harness(WITH_LOGS);
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    const mine = await service.myAccess(person(USER));
    expect(
      Object.fromEntries(
        mine.ownAgentsOnly.map((a) => [a.name, a.openedByTick]),
      ),
    ).toEqual({
      restart_agent: true,
      delete_agent: true,
      get_agent_logs: false,
    });
    expect(agentsOf(mine.areas)).toBe(2);
  });

  it('not ticked, it is not included like anything else', async () => {
    const { service } = harness(WITH_LOGS);
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['list_agents'],
    });
    const mine = await service.myAccess(person(USER));
    expect(states(mine).get_agent_logs).toBe('not_included');
    expect(mine.ownAgentsOnly).toEqual([]);
  });

  it('an Admin and the Owner manage by role: it is included', async () => {
    const { service } = harness(WITH_LOGS);
    for (const who of [ADMIN, OWNER]) {
      const mine = await service.myAccess(person(who));
      expect(states(mine).get_agent_logs).toBe('included');
      expect(mine.ownAgentsOnly).toEqual([]);
    }
  });
});

describe('the catalogue says which abilities stay with the agent’s creator', () => {
  it('marks the tools that refuse a person who was only given them', () => {
    const { service } = harness([
      ...TOOLS,
      ['get_agent_logs', 'agents', 'read', 'manage-agent'],
    ]);
    const agents = service.catalog().areas.find((a) => a.key === 'agents')!;
    const marked = (name: string) =>
      agents.abilities.find((a) => a.name === name)?.ownAgentsOnly;
    expect(marked('get_agent_logs')).toBe(true);
    expect(marked('restart_agent')).toBe(false);
    // Still a User's: the creator uses it, so the role's ceiling keeps it.
    expect(
      agents.abilities.find((a) => a.name === 'get_agent_logs')?.minRole,
    ).toBe(UserRoleTypes.User);
  });
});

describe('the level the hub says beside an acting token', () => {
  it('only for the assistant', async () => {
    const { service } = harness();
    expect(
      await service.actingLevelFor('support-bot', {
        userId: ADMIN.id,
        role: 'Admin',
      }),
    ).toBeNull();
    expect(
      await service.actingLevelFor('assistant', {
        userId: ADMIN.id,
        role: 'Admin',
      }),
    ).toBe('full');
  });

  it('the Owner is the Owner, whatever is configured', async () => {
    const { service } = harness();
    expect(
      await service.actingLevelFor('assistant', {
        userId: OWNER.id,
        role: 'Owner',
      }),
    ).toBe('owner');
  });

  it('follows the role and the account’s own setting', async () => {
    const { service } = harness();
    expect(
      await service.actingLevelFor('assistant', {
        userId: USER.id,
        role: 'User',
      }),
    ).toBe('basic');
    await service.setAccount(asOwner, USER.id, { level: 'standard' });
    expect(
      await service.actingLevelFor('assistant', {
        userId: USER.id,
        role: 'User',
      }),
    ).toBe('standard');
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['list_agents'],
    });
    expect(
      await service.actingLevelFor('assistant', {
        userId: USER.id,
        role: 'User',
      }),
    ).toBe('custom');
  });

  it('says nothing for a person it is off for, or for a role that is not a person’s', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { enabled: false });
    expect(
      await service.actingLevelFor('assistant', {
        userId: USER.id,
        role: 'User',
      }),
    ).toBeNull();
    expect(
      await service.actingLevelFor('assistant', { userId: 'x', role: 'Agent' }),
    ).toBeNull();
  });
});

/**
 * CLEAN-254: an agent ability works on the agents a person reaches only
 * when it was ticked in a custom pick. A built-in level holds such abilities
 * for a User as it always did, for agents the User created, so what a User
 * is told about a level must not count them as theirs to ask for.
 */
describe('what a User is told about agent abilities', () => {
  const agentsOf = (areas: { key: string; offered: number }[]) =>
    areas.find((a) => a.key === 'agents')?.offered;

  it('on a built-in level they are named apart, and not counted', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    const mine = await service.myAccess(person(USER));

    expect(mine.level).toBe('standard');
    expect(mine.ownAgentsOnly.map((a) => a.name).sort()).toEqual([
      'delete_agent',
      'restart_agent',
    ]);
    // `list_agents` and `pin_agent`: what the assistant does for them.
    expect(agentsOf(mine.areas)).toBe(2);
    // Held by the level, so not "left out" of it either.
    expect(mine.leftOut.map((a) => a.name)).toEqual([]);
  });

  it('in a custom pick they are counted like anything else that was ticked', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['list_agents', 'restart_agent'],
    });
    const mine = await service.myAccess(person(USER));

    expect(mine.level).toBe('custom');
    expect(mine.ownAgentsOnly).toEqual([]);
    expect(agentsOf(mine.areas)).toBe(2);
    expect(mine.leftOut.map((a) => a.name).sort()).toEqual([
      'delete_agent',
      'pin_agent',
    ]);
  });

  it('a custom pick that equals a level is a custom pick here too', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, USER.id, {
      level: 'custom',
      on: ['list_agents', 'pin_agent', 'restart_agent', 'delete_agent'],
    });
    const mine = await service.myAccess(person(USER));
    expect(mine).toMatchObject({ level: 'custom', matchesLevel: 'standard' });
    expect(mine.ownAgentsOnly).toEqual([]);
    expect(agentsOf(mine.areas)).toBe(4);
  });

  it('the level definitions say the same: a level opens no agent ability for a User', async () => {
    const { service } = harness();
    const [basic, standard, full] = service.levelsFor(UserRoleTypes.User);
    expect([basic, standard, full].map((l) => agentsOf(l.areas))).toEqual([
      2, 2, 2,
    ]);
    expect([basic, standard, full].map((l) => l.ownAgentsOnly)).toEqual([
      0, 2, 2,
    ]);
  });

  it('an Admin manages by role: every level counts its agent abilities', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'standard' });
    const mine = await service.myAccess(person(ADMIN));
    expect(mine.ownAgentsOnly).toEqual([]);
    expect(agentsOf(mine.areas)).toBe(4);
    expect(
      service.levelsFor(UserRoleTypes.Admin).map((l) => l.ownAgentsOnly),
    ).toEqual([0, 0, 0]);
  });
});

/**
 * RANCH-8 (owner decision C10, FR-014): an ability works only on agents
 * whoever ticked it reaches when it is used. That person is recorded with
 * the pick, apart from the last writer: turning the switch of an account
 * does not make a pick the switcher's.
 */
describe('who stands behind a custom pick (RANCH-8)', () => {
  const PICK = { level: 'custom' as const, on: ['restart_agent'] };

  it('a pick an Admin states is the Admin’s; the Owner stating the same pick makes it the Owner’s', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asAdmin, USER.id, PICK);
    expect(accounts.get(USER.id)?.grantedById).toBe(ADMIN.id);
    expect(
      (
        await service.grantFor({
          kind: 'person',
          userId: USER.id,
          role: UserRoleTypes.User,
        })
      ).grantedBy,
    ).toBe(ADMIN.id);

    await service.setAccount(asOwner, USER.id, PICK);
    expect(accounts.get(USER.id)?.grantedById).toBe(OWNER.id);
  });

  it('the Owner turning the switch carries the granter', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asAdmin, USER.id, PICK);
    await service.setAccount(asOwner, USER.id, { enabled: false });
    await service.setAccount(asOwner, USER.id, { enabled: true });
    expect(accounts.get(USER.id)?.grantedById).toBe(ADMIN.id);
    expect(accounts.get(USER.id)?.updatedById).toBe(OWNER.id);
  });

  it('an Admin switching on the Owner’s pick makes it the Admin’s: the Owner’s reach is not handed out', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, USER.id, PICK);
    await service.setAccount(asOwner, USER.id, { enabled: false });
    await service.setAccount(asAdmin, USER.id, { enabled: true });
    expect(accounts.get(USER.id)?.grantedById).toBe(ADMIN.id);
  });

  it('an Admin re-choosing custom without a list on the Owner’s pick makes it the Admin’s', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, USER.id, PICK);
    await service.setAccount(asAdmin, USER.id, { level: 'custom' });
    expect(accounts.get(USER.id)?.grantedById).toBe(ADMIN.id);
  });

  it('a built-in level has nobody behind it', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asAdmin, USER.id, PICK);
    await service.setAccount(asAdmin, USER.id, { level: 'basic' });
    expect(accounts.get(USER.id)?.grantedById).toBeNull();
  });

  it('a trusted party’s pick is the Owner’s: nobody to bound it by', async () => {
    const { service, accounts } = harness();
    await service.setAccount({ kind: 'trusted' }, USER.id, PICK);
    expect(accounts.get(USER.id)?.grantedById).toBeNull();
  });

  it('a role pick (the Owner’s) and a row with no granter answer grantedBy null', async () => {
    const { service } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, PICK);
    const grant = await service.grantFor({
      kind: 'person',
      userId: USER_2.id,
      role: UserRoleTypes.User,
    });
    expect(grant.level).toBe('custom');
    expect(grant.grantedBy).toBeNull();
  });

  it('a limited Admin’s new account without the assistant: withholdFor writes the exception with no granter', async () => {
    const { service, accounts } = harness();
    expect(
      await service.withholdFor(
        { tx: true },
        { userId: USER_2.id, role: UserRoleTypes.User },
        ADMIN.id,
      ),
    ).toBe(true);
    expect(accounts.get(USER_2.id)).toMatchObject({
      enabled: false,
      updatedById: ADMIN.id,
      grantedById: null,
    });
  });
});

/**
 * RANCH-79: an Admin's ceiling judges the state an account would end in,
 * not the names in the request. Three ways around the names check were
 * open: the switch (an Admin without the assistant turned a User's on, as
 * long as nothing was offered with it), a reset (which asked nothing about
 * what the role's setting then gave), and a reset onto a pick of the role's
 * own, which nobody stands behind, so its agent abilities work on every
 * agent the User reaches.
 */
describe('an Admin’s ceiling judges the state that would result (RANCH-79)', () => {
  const NOTHING = { level: 'custom' as const, on: [] };

  it('an Admin whose own assistant is off does not switch a User’s on, even with nothing offered', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, ADMIN.id, { enabled: false });
    await service.setAccount(asOwner, USER.id, { enabled: false, ...NOTHING });
    const before = { ...accounts.get(USER.id) };

    const err = await refusal(() =>
      service.setAccount(asAdmin, USER.id, { enabled: true }),
    );
    expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
    expect(err.message).toBe(ASSISTANT_ACCESS_REFUSALS.aboveYourOwn);
    expect(accounts.get(USER.id)).toEqual(before);

    // Taking it away is always within what the Admin has.
    await expect(
      service.setAccount(asAdmin, USER_2.id, { enabled: false }),
    ).resolves.toMatchObject({ enabled: false, source: 'account' });
  });

  it('an Admin who has it with nothing picked may switch a User’s on with nothing: off and empty are not the same', async () => {
    const { service } = harness();
    await service.setAccount(asOwner, ADMIN.id, NOTHING);
    await service.setAccount(asOwner, USER.id, { enabled: false, ...NOTHING });
    await expect(
      service.setAccount(asAdmin, USER.id, { enabled: true }),
    ).resolves.toMatchObject({ enabled: true, offered: 0 });
    // The page is told the same list either way: the names, which are none.
    expect((await service.accountView(asAdmin, USER.id)).ceiling).toEqual([]);
    await service.setAccount(asOwner, ADMIN.id, { enabled: false });
    expect((await service.accountView(asAdmin, USER.id)).ceiling).toEqual([]);
  });

  it('does not reset a User onto a role setting that gives more than the Admin has', async () => {
    const { service, accounts } = harness();
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    await service.setAccount(asOwner, USER.id, { level: 'basic' });
    const before = { ...accounts.get(USER.id) };

    const err = await refusal(() => service.resetAccount(asAdmin, USER.id));
    expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
    expect(err.message).toBe(ASSISTANT_ACCESS_REFUSALS.aboveYourOwn);
    expect(err.names).toEqual(['delete_agent', 'restart_agent']);
    expect(accounts.get(USER.id)).toEqual(before);
  });

  it('does not reset a User onto a role setting that is on while the Admin’s own assistant is off', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, ADMIN.id, { enabled: false });
    await service.setAccount(asOwner, USER.id, { enabled: false });
    const before = { ...accounts.get(USER.id) };

    const err = await refusal(() => service.resetAccount(asAdmin, USER.id));
    expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
    expect(accounts.get(USER.id)).toEqual(before);

    // A role that has it switched off gives nothing: the reset is within.
    await service.setRole(asOwner, UserRoleTypes.User, { enabled: false });
    await expect(service.resetAccount(asAdmin, USER.id)).resolves.toMatchObject(
      { source: 'role', enabled: false },
    );
    expect(accounts.has(USER.id)).toBe(false);
  });

  it('resets within what the Admin has, and judges nothing when there is nothing to drop', async () => {
    const { service, accounts } = harness();
    await service.setAccount(asOwner, USER.id, { enabled: false });
    await expect(service.resetAccount(asAdmin, USER.id)).resolves.toMatchObject(
      { source: 'role', level: 'basic' },
    );
    expect(accounts.has(USER.id)).toBe(false);

    // Nothing of USER_2's is dropped, so nothing changes for them: the
    // answer is their role's setting, as before, whatever the Admin has.
    await service.setRole(asOwner, UserRoleTypes.Admin, { level: 'basic' });
    await service.setRole(asOwner, UserRoleTypes.User, { level: 'standard' });
    await expect(
      service.resetAccount(asAdmin, USER_2.id),
    ).resolves.toMatchObject({ source: 'role', level: 'standard' });
  });

  it('the Owner and a trusted party reset onto whatever the role gives', async () => {
    const { service, accounts } = harness();
    await service.setRole(asOwner, UserRoleTypes.User, {
      level: 'custom',
      on: ['restart_agent'],
    });
    for (const editor of [asOwner, { kind: 'trusted' } as const]) {
      await service.setAccount(asOwner, USER.id, { enabled: false });
      await expect(
        service.resetAccount(editor, USER.id),
      ).resolves.toMatchObject({ source: 'role', level: 'custom' });
      expect(accounts.has(USER.id)).toBe(false);
    }
  });

  describe('a reset onto the role’s own pick, which nobody stands behind', () => {
    const ROLE_PICK = { level: 'custom' as const, on: ['restart_agent'] };
    const WITH_LOGS: typeof TOOLS = [
      ...TOOLS,
      ['get_agent_logs', 'agents', 'read', 'manage-agent'],
    ];
    /** The access lists, answering whether the User reaches beyond the Admin. */
    const lists = (beyond: boolean) => {
      const reachesBeyond = jest.fn(() => Promise.resolve(beyond));
      return { reachesBeyond, seam: { reachesBeyond } };
    };

    it('is refused for a User who reaches agents the Admin does not', async () => {
      const { service, accounts } = harness();
      const { reachesBeyond, seam } = lists(true);
      service.attachReach(seam);
      await service.setRole(asOwner, UserRoleTypes.User, ROLE_PICK);
      await service.setAccount(asOwner, USER.id, { enabled: false });
      const before = { ...accounts.get(USER.id) };

      const err = await refusal(() => service.resetAccount(asAdmin, USER.id));
      expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
      expect(err.message).toBe(
        'This would let them manage agents you do not have. Ask the Owner.',
      );
      expect(err.names).toBeUndefined();
      expect(reachesBeyond).toHaveBeenCalledWith(asAdmin, USER.id);
      expect(accounts.get(USER.id)).toEqual(before);
    });

    it('goes through for a User inside the Admin’s reach', async () => {
      const { service, accounts } = harness();
      service.attachReach(lists(false).seam);
      await service.setRole(asOwner, UserRoleTypes.User, ROLE_PICK);
      await service.setAccount(asOwner, USER.id, { enabled: false });
      await expect(
        service.resetAccount(asAdmin, USER.id),
      ).resolves.toMatchObject({ source: 'role', level: 'custom' });
      expect(accounts.has(USER.id)).toBe(false);
    });

    it.each([
      ['a built-in level', { level: 'standard' as const }],
      [
        'a pick with no agent ability',
        { level: 'custom' as const, on: ['list_agents'] },
      ],
      [
        'a pick whose agent ability stays with the agent’s creator',
        { level: 'custom' as const, on: ['get_agent_logs'] },
      ],
    ])(
      'the lists are not asked for %s: it opens no agent of somebody else’s',
      async (_label, ofRole) => {
        const { service, accounts } = harness(WITH_LOGS);
        const { reachesBeyond, seam } = lists(true);
        service.attachReach(seam);
        await service.setRole(asOwner, UserRoleTypes.User, ofRole);
        await service.setAccount(asOwner, USER.id, { enabled: false });
        await expect(
          service.resetAccount(asAdmin, USER.id),
        ).resolves.toMatchObject({ source: 'role' });
        expect(reachesBeyond).not.toHaveBeenCalled();
        expect(accounts.has(USER.id)).toBe(false);
      },
    );

    it('is refused while the lists were never introduced: nobody can tell', async () => {
      const { service, accounts } = harness();
      await service.setRole(asOwner, UserRoleTypes.User, ROLE_PICK);
      await service.setAccount(asOwner, USER.id, { enabled: false });
      const err = await refusal(() => service.resetAccount(asAdmin, USER.id));
      expect(err.code).toBe(AssistantAccessErrorCodes.AboveYourOwn);
      expect(accounts.has(USER.id)).toBe(true);
    });
  });
});
