import {
  ArgumentMetadata,
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  HttpStatus,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  ApiKeyGuard,
  JwtAuthGuard,
  PUBLIC_METADATA_KEY,
  ROLES_METADATA_KEY,
  RolesGuard,
  SCOPES_METADATA_KEY,
  ScopesGuard,
} from '#/user/auth/guards';
import { ApiKeyService } from '#/user/apiKey/domain/apiKey.service';
import {
  ApiKeyScopeTypes,
  IApiKeyData,
} from '#/user/apiKey/domain/apiKey.types';
import { UserRoleTypes } from '#/user/user/domain';
import { IInfraConfigGateway } from '#/setting/domain/infraConfig.gateway';
import { AgentEventController } from './agentEvent.controller';
import { AgentEventIngestController } from './agentEvent.ingest.controller';
import {
  AgentEventService,
  IAgentEventGateway,
  INotificationDestination,
  INotifier,
  NotificationDestinationService,
  TooManyEventsException,
  ISlackBotNotifier,
} from './domain';
import { PostAgentEventDto, SaveNotificationDestinationDto } from './dtos';
import { openAccess } from '#/user/agentAccess/domain/__fixtures__/agentAccess';

const ADDRESS = 'https://hooks.slack.com/services/T000/B000/SECRETSECRET';

const key = (scopes: ApiKeyScopeTypes[]): IApiKeyData => ({
  id: 'key-1',
  name: 'cluster-watcher',
  prefix: 'abcd',
  scopes,
  lastUsedAt: null,
  expiresAt: null,
  createdBy: 'user-1',
  createdAt: new Date('2026-10-06T00:00:00Z'),
});

function contextFor(
  handler: (...args: never[]) => unknown,
  controller: new (...args: never[]) => unknown,
  request: Partial<Request> & { apiKey?: IApiKeyData; user?: unknown },
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

type Handler = (...args: never[]) => unknown;

/**
 * A route handler as the guards and the reflector see it: the function on
 * the prototype, read for its metadata and never called. Taken through the
 * property descriptor so it is plainly a value, not a method lifted off its
 * object.
 */
function handlerOf(controller: { prototype: object }, name: string): Handler {
  const descriptor = Object.getOwnPropertyDescriptor(
    controller.prototype,
    name,
  );
  if (typeof descriptor?.value !== 'function') {
    throw new Error(`no handler "${name}" on the controller`);
  }
  return descriptor.value as Handler;
}

describe('POST /agent-events — who may call it', () => {
  const post = handlerOf(AgentEventIngestController, 'post');

  it('is guarded by an API key and the events:write scope, never by a console session', () => {
    const guards = Reflect.getMetadata('__guards__', post) as unknown[];

    expect(guards).toEqual([ApiKeyGuard, ScopesGuard]);
    expect(Reflect.getMetadata(SCOPES_METADATA_KEY, post)).toEqual([
      ApiKeyScopeTypes.EventsWrite,
    ]);
  });

  it('tells a global JwtAuthGuard to step aside, so the key check is the one that runs (CLEAN-164)', () => {
    // An install that registers JwtAuthGuard as APP_GUARD (deny by default)
    // would otherwise reject the rk_ key as a bad JWT before ApiKeyGuard
    // ever sees it. The console routes carry no such exemption.
    expect(Reflect.getMetadata(PUBLIC_METADATA_KEY, post)).toBe(true);
    expect(
      Reflect.getMetadata(PUBLIC_METADATA_KEY, AgentEventController),
    ).toBeUndefined();
  });

  describe('through the real guards', () => {
    const verify = jest.fn();
    const apiKeys = new ApiKeyService({} as never, {} as never);
    apiKeys.verify = verify;
    const apiKeyGuard = new ApiKeyGuard(apiKeys);
    const scopesGuard = new ScopesGuard(new Reflector(), apiKeys);

    const attempt = async (
      authorization: string | undefined,
      found: IApiKeyData | null,
    ) => {
      verify.mockResolvedValue(found);
      const request = { headers: { authorization } } as Partial<Request>;
      const context = contextFor(
        post as never,
        AgentEventIngestController as never,
        request,
      );
      await apiKeyGuard.canActivate(context);
      return scopesGuard.canActivate(context);
    };

    it('refuses a request with no key', async () => {
      await expect(attempt(undefined, null)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses a wrong or revoked key', async () => {
      await expect(attempt('Bearer rk_nope', null)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses a key that has other scopes but not this one', async () => {
      await expect(
        attempt('Bearer rk_x', key([ApiKeyScopeTypes.EmbedMint])),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets a key with events:write through', async () => {
      expect(
        await attempt('Bearer rk_x', key([ApiKeyScopeTypes.EventsWrite])),
      ).toBe(true);
    });

    it('lets the admin wildcard through, as everywhere', async () => {
      expect(await attempt('Bearer rk_x', key([ApiKeyScopeTypes.Admin]))).toBe(
        true,
      );
    });

    it('gives an events:write key nothing on a route that asks for another scope', () => {
      // The embed-token route's requirement, checked the way ScopesGuard does.
      expect(
        apiKeys.hasScope(
          key([ApiKeyScopeTypes.EventsWrite]),
          ApiKeyScopeTypes.EmbedMint,
        ),
      ).toBe(false);
    });
  });
});

describe('POST /agent-events — what it accepts', () => {
  // The pipe as main.ts configures it.
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
  });
  const meta: ArgumentMetadata = { type: 'body', metatype: PostAgentEventDto };
  const messagesOf = async (body: unknown): Promise<string[]> => {
    try {
      await pipe.transform(body, meta);
      return [];
    } catch (e) {
      return ((e as BadRequestException).getResponse() as { message: string[] })
        .message;
    }
  };

  it('takes the two required fields alone', async () => {
    expect(await messagesOf({ agentId: 'a1', status: 'failed' })).toEqual([]);
  });

  it('names the field that is missing', async () => {
    expect((await messagesOf({ status: 'failed' })).join(' ')).toContain(
      'agentId',
    );
    expect((await messagesOf({ agentId: 'a1' })).join(' ')).toContain('status');
  });

  it('refuses an unknown status and lists the ones it takes', async () => {
    expect(await messagesOf({ agentId: 'a1', status: 'exploded' })).toEqual([
      'status must be one of the following values: failed, recovered',
    ]);
  });

  it('does not take unreachable from outside — that is Ranch’s own word', async () => {
    expect(
      await messagesOf({ agentId: 'a1', status: 'unreachable' }),
    ).toHaveLength(1);
  });

  it('refuses a datetime that is not ISO 8601, and a cause that is too long', async () => {
    expect(
      (
        await messagesOf({
          agentId: 'a1',
          status: 'failed',
          datetime: 'yesterday',
        })
      ).join(' '),
    ).toContain('datetime');
    expect(
      (
        await messagesOf({
          agentId: 'a1',
          status: 'failed',
          reason: 'x'.repeat(2001),
        })
      ).join(' '),
    ).toContain('reason');
  });

  it('drops fields it does not know instead of refusing the event', async () => {
    const dto = await pipe.transform(
      { agentId: 'a1', status: 'failed', cluster: 'prod' },
      meta,
    );

    expect(dto).toEqual({ agentId: 'a1', status: 'failed' });
  });
});

describe('POST /agent-events — the answer', () => {
  const event = { id: 'evt-1', outcome: 'opened', incidentId: 'inc-1' };
  const response = () =>
    ({ status: jest.fn(), setHeader: jest.fn() }) as unknown as Response & {
      status: jest.Mock;
      setHeader: jest.Mock;
    };
  const request = {
    apiKey: key([ApiKeyScopeTypes.EventsWrite]),
  } as Request & { apiKey: IApiKeyData };
  const body = { agentId: 'a1', status: 'failed' } as PostAgentEventDto;

  it('answers a new event with its id, what it did and its incident (201 by default)', async () => {
    const service = {
      acceptExternal: jest.fn(async () => ({ event, duplicate: false })),
    };
    const controller = new AgentEventIngestController(
      service as unknown as AgentEventService,
    );
    const res = response();

    const answer = await controller.post(request, body, res);

    expect(answer).toEqual({
      id: 'evt-1',
      outcome: 'opened',
      incidentId: 'inc-1',
      duplicate: false,
    });
    expect(res.status).not.toHaveBeenCalled();
    expect(service.acceptExternal).toHaveBeenCalledWith(request.apiKey, body);
  });

  it('answers a retry of an event it already holds with 200 and the first id', async () => {
    const service = {
      acceptExternal: jest.fn(async () => ({ event, duplicate: true })),
    };
    const controller = new AgentEventIngestController(
      service as unknown as AgentEventService,
    );
    const res = response();

    const answer = await controller.post(request, body, res);

    expect(res.status).toHaveBeenCalledWith(HttpStatus.OK);
    expect(answer.duplicate).toBe(true);
    expect(answer.id).toBe('evt-1');
  });

  it('tells a flooding sender how long to wait', async () => {
    const service = {
      acceptExternal: jest.fn(async () => {
        throw new TooManyEventsException(40);
      }),
    };
    const controller = new AgentEventIngestController(
      service as unknown as AgentEventService,
    );
    const res = response();

    await expect(controller.post(request, body, res)).rejects.toMatchObject({
      status: 429,
    });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '40');
  });

  it('does not hand an internal error to an outside sender', async () => {
    const internal =
      'Invalid `prisma.agentEvent.create()` invocation: column "AgentEvent.dedupeKey" …';
    const service = {
      acceptExternal: jest.fn(async () => {
        throw new Error(internal);
      }),
    };
    const controller = new AgentEventIngestController(
      service as unknown as AgentEventService,
    );
    // The detail belongs in the log; keep the test output quiet about it.
    const logged = jest
      .spyOn(
        (controller as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);

    const answer = await controller
      .post(request, body, response())
      .catch((e) => e);

    expect(answer.getStatus()).toBe(500);
    expect(JSON.stringify(answer.getResponse())).not.toContain('prisma');
    expect(JSON.stringify(answer.getResponse())).not.toContain('dedupeKey');
    expect(answer.message).toBe('Could not record the event — try again');
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining(internal),
      expect.anything(),
    );
  });
});

describe('console routes — who may call them', () => {
  const rolesOf = (handler: unknown) =>
    Reflect.getMetadata(ROLES_METADATA_KEY, handler as object) as
      | UserRoleTypes[]
      | undefined;
  const readHandlers = ['listEvents', 'listIncidents', 'getDestination'].map(
    (name) => handlerOf(AgentEventController, name),
  );
  const ownerHandlers = [
    'saveDestination',
    'removeDestination',
    'testDestination',
  ].map((name) => handlerOf(AgentEventController, name));

  it('sits behind a console session and a role', () => {
    expect(Reflect.getMetadata('__guards__', AgentEventController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
  });

  it('lets owners and admins read, and nobody below them', () => {
    const guard = new RolesGuard(new Reflector());
    const as = (role: UserRoleTypes, handler: unknown) =>
      guard.canActivate(
        contextFor(handler as never, AgentEventController as never, {
          user: { sub: 'u', roles: [role] },
        }),
      );

    for (const handler of readHandlers) {
      expect(as(UserRoleTypes.Owner, handler)).toBe(true);
      expect(as(UserRoleTypes.Admin, handler)).toBe(true);
      expect(() => as(UserRoleTypes.User, handler)).toThrow(ForbiddenException);
      expect(() => as(UserRoleTypes.Agent, handler)).toThrow(
        ForbiddenException,
      );
    }
  });

  it('keeps the destination — set, remove, test — for the owner', () => {
    const guard = new RolesGuard(new Reflector());
    for (const handler of ownerHandlers) {
      expect(rolesOf(handler)).toEqual([UserRoleTypes.Owner]);
      expect(() =>
        guard.canActivate(
          contextFor(handler as never, AgentEventController as never, {
            user: { sub: 'u', roles: [UserRoleTypes.Admin] },
          }),
        ),
      ).toThrow(ForbiddenException);
    }
  });
});

describe('the notification destination', () => {
  function harness(stored: INotificationDestination | null = null) {
    let destination = stored;
    const gateway = {
      getDestination: jest.fn(async () => destination),
      saveDestination: jest.fn(
        async (input: {
          kind: 'webhook' | 'bot';
          webhookUrl: string | null;
          botToken: string | null;
          channelId: string | null;
          hint: string;
          updatedBy: string;
        }) => {
          destination = {
            ...input,
            updatedAt: new Date('2026-10-06T10:00:00Z'),
            lastDeliveryAt: null,
            lastDeliveryOk: null,
            lastDeliveryError: null,
          };
          return destination;
        },
      ),
      removeDestination: jest.fn(async () => {
        destination = null;
      }),
      recordDelivery: jest.fn(async () => undefined),
    };
    const notifier = { send: jest.fn(async () => ({ ok: true })) };
    const bot = {
      post: jest.fn(async () => ({ ok: true, ts: '1.1' })),
      update: jest.fn(async () => ({ ok: true })),
      setReaction: jest.fn(async () => ({ ok: true })),
    };
    const destinations = new NotificationDestinationService(
      gateway as unknown as IAgentEventGateway,
      notifier as unknown as INotifier,
      bot as unknown as ISlackBotNotifier,
      { getEnvironment: async () => null } as unknown as IInfraConfigGateway,
      { liveCount: async () => 1 } as never,
    );
    const controller = new AgentEventController(
      {} as AgentEventService,
      destinations,
      openAccess(),
    );
    return { controller, gateway, notifier, bot };
  }
  const owner = {
    user: { sub: 'user-1', roles: [UserRoleTypes.Owner] },
  } as never;

  it('says nothing is set on a fresh install', async () => {
    const { controller } = harness();

    expect(await controller.getDestination()).toMatchObject({
      configured: false,
      kind: null,
      lastDelivery: null,
    });
    expect(await controller.getDestination()).not.toHaveProperty('hint');
  });

  it('never hands the address back — not on save, not on read', async () => {
    const { controller, gateway } = harness();

    const saved = await controller.saveDestination(
      { kind: 'webhook', webhookUrl: ADDRESS },
      owner,
    );
    const read = await controller.getDestination();

    for (const answer of [saved, read]) {
      const text = JSON.stringify(answer);
      expect(text).not.toContain('SECRETSECRET');
      expect(text).not.toContain('hooks.slack.com');
      expect(text).not.toContain('webhookUrl');
      // CLEAN-275: not even the last four characters of the secret.
      expect(text).not.toContain('CRET');
      expect(answer).not.toHaveProperty('hint');
    }
    expect(saved).toMatchObject({
      configured: true,
      kind: 'webhook',
      updatedBy: 'user-1',
    });
    // Nothing of the secret is kept beside it to be shown later.
    expect(gateway.saveDestination).toHaveBeenCalledWith(
      expect.objectContaining({ hint: '' }),
    );
  });

  it.each([
    ['not a URL', 'slack please'],
    ['plain http', 'http://hooks.slack.com/services/T/B/x'],
    ['another host', 'https://example.com/services/T/B/x'],
    [
      'a host that only starts like Slack',
      'https://hooks.slack.com.evil.example/services/T/B/x',
    ],
    [
      'an address inside the cluster',
      'https://ranch-api.platform.svc:3000/agent-events',
    ],
    ['Slack, but not a webhook', 'https://hooks.slack.com/triggers/T/1/x'],
  ])('refuses %s and stores nothing', async (_what, url) => {
    const { controller, gateway } = harness();

    await expect(
      controller.saveDestination({ kind: 'webhook', webhookUrl: url }, owner),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(gateway.saveDestination).not.toHaveBeenCalled();
  });

  it('sends a test, reports the outcome and records it', async () => {
    const { controller, gateway, notifier } = harness();
    await controller.saveDestination(
      { kind: 'webhook', webhookUrl: ADDRESS },
      owner,
    );

    expect(await controller.testDestination()).toEqual({
      delivered: true,
      error: null,
    });

    expect(notifier.send).toHaveBeenCalledWith(
      ADDRESS,
      expect.objectContaining({
        text: expect.stringContaining('Test notification'),
      }),
    );
    expect(gateway.recordDelivery).toHaveBeenCalledWith(
      expect.any(Date),
      true,
      null,
    );
  });

  it('reports a failed test with what the destination answered', async () => {
    const { controller, notifier } = harness();
    await controller.saveDestination(
      { kind: 'webhook', webhookUrl: ADDRESS },
      owner,
    );
    notifier.send.mockResolvedValueOnce({
      ok: false,
      retryable: false,
      error: 'Slack answered 404: no_service',
    } as never);

    expect(await controller.testDestination()).toEqual({
      delivered: false,
      error: 'Slack answered 404: no_service',
    });
  });

  it('refuses to test when nothing is set', async () => {
    const { controller } = harness();

    await expect(controller.testDestination()).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('says whether messages can link to the console', async () => {
    const before = process.env.ADMIN_URL;
    const { controller } = harness();
    try {
      delete process.env.ADMIN_URL;
      delete process.env.ADMIN_BASE_URL;
      expect((await controller.getDestination()).consoleLinks).toBe(false);
      process.env.ADMIN_URL = 'https://admin.ranch.example/';
      expect((await controller.getDestination()).consoleLinks).toBe(true);
    } finally {
      if (before === undefined) delete process.env.ADMIN_URL;
      else process.env.ADMIN_URL = before;
    }
  });
});

describe('GET /agent-incidents', () => {
  it('answers each incident with its state, witnesses and deliveries', async () => {
    const opened = new Date('2026-10-06T21:00:00Z');
    const service = {
      listIncidents: jest.fn(async () => ({
        items: [
          {
            id: 'inc-1',
            agentId: 'a1',
            agentName: 'Support Bot',
            open: true,
            status: 'failed',
            reason: 'OOMKilled',
            ranchWitnessed: true,
            openedAt: opened,
            lastFailureAt: opened,
            upSince: null,
            closedAt: null,
            resolution: null,
            witnesses: ['Ranch', 'cluster-watcher'],
            eventCount: 3,
            notifications: [
              {
                kind: 'opened',
                status: 'sent',
                attempts: 1,
                sentAt: opened,
                lastError: null,
              },
            ],
          },
        ],
        nextCursor: 'next',
      })),
    };
    const controller = new AgentEventController(
      service as unknown as AgentEventService,
      {} as NotificationDestinationService,
      openAccess(),
    );

    const page = await controller.listIncidents({
      agentId: 'a1',
      state: 'open',
    });

    expect(service.listIncidents).toHaveBeenCalledWith({
      agentId: 'a1',
      state: 'open',
      limit: 50,
      before: undefined,
    });
    expect(page.nextCursor).toBe('next');
    expect(page.items[0]).toMatchObject({
      state: 'open',
      witnesses: ['Ranch', 'cluster-watcher'],
      eventCount: 3,
    });
    expect(page.items[0]).not.toHaveProperty('open');
  });
});

// ── The bot kind (CLEAN-165) ─────────────────────────────────────────────

describe('PUT /agent-events/destination — what it accepts', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: false,
  });
  const meta: ArgumentMetadata = {
    type: 'body',
    metatype: SaveNotificationDestinationDto,
  };
  const messagesOf = async (body: unknown): Promise<string> => {
    try {
      await pipe.transform(body, meta);
      return '';
    } catch (e) {
      return (
        (e as BadRequestException).getResponse() as { message: string[] }
      ).message.join(' ');
    }
  };

  it('takes a webhook body and a bot body', async () => {
    expect(await messagesOf({ kind: 'webhook', webhookUrl: ADDRESS })).toBe('');
    expect(
      await messagesOf({
        kind: 'bot',
        botToken: 'xoxb-1234-5678-abcDEF',
        channelId: 'C0123456789',
      }),
    ).toBe('');
  });

  it('wants the kind, and only that kind’s fields', async () => {
    expect(await messagesOf({ webhookUrl: ADDRESS })).toContain('kind');
    expect(await messagesOf({ kind: 'webhook' })).toContain('webhookUrl');
    expect(
      await messagesOf({ kind: 'bot', channelId: 'C0123456789' }),
    ).toContain('botToken');
    expect(await messagesOf({ kind: 'bot', botToken: 'xoxb-1' })).toContain(
      'channelId',
    );
    // A webhook body is not asked for the bot's fields.
    expect(
      await messagesOf({ kind: 'webhook', webhookUrl: ADDRESS }),
    ).not.toContain('botToken');
  });

  it('refuses a user token and says which token is needed', async () => {
    const message = await messagesOf({
      kind: 'bot',
      botToken: 'xoxp-1234-5678',
      channelId: 'C0123456789',
    });

    expect(message).toContain('bot token (xoxb-…) is needed');
  });

  it('refuses a channel name where the id belongs', async () => {
    const message = await messagesOf({
      kind: 'bot',
      botToken: 'xoxb-1234-5678',
      channelId: '#alerts',
    });

    expect(message).toContain('channel id');
    expect(message).toContain('About');
  });
});

describe('the bot destination', () => {
  const TOKEN = 'xoxb-1234-5678-SECRETSECRET';
  const CHANNEL = 'C0123456789';

  function harness() {
    let destination: INotificationDestination | null = null;
    const gateway = {
      getDestination: jest.fn(async () => destination),
      saveDestination: jest.fn(
        async (input: {
          kind: 'webhook' | 'bot';
          webhookUrl: string | null;
          botToken: string | null;
          channelId: string | null;
          hint: string;
          updatedBy: string;
        }) => {
          destination = {
            ...input,
            updatedAt: new Date('2026-10-14T10:00:00Z'),
            lastDeliveryAt: null,
            lastDeliveryOk: null,
            lastDeliveryError: null,
          };
          return destination;
        },
      ),
      removeDestination: jest.fn(async () => {
        destination = null;
      }),
      recordDelivery: jest.fn(async () => undefined),
    };
    const notifier = { send: jest.fn(async () => ({ ok: true })) };
    const bot = {
      post: jest.fn(async () => ({ ok: true, ts: '1.1' })),
      update: jest.fn(async () => ({ ok: true })),
      setReaction: jest.fn(async () => ({ ok: true })),
    };
    const destinations = new NotificationDestinationService(
      gateway as unknown as IAgentEventGateway,
      notifier as unknown as INotifier,
      bot as unknown as ISlackBotNotifier,
      { getEnvironment: async () => null } as unknown as IInfraConfigGateway,
      { liveCount: async () => 1 } as never,
    );
    const controller = new AgentEventController(
      {} as AgentEventService,
      destinations,
      openAccess(),
    );
    return { controller, gateway, notifier, bot };
  }
  const owner = {
    user: { sub: 'user-1', roles: [UserRoleTypes.Owner] },
  } as never;

  it('saves the token and the channel, hands back the kind and the channel — never the token, not even a hint of it', async () => {
    const { controller, gateway } = harness();

    const saved = await controller.saveDestination(
      { kind: 'bot', botToken: TOKEN, channelId: CHANNEL },
      owner,
    );
    const read = await controller.getDestination();

    for (const answer of [saved, read]) {
      const text = JSON.stringify(answer);
      expect(text).not.toContain('SECRETSECRET');
      expect(text).not.toContain('xoxb');
      expect(text).not.toContain('botToken');
      // CLEAN-275: not even the last four characters of the token.
      expect(text).not.toContain('CRET');
      expect(answer).not.toHaveProperty('hint');
    }
    expect(saved).toMatchObject({
      configured: true,
      kind: 'bot',
      channelId: CHANNEL,
      updatedBy: 'user-1',
    });
    expect(gateway.saveDestination).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'bot', webhookUrl: null, hint: '' }),
    );
  });

  it('drops the webhook address when the owner switches to the bot, and the token when switching back', async () => {
    const { controller, gateway } = harness();

    await controller.saveDestination(
      { kind: 'webhook', webhookUrl: ADDRESS },
      owner,
    );
    await controller.saveDestination(
      { kind: 'bot', botToken: TOKEN, channelId: CHANNEL },
      owner,
    );
    expect(gateway.saveDestination).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'bot', webhookUrl: null }),
    );

    await controller.saveDestination(
      { kind: 'webhook', webhookUrl: ADDRESS },
      owner,
    );
    expect(gateway.saveDestination).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'webhook',
        botToken: null,
        channelId: null,
      }),
    );
    expect(await controller.getDestination()).toMatchObject({
      kind: 'webhook',
      channelId: null,
    });
  });

  it.each([
    ['a user token', 'xoxp-1234-5678', CHANNEL, 'bot token (xoxb-…) is needed'],
    ['a webhook address', ADDRESS, CHANNEL, 'xoxb-'],
    ['a channel name', TOKEN, '#alerts', 'channel id'],
  ])(
    'refuses %s and stores nothing',
    async (_what, botToken, channelId, words) => {
      const { controller, gateway } = harness();

      await expect(
        controller.saveDestination({ kind: 'bot', botToken, channelId }, owner),
      ).rejects.toMatchObject({ message: expect.stringContaining(words) });
      expect(gateway.saveDestination).not.toHaveBeenCalled();
    },
  );

  it('sends the test through the bot: a plain post, no thread, and records the outcome', async () => {
    const { controller, gateway, bot, notifier } = harness();
    await controller.saveDestination(
      { kind: 'bot', botToken: TOKEN, channelId: CHANNEL },
      owner,
    );

    expect(await controller.testDestination()).toEqual({
      delivered: true,
      error: null,
    });

    expect(notifier.send).not.toHaveBeenCalled();
    expect(bot.post).toHaveBeenCalledWith(
      { token: TOKEN, channelId: CHANNEL },
      expect.objectContaining({
        text: expect.stringContaining('Test notification'),
      }),
    );
    expect(gateway.recordDelivery).toHaveBeenCalledWith(
      expect.any(Date),
      true,
      null,
    );
  });

  it('reports a failed test in the words the owner needs', async () => {
    const { controller, bot } = harness();
    await controller.saveDestination(
      { kind: 'bot', botToken: TOKEN, channelId: CHANNEL },
      owner,
    );
    bot.post.mockResolvedValueOnce({
      ok: false,
      retryable: false,
      error: 'The bot is not in the channel — invite it (/invite @<the bot>)',
    } as never);

    expect(await controller.testDestination()).toEqual({
      delivered: false,
      error: 'The bot is not in the channel — invite it (/invite @<the bot>)',
    });
  });
});
