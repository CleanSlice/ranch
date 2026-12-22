import { Readable } from 'node:stream';
import {
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { discoverOauthServer } from './oauthDiscovery';

/**
 * Who issued the token has to be the same server the agent runtime's MCP
 * SDK will refresh it at (CLEAN-122). These model the two shapes seen live:
 * Atlassian, whose host document and resource document name different
 * authorization servers, and Silpo, which publishes only the host document.
 *
 * Nothing here reaches a network: names resolve from a table and the
 * transport answers by URL.
 */
const MCP = 'https://mcp.example.test/v2/mcp';

const HOST_META = {
  issuer: 'https://mcp.example.test',
  authorization_endpoint: 'https://mcp.example.test/v1/authorize',
  token_endpoint: 'https://mcp.example.test/v1/token',
  registration_endpoint: 'https://mcp.example.test/v1/register',
};

const TENANT_META = {
  issuer: 'https://auth.example.test/tenant-1',
  authorization_endpoint: 'https://auth.example.test/authorize',
  token_endpoint: 'https://auth.example.test/oauth/token',
  registration_endpoint: 'https://auth.example.test/tenant-1/dcr/register',
  scopes_supported: ['everything'],
};

const RESOURCE_META = {
  resource: MCP,
  authorization_servers: ['https://auth.example.test/tenant-1'],
  scopes_supported: ['read:me', 'offline_access'],
};

const HOST_DOCUMENT =
  'https://mcp.example.test/.well-known/oauth-authorization-server';

type Answer = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

const PUBLIC = '93.184.216.34';
const NAMES: Record<string, string> = {
  'mcp.example.test': PUBLIC,
  'auth.example.test': PUBLIC,
  // A public-looking name that answers with an address inside.
  'inside.example.test': '10.0.0.8',
};

/**
 * The rule with a stubbed network: a table of names, and a transport that
 * answers by URL; anything unlisted is a 404.
 */
function network(
  routes: Record<string, Answer>,
  options: { internalHosts?: string[]; names?: Record<string, string> } = {},
) {
  const calls: string[] = [];
  const names = { ...NAMES, ...options.names };
  const transport = jest.fn((request: IOutsideRequest) => {
    const url = request.url.toString();
    calls.push(url);
    const a = routes[url] ?? { status: 404 };
    return Promise.resolve({
      status: a.status,
      statusText: '',
      headers: [
        ['content-type', 'application/json'],
        ...Object.entries(a.headers ?? {}),
      ] as [string, string][],
      body: Readable.from([Buffer.from(JSON.stringify(a.body ?? {}))]),
    });
  });
  const outside = outsideAddressServiceFor(
    options.internalHosts ? { internalHosts: options.internalHosts } : {},
    {
      lookup: (host) =>
        names[host]
          ? Promise.resolve([{ address: names[host], family: 4 }])
          : Promise.reject(new Error('ENOTFOUND')),
      transport,
    },
  );
  return { outside, calls, transport };
}

describe('discoverOauthServer — the resource document wins', () => {
  it('follows the challenge header to the resource metadata and its authorization server', async () => {
    const { outside, calls } = network({
      [MCP]: {
        status: 401,
        headers: {
          'www-authenticate':
            'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp"',
        },
      },
      'https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp': {
        status: 200,
        body: RESOURCE_META,
      },
      'https://auth.example.test/.well-known/oauth-authorization-server/tenant-1':
        {
          status: 200,
          body: TENANT_META,
        },
      [HOST_DOCUMENT]: { status: 200, body: HOST_META },
    });

    const found = await discoverOauthServer(MCP, outside);

    expect(found).toEqual({
      metadata: {
        ...TENANT_META,
        scopes_supported: ['read:me', 'offline_access'],
      },
      resource: MCP,
      via: 'protected-resource',
    });
    // The host document was never needed.
    expect(calls).not.toContain(HOST_DOCUMENT);
  });

  it('finds the path-qualified resource document without a header hint', async () => {
    const { outside } = network({
      [MCP]: { status: 401 },
      'https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp': {
        status: 200,
        body: RESOURCE_META,
      },
      'https://auth.example.test/.well-known/oauth-authorization-server/tenant-1':
        {
          status: 200,
          body: TENANT_META,
        },
    });

    const found = await discoverOauthServer(MCP, outside);
    expect(found?.via).toBe('protected-resource');
    expect(found?.metadata.token_endpoint).toBe(
      'https://auth.example.test/oauth/token',
    );
  });

  it('tries the OpenID forms when the RFC 8414 one is missing', async () => {
    const { outside } = network({
      'https://mcp.example.test/.well-known/oauth-protected-resource': {
        status: 200,
        body: RESOURCE_META,
      },
      'https://auth.example.test/tenant-1/.well-known/openid-configuration': {
        status: 200,
        body: TENANT_META,
      },
    });

    const found = await discoverOauthServer(MCP, outside);
    expect(found?.metadata.issuer).toBe('https://auth.example.test/tenant-1');
  });
});

describe('discoverOauthServer — the host document as the fallback', () => {
  it('reads the host well-known when no resource document exists (the Silpo case)', async () => {
    const { outside, calls } = network({
      [HOST_DOCUMENT]: { status: 200, body: HOST_META },
    });

    const found = await discoverOauthServer(MCP, outside);

    expect(found).toEqual({
      metadata: HOST_META,
      resource: MCP,
      via: 'origin',
    });
    expect(calls).toContain(
      'https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp',
    );
    expect(calls).toContain(
      'https://mcp.example.test/.well-known/oauth-protected-resource',
    );
  });

  it('answers null when nothing is published, and when the network is down', async () => {
    const { outside } = network({});
    expect(await discoverOauthServer(MCP, outside)).toBeNull();

    const down = outsideAddressServiceFor(
      {},
      {
        lookup: () => Promise.resolve([{ address: PUBLIC, family: 4 }]),
        transport: () => Promise.reject(new Error('ECONNREFUSED')),
      },
    );
    expect(await discoverOauthServer(MCP, down)).toBeNull();
  });

  it('ignores a resource document that names no authorization server', async () => {
    const { outside } = network({
      'https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp': {
        status: 200,
        body: { resource: MCP },
      },
      [HOST_DOCUMENT]: { status: 200, body: HOST_META },
    });

    expect((await discoverOauthServer(MCP, outside))?.via).toBe('origin');
  });
});

describe('discoverOauthServer — addresses another document hands us', () => {
  it('does not follow a resource document to a private authorization server', async () => {
    const { outside, calls } = network({
      'https://mcp.example.test/.well-known/oauth-protected-resource/v2/mcp': {
        status: 200,
        body: { authorization_servers: ['http://10.0.0.8/oauth'] },
      },
      [HOST_DOCUMENT]: { status: 200, body: HOST_META },
    });

    const found = await discoverOauthServer(MCP, outside);

    expect(found?.via).toBe('origin');
    expect(calls.some((c) => c.startsWith('http://10.0.0.8'))).toBe(false);
  });

  it('does not follow a challenge header to a private host', async () => {
    const { outside, calls } = network({
      [MCP]: {
        status: 401,
        headers: {
          'www-authenticate':
            'Bearer resource_metadata="http://127.0.0.1:9000/prm"',
        },
      },
    });

    await discoverOauthServer(MCP, outside);
    expect(calls.some((c) => c.startsWith('http://127.0.0.1'))).toBe(false);
  });

  it('does not follow an authorization server whose name answers with an address inside', async () => {
    const { outside, calls } = network({
      'https://mcp.example.test/.well-known/oauth-protected-resource': {
        status: 200,
        body: {
          authorization_servers: ['https://inside.example.test/tenant-1'],
        },
      },
      'https://inside.example.test/.well-known/oauth-authorization-server/tenant-1':
        {
          status: 200,
          body: TENANT_META,
        },
    });

    expect(await discoverOauthServer(MCP, outside)).toBeNull();
    expect(calls.some((c) => c.includes('inside.example.test'))).toBe(false);
  });

  it('does not follow a redirect a document address answers with', async () => {
    const { outside, calls } = network({
      [HOST_DOCUMENT]: {
        status: 302,
        headers: { location: 'https://auth.example.test/elsewhere' },
      },
      'https://auth.example.test/elsewhere': { status: 200, body: TENANT_META },
    });

    expect(await discoverOauthServer(MCP, outside)).toBeNull();
    expect(calls).not.toContain('https://auth.example.test/elsewhere');
  });
});

/**
 * RANCH-79, A35. The walk used to check the address of a document and then
 * hand back whatever the document said: the token, registration and
 * revocation endpoints went to a bare fetch, unchecked. A document is only
 * as good as every endpoint in it.
 */
describe('discoverOauthServer — the endpoints a document announces (RANCH-79)', () => {
  it.each([
    [
      'a loopback token endpoint',
      { token_endpoint: 'http://127.0.0.1:9000/token' },
    ],
    [
      'a token endpoint over plain http',
      { token_endpoint: 'http://auth.example.test/token' },
    ],
    [
      'a token endpoint whose name answers with an address inside',
      { token_endpoint: 'https://inside.example.test/token' },
    ],
    [
      'a token endpoint with credentials in it',
      { token_endpoint: 'https://someone:word@auth.example.test/token' },
    ],
    [
      'a token endpoint that is not an http address',
      { token_endpoint: 'file:///etc/passwd' },
    ],
    [
      'a private registration endpoint',
      { registration_endpoint: 'https://10.0.0.8/register' },
    ],
    [
      'the metadata address of a cloud as the registration endpoint',
      { registration_endpoint: 'http://169.254.169.254/latest/meta-data' },
    ],
    [
      'a revocation endpoint over plain http',
      { revocation_endpoint: 'http://auth.example.test/revoke' },
    ],
    [
      'a revocation endpoint that is not a string',
      { revocation_endpoint: { href: 'x' } },
    ],
    [
      'an authorization endpoint over plain http',
      { authorization_endpoint: 'http://auth.example.test/authorize' },
    ],
    [
      'an authorization endpoint that is a script',
      { authorization_endpoint: 'javascript:alert(1)' },
    ],
  ])('drops a host document that names %s', async (_what, patch) => {
    const { outside, calls } = network({
      [HOST_DOCUMENT]: { status: 200, body: { ...HOST_META, ...patch } },
    });

    expect(await discoverOauthServer(MCP, outside)).toBeNull();
    // Reading the document is all that happened: no endpoint was tried.
    expect(calls.every((c) => c.startsWith('https://mcp.example.test/'))).toBe(
      true,
    );
  });

  it('drops the resource path too when its authorization server announces a refused endpoint', async () => {
    const { outside } = network({
      'https://mcp.example.test/.well-known/oauth-protected-resource': {
        status: 200,
        body: RESOURCE_META,
      },
      'https://auth.example.test/.well-known/oauth-authorization-server/tenant-1':
        {
          status: 200,
          body: {
            ...TENANT_META,
            token_endpoint: 'http://127.0.0.1:9000/token',
          },
        },
    });

    expect(await discoverOauthServer(MCP, outside)).toBeNull();
  });

  it('keeps a document whose every endpoint passes, revocation included', async () => {
    const meta = {
      ...HOST_META,
      revocation_endpoint: 'https://auth.example.test/revoke',
    };
    const { outside } = network({
      [HOST_DOCUMENT]: { status: 200, body: meta },
    });

    expect((await discoverOauthServer(MCP, outside))?.metadata).toEqual(meta);
  });

  it.each([
    ['plain http', 'http://mcp.example.test/v2/mcp'],
    ['a private address', 'https://10.0.0.8/mcp'],
    [
      'a name that answers with an address inside',
      'https://inside.example.test/mcp',
    ],
    ['a name that does not resolve', 'https://nowhere.example.test/mcp'],
    ['a local name', 'https://tools.internal/mcp'],
    ['a file', 'file:///etc/passwd'],
  ])(
    'asks nothing of a tool server whose address is %s',
    async (_what, url) => {
      const { outside, transport } = network({});

      expect(await discoverOauthServer(url, outside)).toBeNull();
      expect(transport).not.toHaveBeenCalled();
    },
  );
});

describe('discoverOauthServer — the Owner’s internal host list (RANCH-79)', () => {
  const INSIDE = 'http://tools.internal/mcp';
  const INSIDE_META = {
    issuer: 'http://tools.internal',
    authorization_endpoint: 'https://sign-in.example.test/authorize',
    token_endpoint: 'http://tools.internal/token',
    registration_endpoint: 'http://tools.internal/register',
  };
  const names = { 'tools.internal': '10.0.0.8', 'other.internal': '10.0.0.9' };

  it('walks a tool server the Owner listed, over http and at an address inside', async () => {
    const { outside } = network(
      {
        'http://tools.internal/.well-known/oauth-authorization-server': {
          status: 200,
          body: INSIDE_META,
        },
      },
      { internalHosts: ['tools.internal'], names },
    );

    expect(await discoverOauthServer(INSIDE, outside)).toEqual({
      metadata: INSIDE_META,
      resource: INSIDE,
      via: 'origin',
    });
  });

  it('does not let the document of a listed server name a host that is not listed', async () => {
    const { outside } = network(
      {
        'http://tools.internal/.well-known/oauth-authorization-server': {
          status: 200,
          body: { ...INSIDE_META, token_endpoint: 'http://10.0.0.9/token' },
        },
      },
      { internalHosts: ['tools.internal'], names },
    );

    expect(await discoverOauthServer(INSIDE, outside)).toBeNull();
  });

  // The list vouches for a host a person here named. A listed host
  // speaking of itself is still that host; naming another listed host is
  // the document's word, not the Owner's.
  it.each([
    ['a token endpoint', { token_endpoint: 'http://other.internal/token' }],
    [
      'a registration endpoint',
      { registration_endpoint: 'http://other.internal/register' },
    ],
    [
      'a token endpoint on its own host under another port',
      { token_endpoint: 'http://tools.internal:9000/token' },
    ],
  ])(
    'does not let the document of a listed server name %s on another listed host',
    async (_what, patch) => {
      const { outside, calls } = network(
        {
          'http://tools.internal/.well-known/oauth-authorization-server': {
            status: 200,
            body: { ...INSIDE_META, ...patch },
          },
        },
        { internalHosts: ['tools.internal', 'other.internal'], names },
      );

      expect(await discoverOauthServer(INSIDE, outside)).toBeNull();
      expect(calls.every((c) => c.startsWith('http://tools.internal/'))).toBe(
        true,
      );
    },
  );

  it('does not follow a listed server to an authorization server on another listed host', async () => {
    const { outside, calls } = network(
      {
        'http://tools.internal/.well-known/oauth-protected-resource/mcp': {
          status: 200,
          body: { authorization_servers: ['http://other.internal/'] },
        },
        'http://other.internal/.well-known/oauth-authorization-server': {
          status: 200,
          body: INSIDE_META,
        },
      },
      { internalHosts: ['tools.internal', 'other.internal'], names },
    );

    expect(await discoverOauthServer(INSIDE, outside)).toBeNull();
    expect(calls.some((c) => c.startsWith('http://other.internal'))).toBe(
      false,
    );
  });

  it('does not let the document of a public server name a listed host', async () => {
    const { outside, calls } = network(
      {
        [HOST_DOCUMENT]: {
          status: 200,
          body: { ...HOST_META, token_endpoint: 'http://tools.internal/token' },
        },
        'https://mcp.example.test/.well-known/oauth-protected-resource': {
          status: 200,
          body: { authorization_servers: ['http://tools.internal/'] },
        },
        'http://tools.internal/.well-known/oauth-authorization-server': {
          status: 200,
          body: INSIDE_META,
        },
      },
      { internalHosts: ['tools.internal'], names },
    );

    expect(await discoverOauthServer(MCP, outside)).toBeNull();
    expect(calls.some((c) => c.startsWith('http://tools.internal'))).toBe(
      false,
    );
  });
});
