import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import {
  AgentQuotaError,
  AgentQuotaErrorCodes,
  AgentQuotaService,
} from './agentQuota.service';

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

function world(owned = 1) {
  const roleRows = new Map<string, { quota: number; updatedAt: Date }>();
  const userRows = new Map<
    string,
    { userId: string; quota: number; updatedAt: Date }
  >();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 11, 10, 0, tick++));
  const prisma = {
    roleAgentQuota: {
      findUnique: ({ where }: { where: { role: string } }) =>
        Promise.resolve(roleRows.get(where.role) ?? null),
      upsert: ({
        where,
        update,
      }: {
        where: { role: string };
        update: { quota: number };
      }) => {
        roleRows.set(where.role, { quota: update.quota, updatedAt: now() });
        return Promise.resolve();
      },
    },
    userAgentQuota: {
      findUnique: ({ where }: { where: { userId: string } }) =>
        Promise.resolve(userRows.get(where.userId) ?? null),
      findMany: () => Promise.resolve([...userRows.values()]),
      upsert: ({
        where,
        update,
      }: {
        where: { userId: string };
        update: { quota: number };
      }) => {
        userRows.set(where.userId, {
          userId: where.userId,
          quota: update.quota,
          updatedAt: now(),
        });
        return Promise.resolve();
      },
      deleteMany: ({ where }: { where: { userId: string } }) => {
        userRows.delete(where.userId);
        return Promise.resolve();
      },
    },
  };
  const users = {
    findById: (id: string) =>
      Promise.resolve(
        (
          {
            ursula: {
              id: 'ursula',
              role: UserRoleTypes.User,
              name: 'Ursula',
              email: 'u@example.test',
            },
            boris: {
              id: 'boris',
              role: UserRoleTypes.Admin,
              name: 'Boris',
              email: 'b@example.test',
            },
          } as Record<string, unknown>
        )[id] ?? null,
      ),
    findAll: () =>
      Promise.resolve([
        {
          id: 'ursula',
          role: UserRoleTypes.User,
          name: 'Ursula',
          email: 'u@example.test',
        },
        {
          id: 'uma',
          role: UserRoleTypes.User,
          name: 'Uma',
          email: 'm@example.test',
        },
      ]),
  };
  const service = new AgentQuotaService(
    prisma as never,
    users as never,
    { countOwnedBy: () => Promise.resolve(owned) } as never,
    {
      findAll: () =>
        Promise.resolve([
          { id: 't-users', audience: 'users' },
          { id: 't-admins', audience: 'admins' },
          { id: RANCHER_TEMPLATE_ID, audience: 'users' },
        ]),
    } as never,
    {
      countsByUser: () =>
        Promise.resolve(new Map([['uma', { added: 1, removed: 0 }]])),
    } as never,
    { onRemoved: () => () => undefined } as never,
  );
  return { service };
}

const fail = (p: Promise<unknown>) =>
  p.then(() => null).catch((e: unknown) => e as AgentQuotaError);

describe('AgentQuotaService (RANCH-62)', () => {
  it('is 0 from the role until the Owner sets a number', async () => {
    const q = await world().service.view(anna, 'ursula');
    expect([q.quota, q.source, q.owned, q.over]).toEqual([0, 'role', 1, 1]);
  });

  it('follows the role’s number, and an account’s own replaces it', async () => {
    const { service } = world();
    await service.setRoleQuota(owner, 2);
    expect((await service.view(anna, 'ursula')).quota).toBe(2);
    const own = await service.setForUser(anna, 'ursula', 5);
    expect([own.quota, own.source, own.roleQuota]).toEqual([5, 'user', 2]);
    const back = await service.resetForUser(anna, 'ursula');
    expect([back.quota, back.source]).toEqual([2, 'role']);
  });

  it('saves a quota below what the user owns and says by how much', async () => {
    const q = await world(3).service.setForUser(anna, 'ursula', 1);
    expect(q.over).toBe(2);
  });

  it('refuses a number out of range and a non-User account', async () => {
    expect(
      (await fail(world().service.setForUser(anna, 'ursula', -1)))?.code,
    ).toBe(AgentQuotaErrorCodes.Invalid);
    expect(
      (await fail(world().service.setForUser(anna, 'ursula', 2.5)))?.code,
    ).toBe(AgentQuotaErrorCodes.Invalid);
    expect((await fail(world().service.view(anna, 'boris')))?.code).toBe(
      AgentQuotaErrorCodes.NotEditable,
    );
  });

  it('refuses a stale version', async () => {
    const { service } = world();
    await service.setForUser(anna, 'ursula', 3);
    expect(
      (
        await fail(
          service.setForUser(anna, 'ursula', 4, '2020-01-01T00:00:00.000Z'),
        )
      )?.code,
    ).toBe(AgentQuotaErrorCodes.Changed);
  });

  it('lists who differs from the role, and counts the templates offered to users, not the assistant’s own', async () => {
    const { service } = world();
    await service.setForUser(anna, 'ursula', 4);
    const offer = await service.roleOffer();
    expect(offer.templatesForUsers).toBe(1);
    expect(offer.differing.map((d) => [d.id, d.quota, d.added])).toEqual([
      ['ursula', 4, 0],
      ['uma', null, 1],
    ]);
  });
});
