import 'reflect-metadata';
import {
  ExecutionContext,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Request } from 'express';
import {
  ACTING_TOKEN_HEADER,
  AgentServiceCheck,
} from '#/bridle/guards/agentService.check';
import { AgentServiceGuard } from '#/bridle/guards/agentService.guard';
import type { PrismaService } from '#/setup/prisma/prisma.service';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import {
  agentBearer,
  makeActingParty,
} from '#/user/auth/domain/__fixtures__/actingParty';
import { UserRoleTypes } from '#/user/user/domain';
import { BrowserInternalController } from './browser.internal.controller';
import { CleanupSessionsDto } from './dtos';
import type { IBrowserGateway } from './domain';
import { BrowserSessionStatusTypes } from './domain';

/**
 * Whose browser session a runtime opens (RANCH-79, A8, step A).
 *
 * A session belongs to a person: its profile holds their signed-in
 * accounts, and the answer to an open carries the address that drives it.
 * The runtime's door took the person from `userId` in the body, which a
 * caller writes. With the agent's own token it is the person the acting
 * token proves; with the hub key alone it is still the body's, as before,
 * until the runtimes that are running have been replaced.
 */

const HUB_KEY = 'hub-key-of-this-installation';
const OWNER = 'owner-account-id';
const ADMIN = 'admin-account-id';

const guardsOf = (handler: unknown, controller?: unknown): string[] =>
  [
    ...((controller
      ? (Reflect.getMetadata(GUARDS_METADATA, controller as object) as
          | unknown[]
          | undefined)
      : undefined) ?? []),
    ...((Reflect.getMetadata(GUARDS_METADATA, handler as object) as
      | unknown[]
      | undefined) ?? []),
  ].map((g) => (g as { name: string }).name);

function makeDoor() {
  const acting = makeActingParty();
  const startReport = new StartReportService();
  const prisma = {
    agent: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id, name: 'Docs Helper' }),
    },
    user: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(acting.users.has(where.id) ? { id: where.id } : null),
    },
  };
  const check = new AgentServiceCheck(
    { get: () => HUB_KEY } as unknown as ConfigService,
    acting.jwt,
    prisma as unknown as PrismaService,
    startReport,
    acting.service,
  );
  const guard = new AgentServiceGuard(check);
  const connection = (userId: string) => ({
    session: {
      id: 's',
      userId,
      accountKey: 'bakery:main',
      status: BrowserSessionStatusTypes.Active,
      lastUsedAt: new Date(0),
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
    cdpUrl: 'ws://pool.internal:3000/chromium',
    vncUrl: 'https://pool.example.com/live?id=s&token=view-only',
  });
  const gateway = {
    openSession: jest.fn((userId: string) =>
      Promise.resolve(connection(userId)),
    ),
    resetSession: jest.fn((userId: string) =>
      Promise.resolve(connection(userId)),
    ),
    setStatus: jest.fn((userId: string) =>
      Promise.resolve(connection(userId).session),
    ),
    harvestStorageState: jest.fn(() =>
      Promise.resolve({ cookies: [], origins: [] }),
    ),
    expireIdleSessions: jest.fn(() => Promise.resolve(2)),
  };
  const controller = new BrowserInternalController(
    gateway as unknown as IBrowserGateway,
    check,
  );

  const owner = acting.signIn(OWNER, UserRoleTypes.Owner);
  const admin = acting.signIn(ADMIN, UserRoleTypes.Admin);
  const agentToken = (agentId = 'agent-a') =>
    acting.jwt.sign(agentBearer(agentId, false), { expiresIn: '1h' });
  const actingFor = (
    who: { userId: string; sid: string },
    agentId = 'agent-a',
  ) => acting.service.mint({ ...who, agentId });

  /** A request that has passed the guard the route declares. */
  const through = async (
    handler: unknown,
    credentials: { token?: string; acting?: string; key?: string },
  ): Promise<Request> => {
    expect(guardsOf(handler, BrowserInternalController)).toEqual([
      'AgentServiceGuard',
    ]);
    const req = {
      method: 'POST',
      route: { path: '/browser/internal/sessions' },
      headers: {
        'x-bridle-api-key': credentials.key ?? HUB_KEY,
        ...(credentials.token
          ? { authorization: `Bearer ${credentials.token}` }
          : {}),
        ...(credentials.acting
          ? { [ACTING_TOKEN_HEADER]: credentials.acting }
          : {}),
      },
      params: {},
      body: {},
      query: {},
    } as unknown as Request;
    await guard.canActivate({
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext);
    return req;
  };

  return {
    controller,
    gateway,
    owner,
    admin,
    agentToken,
    actingFor,
    through,
    startReport,
  };
}

describe('BrowserInternalController — whose session a runtime opens', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** A handler as its decorators see it, without taking it off its class. */
  const handlerOf = (name: string): unknown =>
    Object.getOwnPropertyDescriptor(BrowserInternalController.prototype, name)
      ?.value as unknown;
  const routes = () => ({
    open: handlerOf('open'),
    setStatus: handlerOf('setStatus'),
    reset: handlerOf('reset'),
    harvest: handlerOf('harvest'),
    cleanup: handlerOf('cleanup'),
  });

  describe('a runtime on the hub key alone', () => {
    it('opens the session of whoever the body names, as before', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, {});

      const answer = await d.controller.open(
        { userId: 'telegram-55212224', accountKey: 'bakery:main' },
        req,
      );

      expect(d.gateway.openSession).toHaveBeenCalledWith(
        'telegram-55212224',
        'bakery:main',
        undefined,
      );
      // And still gets the address it drives the browser with.
      expect(answer.cdpUrl).toBe('ws://pool.internal:3000/chromium');
    });

    it('is named in the start report by the route, having named no agent', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, {});
      await d.controller.open(
        { userId: 'admin', accountKey: 'bakery:main' },
        req,
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(d.startReport.read().lines.map((l) => l.name)).toEqual([
        'no agent named, POST /browser/internal/sessions',
      ]);
    });
  });

  describe('a runtime that sends its agent’s own token', () => {
    it('opens the session of the person its acting token proves', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, {
        token: d.agentToken(),
        acting: await d.actingFor(d.admin),
      });

      await d.controller.open(
        { userId: ADMIN, accountKey: 'bakery:main' },
        req,
      );

      expect(d.gateway.openSession).toHaveBeenCalledWith(
        ADMIN,
        'bakery:main',
        undefined,
      );
    });

    // Profiles made through a runtime are kept under the chat sender's id,
    // which is `admin` for the Owner; the console keeps the Owner's under
    // the account id. Both exist, and both are the Owner's: the one the
    // runtime sends is the one that is opened.
    it.each([
      ['the chat id', 'admin'],
      ['the account id', OWNER],
    ])('opens the Owner’s session under %s', async (_form, userId) => {
      const d = makeDoor();
      const req = await d.through(routes().open, {
        token: d.agentToken(),
        acting: await d.actingFor(d.owner),
      });

      await d.controller.open({ userId, accountKey: 'bakery:main' }, req);

      expect(d.gateway.openSession).toHaveBeenCalledWith(
        userId,
        'bakery:main',
        undefined,
      );
    });

    it('refuses a body that names another person, and opens nothing', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, {
        token: d.agentToken(),
        acting: await d.actingFor(d.admin),
      });

      for (const userId of ['admin', OWNER, 'telegram-55212224']) {
        const refused = d.controller.open(
          { userId, accountKey: 'bakery:main' },
          req,
        );
        await expect(refused).rejects.toBeInstanceOf(ForbiddenException);
        await expect(refused).rejects.toMatchObject({
          response: { code: 'PERSON_NOT_PROVEN' },
        });
      }
      expect(d.gateway.openSession).not.toHaveBeenCalled();
    });

    it('without an acting token refuses an account and the Owner, and opens nothing', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, { token: d.agentToken() });

      for (const userId of ['admin', ADMIN]) {
        await expect(
          d.controller.open({ userId, accountKey: 'bakery:main' }, req),
        ).rejects.toMatchObject({ response: { code: 'PERSON_NOT_PROVEN' } });
      }
      expect(d.gateway.openSession).not.toHaveBeenCalled();
    });

    it('without an acting token opens the session of a name that is no account', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, { token: d.agentToken() });

      await d.controller.open(
        { userId: 'telegram-55212224', accountKey: 'bakery:main' },
        req,
      );
      expect(d.gateway.openSession).toHaveBeenCalledWith(
        'telegram-55212224',
        'bakery:main',
        undefined,
      );
    });

    it('refuses an acting token that was issued for another agent', async () => {
      const d = makeDoor();
      const req = await d.through(routes().open, {
        token: d.agentToken('agent-a'),
        acting: await d.actingFor(d.admin, 'agent-b'),
      });

      await expect(
        d.controller.open({ userId: ADMIN, accountKey: 'bakery:main' }, req),
      ).rejects.toMatchObject({ response: { code: 'PERSON_NOT_PROVEN' } });
      expect(d.gateway.openSession).not.toHaveBeenCalled();
    });

    it('holds the same on status, reset and harvest', async () => {
      const d = makeDoor();
      const proven = await d.through(routes().setStatus, {
        token: d.agentToken(),
        acting: await d.actingFor(d.admin),
      });
      const unproven = await d.through(routes().reset, {
        token: d.agentToken(),
      });
      expect(guardsOf(routes().harvest, BrowserInternalController)).toEqual([
        'AgentServiceGuard',
      ]);

      // The proven person, by their own id: all three pass it on.
      await d.controller.setStatus(
        's',
        { userId: ADMIN, status: BrowserSessionStatusTypes.Idle },
        proven,
      );
      await d.controller.reset('s', { userId: ADMIN }, proven);
      await d.controller.harvest('s', { userId: ADMIN }, proven);
      expect(d.gateway.setStatus).toHaveBeenCalledWith(
        ADMIN,
        's',
        BrowserSessionStatusTypes.Idle,
      );
      expect(d.gateway.resetSession).toHaveBeenCalledWith(ADMIN, 's');
      expect(d.gateway.harvestStorageState).toHaveBeenCalledWith(ADMIN, 's');

      // Another person, or nobody proven: none of them reaches the gateway.
      jest.clearAllMocks();
      for (const req of [proven, unproven]) {
        await expect(
          d.controller.setStatus(
            's',
            { userId: OWNER, status: BrowserSessionStatusTypes.Idle },
            req,
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
          d.controller.reset('s', { userId: OWNER }, req),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
          d.controller.harvest('s', { userId: OWNER }, req),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(d.gateway.setStatus).not.toHaveBeenCalled();
      expect(d.gateway.resetSession).not.toHaveBeenCalled();
      expect(d.gateway.harvestStorageState).not.toHaveBeenCalled();
    });
  });

  it('refuses a request the guard did not see', async () => {
    const d = makeDoor();

    await expect(
      d.controller.open({ userId: 'admin', accountKey: 'bakery:main' }, {
        headers: {},
      } as unknown as Request),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(d.gateway.openSession).not.toHaveBeenCalled();
  });

  describe('cleanup, the one route the hub key alone still opens', () => {
    it('names no agent and no person, and stays behind the key', async () => {
      const d = makeDoor();
      expect(guardsOf(routes().cleanup, BrowserInternalController)).toEqual([
        'BridleApiKeyGuard',
      ]);

      await expect(d.controller.cleanup({ idleMinutes: 30 })).resolves.toEqual({
        expired: 2,
      });
      await d.controller.cleanup({});
      expect(d.gateway.expireIdleSessions).toHaveBeenNthCalledWith(1, 30);
      expect(d.gateway.expireIdleSessions).toHaveBeenNthCalledWith(2, 30);
    });

    it.each([0, -5, 1.5, '30 minutes', 10_000_000])(
      'takes a whole number of minutes and nothing else: %p',
      async (idleMinutes) => {
        const errors = await validate(
          plainToInstance(CleanupSessionsDto, { idleMinutes }),
        );
        expect(errors.map((e) => e.property)).toEqual(['idleMinutes']);
      },
    );

    it('takes what the cron job sends, and an empty body', async () => {
      for (const body of [{ idleMinutes: 30 }, {}]) {
        expect(
          await validate(plainToInstance(CleanupSessionsDto, body)),
        ).toEqual([]);
      }
    });
  });
});
