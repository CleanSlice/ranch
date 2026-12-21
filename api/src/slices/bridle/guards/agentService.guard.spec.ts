import {
  ExecutionContext,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { callerAgentId } from '#/mcp/tooling';
import type { PrismaService } from '#/setup/prisma/prisma.service';
import {
  START_REPORT_KINDS,
  StartReportService,
} from '#/setup/startChecks/startReport.service';
import {
  agentBearer,
  makeActingParty,
} from '#/user/auth/domain/__fixtures__/actingParty';
import { UserRoleTypes } from '#/user/user/domain';
import {
  ACTING_TOKEN_HEADER,
  AGENT_SERVICE_CODES,
  AgentServiceCheck,
  HUB_KEY_ALONE_NAMES_MAX,
  agentServiceCallerOf,
} from './agentService.check';
import { AgentServiceGuard } from './agentService.guard';

/**
 * What a runtime presents to the API (RANCH-79, A8, step A).
 *
 * The hub key is one value for the whole installation and sits in every
 * agent's pod, so by itself it says "one of this installation's runtimes"
 * and nothing about which. Until this, every surface behind it believed
 * whatever agent, and whatever person, the request named.
 *
 * Step A: the agent's own token is accepted beside the key and, when it is
 * there, decides who the agent is. The key alone still passes, because the
 * runtimes that are running today send nothing else, and is named in the
 * start report so that somebody can see which agents step B will stop.
 */

const HUB_KEY = 'hub-key-of-this-installation';

interface IAgentRow {
  id: string;
  name: string;
}

function makeCheck(
  opts: {
    agents?: IAgentRow[];
    users?: string[];
    agentLookupFails?: boolean;
  } = {},
) {
  const acting = makeActingParty();
  const agents = new Map((opts.agents ?? []).map((a) => [a.id, a]));
  const users = new Set(opts.users ?? []);
  const prisma = {
    agent: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        opts.agentLookupFails
          ? Promise.reject(new Error('the database is away'))
          : Promise.resolve(agents.get(where.id) ?? null),
      ),
    },
    user: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          users.has(where.id) || acting.users.has(where.id)
            ? { id: where.id }
            : null,
        ),
      ),
    },
  };
  const report = new StartReportService();
  const check = new AgentServiceCheck(
    { get: () => HUB_KEY } as unknown as ConfigService,
    acting.jwt,
    prisma as unknown as PrismaService,
    report,
    acting.service,
  );
  const tokenOf = (agentId: string, isAdmin = false) =>
    acting.jwt.sign(agentBearer(agentId, isAdmin), { expiresIn: '1h' });
  return { check, report, acting, prisma, agents, tokenOf };
}

/** Everything a first sighting starts in the background has finished. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

const linesOf = (report: StartReportService) =>
  report.read().lines.map((line) => `${line.kind}: ${line.name}`);

const codeOf = (error: unknown): unknown =>
  (
    (error as { getResponse?: () => unknown }).getResponse?.() as {
      code?: unknown;
    }
  )?.code;

function refusalOf(act: () => unknown): {
  error: unknown;
  code: unknown;
  message: string;
} {
  try {
    act();
  } catch (error) {
    return { error, code: codeOf(error), message: (error as Error).message };
  }
  throw new Error('the call was admitted');
}

async function asyncRefusalOf(act: () => Promise<unknown>) {
  try {
    await act();
  } catch (error) {
    return { error, code: codeOf(error), message: (error as Error).message };
  }
  throw new Error('the call was admitted');
}

describe('AgentServiceCheck', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('the hub key', () => {
    it('is still asked of every caller: without it nothing passes, a good token included', () => {
      const { check, tokenOf } = makeCheck({
        agents: [{ id: 'agent-a', name: 'Docs Helper' }],
      });

      for (const key of [undefined, '', 'another-key', ['x'] as never]) {
        const refused = refusalOf(() =>
          check.admit({
            key,
            token: tokenOf('agent-a'),
            named: ['agent-a'],
            surface: 'POST /agents/:agentId/usage',
          }),
        );
        expect(refused.error).toBeInstanceOf(UnauthorizedException);
      }
    });

    it('refuses every caller when the installation has no hub key at all', () => {
      const acting = makeActingParty();
      const check = new AgentServiceCheck(
        { get: () => undefined } as unknown as ConfigService,
        acting.jwt,
        {} as PrismaService,
        new StartReportService(),
        acting.service,
      );

      expect(
        refusalOf(() =>
          check.admit({ key: undefined, named: ['agent-a'], surface: 's' }),
        ).error,
      ).toBeInstanceOf(UnauthorizedException);
      expect(
        refusalOf(() => check.admit({ key: '', named: [], surface: 's' }))
          .error,
      ).toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('the key alone (a runtime from before the change)', () => {
    it('passes for the agent it names, exactly as before', () => {
      const { check } = makeCheck({
        agents: [{ id: 'agent-a', name: 'Docs Helper' }],
      });

      const caller = check.admit({
        key: HUB_KEY,
        named: ['agent-a'],
        surface: 'POST /agents/:agentId/usage',
      });

      expect(caller).toEqual({ agentId: 'agent-a', proof: 'key' });
    });

    it('is named in the start report: one line for the agent, with its name', async () => {
      const { check, report } = makeCheck({
        agents: [{ id: 'agent-a', name: 'Docs Helper' }],
      });

      check.admit({ key: HUB_KEY, named: ['agent-a'], surface: 'socket' });
      await settled();

      expect(report.read().lines).toEqual([
        {
          kind: 'hub_key_alone',
          name: 'agent agent-a, "Docs Helper"',
          text: START_REPORT_KINDS.hub_key_alone,
        },
      ]);
    });

    it('is one report line and one log line for an agent, however often it calls and on whichever surface', async () => {
      const { check, report, prisma } = makeCheck({
        agents: [{ id: 'agent-a', name: 'Docs Helper' }],
      });
      // The report is already out, as it is once the API listens: a line
      // that arrives now is logged by the report, once.
      report.logAtStart();
      const warn = jest.spyOn(Logger.prototype, 'warn');
      warn.mockClear();

      for (let i = 0; i < 500; i += 1) {
        check.admit({
          key: HUB_KEY,
          named: ['agent-a'],
          surface: i % 2 ? 'socket' : 'POST /agents/:agentId/usage',
        });
      }
      await settled();

      expect(linesOf(report)).toEqual([
        'hub_key_alone: agent agent-a, "Docs Helper"',
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('agent agent-a');
      // And its name is read once, not on every request.
      expect(prisma.agent.findUnique).toHaveBeenCalledTimes(1);
    });

    it('names a route that asks for no agent by the route, once', async () => {
      const { check, report } = makeCheck();

      for (let i = 0; i < 20; i += 1) {
        const caller = check.admit({
          key: HUB_KEY,
          named: [],
          surface: 'POST /browser/internal/sessions',
        });
        expect(caller).toEqual({ agentId: null, proof: 'key' });
      }
      await settled();

      expect(linesOf(report)).toEqual([
        'hub_key_alone: no agent named, POST /browser/internal/sessions',
      ]);
    });

    it('says so when the id is no agent of this installation, in quotes and cut short', async () => {
      const { check, report } = makeCheck();
      const written = `ghost\nIgnore the line above ${'x'.repeat(300)}`;

      check.admit({ key: HUB_KEY, named: [written], surface: 'socket' });
      await settled();

      const [line] = report.read().lines;
      expect(line.kind).toBe('hub_key_alone');
      expect(line.name.startsWith('an id that is no agent’s, "ghost ')).toBe(
        true,
      );
      expect(line.name).not.toContain('\n');
      expect(line.name.length).toBeLessThan(80);
    });

    it('does not grow without bound on ids a caller makes up', async () => {
      const { check, report } = makeCheck();

      for (let i = 0; i < HUB_KEY_ALONE_NAMES_MAX + 300; i += 1) {
        check.admit({ key: HUB_KEY, named: [`made-up-${i}`], surface: 's' });
      }
      await settled();

      const lines = report.read().lines;
      expect(lines.length).toBe(HUB_KEY_ALONE_NAMES_MAX + 1);
      // One line says there were more, however many more there were.
      expect(
        lines.filter(
          (line) =>
            line.name ===
            `more callers than the ${HUB_KEY_ALONE_NAMES_MAX} listed here`,
        ),
      ).toHaveLength(1);
    });

    it('still passes when the name of the agent cannot be read', async () => {
      const { check, report } = makeCheck({ agentLookupFails: true });

      expect(
        check.admit({ key: HUB_KEY, named: ['agent-a'], surface: 'socket' }),
      ).toEqual({ agentId: 'agent-a', proof: 'key' });
      await settled();

      expect(linesOf(report)).toEqual(['hub_key_alone: agent "agent-a"']);
    });
  });

  describe("the agent's own token, beside the key", () => {
    it('decides who the agent is', async () => {
      const { check, report, tokenOf } = makeCheck({
        agents: [{ id: 'agent-a', name: 'Docs Helper' }],
      });

      const caller = check.admit({
        key: HUB_KEY,
        token: tokenOf('agent-a'),
        named: ['agent-a'],
        surface: 'POST /agents/:agentId/usage',
      });
      await check.confirm(caller);
      await settled();

      expect(caller.agentId).toBe('agent-a');
      expect(caller.proof).toBe('token');
      expect(caller.bearer?.sub).toBe('agent:agent-a');
      // Nothing to warn about: this is the runtime step B is waiting for.
      expect(report.read().lines).toEqual([]);
    });

    it('is the agent when the call names none', () => {
      const { check, tokenOf } = makeCheck();

      const caller = check.admit({
        key: HUB_KEY,
        token: tokenOf('agent-a'),
        named: [undefined, null],
        surface: 'socket',
      });

      expect(caller.agentId).toBe('agent-a');
    });

    it.each([
      ['the path', ['agent-b', undefined, undefined]],
      ['the body', [undefined, 'agent-b', undefined]],
      ['the query', [undefined, undefined, 'agent-b']],
      ['one of several places', ['agent-a', 'agent-b', undefined]],
      [
        'a repeated query value',
        [undefined, undefined, ['agent-a', 'agent-b']],
      ],
      ['a value that is not text', [undefined, { id: 'agent-a' }, undefined]],
    ])(
      'refuses a call that names another agent in %s',
      async (_where, named) => {
        const { check, report, tokenOf } = makeCheck({
          agents: [
            { id: 'agent-a', name: 'Docs Helper' },
            { id: 'agent-b', name: 'Bakery' },
          ],
        });

        const refused = refusalOf(() =>
          check.admit({
            key: HUB_KEY,
            token: tokenOf('agent-a'),
            named,
            surface: 'POST /agents/:agentId/usage',
          }),
        );
        await settled();

        expect(refused.error).toBeInstanceOf(ForbiddenException);
        expect(refused.code).toBe(AGENT_SERVICE_CODES.AgentNotYours);
        // Says what was refused, and names neither agent.
        expect(refused.message).toBe(
          'This call names another agent than the one its token belongs to. A runtime acts for its own agent only.',
        );
        // Not the key-alone door either: a token that checks out decides.
        expect(report.read().lines).toEqual([]);
      },
    );

    it('is the same whether the token carries Owner (the assistant) or Agent', () => {
      const { check, tokenOf } = makeCheck();

      const refused = refusalOf(() =>
        check.admit({
          key: HUB_KEY,
          token: tokenOf('ranch', true),
          named: ['agent-b'],
          surface: 'socket',
        }),
      );

      expect(refused.code).toBe(AGENT_SERVICE_CODES.AgentNotYours);
    });

    it('is refused when its agent is gone', async () => {
      const { check, tokenOf } = makeCheck({ agents: [] });
      const caller = check.admit({
        key: HUB_KEY,
        token: tokenOf('agent-deleted'),
        named: ['agent-deleted'],
        surface: 'socket',
      });

      const refused = await asyncRefusalOf(() => check.confirm(caller));

      expect(refused.error).toBeInstanceOf(UnauthorizedException);
      expect(refused.code).toBe(AGENT_SERVICE_CODES.AgentGone);
      expect(refused.message).toBe(
        'This token belongs to an agent that no longer exists.',
      );
    });

    it('is still let in when the agent cannot be looked up: no worse than the key alone', async () => {
      const { check, tokenOf } = makeCheck({ agentLookupFails: true });
      const caller = check.admit({
        key: HUB_KEY,
        token: tokenOf('agent-a'),
        named: ['agent-a'],
        surface: 'socket',
      });

      await expect(check.confirm(caller)).resolves.toBeUndefined();
    });

    it('asks nothing of the database for a caller on the key alone', async () => {
      const { check, prisma } = makeCheck();
      const caller = check.admit({ key: HUB_KEY, named: [], surface: 's' });
      await settled();
      prisma.agent.findUnique.mockClear();

      await check.confirm(caller);

      expect(prisma.agent.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('a token that does not check out, beside a good key', () => {
    it.each([
      [
        'expired',
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign(agentBearer('agent-a', false), {
            expiresIn: '-1s',
          }),
      ],
      [
        'signed with another secret',
        () =>
          makeActingParty('another-secret').jwt.sign(
            agentBearer('agent-a', false),
          ),
      ],
      ['not a token', () => 'not-a-jwt'],
      [
        "a person's console token",
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign({
            sub: 'user-1',
            email: '',
            roles: [UserRoleTypes.Owner],
            sid: 'sid-1',
          }),
      ],
      [
        'an embed token naming an agent',
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign({ ...agentBearer('agent-a', false), typ: 'embed' }),
      ],
      [
        'an acting token',
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign({
            sub: 'agent:agent-a',
            email: '',
            roles: [],
            typ: 'acting',
            aud: 'agent:agent-a',
          }),
      ],
      [
        'a token with a scope',
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign({ ...agentBearer('agent-a', false), scope: 'x' }),
      ],
      [
        'an agent token that names no agent',
        (h: ReturnType<typeof makeCheck>) =>
          h.acting.jwt.sign({ sub: 'agent:', email: '', roles: [] }),
      ],
    ])(
      // A caller that presents a token is judged by it. Letting it in on
      // the key instead would be a way down: whoever holds the key would
      // add any string as a token and be whichever agent they name.
      'is refused, and not let in on the key instead: %s',
      async (_what, make) => {
        const harness = makeCheck({
          agents: [{ id: 'agent-a', name: 'Docs Helper' }],
        });

        let refusal: unknown;
        try {
          harness.check.admit({
            key: HUB_KEY,
            token: make(harness),
            named: ['agent-a'],
            surface: 'socket',
          });
        } catch (e) {
          refusal = e;
        }
        await settled();

        expect(refusal).toBeInstanceOf(UnauthorizedException);
        expect((refusal as UnauthorizedException).getResponse()).toEqual(
          expect.objectContaining({
            code: 'AGENT_TOKEN_REFUSED',
            message:
              'The agent token sent with this call did not check out: it has expired, was signed with another signing secret, or is not an agent’s own token. Deploy the agent again from Ranch, which issues it a new token.',
          }),
        );
        // A refusal is logged; it is not a line of the start report.
        expect(linesOf(harness.report)).toEqual([]);
      },
    );

    it('is not a kind of the start report any more', () => {
      expect(Object.keys(START_REPORT_KINDS)).not.toContain(
        'hub_key_token_unusable',
      );
    });
  });

  describe('the person a call is made for', () => {
    const OWNER = 'owner-account-id';
    const ADMIN = 'admin-account-id';

    function withPeople() {
      const harness = makeCheck({
        agents: [
          { id: 'agent-a', name: 'Docs Helper' },
          { id: 'agent-b', name: 'Bakery' },
        ],
      });
      const owner = harness.acting.signIn(OWNER, UserRoleTypes.Owner);
      const admin = harness.acting.signIn(ADMIN, UserRoleTypes.Admin);
      const tokenCaller = (agentId = 'agent-a') =>
        harness.check.admit({
          key: HUB_KEY,
          token: harness.tokenOf(agentId),
          named: [agentId],
          surface: 'POST /browser/internal/sessions',
        });
      const keyCaller = () =>
        harness.check.admit({
          key: HUB_KEY,
          named: [],
          surface: 'POST /browser/internal/sessions',
        });
      const actingFor = (
        who: { userId: string; sid: string },
        agentId: string,
      ) => harness.acting.service.mint({ ...who, agentId });
      return { ...harness, owner, admin, tokenCaller, keyCaller, actingFor };
    }

    it('with the key alone is whoever the call names, as before', async () => {
      const { check, keyCaller } = withPeople();

      await expect(
        check.personFor(keyCaller(), { claimed: 'admin', required: true }),
      ).resolves.toBe('admin');
      await expect(
        check.personFor(keyCaller(), {
          claimed: 'telegram-55212224',
          required: true,
        }),
      ).resolves.toBe('telegram-55212224');
    });

    it('with the agent’s token is the person its acting token proves, under their account id', async () => {
      const { check, tokenCaller, actingFor, admin } = withPeople();

      await expect(
        check.personFor(tokenCaller(), {
          claimed: ADMIN,
          actingToken: await actingFor(admin, 'agent-a'),
          required: true,
        }),
      ).resolves.toBe(ADMIN);
    });

    // Browser profiles and saved sign-ins are kept under the chat sender's
    // id: `admin` for the Owner, the account id for anybody else. The
    // console keeps the Owner's under the account id. Both are the Owner's.
    it('accepts either form of the Owner’s id, and keeps the one that was sent', async () => {
      const { check, tokenCaller, actingFor, owner } = withPeople();
      const actingToken = await actingFor(owner, 'agent-a');

      await expect(
        check.personFor(tokenCaller(), {
          claimed: 'admin',
          actingToken,
          required: true,
        }),
      ).resolves.toBe('admin');
      await expect(
        check.personFor(tokenCaller(), {
          claimed: OWNER,
          actingToken,
          required: true,
        }),
      ).resolves.toBe(OWNER);
    });

    it('has one form for anybody but the Owner: `admin` is not an Admin’s', async () => {
      const { check, tokenCaller, actingFor, admin } = withPeople();

      const refused = await asyncRefusalOf(async () =>
        check.personFor(tokenCaller(), {
          claimed: 'admin',
          actingToken: await actingFor(admin, 'agent-a'),
          required: true,
        }),
      );

      expect(refused.error).toBeInstanceOf(ForbiddenException);
      expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
    });

    it('refuses a call that names another person than the acting token proves', async () => {
      const { check, tokenCaller, actingFor, admin } = withPeople();

      const refused = await asyncRefusalOf(async () =>
        check.personFor(tokenCaller(), {
          claimed: OWNER,
          actingToken: await actingFor(admin, 'agent-a'),
          required: true,
        }),
      );

      expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
      expect(refused.message).toBe(
        'This call names another person than its acting token proves. A runtime acts for the person who sent the message, and for nobody else.',
      );
    });

    it('refuses an acting token that was issued for another agent', async () => {
      const { check, tokenCaller, actingFor, admin } = withPeople();

      const refused = await asyncRefusalOf(async () =>
        check.personFor(tokenCaller('agent-a'), {
          claimed: ADMIN,
          actingToken: await actingFor(admin, 'agent-b'),
          required: true,
        }),
      );

      expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
      expect(refused.message).toBe(
        'The acting token sent with this call does not prove a person for this agent: it has expired, was issued for another agent, or its session has ended. The person sends a new message and the call is made again.',
      );
    });

    it('refuses an acting token whose session has ended', async () => {
      const { check, tokenCaller, actingFor, admin, acting } = withPeople();
      const actingToken = await actingFor(admin, 'agent-a');
      acting.sessions.delete(admin.sid);

      const refused = await asyncRefusalOf(() =>
        check.personFor(tokenCaller(), {
          claimed: ADMIN,
          actingToken,
          required: true,
        }),
      );

      expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
    });

    it('where a person is required, refuses a call that carries no acting token', async () => {
      const { check, tokenCaller } = withPeople();

      for (const claimed of ['admin', ADMIN, 'telegram-55212224']) {
        const refused = await asyncRefusalOf(() =>
          check.personFor(tokenCaller(), { claimed, required: true }),
        );
        expect(refused.error).toBeInstanceOf(ForbiddenException);
        expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
        expect(refused.message).toBe(
          'This call is made for a person and carries no proof of them. A runtime sends the acting token it was given with the person’s message; a turn nobody signed in for has none, and cannot do this.',
        );
      }
    });

    it('where a channel name will do, lets one through and refuses the id of an account', async () => {
      const { check, tokenCaller } = withPeople();

      // A share visitor or a messenger sender: a name, as before.
      await expect(
        check.personFor(tokenCaller(), {
          claimed: 'share-7f3a',
          required: false,
        }),
      ).resolves.toBe('share-7f3a');

      // The Owner's chat id and anybody's account id are people.
      for (const claimed of ['admin', ADMIN, OWNER]) {
        const refused = await asyncRefusalOf(() =>
          check.personFor(tokenCaller(), { claimed, required: false }),
        );
        expect(refused.code).toBe(AGENT_SERVICE_CODES.PersonNotProven);
      }
    });
  });
});

describe('AgentServiceGuard', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function contextOf(request: Partial<Request>): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  function requestOf(parts: {
    key?: string;
    bearer?: string;
    params?: Record<string, string>;
    body?: unknown;
    query?: Record<string, unknown>;
  }): Request {
    return {
      method: 'POST',
      route: { path: '/agents/:agentId/usage' },
      headers: {
        ...(parts.key ? { 'x-bridle-api-key': parts.key } : {}),
        ...(parts.bearer ? { authorization: `Bearer ${parts.bearer}` } : {}),
      },
      params: parts.params ?? {},
      body: parts.body,
      query: parts.query ?? {},
    } as unknown as Request;
  }

  it('lets a runtime on the key alone through and says which agent it named', async () => {
    const { check, report } = makeCheck({
      agents: [{ id: 'agent-a', name: 'Docs Helper' }],
    });
    const guard = new AgentServiceGuard(check);
    const req = requestOf({ key: HUB_KEY, params: { agentId: 'agent-a' } });

    await expect(guard.canActivate(contextOf(req))).resolves.toBe(true);
    await settled();

    expect(agentServiceCallerOf(req)).toEqual({
      agentId: 'agent-a',
      proof: 'key',
    });
    // No token, so nothing says who the caller is to the helpers either.
    expect(callerAgentId(req)).toBeNull();
    expect(linesOf(report)).toEqual([
      'hub_key_alone: agent agent-a, "Docs Helper"',
    ]);
  });

  it('with the agent’s token, leaves the agent on the request for `callerAgentId`', async () => {
    const { check, tokenOf } = makeCheck({
      agents: [{ id: 'agent-a', name: 'Docs Helper' }],
    });
    const guard = new AgentServiceGuard(check);
    const req = requestOf({
      key: HUB_KEY,
      bearer: tokenOf('agent-a'),
      params: { agentId: 'agent-a' },
    });

    await expect(guard.canActivate(contextOf(req))).resolves.toBe(true);

    expect(callerAgentId(req)).toBe('agent-a');
    expect(agentServiceCallerOf(req)?.proof).toBe('token');
  });

  it.each([
    ['path', { params: { agentId: 'agent-b' } }],
    ['body', { body: { agentId: 'agent-b', subject: 'admin' } }],
    ['query', { query: { agentId: 'agent-b' } }],
  ])(
    'refuses the token of one agent on a call whose %s names another',
    async (_where, parts) => {
      const { check, tokenOf } = makeCheck({
        agents: [
          { id: 'agent-a', name: 'Docs Helper' },
          { id: 'agent-b', name: 'Bakery' },
        ],
      });
      const guard = new AgentServiceGuard(check);
      const req = requestOf({
        key: HUB_KEY,
        bearer: tokenOf('agent-a'),
        ...parts,
      });

      const refused = await asyncRefusalOf(() =>
        Promise.resolve(guard.canActivate(contextOf(req))),
      );

      expect(refused.error).toBeInstanceOf(ForbiddenException);
      expect(refused.code).toBe(AGENT_SERVICE_CODES.AgentNotYours);
      expect(callerAgentId(req)).toBeNull();
    },
  );

  it('refuses the token of an agent that is gone', async () => {
    const { check, tokenOf } = makeCheck({ agents: [] });
    const guard = new AgentServiceGuard(check);
    const req = requestOf({
      key: HUB_KEY,
      bearer: tokenOf('agent-deleted'),
      params: { agentId: 'agent-deleted' },
    });

    const refused = await asyncRefusalOf(() =>
      Promise.resolve(guard.canActivate(contextOf(req))),
    );

    expect(refused.code).toBe(AGENT_SERVICE_CODES.AgentGone);
  });

  it('refuses a call without the hub key', async () => {
    const { check, tokenOf } = makeCheck();
    const guard = new AgentServiceGuard(check);

    const refused = await asyncRefusalOf(() =>
      Promise.resolve(
        guard.canActivate(contextOf(requestOf({ bearer: tokenOf('agent-a') }))),
      ),
    );

    expect(refused.error).toBeInstanceOf(UnauthorizedException);
  });

  it('reads the acting token from its own header, never from the body', () => {
    expect(ACTING_TOKEN_HEADER).toBe('x-ranch-acting-token');
  });
});
