import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  EPHEMERAL_BUNDLE_TTL_MS,
  McpOauthService,
  SIGNIN_NO_LONGER_ALLOWED,
  SUBJECT_NOT_YOURS,
  allowedReturnTo,
} from './mcpOauth.service';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import {
  MemoryAgentAccessGateway,
  usersGateway,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { isSaidOnCallbackPage } from './mcpOauthCallbackRefusal';
import {
  isEphemeralSubject,
  mcpOauthSecretKey,
  parseMcpOauthSecretKey,
  type IMcpOauthBundle,
} from './mcpOauth.types';

/**
 * Per-user tokens (CLEAN-80): where a bundle lands, which one `status`
 * answers with, what `mcp_connected` names, and which bundles the sweep is
 * allowed to drop. Discovery, registration and the code exchange are the
 * client's job and are stubbed to their happy answers here.
 */

const META = {
  issuer: 'https://mcp.silpo.test',
  authorization_endpoint: 'https://auth.silpo.test/authorize',
  token_endpoint: 'https://auth.silpo.test/token',
  registration_endpoint: 'https://auth.silpo.test/register',
  revocation_endpoint: 'https://auth.silpo.test/revoke',
  scopes_supported: ['catalog'],
};

const SERVER = {
  id: 'srv-1',
  name: 'Silpo',
  url: 'https://mcp.silpo.test/mcp',
  authType: 'oauth',
  oauthClientId: 'client-1',
};

const DAY = 24 * 60 * 60 * 1000;

const bundle = (overrides: Partial<IMcpOauthBundle> = {}): string =>
  JSON.stringify({
    clientId: 'client-1',
    issuer: META.issuer,
    authorizationEndpoint: META.authorization_endpoint,
    tokenEndpoint: META.token_endpoint,
    revocationEndpoint: META.revocation_endpoint,
    accessToken: 'at',
    refreshToken: 'rt',
    expiresAt: null,
    scope: null,
    ...overrides,
  } satisfies IMcpOauthBundle);

function harness() {
  const states = new Map<string, Record<string, unknown>>();
  const prisma = {
    mcpOauthState: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        states.set(data.state as string, { ...data, createdAt: new Date() });
        return data;
      }),
      findUnique: jest.fn(
        async ({ where }: { where: { state: string } }) =>
          states.get(where.state) ?? null,
      ),
      delete: jest.fn(async ({ where }: { where: { state: string } }) => {
        states.delete(where.state);
      }),
    },
  };
  const stores = new Map<string, Map<string, string>>();
  const secrets = {
    list: jest.fn(async (agentId: string) => ({
      secrets: [...(stores.get(agentId) ?? new Map<string, string>())].map(
        ([name, value]) => ({ name, value }),
      ),
    })),
    set: jest.fn(async (agentId: string, key: string, value: string) => {
      if (!stores.has(agentId)) stores.set(agentId, new Map());
      stores.get(agentId)!.set(key, value);
    }),
    delete: jest.fn(async (agentId: string, key: string) => {
      stores.get(agentId)?.delete(key);
    }),
  };
  const client = {
    discover: jest.fn().mockResolvedValue({
      metadata: META,
      resource: SERVER.url,
      via: 'origin',
    }),
    register: jest.fn().mockResolvedValue('client-1'),
    exchangeCode: jest.fn().mockResolvedValue({
      access_token: 'at-new',
      refresh_token: 'rt-new',
      expires_in: 3600,
    }),
    revoke: jest.fn().mockResolvedValue(undefined),
  };
  const servers = {
    findById: jest.fn().mockResolvedValue(SERVER),
    update: jest.fn(),
    setOauthClientId: jest.fn().mockResolvedValue(undefined),
  };
  const bridle = { notifyMcpConnected: jest.fn() };
  const agents = {
    findAll: jest.fn().mockResolvedValue([{ id: 'agent-1' }]),
    // The Ranch assistant (RANCH-8): only the Owner connects anything on it.
    findAdmin: jest
      .fn()
      .mockResolvedValue({ id: 'agent-ranch', name: 'Ranch' }),
  };
  // Who is who today (RANCH-8): the callback asks again.
  const people = [
    { id: 'user-owner', role: UserRoleTypes.Owner, status: 'active' },
    { id: 'user-admin', role: UserRoleTypes.Admin, status: 'active' },
    { id: 'user-a', role: UserRoleTypes.User, status: 'active' },
  ];
  const lists = new MemoryAgentAccessGateway([
    'agent-1',
    'agent-2',
    'agent-ranch',
  ]);
  const access = new AgentAccessService(lists, usersGateway(people as never));
  // Stands in for IInfraConfigGateway — the explicitly configured public
  // origin (setting or env), already stripped of a trailing slash.
  const infra = {
    getConfiguredApiPublicUrl: jest
      .fn()
      .mockResolvedValue('https://ranch.test'),
  };

  const service = new McpOauthService(
    servers as never,
    client as never,
    prisma as never,
    secrets as never,
    bridle as never,
    agents as never,
    infra as never,
    access,
  );
  return {
    service,
    prisma,
    secrets,
    client,
    servers,
    bridle,
    agents,
    infra,
    stores,
    people,
    lists,
    states,
  };
}

/** Runs start + callback and returns what the callback stored. */
async function connect(
  h: ReturnType<typeof harness>,
  input: { subject?: string; email?: string },
) {
  const { authorizeUrl } = await h.service.start({
    serverId: 'srv-1',
    agentId: 'agent-1',
    ...input,
  });
  const state = new URL(authorizeUrl).searchParams.get('state') as string;
  return h.service.handleCallback('srv-1', state, 'code-1');
}

describe('McpOauthService — where a token lands', () => {
  it('stores a personal bundle under server + subject and names the subject to the agent', async () => {
    const h = harness();

    const result = await connect(h, {
      subject: 'user-a',
      email: 'a@example.test',
    });

    expect(result).toEqual({
      agentId: 'agent-1',
      serverName: 'Silpo',
      subject: 'user-a',
      redirectBack: null,
    });
    const stored = JSON.parse(
      h.stores.get('agent-1')!.get('mcpOauth:srv-1:user-a') as string,
    ) as IMcpOauthBundle;
    expect(stored).toMatchObject({
      subject: 'user-a',
      email: 'a@example.test',
      refreshToken: 'rt-new',
      revocationEndpoint: META.revocation_endpoint,
    });
    expect(stored.connectedAt).toEqual(expect.any(Number));
    expect(stored.lastUsedAt).toBe(stored.connectedAt);
    expect(h.bridle.notifyMcpConnected).toHaveBeenCalledWith('agent-1', {
      server: 'Silpo',
      serverId: 'srv-1',
      subject: 'user-a',
    });
  });

  it('stores an agent-wide bundle under the bare key when no subject was given', async () => {
    const h = harness();

    const result = await connect(h, {});

    expect(result.subject).toBe('agent-1');
    expect(h.stores.get('agent-1')!.has('mcpOauth:srv-1')).toBe(true);
    expect(h.bridle.notifyMcpConnected).toHaveBeenCalledWith('agent-1', {
      server: 'Silpo',
      serverId: 'srv-1',
      subject: 'agent-1',
    });
  });

  it('keeps two people on one agent apart', async () => {
    const h = harness();

    await connect(h, { subject: 'user-a' });
    await connect(h, { subject: 'user-b' });

    expect([...h.stores.get('agent-1')!.keys()].sort()).toEqual([
      'mcpOauth:srv-1:user-a',
      'mcpOauth:srv-1:user-b',
    ]);
  });

  it('refuses a state it never minted', async () => {
    const h = harness();
    await expect(
      h.service.handleCallback('srv-1', 'nope', 'code'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('McpOauthService — status', () => {
  it('answers with the subject bundle first, then the agent-wide one, then nothing', async () => {
    const h = harness();
    await h.secrets.set('agent-1', mcpOauthSecretKey('srv-1'), bundle());
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'user-a'),
      bundle({ subject: 'user-a', email: 'a@example.test', connectedAt: 5 }),
    );

    await expect(
      h.service.status('srv-1', 'agent-1', 'user-a'),
    ).resolves.toEqual({
      connected: true,
      scope: 'subject',
      email: 'a@example.test',
      connectedAt: 5,
    });
    await expect(
      h.service.status('srv-1', 'agent-1', 'user-b'),
    ).resolves.toEqual({
      connected: true,
      scope: 'agent',
    });
    await h.secrets.delete('agent-1', mcpOauthSecretKey('srv-1'));
    await expect(
      h.service.status('srv-1', 'agent-1', 'user-b'),
    ).resolves.toEqual({
      connected: false,
      scope: null,
    });
  });

  it('does not count a bundle without a refresh token as connected', async () => {
    const h = harness();
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1'),
      bundle({ refreshToken: null }),
    );
    await expect(h.service.status('srv-1', 'agent-1')).resolves.toMatchObject({
      connected: false,
    });
  });
});

describe('McpOauthService — sweeping per-browser subjects', () => {
  it('drops stale anon/share bundles, revokes first, and leaves users and fresh ones alone', async () => {
    const h = harness();
    const now = Date.now();
    const stale = now - EPHEMERAL_BUNDLE_TTL_MS - DAY;
    const fresh = now - DAY;
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'anon-old'),
      bundle({ lastUsedAt: stale }),
    );
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'share-old'),
      bundle({ connectedAt: stale }),
    );
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'anon-new'),
      bundle({ lastUsedAt: fresh }),
    );
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'user-old'),
      bundle({ lastUsedAt: stale }),
    );
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1'),
      bundle({ lastUsedAt: stale }),
    );
    await h.secrets.set('agent-1', 'OTHER_SECRET', 'keep');

    const dropped = await h.service.sweepEphemeral(now);

    expect(dropped).toBe(2);
    expect([...h.stores.get('agent-1')!.keys()].sort()).toEqual([
      'OTHER_SECRET',
      'mcpOauth:srv-1',
      'mcpOauth:srv-1:anon-new',
      'mcpOauth:srv-1:user-old',
    ]);
    expect(h.client.revoke).toHaveBeenCalledTimes(2);
    expect(h.client.revoke).toHaveBeenCalledWith(
      META.revocation_endpoint,
      'rt',
      'client-1',
      SERVER.url,
    );
  });

  // RANCH-79, A35: the endpoint was stored with the bundle, and the client
  // judges it by the tool server it belongs to. One server lookup a sweep,
  // and no server means no list.
  it('tells the client which tool server a revocation belongs to, and nothing for one that is gone', async () => {
    const h = harness();
    const stale = Date.now() - EPHEMERAL_BUNDLE_TTL_MS - DAY;
    h.servers.findById.mockImplementation((id: string) =>
      Promise.resolve(id === 'srv-1' ? SERVER : null),
    );
    for (const key of [
      mcpOauthSecretKey('srv-1', 'anon-a'),
      mcpOauthSecretKey('srv-1', 'anon-b'),
      mcpOauthSecretKey('srv-gone', 'anon-c'),
    ]) {
      await h.secrets.set('agent-1', key, bundle({ lastUsedAt: stale }));
    }

    await expect(h.service.sweepEphemeral()).resolves.toBe(3);

    const told = h.client.revoke.mock.calls.map((call: unknown[]) => call[3]);
    expect(told.sort()).toEqual([SERVER.url, SERVER.url, undefined].sort());
    expect(h.servers.findById).toHaveBeenCalledTimes(2);
  });

  it('still deletes when the provider refuses the revocation', async () => {
    const h = harness();
    h.client.revoke.mockRejectedValueOnce(new Error('503'));
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'anon-old'),
      bundle({ lastUsedAt: Date.now() - EPHEMERAL_BUNDLE_TTL_MS - DAY }),
    );

    await expect(h.service.sweepEphemeral()).resolves.toBe(1);
    expect(h.stores.get('agent-1')!.size).toBe(0);
  });

  it('treats a bundle with no timestamps as stale — nothing ever used it', async () => {
    const h = harness();
    await h.secrets.set(
      'agent-1',
      mcpOauthSecretKey('srv-1', 'anon-x'),
      bundle(),
    );
    await expect(h.service.sweepEphemeral()).resolves.toBe(1);
  });
});

describe('secret key helpers', () => {
  it('builds and parses both key shapes', () => {
    expect(mcpOauthSecretKey('srv-1')).toBe('mcpOauth:srv-1');
    expect(mcpOauthSecretKey('srv-1', 'user-a')).toBe('mcpOauth:srv-1:user-a');
    expect(parseMcpOauthSecretKey('mcpOauth:srv-1')).toEqual({
      serverId: 'srv-1',
      subject: null,
    });
    expect(parseMcpOauthSecretKey('mcpOauth:srv-1:share-v7')).toEqual({
      serverId: 'srv-1',
      subject: 'share-v7',
    });
    expect(parseMcpOauthSecretKey('GITHUB_TOKEN')).toBeNull();
    expect(parseMcpOauthSecretKey('mcpOauth:')).toBeNull();
  });

  it('knows which subjects are per browser', () => {
    expect(isEphemeralSubject('anon-abc')).toBe(true);
    expect(isEphemeralSubject('share-v7')).toBe(true);
    expect(isEphemeralSubject('user-1')).toBe(false);
    expect(isEphemeralSubject('agent-1')).toBe(false);
  });
});

/**
 * The S3-backed secret gateway lists entries as `<agentId>/<key>`; the AWS
 * one as the bare key. Found live: a bundle stored a minute earlier read as
 * "not connected" because the comparison only knew the bare form.
 */
describe('McpOauthService — scoped secret names from the file gateway', () => {
  it('finds a bundle listed under the agent scope prefix', async () => {
    const h = harness();
    h.secrets.list.mockResolvedValueOnce({
      secrets: [
        {
          name: `agent-1/${mcpOauthSecretKey('srv-1', 'user-a')}`,
          value: bundle({ subject: 'user-a', email: 'a@example.test' }),
        },
      ],
    });

    await expect(
      h.service.status('srv-1', 'agent-1', 'user-a'),
    ).resolves.toMatchObject({
      connected: true,
      scope: 'subject',
      email: 'a@example.test',
    });
  });

  it('sweeps a stale per-browser bundle listed under the scope prefix, deleting by the listed name', async () => {
    const h = harness();
    const stale = Date.now() - EPHEMERAL_BUNDLE_TTL_MS - DAY;
    const listed = `agent-1/${mcpOauthSecretKey('srv-1', 'share-old')}`;
    h.secrets.list.mockResolvedValueOnce({
      secrets: [{ name: listed, value: bundle({ lastUsedAt: stale }) }],
    });

    await expect(h.service.sweepEphemeral()).resolves.toBe(1);
    expect(h.secrets.delete).toHaveBeenCalledWith('agent-1', listed);
  });
});

/**
 * Where the redirect points. The platform resolves its public address in one
 * place (setting → env → integration); a connect that read only the env var
 * answered "not configured" on a cluster where the operator had set the
 * setting from the console (seen on ranch.cleanslice.org).
 */
describe('McpOauthService — public API URL', () => {
  it('builds the redirect from the resolved public URL', async () => {
    const h = harness();
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
    });
    expect(new URL(authorizeUrl).searchParams.get('redirect_uri')).toBe(
      'https://ranch.test/mcp-servers/srv-1/oauth/callback',
    );
  });

  it('refuses to start when no public URL is configured, naming the setting', async () => {
    const h = harness();
    h.infra.getConfiguredApiPublicUrl.mockResolvedValueOnce(null);
    await expect(
      h.service.start({ serverId: 'srv-1', agentId: 'agent-1' }),
    ).rejects.toThrow(/api_public_url/);
    expect(h.client.register).not.toHaveBeenCalled();
  });
});

/**
 * The first connect registers ranch as an OAuth client and remembers the id
 * on the server row. Seen on ranch.cleanslice.org: doing that through the
 * ordinary update bumped updatedAt, and the drift check then told every
 * console the agent needed a restart it did not need (CLEAN-118).
 */
describe('McpOauthService — remembering the registered client id', () => {
  it('stores the client id through the timestamp-preserving write, not update', async () => {
    const h = harness();
    h.servers.findById.mockResolvedValue({ ...SERVER, oauthClientId: null });

    await h.service.start({ serverId: 'srv-1', agentId: 'agent-1' });

    expect(h.client.register).toHaveBeenCalledTimes(1);
    // RANCH-79, A35: with the tool server the endpoint was announced for.
    expect(h.client.register).toHaveBeenCalledWith(
      META.registration_endpoint,
      'Ranch',
      'https://ranch.test/mcp-servers/srv-1/oauth/callback',
      SERVER.url,
    );
    expect(h.servers.setOauthClientId).toHaveBeenCalledWith(
      'srv-1',
      'client-1',
    );
    expect(h.servers.update).not.toHaveBeenCalled();
  });

  it('does not register again once the id is known', async () => {
    const h = harness();
    await h.service.start({ serverId: 'srv-1', agentId: 'agent-1' });
    expect(h.client.register).not.toHaveBeenCalled();
    expect(h.servers.setOauthClientId).not.toHaveBeenCalled();
  });
});

/**
 * The return address (CLEAN-120): kept only on our own origins, dropped
 * without failing the connect otherwise, and handed back by the callback.
 */
describe('McpOauthService — where the callback page returns to', () => {
  const originalAdmin = process.env.ADMIN_URL;
  beforeEach(() => {
    process.env.ADMIN_URL = 'https://admin.ranch.test';
  });
  afterEach(() => {
    if (originalAdmin === undefined) delete process.env.ADMIN_URL;
    else process.env.ADMIN_URL = originalAdmin;
  });

  it('keeps a console address and returns it from the callback', async () => {
    const h = harness();
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
      subject: 'user-a',
      returnTo: 'https://admin.ranch.test/agents/agent-1',
    });
    const state = new URL(authorizeUrl).searchParams.get('state') as string;
    const result = await h.service.handleCallback('srv-1', state, 'code-1');
    expect(result.redirectBack).toBe('https://admin.ranch.test/agents/agent-1');
  });

  it('drops an address on a foreign origin but still connects', async () => {
    const h = harness();
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
      returnTo: 'https://evil.test/agents/agent-1',
    });
    const state = new URL(authorizeUrl).searchParams.get('state') as string;
    const result = await h.service.handleCallback('srv-1', state, 'code-1');
    expect(result.redirectBack).toBeNull();
  });

  it('keeps an app-console address derived from ADMIN_URL, with no PUBLIC_APP_URL set', async () => {
    const originalApp = process.env.PUBLIC_APP_URL;
    delete process.env.PUBLIC_APP_URL;
    try {
      const h = harness();
      const { authorizeUrl } = await h.service.start({
        serverId: 'srv-1',
        agentId: 'agent-1',
        subject: 'user-a',
        returnTo: 'https://ranch.test/agents/agent-1',
      });
      const state = new URL(authorizeUrl).searchParams.get('state') as string;
      const result = await h.service.handleCallback('srv-1', state, 'code-1');
      expect(result.redirectBack).toBe('https://ranch.test/agents/agent-1');
    } finally {
      if (originalApp === undefined) delete process.env.PUBLIC_APP_URL;
      else process.env.PUBLIC_APP_URL = originalApp;
    }
  });

  it('accepts localhost for development and refuses non-http schemes', () => {
    const own = ['https://admin.ranch.test'];
    expect(allowedReturnTo('http://localhost:3002/agents/a', own)).toBe(
      'http://localhost:3002/agents/a',
    );
    expect(allowedReturnTo('javascript:alert(1)', own)).toBeNull();
    expect(allowedReturnTo('not a url', own)).toBeNull();
    expect(allowedReturnTo(undefined, own)).toBeNull();
  });
});

/**
 * RANCH-8, owner decision C11 (FR-019 – FR-021). Only the Owner connects a
 * tool-server account on the Ranch assistant, and only the Owner connects
 * one for another person anywhere. The runtime's door names no person, so on
 * the assistant it lets through only the Owner's own identity. Whoever
 * started a sign-in is asked again at the callback, as they are then,
 * before the code is exchanged: a refused sign-in stores nothing and costs
 * no call to the provider.
 */
describe('McpOauthService — who may connect (RANCH-8)', () => {
  const startAndCallback = async (
    h: ReturnType<typeof harness>,
    input: Record<string, unknown>,
  ) => {
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
      ...input,
    } as never);
    const state = new URL(authorizeUrl).searchParams.get('state') as string;
    return h.service
      .handleCallback('srv-1', state, 'code-1')
      .catch((e: unknown) => e);
  };

  describe('the runtime door', () => {
    it('on the assistant: the Owner’s channel and a live Owner pass; anybody else, and agent-wide, do not', async () => {
      const h = harness();
      expect(await h.service.runtimeRefusal('agent-ranch', 'admin')).toBeNull();
      expect(
        await h.service.runtimeRefusal('agent-ranch', 'user-owner'),
      ).toBeNull();
      const refused =
        'Ranch is the Ranch assistant. Only the Owner can connect a tool server on it.';
      expect(await h.service.runtimeRefusal('agent-ranch', 'user-a')).toBe(
        refused,
      );
      expect(await h.service.runtimeRefusal('agent-ranch', 'user-admin')).toBe(
        refused,
      );
      expect(await h.service.runtimeRefusal('agent-ranch', undefined)).toBe(
        refused,
      );
      expect(await h.service.runtimeRefusal('agent-ranch', 'anon-x')).toBe(
        refused,
      );
    });

    it('on another agent: as before', async () => {
      const h = harness();
      expect(await h.service.runtimeRefusal('agent-1', 'user-a')).toBeNull();
      expect(await h.service.runtimeRefusal('agent-1', undefined)).toBeNull();
    });
  });

  describe('the start is kept with who made it', () => {
    it('records startedVia and startedById', async () => {
      const h = harness();
      await h.service.start({
        serverId: 'srv-1',
        agentId: 'agent-1',
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      await h.service.start({ serverId: 'srv-1', agentId: 'agent-1' });
      const rows = [...h.states.values()];
      expect(rows[0]).toMatchObject({
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      expect(rows[1]).toMatchObject({
        startedVia: 'runtime',
        startedById: null,
      });
    });
  });

  describe('the callback asks again (FR-021)', () => {
    const refusedBefore = async (
      h: ReturnType<typeof harness>,
      out: unknown,
      sentence: string,
    ) => {
      expect(out).toBeInstanceOf(ForbiddenException);
      expect((out as ForbiddenException).message).toBe(sentence);
      expect(h.client.exchangeCode).not.toHaveBeenCalled();
      expect(h.secrets.set).not.toHaveBeenCalled();
      expect(h.bridle.notifyMcpConnected).not.toHaveBeenCalled();
      expect(h.states.size).toBe(0);
    };

    it('an Admin who started it for themselves completes it, as before', async () => {
      const h = harness();
      const out = await startAndCallback(h, {
        subject: 'user-admin',
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      expect(out).toMatchObject({ subject: 'user-admin' });
    });

    it('refused once the Admin is a User, disabled or gone', async () => {
      for (const change of ['demote', 'disable', 'delete'] as const) {
        const h = harness();
        const { authorizeUrl } = await h.service.start({
          serverId: 'srv-1',
          agentId: 'agent-1',
          subject: 'user-admin',
          startedVia: 'tool',
          startedById: 'user-admin',
        });
        const admin = h.people.find((p) => p.id === 'user-admin')!;
        if (change === 'demote') admin.role = UserRoleTypes.User;
        if (change === 'disable') admin.status = 'disabled';
        if (change === 'delete') h.people.splice(h.people.indexOf(admin), 1);
        const state = new URL(authorizeUrl).searchParams.get('state') as string;
        const out = await h.service
          .handleCallback('srv-1', state, 'code-1')
          .catch((e: unknown) => e);
        await refusedBefore(h, out, SIGNIN_NO_LONGER_ALLOWED);
      }
    });

    it('refused once the agent is out of the Admin’s reach', async () => {
      const h = harness();
      const { authorizeUrl } = await h.service.start({
        serverId: 'srv-1',
        agentId: 'agent-1',
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      h.lists.seed('user-admin', true, [
        { agentId: 'agent-2', list: 'allowed' },
      ]);
      const state = new URL(authorizeUrl).searchParams.get('state') as string;
      const out = await h.service
        .handleCallback('srv-1', state, 'code-1')
        .catch((e: unknown) => e);
      await refusedBefore(h, out, SIGNIN_NO_LONGER_ALLOWED);
    });

    it('a state an Admin started for somebody else is refused', async () => {
      const h = harness();
      const out = await startAndCallback(h, {
        subject: 'user-a',
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      await refusedBefore(h, out, SUBJECT_NOT_YOURS);
    });

    it('a state an Admin started on the assistant is refused, owner-only', async () => {
      const h = harness();
      const out = await startAndCallback(h, {
        agentId: 'agent-ranch',
        subject: 'user-admin',
        startedVia: 'tool',
        startedById: 'user-admin',
      });
      await refusedBefore(
        h,
        out,
        'Ranch is the Ranch assistant. Only the Owner can restart, stop or change it.',
      );
    });

    it('a runtime state on the assistant for a non-Owner subject is refused', async () => {
      const h = harness();
      const out = await startAndCallback(h, {
        agentId: 'agent-ranch',
        subject: 'user-a',
      });
      await refusedBefore(
        h,
        out,
        'Ranch is the Ranch assistant. Only the Owner can connect a tool server on it.',
      );
    });

    it('the Owner’s and a trusted party’s states complete anywhere, for anybody', async () => {
      for (const startedById of ['user-owner', null]) {
        const h = harness();
        const out = await startAndCallback(h, {
          agentId: 'agent-ranch',
          subject: 'user-a',
          startedVia: 'tool',
          startedById,
        });
        expect(out).toMatchObject({
          agentId: 'agent-ranch',
          subject: 'user-a',
        });
      }
    });
  });
});

/**
 * RANCH-79, A35. The callback page is public and repeats only what this
 * service worded for the person signing in; and the token endpoint, which a
 * remote document announced, is called with the tool server it belongs to,
 * so the client can judge it by that server.
 */
describe('McpOauthService — the callback and the public page (RANCH-79)', () => {
  it('exchanges the code with the tool server the token endpoint was announced for', async () => {
    const h = harness();

    await connect(h, { subject: 'user-a' });

    expect(h.client.exchangeCode).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenEndpoint: META.token_endpoint,
        serverUrl: SERVER.url,
      }),
    );
  });

  it('words an unknown state, an expired handshake and an unregistered server for the page', async () => {
    const h = harness();
    const unknown = await h.service
      .handleCallback('srv-1', 'no-such-state', 'code-1')
      .catch((e: unknown) => e);
    expect(isSaidOnCallbackPage(unknown)).toBe(true);
    expect(unknown).toBeInstanceOf(BadRequestException);

    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
    });
    const state = new URL(authorizeUrl).searchParams.get('state') as string;
    h.states.get(state)!.createdAt = new Date(0);
    const expired = await h.service
      .handleCallback('srv-1', state, 'code-1')
      .catch((e: unknown) => e);
    expect(isSaidOnCallbackPage(expired)).toBe(true);
    expect((expired as Error).message).toBe(
      'OAuth handshake expired — start again',
    );

    const again = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
    });
    h.servers.findById.mockResolvedValue({ ...SERVER, oauthClientId: null });
    const unregistered = await h.service
      .handleCallback(
        'srv-1',
        new URL(again.authorizeUrl).searchParams.get('state') as string,
        'code-1',
      )
      .catch((e: unknown) => e);
    expect(isSaidOnCallbackPage(unregistered)).toBe(true);
  });

  it('words a sign-in that is no longer allowed for the page, as a 403', async () => {
    const h = harness();
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-ranch',
      subject: 'user-a',
    });

    const refused = await h.service
      .handleCallback(
        'srv-1',
        new URL(authorizeUrl).searchParams.get('state') as string,
        'code-1',
      )
      .catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(ForbiddenException);
    expect(isSaidOnCallbackPage(refused)).toBe(true);
  });

  it('does not word for the page what the client or a setting said', async () => {
    const h = harness();
    const { authorizeUrl } = await h.service.start({
      serverId: 'srv-1',
      agentId: 'agent-1',
    });
    h.client.exchangeCode.mockRejectedValue(
      new BadRequestException('Token exchange is not possible.'),
    );

    const failed = await h.service
      .handleCallback(
        'srv-1',
        new URL(authorizeUrl).searchParams.get('state') as string,
        'code-1',
      )
      .catch((e: unknown) => e);

    expect(failed).toBeInstanceOf(BadRequestException);
    expect(isSaidOnCallbackPage(failed)).toBe(false);
  });
});
