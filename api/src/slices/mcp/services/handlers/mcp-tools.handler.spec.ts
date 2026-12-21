import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ModuleRef } from '@nestjs/core';
import { Request } from 'express';
import { z } from 'zod';
import { McpToolsHandler } from './mcp-tools.handler';
import { McpRegistryService } from '../mcp-registry.service';
import { ToolCatalogService } from '../tool-catalog.service';
import { TOOL_LISTING_RECORDER } from '../../interfaces/tool-listing-recorder.interface';
import {
  ACTING_PARTY_RESOLVER,
  type IActingPartyResolver,
} from '../../interfaces/acting-party.interface';
import {
  AGENT_MANAGER_RESOLVER,
  type IAgentManagerResolver,
} from '../../interfaces/agent-manager.interface';
import {
  ASSISTANT_GRANT_RESOLVER,
  type IAssistantGrantResolver,
} from '../../interfaces/assistant-grant.interface';
import {
  PEER_PARTY_RESOLVER,
  type IPeerPartyResolver,
} from '../../interfaces/peer-party.interface';
import {
  AGENT_STANDING_RESOLVER,
  type AgentRowStandingTypes,
} from '../../interfaces/agent-standing.interface';
import type { ToolAudienceTypes } from '../../decorators';
import {
  AGENT_GONE_REFUSAL,
  callerParty,
  callerTurnClient,
  confirmed,
  manageCaller,
} from '../../tooling';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';

/**
 * Per-caller tool listing (CLEAN-74). The rules that matter:
 *  - a tool that says it is not for this caller is absent from tools/list AND
 *    refused by tools/call, because a pod caches the list at connect and can
 *    hold a name that stopped applying to it;
 *  - a tool that says nothing behaves exactly as before;
 *  - a tool whose check throws stays listed — a broken check must never be
 *    able to silently remove a working tool.
 */

type Handler = (request: unknown) => Promise<any>;

interface FakeTool {
  name: string;
  instance: Record<string, unknown>;
  resolveThrows?: boolean;
  /** Defaults to `everyone`, so the per-caller rules below stand alone. */
  audience?: ToolAudienceTypes;
  /** What the tool declares it takes. Defaults to nothing: `z.object({})`. */
  parameters?: z.ZodTypeAny;
}

interface HarnessOptions {
  recorder?: { record: jest.Mock };
  request?: object;
  /** Who a call is made for (CLEAN-232). None wired: an agent is a guest. */
  resolver?: IActingPartyResolver;
  /** Whether a person manages any agent. None wired: nobody below Admin. */
  manager?: IAgentManagerResolver;
  /** Whose question a call is part of (CLEAN-236). None wired: a guest's. */
  peers?: IPeerPartyResolver;
  /** What the assistant setting gave a person (CLEAN-254). None wired: nothing. */
  grants?: IAssistantGrantResolver;
  /**
   * The agents of the installation, as their rows read now (RANCH-79):
   * `true` for the Ranch assistant, `false` for an ordinary agent, `null`
   * for one that was deleted. An id that is not named is `ranch` the
   * assistant and anything else an ordinary agent, which is what these specs
   * meant when a token's role still said it. `'unreadable'` makes the read
   * throw.
   */
  agents?: Record<string, boolean | null> | 'unreadable';
  /** The application's catalogue, built over the harness's own registry. */
  sharedCatalog?: (
    moduleRef: ModuleRef,
    registry: McpRegistryService,
  ) => ToolCatalogService;
}

/** `_meta["ranch/actor"]`, as a runtime states it. */
type Actor = Record<string, unknown>;

/**
 * Stands in for `ActingPartyService`: takes `trusted` on the agent's word and
 * a person from a table of "tokens", so these specs test what the handler
 * does with the answer. The real verification has its own spec
 * (user/auth/domain/actingToken.spec.ts).
 */
const partyResolver = (
  people: Record<string, ICallerParty> = {},
): IActingPartyResolver => ({
  resolve: (bearer, actor) => {
    const sub = bearer?.sub ?? '';
    if (!sub.startsWith('agent:')) {
      return Promise.resolve({
        kind: 'person',
        userId: sub,
        role: (bearer?.roles ?? [])[0],
      } as ICallerParty);
    }
    if (actor?.kind === 'trusted') return Promise.resolve({ kind: 'trusted' });
    if (actor?.kind === 'person' && typeof actor.token === 'string') {
      return Promise.resolve(people[actor.token] ?? { kind: 'guest' });
    }
    return Promise.resolve({ kind: 'guest' });
  },
});

const TRUSTED: Actor = { kind: 'trusted', via: 'internal' };

function makeHarness(tools: FakeTool[], options: HarnessOptions = {}) {
  const discovered = tools.map((t) => ({
    type: 'tool' as const,
    metadata: {
      name: t.name,
      description: `static description of ${t.name}`,
      parameters: t.parameters ?? z.object({}),
    },
    providerClass: t.name as unknown as symbol,
    methodName: 'run',
    audience: t.audience ?? 'everyone',
  }));

  const registry = {
    getTools: () => discovered,
    findTool: (name: string) =>
      discovered.find((d) => d.metadata.name === name),
  } as unknown as McpRegistryService;

  // What the handler reads the calling agent's standing from: its row, by
  // id, never the roles of the token the harness was given.
  const standingOf = jest.fn(
    (agentId: string): Promise<AgentRowStandingTypes | null> => {
      if (options.agents === 'unreadable') {
        return Promise.reject(new Error('database is down'));
      }
      const row =
        options.agents && agentId in options.agents
          ? options.agents[agentId]
          : agentId === 'ranch';
      return Promise.resolve(row === null ? null : row ? 'assistant' : 'agent');
    },
  );

  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: jest.fn(async (token: unknown) => {
      const tool = tools.find((t) => t.name === token);
      if (!tool) throw new Error(`no provider for ${String(token)}`);
      if (tool.resolveThrows) throw new Error('resolve blew up');
      return tool.instance;
    }),
    // The listing recorder (CLEAN-109) and the party resolver (CLEAN-232)
    // are both optional lookups by token; anything else is not provided.
    get: jest.fn((token: unknown) => {
      if (token === TOOL_LISTING_RECORDER) return options.recorder;
      if (token === ACTING_PARTY_RESOLVER) return options.resolver;
      if (token === AGENT_STANDING_RESOLVER) return { standingOf };
      if (token === AGENT_MANAGER_RESOLVER && options.manager) {
        return options.manager;
      }
      if (token === PEER_PARTY_RESOLVER && options.peers) return options.peers;
      if (token === ASSISTANT_GRANT_RESOLVER && options.grants) {
        return options.grants;
      }
      if (token === ToolCatalogService && shared) return shared;
      throw new Error('no such provider');
    }),
  } as unknown as ModuleRef;
  const shared = options.sharedCatalog?.(moduleRef, registry);

  const handlers = new Map<unknown, Handler>();
  const mcpServer = {
    server: {
      transport: { sessionId: undefined },
      setRequestHandler: (schema: unknown, handler: Handler) => {
        handlers.set(schema, handler);
      },
    },
  } as unknown as McpServer;

  const httpRequest = (options.request ?? {
    user: { sub: 'agent:a1' },
  }) as unknown as Request;

  const handler = new McpToolsHandler(moduleRef, registry);
  handler.registerHandlers(mcpServer, httpRequest);

  const meta = (actor?: Actor, turn?: unknown) =>
    actor || turn !== undefined
      ? {
          _meta: {
            ...(actor ? { 'ranch/actor': actor } : {}),
            ...(turn !== undefined ? { 'ranch/turn': turn } : {}),
          },
        }
      : {};
  const list = (actor?: Actor) =>
    handlers.get(ListToolsRequestSchema)!({ params: meta(actor) });
  const call = (name: string, actor?: Actor, turn?: unknown) =>
    handlers.get(CallToolRequestSchema)!({
      params: { name, arguments: {}, ...meta(actor, turn) },
    });
  /** A call with the arguments a caller sent; `undefined` sends none. */
  const callWith = (name: string, args: unknown) =>
    handlers.get(CallToolRequestSchema)!({
      params: { name, ...(args === undefined ? {} : { arguments: args }) },
    });

  return { list, call, callWith, httpRequest, moduleRef, registry, standingOf };
}

const ok = (text: string) => ({ content: [{ type: 'text', text }] });

describe('McpToolsHandler — per-caller listing', () => {
  it('lists a tool that declares no opinion, with its static description', async () => {
    const { list } = makeHarness([
      { name: 'plain', instance: { run: jest.fn(async () => ok('ran')) } },
    ]);

    const result = await list();

    expect(result.tools).toHaveLength(1);
    expect(result.tools[0]).toMatchObject({
      name: 'plain',
      description: 'static description of plain',
    });
  });

  it('omits a tool that is not listed for this caller', async () => {
    const { list } = makeHarness([
      { name: 'plain', instance: { run: jest.fn(async () => ok('ran')) } },
      {
        name: 'ask_agent',
        instance: {
          run: jest.fn(async () => ok('delegated')),
          isListedForRequest: jest.fn(async () => false),
        },
      },
    ]);

    const result = await list();

    expect(result.tools.map((t: { name: string }) => t.name)).toEqual([
      'plain',
    ]);
  });

  it('lists a tool that answers true, and passes the request to the check', async () => {
    const isListedForRequest = jest.fn(async () => true);
    const { list, httpRequest } = makeHarness([
      {
        name: 'ask_agent',
        instance: { run: jest.fn(), isListedForRequest },
      },
    ]);

    const result = await list();

    expect(result.tools).toHaveLength(1);
    // Its own view of the transport request, never the request itself: the
    // party of one call must not be visible to another (CLEAN-232).
    const [[seen]] = isListedForRequest.mock.calls as unknown as [[Request]];
    expect(Object.getPrototypeOf(seen)).toBe(httpRequest);
    expect((seen as unknown as { user: { sub: string } }).user.sub).toBe(
      'agent:a1',
    );
  });

  it('keeps a tool listed when its own check throws', async () => {
    const { list } = makeHarness([
      {
        name: 'ask_agent',
        instance: {
          run: jest.fn(),
          isListedForRequest: jest.fn(async () => {
            throw new Error('gateway down');
          }),
        },
      },
    ]);

    const result = await list();

    expect(result.tools.map((t: { name: string }) => t.name)).toEqual([
      'ask_agent',
    ]);
  });

  it('keeps a tool listed when the provider cannot be resolved', async () => {
    const { list } = makeHarness([
      { name: 'plain', instance: {}, resolveThrows: true },
    ]);

    const result = await list();

    expect(result.tools).toHaveLength(1);
    expect(result.tools[0].description).toBe('static description of plain');
  });

  it('still applies a dynamic description to a listed tool', async () => {
    const { list } = makeHarness([
      {
        name: 'ask_agent',
        instance: {
          run: jest.fn(),
          isListedForRequest: jest.fn(async () => true),
          describeForRequest: jest.fn(async () => 'your peers: «B»'),
        },
      },
    ]);

    const result = await list();

    expect(result.tools[0].description).toBe('your peers: «B»');
  });

  it('never asks for a description of a tool it has already excluded', async () => {
    const describeForRequest = jest.fn(async () => 'never used');
    const { list } = makeHarness([
      {
        name: 'ask_agent',
        instance: {
          run: jest.fn(),
          isListedForRequest: jest.fn(async () => false),
          describeForRequest,
        },
      },
    ]);

    await list();

    expect(describeForRequest).not.toHaveBeenCalled();
  });
});

describe('McpToolsHandler — listing snapshot (CLEAN-109)', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  it('hands the listed names to the recorder for an agent listing for itself', async () => {
    const recorder = { record: jest.fn(async () => undefined) };
    const { list } = makeHarness(
      [
        { name: 'a', instance: { run: jest.fn() } },
        {
          name: 'hidden',
          instance: {
            run: jest.fn(),
            isListedForRequest: jest.fn(async () => false),
          },
        },
        { name: 'b', instance: { run: jest.fn() } },
      ],
      { recorder, resolver: partyResolver() },
    );

    await list(TRUSTED);
    await flush();

    expect(recorder.record).toHaveBeenCalledWith('a1', ['a', 'b']);
  });

  it('does not record a listing made for a person or a guest (CLEAN-232)', async () => {
    // Such a listing is that party's subset. Kept as the pod's snapshot, it
    // would mark every tool the party may not use as missing from the pod.
    const recorder = { record: jest.fn(async () => undefined) };
    const { list } = makeHarness(
      [{ name: 'a', instance: { run: jest.fn() } }],
      {
        recorder,
        resolver: partyResolver({
          'token-of-user': {
            kind: 'person',
            userId: 'user-1',
            role: UserRoleTypes.User,
          },
        }),
      },
    );

    await list({ kind: 'person', token: 'token-of-user' });
    await list({ kind: 'guest' });
    await list();
    await flush();

    expect(recorder.record).not.toHaveBeenCalled();
  });

  it('records nothing for a person listing through the console', async () => {
    const recorder = { record: jest.fn(async () => undefined) };
    const { list } = makeHarness(
      [{ name: 'a', instance: { run: jest.fn() } }],
      {
        recorder,
        request: { user: { sub: 'user-7', roles: ['owner'] } },
      },
    );

    await list();
    await flush();

    expect(recorder.record).not.toHaveBeenCalled();
  });

  it('lists as before when no recorder is wired or the recorder fails', async () => {
    const { list: listWithout } = makeHarness([
      { name: 'a', instance: { run: jest.fn() } },
    ]);
    expect((await listWithout()).tools).toHaveLength(1);

    const failing = {
      record: jest.fn(async () => {
        throw new Error('db down');
      }),
    };
    const { list } = makeHarness(
      [{ name: 'a', instance: { run: jest.fn() } }],
      {
        recorder: failing,
        resolver: partyResolver(),
      },
    );
    const result = await list(TRUSTED);
    await flush();
    expect(result.tools).toHaveLength(1);
    expect(failing.record).toHaveBeenCalledTimes(1);
  });
});

/**
 * CLEAN-232. The Ranch admin agent's token carries Owner, and it answers
 * whoever is chatting with it. So every tools/list and tools/call says who
 * it is made for, and a tool is offered and run only when both the token and
 * that party may have it.
 */
describe('McpToolsHandler — who the call is made for (CLEAN-232)', () => {
  const RANCH = {
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  };
  const people: Record<string, ICallerParty> = {
    'token-of-user': {
      kind: 'person',
      userId: 'user-1',
      role: UserRoleTypes.User,
    },
    'token-of-admin': {
      kind: 'person',
      userId: 'user-a',
      role: UserRoleTypes.Admin,
    },
    'token-of-owner': {
      kind: 'person',
      userId: 'user-o',
      role: UserRoleTypes.Owner,
    },
  };
  const asUser: Actor = { kind: 'person', token: 'token-of-user' };
  const asAdmin: Actor = { kind: 'person', token: 'token-of-admin' };
  const asOwner: Actor = { kind: 'person', token: 'token-of-owner' };

  const ranch = (run = jest.fn(async () => ok('done'))) => ({
    run,
    ...makeHarness(
      [
        { name: 'query_knowledge', instance: { run }, audience: 'everyone' },
        { name: 'browser_session_list', instance: { run }, audience: 'person' },
        { name: 'delete_agent', instance: { run }, audience: 'admin' },
        { name: 'delete_user', instance: { run }, audience: 'owner' },
      ],
      { request: RANCH, resolver: partyResolver(people) },
    ),
  });
  const namesOf = (result: { tools: { name: string }[] }) =>
    result.tools.map((t) => t.name);

  it('lists per party: the same session, four different catalogues', async () => {
    const { list } = ranch();

    expect(namesOf(await list(asUser))).toEqual([
      'query_knowledge',
      'browser_session_list',
    ]);
    expect(namesOf(await list(asAdmin))).toEqual([
      'query_knowledge',
      'browser_session_list',
      'delete_agent',
    ]);
    expect(namesOf(await list(asOwner))).toHaveLength(4);
    expect(namesOf(await list(TRUSTED))).toEqual([
      'query_knowledge',
      'delete_agent',
      'delete_user',
    ]);
  });

  it('no actor means guest: an old runtime loses the management tools', async () => {
    const { list, call, run } = ranch();

    expect(namesOf(await list())).toEqual(['query_knowledge']);
    expect(namesOf(await list({ kind: 'guest' }))).toEqual(['query_knowledge']);

    const result = await call('delete_agent');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe(
      'Tool "delete_agent" is not available to this caller.',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a User the call the Owner may make, before the tool is even resolved', async () => {
    const { call, run, moduleRef } = ranch();

    const refused = await call('delete_agent', asUser);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('not available to this caller');
    expect(run).not.toHaveBeenCalled();
    expect(
      (moduleRef as unknown as Record<string, jest.Mock>).resolve,
    ).not.toHaveBeenCalled();

    const done = await call('delete_agent', asOwner);
    expect(done.content[0].text).toBe('done');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('refuses an Admin an owner tool and a person with a token it cannot prove', async () => {
    const { call, run } = ranch();

    expect((await call('delete_user', asAdmin)).isError).toBe(true);
    expect(
      (await call('delete_agent', { kind: 'person', token: 'made-up' }))
        .isError,
    ).toBe(true);
    expect(
      (await call('delete_agent', { kind: 'person', userId: 'user-o' }))
        .isError,
    ).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('hands the tool a request that carries the party, and leaves the session request alone', async () => {
    const seen: ICallerParty[] = [];
    const run = jest.fn(async (_args: unknown, _ctx: unknown, req: Request) => {
      seen.push(callerParty(req));
      return ok('done');
    });
    const { call, httpRequest } = ranch(run as never);

    // One MCP session, two people, at once.
    await Promise.all([
      call('query_knowledge', asUser),
      call('query_knowledge', asOwner),
    ]);

    expect(seen).toEqual(
      expect.arrayContaining([
        people['token-of-user'],
        people['token-of-owner'],
      ]),
    );
    expect(seen).toHaveLength(2);
    // Nothing was written onto the shared transport request: read without a
    // party it is still an agent naming nobody.
    expect(Object.keys(httpRequest)).toEqual(['user']);
    expect(Object.getOwnPropertyNames(httpRequest).includes('ranchParty')).toBe(
      false,
    );
    expect(callerParty(httpRequest)).toEqual({ kind: 'guest' });
  });

  it('says each tool’s audience in the listing', async () => {
    const { list } = ranch();
    const result = await list(asOwner);

    expect(
      result.tools.map((t: { name: string; _meta: Record<string, string> }) => [
        t.name,
        t._meta['ranch/audience'],
      ]),
    ).toEqual([
      ['query_knowledge', 'everyone'],
      ['browser_session_list', 'person'],
      ['delete_agent', 'admin'],
      ['delete_user', 'owner'],
    ]);
  });

  it('fails closed without a resolver: an agent is a guest, even stating trusted', async () => {
    const run = jest.fn(async () => ok('done'));
    const { list, call } = makeHarness(
      [
        { name: 'query_knowledge', instance: { run }, audience: 'everyone' },
        { name: 'delete_agent', instance: { run }, audience: 'admin' },
      ],
      { request: RANCH },
    );

    expect(namesOf(await list(TRUSTED))).toEqual(['query_knowledge']);
    expect((await call('delete_agent', TRUSTED)).isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('fails closed when the resolver throws', async () => {
    const run = jest.fn(async () => ok('done'));
    const { call } = makeHarness(
      [{ name: 'delete_agent', instance: { run }, audience: 'admin' }],
      {
        request: RANCH,
        resolver: {
          resolve: () => Promise.reject(new Error('database is down')),
        },
      },
    );

    expect((await call('delete_agent', TRUSTED)).isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('a person’s own console token speaks for them, with or without a resolver', async () => {
    const tools = (): FakeTool[] => [
      {
        name: 'browser_session_list',
        instance: { run: jest.fn() },
        audience: 'person',
      },
      { name: 'delete_agent', instance: { run: jest.fn() }, audience: 'admin' },
      { name: 'delete_user', instance: { run: jest.fn() }, audience: 'owner' },
    ];
    const admin = {
      user: { sub: 'user-a', email: '', roles: [UserRoleTypes.Admin] },
    };
    const user = {
      user: { sub: 'user-1', email: '', roles: [UserRoleTypes.User] },
    };

    for (const resolver of [partyResolver(), undefined]) {
      expect(
        namesOf(
          await makeHarness(tools(), { request: admin, resolver }).list(),
        ),
      ).toEqual(['browser_session_list', 'delete_agent']);
      // Stating trusted changes nothing for a person.
      expect(
        namesOf(
          await makeHarness(tools(), { request: user, resolver }).list(TRUSTED),
        ),
      ).toEqual(['browser_session_list']);
    }
  });

  it('never runs a tool that declared no audience', async () => {
    const run = jest.fn(async () => ok('done'));
    const harness = makeHarness([{ name: 'undeclared', instance: { run } }], {
      request: RANCH,
      resolver: partyResolver(people),
    });
    // What a registry entry without @ToolAudience looks like.
    delete (
      harness as unknown as {
        registry: { getTools: () => { audience?: string }[] };
      }
    ).registry.getTools()[0].audience;

    expect(namesOf(await harness.list(TRUSTED))).toEqual([]);
    expect((await harness.call('undeclared', asOwner)).isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('McpToolsHandler — the manage-agent audience (CLEAN-232)', () => {
  const RANCH = {
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  };
  const people: Record<string, ICallerParty> = {
    creator: { kind: 'person', userId: 'user-c', role: UserRoleTypes.User },
    other: { kind: 'person', userId: 'user-x', role: UserRoleTypes.User },
    admin: { kind: 'person', userId: 'user-a', role: UserRoleTypes.Admin },
  };
  const as = (token: string): Actor => ({ kind: 'person', token });
  /** Only `user-c` created an agent. */
  const manager = () => ({
    managesAny: jest.fn((person: { userId: string }) =>
      Promise.resolve(person.userId === 'user-c'),
    ),
  });

  const ranch = (
    options: Pick<HarnessOptions, 'manager' | 'request'> = {},
    run = jest.fn(async () => ok('done')),
  ) => ({
    run,
    ...makeHarness(
      [
        { name: 'query_knowledge', instance: { run }, audience: 'everyone' },
        { name: 'stop_agent', instance: { run }, audience: 'manage-agent' },
        { name: 'create_user', instance: { run }, audience: 'admin' },
      ],
      { request: RANCH, resolver: partyResolver(people), ...options },
    ),
  });
  const namesOf = (result: { tools: { name: string }[] }) =>
    result.tools.map((t) => t.name);

  it('lists the tools for a User who created an agent, and runs the call', async () => {
    const { list, call, run } = ranch({ manager: manager() });

    expect(namesOf(await list(as('creator')))).toEqual([
      'query_knowledge',
      'stop_agent',
    ]);
    const result = await call('stop_agent', as('creator'));
    expect(result.isError).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('not for a User who created none: not listed, and refused by name', async () => {
    const { list, call, run } = ranch({ manager: manager() });

    expect(namesOf(await list(as('other')))).toEqual(['query_knowledge']);
    const result = await call('stop_agent', as('other'));
    expect(result.content[0].text).toBe(
      'Tool "stop_agent" is not available to this caller.',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('an Admin and a trusted agent have them without anyone being asked', async () => {
    const asked = manager();
    const { list } = ranch({ manager: asked });

    expect(namesOf(await list(as('admin')))).toEqual([
      'query_knowledge',
      'stop_agent',
      'create_user',
    ]);
    expect(namesOf(await list(TRUSTED))).toContain('stop_agent');
    expect(asked.managesAny).not.toHaveBeenCalled();
  });

  it('a guest is never asked about, and gets none', async () => {
    const asked = manager();
    const { list } = ranch({ manager: asked });

    expect(namesOf(await list())).toEqual(['query_knowledge']);
    expect(asked.managesAny).not.toHaveBeenCalled();
  });

  it('asks once per call, about the person the call is made for', async () => {
    const asked = manager();
    const { list } = ranch({ manager: asked });

    await list(as('creator'));
    await list(as('other'));

    expect(asked.managesAny.mock.calls.map(([p]) => p)).toEqual([
      { userId: 'user-c', role: UserRoleTypes.User },
      { userId: 'user-x', role: UserRoleTypes.User },
    ]);
  });

  it('fails closed with nothing wired to answer', async () => {
    const { list } = ranch();
    expect(namesOf(await list(as('creator')))).toEqual(['query_knowledge']);
  });

  it('fails closed when the answer cannot be had', async () => {
    const { list } = ranch({
      manager: {
        managesAny: jest.fn(() => Promise.reject(new Error('db is down'))),
      },
    });
    expect(namesOf(await list(as('creator')))).toEqual(['query_knowledge']);
  });

  it('anything but a plain yes is a no', async () => {
    const { list } = ranch({
      manager: {
        managesAny: jest.fn(() => Promise.resolve('yes' as never)),
      },
    });
    expect(namesOf(await list(as('creator')))).toEqual(['query_knowledge']);
  });

  it('a creator on their own console token is shown them too', async () => {
    const { list } = ranch({
      manager: manager(),
      request: {
        user: { sub: 'user-c', email: '', roles: [UserRoleTypes.User] },
      },
    });
    expect(namesOf(await list())).toEqual(['query_knowledge', 'stop_agent']);
  });

  it('one session, two people: the answer for one never reaches the other', async () => {
    const { list } = ranch({ manager: manager() });

    const [forCreator, forOther] = await Promise.all([
      list(as('creator')),
      list(as('other')),
    ]);

    expect(namesOf(forCreator)).toContain('stop_agent');
    expect(namesOf(forOther)).not.toContain('stop_agent');
  });
});

describe('McpToolsHandler — per-caller calling', () => {
  it('refuses a call to a tool that is not listed for this caller', async () => {
    const run = jest.fn(async () => ok('delegated'));
    const { call } = makeHarness([
      {
        name: 'ask_agent',
        instance: { run, isListedForRequest: jest.fn(async () => false) },
      },
    ]);

    const result = await call('ask_agent');

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not available to this caller');
    expect(run).not.toHaveBeenCalled();
  });

  it('runs a tool that is listed for this caller', async () => {
    const run = jest.fn(async () => ok('delegated'));
    const { call } = makeHarness([
      {
        name: 'ask_agent',
        instance: { run, isListedForRequest: jest.fn(async () => true) },
      },
    ]);

    const result = await call('ask_agent');

    expect(result.content[0].text).toBe('delegated');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs a tool that declares no opinion', async () => {
    const run = jest.fn(async () => ok('ran'));
    const { call } = makeHarness([{ name: 'plain', instance: { run } }]);

    const result = await call('plain');

    expect(result.content[0].text).toBe('ran');
    expect(run).toHaveBeenCalledTimes(1);
  });
});

/**
 * CLEAN-236. A tool call can be part of a question another agent handed
 * over. The runtime states it as an actor of the kind `peer`, with the token
 * it was handed; the peer slice says what the token is worth. The real
 * verification has its own spec (agent/peer/domain/handover.spec.ts).
 */
describe('McpToolsHandler — another agent’s question (CLEAN-236)', () => {
  const RANCH = {
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  };
  const PEER_PARTY: ICallerParty = {
    kind: 'peer',
    chain: ['agent-a'],
    connectionId: 'connection-1',
    forUserId: 'user-o',
  };
  const peers = (
    answer: (token: unknown) => Promise<ICallerParty> = (token) =>
      Promise.resolve(token === 'good' ? PEER_PARTY : { kind: 'guest' }),
  ): { resolvePeer: jest.Mock } => ({
    resolvePeer: jest.fn((_bearer, token) => answer(token)),
  });
  const asPeerOf = (token: unknown): Actor => ({ kind: 'peer', token });

  const tools = (run = jest.fn(async () => ok('done'))): FakeTool[] => [
    { name: 'query_knowledge', instance: { run }, audience: 'everyone' },
    { name: 'ask_agent', instance: { run }, audience: 'agent' },
    { name: 'connect_my_peer', instance: { run }, audience: 'person' },
    { name: 'list_agents', instance: { run }, audience: 'reader' },
    { name: 'connect_agent_peer', instance: { run }, audience: 'manage-agent' },
    { name: 'delete_agent', instance: { run }, audience: 'admin' },
    { name: 'delete_user', instance: { run }, audience: 'owner' },
  ];
  const namesOf = (result: { tools: { name: string }[] }) =>
    result.tools.map((t) => t.name);

  it('is handed to the tool as a peer party, with its chain and the person it was started for', async () => {
    const seen: ICallerParty[] = [];
    const run = jest.fn(async (_a: unknown, _c: unknown, req: Request) => {
      seen.push(callerParty(req));
      return ok('done');
    });
    const resolver = peers();
    const { call } = makeHarness(tools(run as never), {
      request: RANCH,
      resolver: partyResolver(),
      peers: resolver,
    });

    await call('ask_agent', asPeerOf('good'));

    expect(seen).toEqual([PEER_PARTY]);
    expect(resolver.resolvePeer).toHaveBeenCalledWith(RANCH.user, 'good');
  });

  it('gets a visitor’s tools and no others, on the Ranch admin agent and for a chain the Owner started', async () => {
    const run = jest.fn(async () => ok('done'));
    const { list, call } = makeHarness(tools(run), {
      request: RANCH,
      resolver: partyResolver(),
      peers: peers(),
    });

    expect(namesOf(await list(asPeerOf('good')))).toEqual([
      'query_knowledge',
      'ask_agent',
    ]);
    // Refused by name too: the tools that would rewire or manage the agent.
    for (const name of [
      'connect_my_peer',
      'list_agents',
      'connect_agent_peer',
      'delete_agent',
      'delete_user',
    ]) {
      const refused = await call(name, asPeerOf('good'));
      expect([name, refused.isError]).toEqual([name, true]);
      expect(refused.content[0].text).toBe(
        `Tool "${name}" is not available to this caller.`,
      );
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('a token that does not check out is a guest, and so is every way of having no answer', async () => {
    const seen: ICallerParty[] = [];
    const run = jest.fn(async (_a: unknown, _c: unknown, req: Request) => {
      seen.push(callerParty(req));
      return ok('done');
    });
    const harnesses = [
      // The peer slice says no.
      { peers: peers() },
      // Nothing is wired to answer.
      {},
      // The answer cannot be had.
      { peers: peers(() => Promise.reject(new Error('database down'))) },
    ];

    for (const wired of harnesses) {
      const { call } = makeHarness(tools(run as never), {
        request: RANCH,
        resolver: partyResolver(),
        ...wired,
      });
      await call('query_knowledge', asPeerOf('forged'));
    }

    expect(seen).toEqual([
      { kind: 'guest' },
      { kind: 'guest' },
      { kind: 'guest' },
    ]);
  });

  it('is never read through the acting-party resolver, which knows nothing of it', async () => {
    const known = partyResolver();
    const resolve = jest.fn<
      ReturnType<IActingPartyResolver['resolve']>,
      Parameters<IActingPartyResolver['resolve']>
    >((bearer, actor) => known.resolve(bearer, actor));
    const { call } = makeHarness(tools(), {
      request: RANCH,
      resolver: { resolve },
      peers: peers(),
    });

    await call('query_knowledge', asPeerOf('good'));

    expect(resolve).not.toHaveBeenCalled();
  });
});

/**
 * CLEAN-236. `_meta["ranch/turn"]` says which conversation of the runtime a
 * call belongs to, so that `ask_agent` shows its progress in the chat that
 * asked. It is a hint about routing and nothing else.
 */
describe('McpToolsHandler — the conversation a call belongs to (CLEAN-236)', () => {
  const harness = () => {
    const seen: Array<{ client: string | null; party: ICallerParty }> = [];
    const run = jest.fn(async (_a: unknown, _c: unknown, req: Request) => {
      seen.push({ client: callerTurnClient(req), party: callerParty(req) });
      return ok('done');
    });
    return {
      seen,
      ...makeHarness([{ name: 'ask_agent', instance: { run } }], {
        resolver: partyResolver(),
      }),
    };
  };

  it('reaches the tool on the per-call view, and never on the shared request', async () => {
    const { call, seen, httpRequest } = harness();

    await Promise.all([
      call('ask_agent', undefined, { client: 'user-1' }),
      call('ask_agent', undefined, { client: 'share-abc' }),
    ]);

    expect(seen.map((s) => s.client).sort()).toEqual(['share-abc', 'user-1']);
    expect(callerTurnClient(httpRequest)).toBeNull();
  });

  it('is absent when the runtime names none, or names nonsense', async () => {
    const { call, seen } = harness();

    await call('ask_agent');
    for (const turn of [{}, { client: '' }, { client: 7 }, 'user-1', null]) {
      await call('ask_agent', undefined, turn);
    }

    expect(seen.map((s) => s.client)).toEqual(Array(6).fill(null));
  });

  it('grants nothing: a call that names a conversation is still a guest’s', async () => {
    const { call, seen } = harness();

    await call('ask_agent', undefined, { client: 'admin' });

    expect(seen).toEqual([{ client: 'admin', party: { kind: 'guest' } }]);
  });
});

describe('McpToolsHandler — a tool the assistant setting gave (CLEAN-254)', () => {
  const RANCH = {
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  };
  const people: Record<string, ICallerParty> = {
    user: { kind: 'person', userId: 'user-u', role: UserRoleTypes.User },
    other: { kind: 'person', userId: 'user-x', role: UserRoleTypes.User },
    admin: { kind: 'person', userId: 'user-a', role: UserRoleTypes.Admin },
  };
  const as = (token: string): Actor => ({ kind: 'person', token });
  /** `user-u` was given restart_agent, and two names that are not agent tools. */
  const grants = () => ({
    grantedToolsFor: jest.fn((req: Request) => {
      const party = callerParty(req);
      return Promise.resolve(
        party.kind === 'person' && party.userId === 'user-u'
          ? new Set(['restart_agent', 'create_user', 'list_agents'])
          : null,
      );
    }),
  });

  const ranch = (
    options: Pick<HarnessOptions, 'grants' | 'request' | 'manager'> = {},
  ) => {
    const seen: ICallerParty[] = [];
    const run = jest.fn(
      async (_args: unknown, _context: unknown, req: Request) => {
        seen.push(manageCaller(req));
        return ok('done');
      },
    );
    return {
      run,
      seen,
      ...makeHarness(
        [
          { name: 'query_knowledge', instance: { run }, audience: 'everyone' },
          { name: 'list_agents', instance: { run }, audience: 'reader' },
          {
            name: 'restart_agent',
            instance: { run },
            audience: 'manage-agent',
          },
          { name: 'delete_agent', instance: { run }, audience: 'manage-agent' },
          { name: 'create_user', instance: { run }, audience: 'admin' },
        ],
        { request: RANCH, resolver: partyResolver(people), ...options },
      ),
    };
  };
  const namesOf = (result: { tools: { name: string }[] }) =>
    result.tools.map((t) => t.name);
  const refused = (name: string) =>
    `Tool "${name}" is not available to this caller.`;

  it('lists the one manage-agent tool the setting holds, and runs it as a granted call', async () => {
    const { list, call, seen } = ranch({ grants: grants() });

    expect(namesOf(await list(as('user')))).toEqual([
      'query_knowledge',
      'list_agents',
      'restart_agent',
    ]);
    const result = await call('restart_agent', as('user'));
    expect(result.isError).toBeUndefined();
    expect(seen).toEqual([
      {
        kind: 'person',
        userId: 'user-u',
        role: UserRoleTypes.User,
        grantedThroughAssistant: true,
      },
    ]);
  });

  it('refuses the manage-agent tool it does not hold, by name', async () => {
    const { call, run } = ranch({ grants: grants() });

    const result = await call('delete_agent', as('user'));
    expect(result.content[0].text).toBe(refused('delete_agent'));
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps only manage-agent names: a setting lifts nobody into admin', async () => {
    const { list, call, run } = ranch({ grants: grants() });

    expect(namesOf(await list(as('user')))).not.toContain('create_user');
    const result = await call('create_user', as('user'));
    expect(result.content[0].text).toBe(refused('create_user'));
    expect(run).not.toHaveBeenCalled();
  });

  it('a tool of another audience runs without the mark, though the setting names it', async () => {
    const { call, seen } = ranch({ grants: grants() });

    await call('list_agents', as('user'));
    expect(seen).toEqual([
      { kind: 'person', userId: 'user-u', role: UserRoleTypes.User },
    ]);
  });

  it('a person the setting gave nothing has none, and is refused by name', async () => {
    const { list, call, run } = ranch({ grants: grants() });

    expect(namesOf(await list(as('other')))).toEqual([
      'query_knowledge',
      'list_agents',
    ]);
    const result = await call('restart_agent', as('other'));
    expect(result.content[0].text).toBe(refused('restart_agent'));
    expect(run).not.toHaveBeenCalled();
  });

  it('asks about a person below Admin behind an agent, and about nobody else', async () => {
    const asked = grants();
    const { list } = ranch({ grants: asked });

    await list(as('admin'));
    await list(TRUSTED);
    await list();
    expect(asked.grantedToolsFor).not.toHaveBeenCalled();

    await list(as('user'));
    expect(asked.grantedToolsFor).toHaveBeenCalledTimes(1);
  });

  it('is not asked for a person on their own console token', async () => {
    const asked = grants();
    const { list, call, run } = ranch({
      grants: asked,
      request: {
        user: { sub: 'user-u', email: '', roles: [UserRoleTypes.User] },
      },
    });

    expect(namesOf(await list())).toEqual(['query_knowledge', 'list_agents']);
    const result = await call('restart_agent');
    expect(result.content[0].text).toBe(refused('restart_agent'));
    expect(asked.grantedToolsFor).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('fails closed with nothing wired to answer, when the answer cannot be had, and for an answer that is no set', async () => {
    const none = ranch();
    expect(namesOf(await none.list(as('user')))).not.toContain('restart_agent');

    const broken = ranch({
      grants: {
        grantedToolsFor: jest.fn(() => Promise.reject(new Error('db is down'))),
      },
    });
    expect(namesOf(await broken.list(as('user')))).not.toContain(
      'restart_agent',
    );
    const result = await broken.call('restart_agent', as('user'));
    expect(result.content[0].text).toBe(refused('restart_agent'));

    const odd = ranch({
      grants: {
        grantedToolsFor: jest.fn(() =>
          Promise.resolve(['restart_agent'] as never),
        ),
      },
    });
    expect(namesOf(await odd.list(as('user')))).not.toContain('restart_agent');
  });

  it('a creator keeps every manage-agent tool, marked only for the one the setting holds', async () => {
    const { list, call, seen } = ranch({
      grants: grants(),
      manager: { managesAny: jest.fn(() => Promise.resolve(true)) },
    });

    expect(namesOf(await list(as('user')))).toEqual([
      'query_knowledge',
      'list_agents',
      'restart_agent',
      'delete_agent',
    ]);
    await call('delete_agent', as('user'));
    expect(seen[0]).toEqual({
      kind: 'person',
      userId: 'user-u',
      role: UserRoleTypes.User,
    });
  });

  it('one session, two people: what one was given never reaches the other', async () => {
    const { list } = ranch({ grants: grants() });

    const [forUser, forOther] = await Promise.all([
      list(as('user')),
      list(as('other')),
    ]);
    expect(namesOf(forUser)).toContain('restart_agent');
    expect(namesOf(forOther)).not.toContain('restart_agent');
  });
});

describe('McpToolsHandler — the catalogue it lists from (CLEAN-254)', () => {
  const tools = (run = jest.fn(async () => ok('done'))): FakeTool[] => [
    { name: 'kept', instance: { run } },
    { name: 'taken_away', instance: { run } },
  ];
  /** A policy a slice registered at start, as the assistant's is. */
  const withPolicy = (moduleRef: ModuleRef, registry: McpRegistryService) => {
    const catalog = new ToolCatalogService(moduleRef, registry);
    catalog.addPolicy({
      allowedToolsFor: () => Promise.resolve(new Set(['kept'])),
    });
    return catalog;
  };

  it('is the application’s one catalogue, so a policy registered on it narrows tools/list and tools/call', async () => {
    const run = jest.fn(async () => ok('done'));
    const { list, call } = makeHarness(tools(run), {
      sharedCatalog: withPolicy,
    });

    expect((await list()).tools.map((t: { name: string }) => t.name)).toEqual([
      'kept',
    ]);
    const result = await call('taken_away');
    expect(result.content[0].text).toBe(
      'Tool "taken_away" is not available to this caller.',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('builds its own only where no application provides one', async () => {
    const { list } = makeHarness(tools());
    expect((await list()).tools).toHaveLength(2);
  });
});

/**
 * RANCH-79. A tool is handed what its own schema declares and nothing else:
 * the handler parses the arguments of a call with the schema the tool was
 * registered with, before the tool's method runs. A key the schema does not
 * declare never reaches the method, a declared one of the wrong shape refuses
 * the call, and the refusal names the argument without repeating what was
 * sent. `tool-arguments.spec.ts` holds the same rule for every real tool.
 */
describe('McpToolsHandler — a tool receives what its schema declares (RANCH-79)', () => {
  const run = jest.fn(async (_args: unknown) => ok('ran'));
  const receivedBy = (fn: jest.Mock) => fn.mock.calls[0][0] as unknown;
  const tool = (parameters: z.ZodTypeAny, method = run): FakeTool => ({
    name: 'update_thing',
    instance: { run: method },
    parameters,
  });

  beforeEach(() => run.mockClear());

  it('drops a key the schema does not declare before the method runs', async () => {
    const { callWith } = makeHarness([
      tool(z.object({ id: z.string(), label: z.string().optional() })),
    ]);

    const result = await callWith('update_thing', {
      id: 'thing-1',
      role: 'Owner',
      ownerId: 'user-2',
    });

    expect(result.content[0].text).toBe('ran');
    expect(receivedBy(run)).toEqual({ id: 'thing-1' });
  });

  it('drops an undeclared key inside a declared object too', async () => {
    const { callWith } = makeHarness([
      tool(
        z.object({
          id: z.string(),
          setup: z.object({ image: z.string() }).optional(),
        }),
      ),
    ]);

    await callWith('update_thing', {
      id: 'thing-1',
      setup: { image: 'bakery:1', privileged: true },
    });

    expect(receivedBy(run)).toEqual({
      id: 'thing-1',
      setup: { image: 'bakery:1' },
    });
  });

  it('keeps every entry of an argument declared as open-ended', async () => {
    const { callWith } = makeHarness([
      tool(
        z.object({
          id: z.string(),
          env: z.record(z.string(), z.string()).optional(),
          config: z.record(z.unknown()).optional(),
        }),
      ),
    ]);
    const args = {
      id: 'thing-1',
      env: { REGION: 'north', TIER: 'two' },
      config: { retries: 3, nested: { anything: ['goes', 1] } },
    };

    await callWith('update_thing', args);

    expect(receivedBy(run)).toEqual(args);
  });

  it('refuses a declared argument of the wrong type and names it', async () => {
    const { callWith } = makeHarness([
      tool(z.object({ id: z.string(), limit: z.number().int().optional() })),
    ]);

    const result = await callWith('update_thing', {
      id: 'thing-1',
      limit: 'twenty',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('update_thing');
    expect(result.content[0].text).toContain(
      '`limit`: expected number, received string',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a call that leaves a required argument out and names it', async () => {
    const { callWith } = makeHarness([
      tool(z.object({ id: z.string(), label: z.string() })),
    ]);

    const result = await callWith('update_thing', { label: 'Bakery' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('`id`: required, expected string');
    expect(result.content[0].text).not.toContain('`label`');
    expect(run).not.toHaveBeenCalled();
  });

  it('says what was expected without repeating what was sent', async () => {
    const { callWith } = makeHarness([
      tool(
        z.object({
          kind: z.enum(['string', 'json']),
          secrets: z.record(z.string(), z.string()).optional(),
        }),
      ),
    ]);

    const result = await callWith('update_thing', {
      kind: 'made-up-secret-value',
      secrets: { 'made-up-secret-name': 42 },
    });

    const text = result.content[0].text as string;
    expect(result.isError).toBe(true);
    expect(text).toContain('`kind`: expected one of "string", "json"');
    expect(text).toContain(
      '`secrets[entry]`: expected string, received number',
    );
    expect(text).not.toContain('made-up-secret');
    expect(run).not.toHaveBeenCalled();
  });

  it('runs a tool called with no arguments at all on an empty object', async () => {
    const { callWith } = makeHarness([
      tool(z.object({ label: z.string().optional() })),
    ]);

    await callWith('update_thing', undefined);

    expect(receivedBy(run)).toEqual({});
  });

  it('applies a default the schema declares', async () => {
    const { callWith } = makeHarness([
      tool(
        z.object({
          id: z.string(),
          kind: z.enum(['string', 'json']).optional().default('string'),
        }),
      ),
    ]);

    await callWith('update_thing', { id: 'thing-1' });

    expect(receivedBy(run)).toEqual({ id: 'thing-1', kind: 'string' });
  });

  describe('a `null` sent for "nothing"', () => {
    it('reaches the tool as an argument that was not sent, when the argument is optional', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({
            id: z.string(),
            label: z.string().optional(),
            limit: z.number().int().optional(),
          }),
        ),
      ]);

      const result = await callWith('update_thing', {
        id: 'thing-1',
        label: null,
        limit: null,
      });

      expect(result.content[0].text).toBe('ran');
      expect(receivedBy(run)).toEqual({ id: 'thing-1' });
    });

    it('lets a default the schema declares fill in', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({
            id: z.string(),
            kind: z.enum(['string', 'json']).optional().default('string'),
          }),
        ),
      ]);

      await callWith('update_thing', { id: 'thing-1', kind: null });

      expect(receivedBy(run)).toEqual({ id: 'thing-1', kind: 'string' });
    });

    it('arrives as null where the schema says null means something', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({
            id: z.string(),
            description: z.string().nullable().optional(),
          }),
        ),
      ]);

      await callWith('update_thing', { id: 'thing-1', description: null });

      expect(receivedBy(run)).toEqual({ id: 'thing-1', description: null });
    });

    it('refuses the call when the argument is required', async () => {
      const { callWith } = makeHarness([
        tool(z.object({ id: z.string(), label: z.string().optional() })),
      ]);

      const result = await callWith('update_thing', { id: null, label: null });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        '`id`: expected string, received null',
      );
      expect(result.content[0].text).not.toContain('`label`');
      expect(run).not.toHaveBeenCalled();
    });

    it('is dropped inside a declared object and inside a list of them', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({
            id: z.string(),
            setup: z
              .object({ image: z.string(), tag: z.string().optional() })
              .optional(),
            ranges: z
              .array(z.object({ sheet: z.string(), to: z.string().optional() }))
              .optional(),
          }),
        ),
      ]);

      await callWith('update_thing', {
        id: 'thing-1',
        setup: { image: 'bakery', tag: null },
        ranges: [
          { sheet: 'first', to: null },
          { sheet: 'second', to: 'B2' },
        ],
      });

      expect(receivedBy(run)).toEqual({
        id: 'thing-1',
        setup: { image: 'bakery' },
        ranges: [{ sheet: 'first' }, { sheet: 'second', to: 'B2' }],
      });
    });

    it('is kept inside an argument declared as open-ended', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({
            id: z.string(),
            config: z.record(z.unknown()).optional(),
            value: z.unknown(),
          }),
        ),
      ]);
      const args = {
        id: 'thing-1',
        config: { retries: null, nested: { also: null } },
        value: null,
      };

      await callWith('update_thing', args);

      expect(receivedBy(run)).toEqual(args);
    });

    it('does not turn a number sent as text into a number', async () => {
      const { callWith } = makeHarness([
        tool(z.object({ id: z.string(), limit: z.number().optional() })),
      ]);

      const result = await callWith('update_thing', {
        id: 'thing-1',
        limit: '20',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        '`limit`: expected number, received string',
      );
      expect(run).not.toHaveBeenCalled();
    });
  });

  it('reads a declared argument from the call itself, never from a `__proto__` key in it', async () => {
    const { callWith } = makeHarness([
      tool(z.object({ id: z.string(), force: z.boolean().optional() })),
    ]);

    await callWith(
      'update_thing',
      JSON.parse('{"id":"thing-1","label":null,"__proto__":{"force":true}}'),
    );

    const received = receivedBy(run) as { force?: boolean };
    expect(received).toEqual({ id: 'thing-1' });
    expect(received.force).toBeUndefined();
  });

  it('refuses a tool whose declaration is not a schema, rather than run it unparsed', async () => {
    const { callWith } = makeHarness([
      tool({ type: 'object' } as unknown as z.ZodTypeAny),
    ]);

    const result = await callWith('update_thing', { id: 'thing-1' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('update_thing');
    expect(run).not.toHaveBeenCalled();
  });

  it('answers a caller the tool is not for before it says anything about arguments', async () => {
    const { callWith } = makeHarness([
      { ...tool(z.object({ id: z.string() })), audience: 'admin' },
    ]);

    const result = await callWith('update_thing', {});

    expect(result.content[0].text).toBe(
      'Tool "update_thing" is not available to this caller.',
    );
  });

  describe('a destructive tool called without `confirm`', () => {
    /** The way a real tool does it: look the thing up, then ask. */
    const remove = jest.fn(async (args: { id: string; confirm: boolean }) => {
      const refusal = confirmed(args, 'delete the agent «Docs Helper»');
      if (refusal) return refusal;
      return ok('deleted');
    });
    const parameters = z.object({ id: z.string(), confirm: z.boolean() });

    beforeEach(() => remove.mockClear());

    it('answers the sentence the tool has always answered, with what it is about to do', async () => {
      const { callWith } = makeHarness([tool(parameters, remove)]);

      const result = await callWith('update_thing', { id: 'agent-1' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe(
        'This will delete the agent «Docs Helper». Ask the person to confirm, then call again with confirm: true.',
      );
      // The tool was told "not confirmed" in the type it declares.
      expect(receivedBy(remove)).toEqual({ id: 'agent-1', confirm: false });
    });

    it('runs once the person has said yes', async () => {
      const { callWith } = makeHarness([tool(parameters, remove)]);

      const result = await callWith('update_thing', {
        id: 'agent-1',
        confirm: true,
      });

      expect(result.content[0].text).toBe('deleted');
    });

    it('still names an argument that is missing beside it', async () => {
      const { callWith } = makeHarness([tool(parameters, remove)]);

      const result = await callWith('update_thing', {});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        '`id`: required, expected string',
      );
      expect(result.content[0].text).not.toContain('`confirm`');
      expect(remove).not.toHaveBeenCalled();
    });

    it('refuses a `confirm` that is not a yes or a no', async () => {
      const { callWith } = makeHarness([tool(parameters, remove)]);

      const result = await callWith('update_thing', {
        id: 'agent-1',
        confirm: 'yes',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        '`confirm`: expected boolean, received string',
      );
      expect(remove).not.toHaveBeenCalled();
    });

    it('leaves an optional `confirm` for the tool to read as absent', async () => {
      const { callWith } = makeHarness([
        tool(
          z.object({ id: z.string(), confirm: z.boolean().optional() }),
          remove,
        ),
      ]);

      await callWith('update_thing', { id: 'agent-1' });

      expect(receivedBy(remove)).toEqual({ id: 'agent-1' });
    });
  });
});

/**
 * RANCH-79. An agent's token lives a year and used to carry the role it was
 * issued with: Owner for the Ranch assistant. Demoted, replaced by another
 * agent or deleted, it kept the Owner's standing at the tools for as long
 * as the token verified. What an agent may do is now what its row says at
 * the moment of the call. The handler reads the row once for a tools/list
 * and once for a tools/call, whatever the number of tools, and a row that
 * is gone is nobody at all.
 */
describe('McpToolsHandler — the calling agent’s standing is its row (RANCH-79)', () => {
  // The token `ranch` was deployed with while it was the assistant.
  const OLD_ASSISTANT_TOKEN = {
    user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
  };
  // The token an ordinary agent is deployed with.
  const PLAIN_TOKEN = {
    user: { sub: 'agent:helper', email: '', roles: [UserRoleTypes.Agent] },
  };
  const tools = (run: jest.Mock) => [
    {
      name: 'query_knowledge',
      instance: { run },
      audience: 'everyone' as const,
    },
    { name: 'agent_secret_set', instance: { run }, audience: 'agent' as const },
    { name: 'delete_agent', instance: { run }, audience: 'admin' as const },
    { name: 'delete_user', instance: { run }, audience: 'owner' as const },
  ];
  const namesOf = (result: { tools: { name: string }[] }) =>
    result.tools.map((t) => t.name);
  const make = (
    request: object,
    agents?: Record<string, boolean | null> | 'unreadable',
  ) => {
    const run = jest.fn(async () => ok('done'));
    return {
      run,
      ...makeHarness(tools(run), {
        request,
        resolver: partyResolver(),
        ...(agents ? { agents } : {}),
      }),
    };
  };

  it('reads the row once for a listing and once for a call, not once per tool', async () => {
    const { list, call, standingOf } = make(OLD_ASSISTANT_TOKEN);

    expect(namesOf(await list(TRUSTED))).toHaveLength(4);
    expect(standingOf).toHaveBeenCalledTimes(1);
    expect(standingOf).toHaveBeenCalledWith('ranch', undefined);

    await call('delete_user', TRUSTED);
    expect(standingOf).toHaveBeenCalledTimes(2);
  });

  it('says when the token was issued, so the row can be held against it', async () => {
    const { list, standingOf } = make({
      user: { ...OLD_ASSISTANT_TOKEN.user, iat: 1_797_847_200 },
    });
    await list(TRUSTED);
    expect(standingOf).toHaveBeenCalledWith('ranch', 1_797_847_200);
  });

  it('a token that says Owner, for an agent that is no longer the assistant: an ordinary agent’s tools', async () => {
    const { list, call, run } = make(OLD_ASSISTANT_TOKEN, { ranch: false });

    expect(namesOf(await list(TRUSTED))).toEqual([
      'query_knowledge',
      'agent_secret_set',
    ]);
    for (const name of ['delete_agent', 'delete_user']) {
      const refused = await call(name, TRUSTED);
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text).toBe(
        `Tool "${name}" is not available to this caller.`,
      );
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('a token that says Agent, for the agent that is the assistant now: the Owner’s tools', async () => {
    const { list, call, run } = make(PLAIN_TOKEN, { helper: true });

    expect(namesOf(await list(TRUSTED))).toHaveLength(4);
    expect((await call('delete_user', TRUSTED)).isError).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a deleted agent’s token lists nothing and runs nothing, and is told why', async () => {
    const { list, call, run } = make(OLD_ASSISTANT_TOKEN, { ranch: null });

    expect(namesOf(await list(TRUSTED))).toEqual([]);
    expect(namesOf(await list())).toEqual([]);
    // Not even a tool everybody has, and not the agent's own self-service.
    for (const name of ['query_knowledge', 'agent_secret_set', 'delete_user']) {
      const refused = await call(name, TRUSTED);
      expect(refused.isError).toBe(true);
      expect(refused.content[0].text).toBe(AGENT_GONE_REFUSAL);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('a row that cannot be read leaves an ordinary agent: the failure hands out nothing', async () => {
    const { list, call, run } = make(OLD_ASSISTANT_TOKEN, 'unreadable');

    expect(namesOf(await list(TRUSTED))).toEqual([
      'query_knowledge',
      'agent_secret_set',
    ]);
    expect((await call('delete_user', TRUSTED)).isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
    // And nothing was taken for a deletion either: the agent keeps its own.
    expect((await call('agent_secret_set', TRUSTED)).isError).toBeUndefined();
  });

  it('asks nothing about a person’s console token', async () => {
    const { list, standingOf } = make({
      user: { sub: 'user-o', email: '', roles: [UserRoleTypes.Owner] },
    });

    expect(namesOf(await list())).toEqual([
      'query_knowledge',
      'delete_agent',
      'delete_user',
    ]);
    expect(standingOf).not.toHaveBeenCalled();
  });
});
