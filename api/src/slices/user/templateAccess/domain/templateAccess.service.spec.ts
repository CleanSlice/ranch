import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import type { ITemplateData } from '#/agent/template/domain/template.types';
import { TemplateVisibilityService } from '#/agent/template/domain/templateVisibility.service';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { TemplateAccessService } from './templateAccess.service';
import {
  TemplateAccessError,
  TemplateAccessErrorCodes,
} from './templateAccess.types';
import type { ITemplateEntry } from './templateOffer';

const AT = new Date('2026-12-11T10:00:00.000Z');
const tpl = (
  id: string,
  audience: ITemplateData['audience'],
  createdById: string | null,
) =>
  ({
    id,
    name: id,
    audience,
    createdById,
    createdAt: AT,
    updatedAt: AT,
  }) as ITemplateData;

const owner: IAccessEditor = {
  kind: 'person',
  userId: 'olga',
  role: UserRoleTypes.Owner,
};
const anna: IAccessEditor = {
  kind: 'person',
  userId: 'anna',
  role: UserRoleTypes.Admin,
};

function world(entries: ITemplateEntry[] = []) {
  const templates = [
    tpl('t-users-a', 'users', 'anna'),
    tpl('t-users-b', 'users', null),
    tpl('t-admins', 'admins', 'anna'),
    tpl('t-boris-private', 'private', 'boris'),
    tpl(RANCHER_TEMPLATE_ID, 'users', null),
  ];
  let state = { updatedAt: entries.length ? AT : null, entries };
  const gateway = {
    load: () => Promise.resolve(state),
    save: (_u: string, e: ITemplateEntry[]) => {
      state = { updatedAt: new Date(AT.getTime() + 1000), entries: e };
      return Promise.resolve(state);
    },
    countsByUser: () => Promise.resolve(new Map()),
    removeUser: () => Promise.resolve(),
  };
  const tplGateway = {
    findAll: () => Promise.resolve(templates),
    findById: (id: string) =>
      Promise.resolve(templates.find((t) => t.id === id) ?? null),
  };
  const users = {
    findById: (id: string) =>
      Promise.resolve(
        (
          {
            ursula: { id: 'ursula', role: UserRoleTypes.User, name: 'Ursula' },
            boris: { id: 'boris', role: UserRoleTypes.Admin, name: 'Boris' },
            anna: { id: 'anna', role: UserRoleTypes.Admin, name: 'Anna' },
          } as Record<string, unknown>
        )[id] ?? null,
      ),
  };
  const agents = {
    findByTemplateId: (id: string) =>
      Promise.resolve(
        id === 't-users-b'
          ? [{ id: 'agent-u', name: 'Ursula bot', createdById: 'ursula' }]
          : [],
      ),
  };
  const adjust = jest.fn(() => Promise.resolve());
  const access = {
    onRemoved: () => () => undefined,
    reaches: () => Promise.resolve(true),
    adjust,
  };
  const service = new TemplateAccessService(
    gateway as never,
    tplGateway as never,
    new TemplateVisibilityService(tplGateway as never, users as never),
    users as never,
    agents as never,
    access as never,
  );
  return { service, adjust, state: () => state };
}

const fail = (p: Promise<unknown>) =>
  p.then(() => null).catch((e: unknown) => e as TemplateAccessError);

describe('TemplateAccessService (RANCH-62)', () => {
  it('follows the role with no exceptions', async () => {
    const view = await world().service.view(anna, 'ursula');
    expect(view.followsRole).toBe(true);
    expect(view.templates.map((t) => t.id).sort()).toEqual([
      't-users-a',
      't-users-b',
    ]);
  });

  it('adds and takes away, and says why the user gets each', async () => {
    const { service } = world();
    const view = await service.replace(anna, 'ursula', {
      added: ['t-admins'],
      removed: ['t-users-a'],
      version: null,
    });
    expect(view.templates.map((t) => `${t.id}:${t.source}`).sort()).toEqual([
      't-admins:added',
      't-users-b:role',
    ]);
    expect(view.followsRole).toBe(false);
  });

  it('refuses a template in both lists', async () => {
    const err = await fail(
      world().service.replace(anna, 'ursula', {
        added: ['t-admins'],
        removed: ['t-admins'],
      }),
    );
    expect(err?.code).toBe(TemplateAccessErrorCodes.ListsOverlap);
  });

  it('answers a template the Administrator cannot see as not found', async () => {
    const err = await fail(
      world().service.replace(anna, 'ursula', {
        added: ['t-boris-private'],
        removed: [],
      }),
    );
    expect(err?.code).toBe(TemplateAccessErrorCodes.NotFound);
  });

  it('keeps entries the Administrator cannot see, and does not show them', async () => {
    const { service, state } = world([
      { templateId: 't-boris-private', list: 'added' },
    ]);
    const view = await service.view(anna, 'ursula');
    expect(view.added).toEqual([]);
    expect(view.followsRole).toBe(true);
    await service.replace(anna, 'ursula', { added: ['t-admins'], removed: [] });
    expect(
      state()
        .entries.map((e) => e.templateId)
        .sort(),
    ).toEqual(['t-admins', 't-boris-private']);
  });

  it('only a User account has exceptions, and the Owner’s is nobody’s to edit', async () => {
    expect((await fail(world().service.view(anna, 'boris')))?.code).toBe(
      TemplateAccessErrorCodes.NotEditable,
    );
    expect((await fail(world().service.view(owner, 'anna')))?.code).toBe(
      TemplateAccessErrorCodes.NotEditable,
    );
  });

  it('refuses a stale version', async () => {
    const err = await fail(
      world([{ templateId: 't-admins', list: 'added' }]).service.replace(
        anna,
        'ursula',
        {
          added: [],
          removed: [],
          version: '2020-01-01T00:00:00.000Z',
        },
      ),
    );
    expect(err?.code).toBe(TemplateAccessErrorCodes.Changed);
  });

  it('says an added template the role now gives is no longer needed', async () => {
    const view = await world([
      { templateId: 't-users-a', list: 'added' },
    ]).service.view(anna, 'ursula');
    expect(view.added).toEqual([
      { id: 't-users-a', name: 't-users-a', audience: 'users', needed: false },
    ]);
  });

  describe('the Ranch assistant’s own template (RANCH-117)', () => {
    const exception: ITemplateEntry = {
      templateId: RANCHER_TEMPLATE_ID,
      list: 'added',
    };

    it('is not offered, with or without an exception about it', async () => {
      const offered = ['t-users-a', 't-users-b'];
      expect([...(await world().service.offered('ursula'))]).toEqual(offered);
      expect([...(await world([exception]).service.offered('ursula'))]).toEqual(
        offered,
      );
    });

    it('is not shown to the Owner', async () => {
      const view = await world([exception]).service.view(owner, 'ursula');
      expect(view.templates.map((t) => t.id)).toEqual([
        't-users-a',
        't-users-b',
      ]);
      expect(view.added).toEqual([]);
      expect(view.followsRole).toBe(true);
    });

    it.each(['added', 'removed'] as const)(
      'named as %s, it is refused as not found',
      async (list) => {
        const { service, state } = world();
        const err = await fail(
          service.replace(owner, 'ursula', {
            added: [],
            removed: [],
            [list]: [RANCHER_TEMPLATE_ID],
          }),
        );
        expect(err?.code).toBe(TemplateAccessErrorCodes.NotFound);
        expect(state().entries).toEqual([]);
      },
    );

    it('an exception stored earlier outlives a save, unseen', async () => {
      const { service, state } = world([exception]);
      const view = await service.replace(owner, 'ursula', {
        added: ['t-admins'],
        removed: [],
      });
      expect(view.added.map((t) => t.id)).toEqual(['t-admins']);
      expect(state().entries).toEqual([
        exception,
        { templateId: 't-admins', list: 'added' },
      ]);
    });
  });

  describe('taking away a template the user built agents from', () => {
    it('asks first, naming the agents, and saves nothing', async () => {
      const { service, state } = world();
      const err = await fail(
        service.replace(anna, 'ursula', { added: [], removed: ['t-users-b'] }),
      );
      expect(err?.code).toBe(TemplateAccessErrorCodes.HasAgents);
      expect(err?.agents).toEqual([
        { id: 'agent-u', name: 'Ursula bot', templateId: 't-users-b' },
      ]);
      expect(state().entries).toEqual([]);
    });

    it('keeps the agents when told to', async () => {
      const { service, adjust, state } = world();
      await service.replace(anna, 'ursula', {
        added: [],
        removed: ['t-users-b'],
        agents: 'keep',
      });
      expect(adjust).not.toHaveBeenCalled();
      expect(state().entries).toEqual([
        { templateId: 't-users-b', list: 'removed' },
      ]);
    });

    it('denies them to the user when told to', async () => {
      const { service, adjust } = world();
      await service.replace(anna, 'ursula', {
        added: [],
        removed: ['t-users-b'],
        agents: 'deny',
      });
      expect(adjust).toHaveBeenCalledWith(anna, 'ursula', {
        allow: [],
        deny: ['agent-u'],
        clear: [],
      });
    });

    it('does not ask when the user owns none', async () => {
      const { service } = world();
      await service.replace(anna, 'ursula', {
        added: [],
        removed: ['t-users-a'],
      });
    });
  });
});
