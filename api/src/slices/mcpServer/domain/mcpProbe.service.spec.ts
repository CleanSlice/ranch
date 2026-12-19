import { Readable } from 'node:stream';
import { BadRequestException } from '@nestjs/common';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { McpProbeService, credentialHeaders } from './mcpProbe.service';
import {
  McpProbeHttpError,
  type IMcpProbeConnector,
  type IMcpProbeHandshake,
} from './mcpProbe.types';

/**
 * The decisions, not the sockets: which transport gets tried when, how a
 * refusal is read with and without OAuth metadata on the origin, and that a
 * refused address never reaches the connector, pasted or stored (RANCH-79).
 * The SDK half lives in data/mcpProbe.connector.ts and is exercised against
 * a real server. Nothing here reaches a network: names resolve from a table
 * and the well-known lookup is answered by a stubbed transport.
 */

const SILPO = 'https://mcp.silpo.test/mcp';

const answered = (
  tools = ['search_products', 'get_cart'],
): IMcpProbeHandshake => ({
  server: { name: 'silpo-mcp', version: '1.2.0' },
  tools: tools.map((name) => ({ name, description: `${name} desc` })),
});

const OAUTH_META = {
  issuer: 'https://mcp.silpo.test',
  authorization_endpoint: 'https://auth.silpo.test/authorize',
  token_endpoint: 'https://auth.silpo.test/token',
  registration_endpoint: 'https://auth.silpo.test/register',
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['catalog', 'cart'],
};

type Handshake = jest.Mock<
  Promise<IMcpProbeHandshake>,
  Parameters<IMcpProbeConnector['handshake']>
>;

const PUBLIC = '93.184.216.34';
/** Names that answer with an address inside; every other name is public. */
const INSIDE: Record<string, string> = {
  'inside.example.test': '10.0.0.8',
  'ranch-api': '10.0.0.9',
  'ranch-api.platform.svc.cluster.local': '10.0.0.9',
};

/** What the well-known lookup gets: metadata, a 404, or a network failure. */
let wellKnownAnswer: 'oauth' | 'none' | 'down' = 'none';
/** The addresses the well-known lookup asked. */
let asked: string[] = [];
/** Whatever reaches the global fetch is a call the rule did not make. */
let globalFetch: jest.Mock;
const originalFetch = global.fetch;

function wellKnown(answer: 'oauth' | 'none' | 'down') {
  wellKnownAnswer = answer;
  return asked;
}

function harness(policy: { internalHosts?: string[] } = {}): {
  service: McpProbeService;
  handshake: Handshake;
} {
  const handshake: Handshake = jest.fn();
  const connector = { handshake } as unknown as IMcpProbeConnector;
  const outside = outsideAddressServiceFor(policy, {
    lookup: (host) =>
      host === 'nowhere.example.test'
        ? Promise.reject(new Error('ENOTFOUND'))
        : Promise.resolve([{ address: INSIDE[host] ?? PUBLIC, family: 4 }]),
    transport: (request: IOutsideRequest) => {
      asked.push(request.url.toString());
      if (wellKnownAnswer === 'down') {
        return Promise.reject(new Error('ECONNREFUSED'));
      }
      const found =
        wellKnownAnswer === 'oauth' &&
        request.url.pathname === '/.well-known/oauth-authorization-server';
      return Promise.resolve({
        status: found ? 200 : 404,
        statusText: '',
        headers: [['content-type', 'application/json']] as [string, string][],
        body: Readable.from([
          Buffer.from(JSON.stringify(found ? OAUTH_META : {})),
        ]),
      });
    },
  });
  return { service: new McpProbeService(connector, outside), handshake };
}

beforeEach(() => {
  wellKnownAnswer = 'none';
  asked = [];
  globalFetch = jest.fn(() =>
    Promise.reject(new Error('the global fetch was called')),
  );
  (global as { fetch: unknown }).fetch = globalFetch;
});

afterEach(() => {
  expect(globalFetch).not.toHaveBeenCalled();
  (global as { fetch: unknown }).fetch = originalFetch;
});

describe('McpProbeService — an open server', () => {
  it('answers over streamable HTTP with its tools and needs no credential', async () => {
    wellKnown('none');
    const { service, handshake } = harness();
    handshake.mockResolvedValueOnce(answered());

    const result = await service.probe({ url: 'https://mcp.example.test/mcp' });

    expect(result).toMatchObject({
      reachable: true,
      transport: 'streamableHttp',
      authType: 'none',
      authRequired: false,
      oauth: null,
      server: { name: 'silpo-mcp', version: '1.2.0' },
    });
    expect(result.tools).toHaveLength(2);
    expect(handshake).toHaveBeenCalledTimes(1);
    expect(handshake).toHaveBeenCalledWith(
      'https://mcp.example.test/mcp',
      'streamableHttp',
      {},
    );
  });

  it('falls back to SSE only when streamable HTTP says it is not a POST target', async () => {
    wellKnown('none');
    const { service, handshake } = harness();
    handshake
      .mockRejectedValueOnce(new McpProbeHttpError(405, 'Method Not Allowed'))
      .mockResolvedValueOnce(answered(['legacy_tool']));

    const result = await service.probe({ url: 'https://old.example.test/sse' });

    expect(result).toMatchObject({ reachable: true, transport: 'sse' });
    expect(handshake.mock.calls.map((c) => c[1])).toEqual([
      'streamableHttp',
      'sse',
    ]);
  });

  it('does not try SSE after a network failure — that is already the answer', async () => {
    wellKnown('down');
    const { service, handshake } = harness();
    handshake.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const result = await service.probe({
      url: 'https://gone.example.test/mcp',
    });

    expect(result).toMatchObject({
      reachable: false,
      transport: null,
      authType: null,
      error: 'ECONNREFUSED',
    });
    expect(handshake).toHaveBeenCalledTimes(1);
  });
});

describe('McpProbeService — a server that wants a credential', () => {
  it('reads a 401 next to OAuth metadata as an OAuth server (the Silpo case)', async () => {
    wellKnown('oauth');
    const { service, handshake } = harness();
    handshake.mockRejectedValueOnce(new McpProbeHttpError(401, 'Unauthorized'));

    const result = await service.probe({ url: SILPO });

    expect(result).toMatchObject({
      reachable: false,
      transport: 'streamableHttp',
      authRequired: true,
      authType: 'oauth',
      oauth: {
        issuer: 'https://mcp.silpo.test',
        dynamicRegistration: true,
        pkce: true,
        scopes: ['catalog', 'cart'],
      },
      tools: null,
    });
    expect(result.error).toContain('start_mcp_oauth');
    expect(asked).toContain(
      'https://mcp.silpo.test/.well-known/oauth-authorization-server',
    );
    // A refusal is an answer: no SSE attempt.
    expect(handshake).toHaveBeenCalledTimes(1);
  });

  it('reads a 401 without metadata as a bearer/header server', async () => {
    wellKnown('none');
    const { service, handshake } = harness();
    handshake.mockRejectedValueOnce(new McpProbeHttpError(401, 'Unauthorized'));

    const result = await service.probe({
      url: 'https://private.example.test/mcp',
    });

    expect(result).toMatchObject({
      authRequired: true,
      authType: 'bearer',
      oauth: null,
    });
    expect(result.error).toContain('bearer token or header value');
  });

  it('sends a stored bearer and confirms its type when the handshake goes through', async () => {
    wellKnown('none');
    const { service, handshake } = harness();
    handshake.mockResolvedValueOnce(answered(['jira_search']));

    const result = await service.probe({
      url: 'https://jira.example.test/mcp',
      authType: 'bearer',
      authValue: 'SENTINEL-BEARER',
    });

    expect(result).toMatchObject({ reachable: true, authType: 'bearer' });
    expect(handshake).toHaveBeenCalledWith(
      'https://jira.example.test/mcp',
      'streamableHttp',
      { Authorization: 'Bearer SENTINEL-BEARER' },
    );
    expect(JSON.stringify(result)).not.toContain('SENTINEL-BEARER');
  });

  it('says so when the stored credential is refused, without echoing it', async () => {
    wellKnown('none');
    const { service, handshake } = harness();
    handshake.mockRejectedValueOnce(new McpProbeHttpError(403, 'Forbidden'));

    const result = await service.probe({
      url: 'https://jira.example.test/mcp',
      authType: 'header',
      authValue: 'X-Token: SENTINEL-HEADER',
    });

    expect(result.error).toBe('The stored header credential was refused (403)');
    expect(JSON.stringify(result)).not.toContain('SENTINEL-HEADER');
  });
});

describe('McpProbeService — addresses', () => {
  it.each([
    ['a private address', 'http://10.0.0.5:8080/mcp'],
    ['a private address over https', 'https://10.0.0.5/mcp'],
    ['plain http to a public host', 'http://mcp.example.test/mcp'],
    [
      'the metadata address of a cloud',
      'http://169.254.169.254/latest/meta-data',
    ],
    [
      'a name that answers with an address inside',
      'https://inside.example.test/mcp',
    ],
    ['a name that does not resolve', 'https://nowhere.example.test/mcp'],
    ['a cluster host nobody listed', 'http://ranch-api/mcp'],
    [
      'an address with credentials',
      'https://someone:word@mcp.example.test/mcp',
    ],
  ])('refuses %s before touching the network', async (_what, url) => {
    const { service, handshake } = harness();

    const error = await service.probe({ url }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
    });
    expect(asked).toEqual([]);
    expect(handshake).not.toHaveBeenCalled();
  });

  it('says the same sentence whatever a name resolved to', async () => {
    const { service } = harness();
    const said = (url: string) =>
      service.probe({ url }).then(
        () => '',
        (e: Error) => e.message,
      );

    const inside = await said('https://inside.example.test/mcp');
    const nowhere = await said('https://nowhere.example.test/mcp');

    expect(inside).not.toContain('10.0.0.8');
    expect(inside.replace(/inside/g, 'nowhere')).toBe(nowhere);
  });

  // RANCH-79: a stored row used to skip the guard because it was stored.
  // The rule is one: a host inside the installation is called because the
  // Owner listed it, whoever typed the address and whenever.
  it('holds a registered row to the same rule: its credential goes nowhere the rule refuses', async () => {
    const { service, handshake } = harness();

    await expect(
      service.probe({
        url: 'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
        authType: 'bearer',
        authValue: 'SENTINEL-BEARER',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(asked).toEqual([]);
    expect(handshake).not.toHaveBeenCalled();
  });

  it('probes a cluster host the Owner listed, over http', async () => {
    const { service, handshake } = harness({
      internalHosts: ['ranch-api.platform.svc.cluster.local'],
    });
    handshake.mockResolvedValueOnce(answered(['query_attachment']));

    const result = await service.probe({
      url: 'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
    });

    expect(result.reachable).toBe(true);
    expect(handshake).toHaveBeenCalledWith(
      'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
      'streamableHttp',
      {},
    );
  });

  it('rejects something that is not an http(s) URL', async () => {
    const { service } = harness();
    await expect(
      service.probe({ url: 'ftp://x.test/mcp' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.probe({ url: 'not a url' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('credentialHeaders', () => {
  it('turns a bearer into an Authorization header', () => {
    expect(credentialHeaders('bearer', 'abc')).toEqual({
      Authorization: 'Bearer abc',
    });
  });

  it('reads the runtime spelling of a header credential', () => {
    expect(credentialHeaders('header', 'X-Token: secret')).toEqual({
      'X-Token': 'secret',
    });
  });

  it('reads the admin-form spelling of a header credential', () => {
    expect(
      credentialHeaders('header', '{ "X-Token": "secret", "X-Org": "acme" }'),
    ).toEqual({
      'X-Token': 'secret',
      'X-Org': 'acme',
    });
  });

  it('sends nothing for none, oauth, or an empty value', () => {
    expect(credentialHeaders('none', 'x')).toEqual({});
    expect(credentialHeaders('oauth', 'x')).toEqual({});
    expect(credentialHeaders('bearer', null)).toEqual({});
    expect(credentialHeaders('header', 'no-colon')).toEqual({});
  });
});
