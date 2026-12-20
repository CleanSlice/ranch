import { ForbiddenException } from '@nestjs/common';
import type { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { MemoryAgentAccessGateway } from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IUserSecretGateway } from '#/user/secret/domain';
import type {
  IUserBrowserStateGateway,
  IUserBrowserStatePayload,
} from '#/user/browserState/domain';
import type { IIntegrationGateway } from './integration.gateway';
import { IntegrationService } from './integration.service';
import {
  INTEGRATION_OPERATOR_ONLY_CODE,
  IntegrationOwnerService,
} from './integrationOwner.service';
import type {
  ICreateIntegrationAccountData,
  IIntegrationAccountData,
} from './integration.types';

/**
 * The runtime's lookups are installation-wide: they name a service or a
 * profile and no person, and answer with a credential some account
 * connected once. So a row is used only while that account is there, is not
 * disabled and is an Owner or Admin today (RANCH-79). The lookups used to
 * ask only whether the row said "connected", and the profile lookup not
 * even that: a credential of somebody long gone kept working, and the
 * newest row of anybody shadowed a good one.
 */

interface IAccount {
  id: string;
  role: UserRoleTypes;
  status: string;
}

/** The people of the fixture. `admin-gone` has rows and no account. */
const ACCOUNTS: IAccount[] = [
  { id: 'owner-1', role: UserRoleTypes.Owner, status: 'active' },
  { id: 'admin-1', role: UserRoleTypes.Admin, status: 'active' },
  { id: 'admin-off', role: UserRoleTypes.Admin, status: 'disabled' },
  // Was an Admin when the row was connected.
  { id: 'demoted-1', role: UserRoleTypes.User, status: 'active' },
];

let seq = 0;
const row = (
  over: Partial<IIntegrationAccountData> & { userId: string },
): IIntegrationAccountData => ({
  id: `acc-${++seq}`,
  service: 'openai',
  accountKey: 'main',
  mechanism: 'secret',
  label: null,
  status: 'connected',
  createdAt: new Date('2026-09-01T10:00:00.000Z'),
  updatedAt: new Date('2026-09-01T10:00:00.000Z'),
  ...over,
});

const stateOf = (who: string): IUserBrowserStatePayload => ({
  storageState: {
    cookies: [
      {
        name: 'session',
        value: `cookie-of-${who}`,
        domain: '.example.com',
        path: '/',
      } as never,
    ],
    origins: [],
  },
});

function harness(rows: IIntegrationAccountData[]) {
  const table = [...rows];
  const create = jest.fn((data: ICreateIntegrationAccountData) => {
    const created = row({ ...data, label: data.label ?? null });
    created.status = 'pending';
    table.push(created);
    return Promise.resolve(created);
  });
  const gateway = {
    findGlobal: (service?: string) =>
      Promise.resolve(
        table
          .filter((a) => !service || a.service === service)
          // As the real gateway orders them: newest first.
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
      ),
    findByServiceAccount: (
      userId: string,
      service: string,
      accountKey: string,
    ) =>
      Promise.resolve(
        table.find(
          (a) =>
            a.userId === userId &&
            a.service === service &&
            a.accountKey === accountKey,
        ) ?? null,
      ),
    create,
  } as unknown as IIntegrationGateway;

  // The stores are keyed by the owning account, as the real ones are.
  const secretReads: string[] = [];
  const secrets = {
    get: (userId: string, key: string) => {
      secretReads.push(userId);
      return Promise.resolve(`value-of-${userId}-${key}`);
    },
  } as unknown as IUserSecretGateway;
  const stateReads: string[] = [];
  const browserState = {
    get: (userId: string, _profile: string) => {
      stateReads.push(userId);
      return Promise.resolve(stateOf(userId));
    },
  } as unknown as IUserBrowserStateGateway;

  const users = {
    findById: (id: string) =>
      Promise.resolve(ACCOUNTS.find((a) => a.id === id) ?? null),
  } as unknown as IUserGateway;
  const owners = new IntegrationOwnerService(
    new AgentAccessService(new MemoryAgentAccessGateway([]), users),
  );

  const service = new IntegrationService(
    gateway,
    secrets,
    browserState,
    owners,
  );
  return { service, create, secretReads, stateReads, table };
}

const at = (iso: string) => new Date(iso);

describe('IntegrationService — the secret lookup uses live operators’ rows', () => {
  it.each([
    ['an account that was deleted', 'admin-gone'],
    ['a disabled account', 'admin-off'],
    ['an account that is no longer an operator', 'demoted-1'],
  ])('never reads the credential of %s', async (_name, userId) => {
    const { service, secretReads } = harness([row({ userId })]);

    expect(await service.resolveSecretsForRuntime('openai')).toEqual({});
    expect(await service.resolveSecretsForRuntime()).toEqual({});
    // Not read and then dropped: not read.
    expect(secretReads).toHaveLength(0);
  });

  it('answers from an Owner’s and an Admin’s connected rows', async () => {
    const { service } = harness([
      row({ userId: 'owner-1', accountKey: 'main' }),
      row({
        userId: 'admin-1',
        accountKey: 'second',
        updatedAt: at('2026-08-01T10:00:00.000Z'),
      }),
    ]);

    expect(await service.resolveSecretsForRuntime('openai')).toEqual({
      OPENAI_API_KEY: 'value-of-owner-1-OPENAI__MAIN',
      OPENAI_API_KEY_MAIN: 'value-of-owner-1-OPENAI__MAIN',
      OPENAI_API_KEY_SECOND: 'value-of-admin-1-OPENAI__SECOND',
    });
  });

  it('a newer row of an account that is gone does not win the bare name over a live operator’s', async () => {
    const { service } = harness([
      row({ userId: 'admin-1', updatedAt: at('2026-08-01T10:00:00.000Z') }),
      row({ userId: 'admin-gone', updatedAt: at('2026-12-01T10:00:00.000Z') }),
    ]);

    expect(await service.resolveSecretsForRuntime('openai')).toEqual({
      OPENAI_API_KEY: 'value-of-admin-1-OPENAI__MAIN',
      OPENAI_API_KEY_MAIN: 'value-of-admin-1-OPENAI__MAIN',
    });
  });

  it('still leaves out a live operator’s row that is not connected', async () => {
    const { service } = harness([
      row({ userId: 'admin-1', status: 'pending' }),
    ]);

    expect(await service.resolveSecretsForRuntime('openai')).toEqual({});
  });
});

describe('IntegrationService — the profile lookup uses live operators’ connected rows', () => {
  const browserRow = (
    over: Partial<IIntegrationAccountData> & { userId: string },
  ) =>
    row({
      service: 'instagram',
      accountKey: 'bakery',
      mechanism: 'browser',
      ...over,
    });

  it.each([
    ['an account that was deleted', 'admin-gone'],
    ['a disabled account', 'admin-off'],
    ['an account that is no longer an operator', 'demoted-1'],
  ])('answers nothing from the row of %s', async (_name, userId) => {
    const { service, stateReads } = harness([browserRow({ userId })]);

    expect(await service.resolveBrowserState('instagram:bakery')).toBeNull();
    expect(stateReads).toHaveLength(0);
  });

  it('a newer pending row of another account does not change the answer', async () => {
    // The lookup took the newest row for the profile whatever its state:
    // anybody who started connecting the same name put their empty row in
    // front of the one that works.
    const { service, stateReads } = harness([
      browserRow({
        userId: 'admin-1',
        updatedAt: at('2026-08-01T10:00:00.000Z'),
      }),
      browserRow({
        userId: 'owner-1',
        status: 'pending',
        updatedAt: at('2026-12-01T10:00:00.000Z'),
      }),
    ]);

    expect(await service.resolveBrowserState('instagram:bakery')).toEqual(
      stateOf('admin-1'),
    );
    expect(stateReads).toEqual(['admin-1']);
  });

  it('a newer connected row of an account that is gone does not change it either', async () => {
    const { service, stateReads } = harness([
      browserRow({
        userId: 'admin-1',
        updatedAt: at('2026-08-01T10:00:00.000Z'),
      }),
      browserRow({
        userId: 'admin-gone',
        updatedAt: at('2026-12-01T10:00:00.000Z'),
      }),
    ]);

    expect(await service.resolveBrowserState('instagram:bakery')).toEqual(
      stateOf('admin-1'),
    );
    expect(stateReads).toEqual(['admin-1']);
  });

  it('takes the newest among the rows that pass', async () => {
    const { service } = harness([
      browserRow({
        userId: 'admin-1',
        updatedAt: at('2026-08-01T10:00:00.000Z'),
      }),
      browserRow({
        userId: 'owner-1',
        updatedAt: at('2026-10-01T10:00:00.000Z'),
      }),
    ]);

    expect(await service.resolveBrowserState('instagram:bakery')).toEqual(
      stateOf('owner-1'),
    );
  });
});

describe('IntegrationService — what the runtime is shown', () => {
  it('lists the rows of live operators and no others', async () => {
    const { service } = harness([
      row({ userId: 'owner-1', accountKey: 'main' }),
      row({ userId: 'admin-1', accountKey: 'second', status: 'pending' }),
      row({ userId: 'admin-gone', accountKey: 'gone' }),
      row({ userId: 'admin-off', accountKey: 'off' }),
      row({ userId: 'demoted-1', accountKey: 'demoted' }),
    ]);

    const listed = await service.listAllForRuntime();

    expect(listed.map((a) => a.accountKey).sort()).toEqual(['main', 'second']);
  });

  it('names no row of an account that is gone in the login instructions', async () => {
    const gone = row({
      userId: 'admin-gone',
      service: 'instagram',
      accountKey: 'bakery',
      mechanism: 'browser',
    });
    const { service } = harness([gone]);

    const out = await service.requestLoginByProfile('instagram', 'bakery');

    // The instructions are the same for everybody; the row is not theirs
    // to continue.
    expect(out.accountId).toBe('');
  });
});

describe('IntegrationService — a row is connected by an operator', () => {
  it.each([
    ['an account below Admin', 'demoted-1'],
    ['a disabled account', 'admin-off'],
    ['an account that is not there', 'admin-gone'],
  ])('refuses %s, and writes no row', async (_name, userId) => {
    const { service, create } = harness([]);

    const attempt = service.connect(userId, 'openai', 'main');

    await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: INTEGRATION_OPERATOR_ONLY_CODE },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('connects for an Admin', async () => {
    const { service, create } = harness([]);

    const account = await service.connect('admin-1', 'openai', 'main');

    expect(account).toMatchObject({ userId: 'admin-1', status: 'pending' });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

/**
 * A hand-over is a site's sign-in. Ranch's own session cookie is the
 * person's console sign-in: alone it renews access tokens as that person,
 * so it is never stored where an agent's runtime reads (RANCH-79). The
 * extension leaves it out; the service leaves it out again, because an
 * older build of the extension, or anything else holding the token, sends
 * what it likes.
 */
describe('IntegrationService — Ranch’s own cookies never land in a hand-over', () => {
  const cookie = (name: string, domain: string) => ({
    name,
    value: `value-of-${name}`,
    domain,
    path: '/',
    expires: -1,
    httpOnly: true,
    secure: true,
    sameSite: 'Lax' as const,
  });

  function importHarness() {
    const account = row({
      userId: 'admin-1',
      service: 'instagram',
      accountKey: 'main',
      mechanism: 'browser',
      status: 'pending',
    });
    const saved: IUserBrowserStatePayload[] = [];
    const set = jest.fn(
      (
        _userId: string,
        _profile: string,
        payload: IUserBrowserStatePayload,
      ) => {
        saved.push(payload);
        return Promise.resolve();
      },
    );
    const gateway = {
      findById: () => Promise.resolve(account),
      update: (_userId: string, _id: string, patch: { status: string }) =>
        Promise.resolve({ ...account, ...patch }),
    } as unknown as IIntegrationGateway;
    const users = {
      findById: (id: string) =>
        Promise.resolve(ACCOUNTS.find((a) => a.id === id) ?? null),
    } as unknown as IUserGateway;
    const service = new IntegrationService(
      gateway,
      {} as unknown as IUserSecretGateway,
      { set } as unknown as IUserBrowserStateGateway,
      new IntegrationOwnerService(
        new AgentAccessService(new MemoryAgentAccessGateway([]), users),
      ),
    );
    return { service, account, saved };
  }

  it('drops the session cookies of both consoles and the one from before, and keeps the site’s', async () => {
    const { service, account, saved } = importHarness();
    const site = cookie('sessionid', '.example.com');

    await service.importCookies('admin-1', account.id, [
      site,
      cookie('ranch_session_admin', 'api.ranch.example.com'),
      cookie('ranch_session_app', 'api.ranch.example.com'),
      cookie('ranch_session', 'api.ranch.example.com'),
    ] as never);

    expect(saved).toHaveLength(1);
    expect(saved[0].storageState.cookies).toEqual([site]);
  });

  it('drops them whatever domain the sender wrote on them', async () => {
    const { service, account, saved } = importHarness();

    await service.importCookies('admin-1', account.id, [
      cookie('ranch_session_admin', '.example.com'),
    ] as never);

    expect(saved[0].storageState.cookies).toEqual([]);
  });
});
