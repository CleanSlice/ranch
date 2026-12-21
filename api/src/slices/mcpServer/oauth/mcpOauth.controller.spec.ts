import 'reflect-metadata';
import {
  BadGatewayException,
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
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
import {
  OutsideAddressRefused,
  checkOutsideAddressShape,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import { McpOauthController } from './mcpOauth.controller';
import {
  McpOauthCallbackForbidden,
  McpOauthCallbackRefused,
} from './domain/mcpOauthCallbackRefusal';

/**
 * RANCH-79, A35. The callback page is public: whoever holds a link to it
 * reads it. It repeats a rejection only when this API worded it for the
 * person signing in. A remote server's answer, an address the rule refused
 * and anything unexpected are logged and shown as one fixed sentence.
 */
const MARKER = 'MARKER-7f3a-remote-words';
const GENERIC = 'Please try connecting again from the chat.';

/** The refusal the rule itself throws for this address. */
function refusalOf(address: string): OutsideAddressRefused {
  try {
    checkOutsideAddressShape(address, {
      internalHosts: [],
      runFromSource: false,
    });
  } catch (e) {
    if (e instanceof OutsideAddressRefused) return e;
  }
  throw new Error('the rule passed an address this spec needs refused');
}

function page(handleCallback: jest.Mock) {
  const controller = new McpOauthController(
    { handleCallback } as never,
    {} as never,
  );
  const status = jest.fn();
  const send = jest.fn();
  const res = { status, send, setHeader: jest.fn() } as unknown as Response;
  return {
    open: async (code = 'code-1', state = 'state-1') => {
      await controller.callback('srv-1', code, state, res);
      return String((send.mock.calls[0] as unknown[])[0]);
    },
    status,
  };
}

describe('McpOauthController.callback — what the public page says (RANCH-79)', () => {
  it('does not repeat what a remote server answered', async () => {
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          new BadGatewayException(`Token exchange failed (500): ${MARKER}`),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).not.toContain('Token exchange failed');
    expect(html).toContain('Connection failed');
    expect(html).toContain(GENERIC);
    expect(p.status).toHaveBeenCalledWith(400);
  });

  it('does not repeat a 400 that some other part of the API worded', async () => {
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          new BadRequestException(`The public API URL is ${MARKER}`),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).toContain(GENERIC);
  });

  it('does not name a host the address rule refused', async () => {
    const refused = refusalOf('https://tools.internal/token');
    const p = page(
      jest
        .fn()
        .mockRejectedValue(
          outsideAddressRefusal(refused, 'Token exchange is not possible. '),
        ),
    );

    const html = await p.open();

    expect(html).not.toContain('tools.internal');
    expect(html).not.toContain('Internal hosts');
    expect(html).toContain(GENERIC);
  });

  it('does not repeat an error nobody worded', async () => {
    const p = page(jest.fn().mockRejectedValue(new Error(`boom ${MARKER}`)));

    const html = await p.open();

    expect(html).not.toContain(MARKER);
    expect(html).toContain(GENERIC);
  });

  it('still says why a sign-in this API refused was refused', async () => {
    const expired = page(
      jest
        .fn()
        .mockRejectedValue(
          new McpOauthCallbackRefused('OAuth handshake expired — start again'),
        ),
    );
    expect(await expired.open()).toContain(
      'OAuth handshake expired — start again',
    );

    const forbidden = page(
      jest
        .fn()
        .mockRejectedValue(
          new McpOauthCallbackForbidden('Only the Owner connects this agent.'),
        ),
    );
    expect(await forbidden.open()).toContain(
      'Only the Owner connects this agent.',
    );
    expect(forbidden.status).toHaveBeenCalledWith(400);
  });

  it('keeps the kinds of the two worded rejections', () => {
    expect(new McpOauthCallbackRefused('x')).toBeInstanceOf(
      BadRequestException,
    );
    expect(new McpOauthCallbackForbidden('x')).toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('says a code or a state is missing, and asks the service nothing', async () => {
    const handleCallback = jest.fn();
    const p = page(handleCallback);

    const html = await p.open('', 'state-1');

    expect(html).toContain('Missing code or state');
    expect(handleCallback).not.toHaveBeenCalled();
  });

  it('shows the connected page and passes the return address on', async () => {
    const p = page(
      jest.fn().mockResolvedValue({
        agentId: 'agent-1',
        serverName: 'Docs Helper',
        subject: 'user-1',
        redirectBack: 'https://console.example.com/agents/agent-1',
      }),
    );

    const html = await p.open();

    expect(html).toContain('Connected to Docs Helper');
    expect(html).toContain('https://console.example.com/agents/agent-1');
    expect(p.status).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79, A8, step A. `start` and `status` are the runtime's: the agent
 * whose store receives the token, and the person whose token it will be,
 * came from the request. With the agent's own token the agent is the
 * token's, and a subject that is a person is the one its acting token
 * proves; a channel sender (a messenger id, a share link's client id) is no
 * account and passes as before. With the hub key alone the request is still
 * believed, until the runtimes that are running have been replaced.
 */
const HUB_KEY = 'hub-key-of-this-installation';
const OWNER = 'owner-account-id';
const ADMIN = 'admin-account-id';

function runtimeDoor() {
  const acting = makeActingParty();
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
    new StartReportService(),
    acting.service,
  );
  const guard = new AgentServiceGuard(check);
  const start = jest.fn((input: { subject?: string }) =>
    Promise.resolve({
      authorizationUrl: 'https://login.example.com/authorize',
      subject: input.subject,
    }),
  );
  const status = jest.fn(() =>
    Promise.resolve({ connected: false, scope: null }),
  );
  const runtimeRefusal = jest.fn(() => Promise.resolve(null));
  const controller = new McpOauthController(
    { start, status, runtimeRefusal } as never,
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

  const guardsOf = (handler: unknown): string[] =>
    (
      (Reflect.getMetadata(GUARDS_METADATA, handler as object) as
        | unknown[]
        | undefined) ?? []
    ).map((g) => (g as { name: string }).name);

  /** A request that has passed the guard the route declares. */
  const through = async (
    handler: unknown,
    named: { body?: object; query?: object },
    credentials: { token?: string; acting?: string },
  ): Promise<Request> => {
    expect(guardsOf(handler)).toEqual(['AgentServiceGuard']);
    const req = {
      method: 'POST',
      route: { path: '/mcp-servers/:serverId/oauth/start' },
      headers: {
        'x-bridle-api-key': HUB_KEY,
        ...(credentials.token
          ? { authorization: `Bearer ${credentials.token}` }
          : {}),
        ...(credentials.acting
          ? { [ACTING_TOKEN_HEADER]: credentials.acting }
          : {}),
      },
      params: { serverId: 'srv-1' },
      body: named.body ?? {},
      query: named.query ?? {},
    } as unknown as Request;
    await guard.canActivate({
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext);
    return req;
  };

  const startAs = async (
    dto: { agentId: string; subject?: string },
    credentials: { token?: string; acting?: string },
  ) => {
    const handler = Object.getOwnPropertyDescriptor(
      McpOauthController.prototype,
      'start',
    )?.value as unknown;
    const req = await through(handler, { body: dto }, credentials);
    return controller.start('srv-1', dto, req);
  };
  const statusAs = async (
    query: { agentId: string; subject?: string },
    credentials: { token?: string; acting?: string },
  ) => {
    const handler = Object.getOwnPropertyDescriptor(
      McpOauthController.prototype,
      'status',
    )?.value as unknown;
    const req = await through(handler, { query }, credentials);
    return controller.status('srv-1', query.agentId, query.subject, req);
  };

  return {
    start,
    status,
    runtimeRefusal,
    owner,
    admin,
    agentToken,
    actingFor,
    startAs,
    statusAs,
  };
}

const refusalCode = async (call: Promise<unknown>): Promise<unknown> => {
  try {
    await call;
  } catch (e) {
    if (e instanceof ForbiddenException) {
      return (e.getResponse() as { code?: string }).code;
    }
    throw e;
  }
  return 'let in';
};

describe('McpOauthController — whose sign-in a runtime starts (RANCH-79, A8)', () => {
  it('refuses a start for another agent than the token’s', async () => {
    const d = runtimeDoor();

    expect(
      await refusalCode(
        d.startAs({ agentId: 'agent-b' }, { token: d.agentToken('agent-a') }),
      ),
    ).toBe('AGENT_NOT_YOURS');
    expect(d.start).not.toHaveBeenCalled();
  });

  it('refuses a status of another agent than the token’s', async () => {
    const d = runtimeDoor();

    expect(
      await refusalCode(
        d.statusAs({ agentId: 'agent-b' }, { token: d.agentToken('agent-a') }),
      ),
    ).toBe('AGENT_NOT_YOURS');
    expect(d.status).not.toHaveBeenCalled();
  });

  it('starts for the person the acting token proves, under either form of their id', async () => {
    const d = runtimeDoor();
    const credentials = {
      token: d.agentToken(),
      acting: await d.actingFor(d.owner),
    };

    await d.startAs({ agentId: 'agent-a', subject: OWNER }, credentials);
    await d.startAs({ agentId: 'agent-a', subject: 'admin' }, credentials);

    expect(d.start.mock.calls.map(([input]) => input.subject)).toEqual([
      OWNER,
      'admin',
    ]);
  });

  it('refuses a subject that is another person than the acting token proves', async () => {
    const d = runtimeDoor();
    const credentials = {
      token: d.agentToken(),
      acting: await d.actingFor(d.admin),
    };

    for (const subject of [OWNER, 'admin']) {
      expect(
        await refusalCode(
          d.startAs({ agentId: 'agent-a', subject }, credentials),
        ),
      ).toBe('PERSON_NOT_PROVEN');
      expect(
        await refusalCode(
          d.statusAs({ agentId: 'agent-a', subject }, credentials),
        ),
      ).toBe('PERSON_NOT_PROVEN');
    }
    expect(d.start).not.toHaveBeenCalled();
    expect(d.status).not.toHaveBeenCalled();
    // The Ranch assistant's rule is asked about a person only once the
    // person is proven.
    expect(d.runtimeRefusal).not.toHaveBeenCalled();
  });

  it('refuses a person’s id that comes with no acting token', async () => {
    const d = runtimeDoor();
    const credentials = { token: d.agentToken() };

    for (const subject of [ADMIN, 'admin']) {
      expect(
        await refusalCode(
          d.startAs({ agentId: 'agent-a', subject }, credentials),
        ),
      ).toBe('PERSON_NOT_PROVEN');
      expect(
        await refusalCode(
          d.statusAs({ agentId: 'agent-a', subject }, credentials),
        ),
      ).toBe('PERSON_NOT_PROVEN');
    }
    expect(d.start).not.toHaveBeenCalled();
    expect(d.status).not.toHaveBeenCalled();
  });

  it('lets a channel sender and an agent-wide connection through with the agent’s token alone', async () => {
    const d = runtimeDoor();
    const credentials = { token: d.agentToken() };

    await d.startAs(
      { agentId: 'agent-a', subject: 'tg:10000001' },
      credentials,
    );
    await d.startAs({ agentId: 'agent-a' }, credentials);
    await d.statusAs(
      { agentId: 'agent-a', subject: 'tg:10000001' },
      credentials,
    );
    await d.statusAs({ agentId: 'agent-a' }, credentials);

    expect(d.start.mock.calls.map(([input]) => input.subject)).toEqual([
      'tg:10000001',
      undefined,
    ]);
    expect(d.status.mock.calls).toEqual([
      ['srv-1', 'agent-a', 'tg:10000001'],
      ['srv-1', 'agent-a', undefined],
    ]);
  });

  it('refuses a runtime that sends the hub key alone', async () => {
    const d = runtimeDoor();

    await expect(
      d.startAs({ agentId: 'agent-b', subject: 'admin' }, {}),
    ).rejects.toMatchObject({ response: { code: 'AGENT_TOKEN_REQUIRED' } });
    await expect(
      d.statusAs({ agentId: 'agent-b', subject: OWNER }, {}),
    ).rejects.toMatchObject({ response: { code: 'AGENT_TOKEN_REQUIRED' } });

    expect(d.start).not.toHaveBeenCalled();
    expect(d.status).not.toHaveBeenCalled();
  });

  it('keeps the Ranch assistant’s own rule after the person is proven', async () => {
    const d = runtimeDoor();
    d.runtimeRefusal.mockResolvedValueOnce(
      'Ranch is the Ranch assistant. Only the Owner can connect a tool server on it.' as never,
    );

    await expect(
      d.startAs(
        { agentId: 'agent-a', subject: ADMIN },
        { token: d.agentToken(), acting: await d.actingFor(d.admin) },
      ),
    ).rejects.toThrow('Only the Owner can connect a tool server on it.');
    expect(d.start).not.toHaveBeenCalled();
  });
});
