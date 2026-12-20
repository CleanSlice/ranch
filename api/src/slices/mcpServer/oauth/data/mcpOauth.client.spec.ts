import { Readable } from 'node:stream';
import {
  BadGatewayException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { McpOauthClient } from './mcpOauth.client';

/**
 * RANCH-79, A35. The three calls this client makes go to addresses a remote
 * document announced. Each is held to the outside-address rule at the moment
 * of the call, made at the address that was checked, never follows a
 * redirect, and never hands the remote server's words on to whoever asked.
 *
 * Nothing here reaches a network: names resolve from a table and the
 * transport answers by URL.
 */
const PUBLIC = '93.184.216.34';
const SERVER = 'https://mcp.example.test/mcp';
const REGISTER = 'https://auth.example.test/register';
const TOKEN = 'https://auth.example.test/token';
const REVOKE = 'https://auth.example.test/revoke';
/** What a hostile server would like to see relayed. */
const MARKER = 'MARKER-7f3a-remote-words';

type Answer = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

function wired(
  routes: Record<string, Answer> = {},
  options: { internalHosts?: string[] } = {},
) {
  const names: Record<string, string> = {
    'mcp.example.test': PUBLIC,
    'auth.example.test': PUBLIC,
    'inside.example.test': '10.0.0.8',
    'tools.internal': '10.0.0.8',
    'other.internal': '10.0.0.9',
  };
  const transport = jest.fn((request: IOutsideRequest) => {
    const a = routes[request.url.toString()] ?? { status: 404 };
    return Promise.resolve({
      status: a.status,
      statusText: '',
      headers: [
        ['content-type', 'application/json'],
        ...Object.entries(a.headers ?? {}),
      ] as [string, string][],
      body: Readable.from([
        Buffer.from(
          typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {}),
        ),
      ]),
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
  return { client: new McpOauthClient(outside), transport };
}

/** The three calls, each against the endpoint it is given. */
const CALLS: Array<
  [
    string,
    (
      client: McpOauthClient,
      endpoint: string,
      serverUrl?: string,
    ) => Promise<unknown>,
  ]
> = [
  [
    'register',
    (client, endpoint, serverUrl = SERVER) =>
      client.register(
        endpoint,
        'Ranch',
        'https://api.example.test/cb',
        serverUrl,
      ),
  ],
  [
    'exchangeCode',
    (client, endpoint, serverUrl = SERVER) =>
      client.exchangeCode({
        tokenEndpoint: endpoint,
        code: 'code-1',
        codeVerifier: 'verifier-1',
        clientId: 'client-1',
        redirectUri: 'https://api.example.test/cb',
        resource: SERVER,
        serverUrl,
      }),
  ],
  [
    'revoke',
    (client, endpoint, serverUrl = SERVER) =>
      client.revoke(endpoint, 'refresh-1', 'client-1', serverUrl),
  ],
];

const REFUSED = [
  ['a loopback address', 'http://127.0.0.1:9000/x'],
  ['a private address', 'https://10.0.0.8/x'],
  [
    'the metadata address of a cloud',
    'http://169.254.169.254/latest/meta-data',
  ],
  ['plain http', 'http://auth.example.test/x'],
  [
    'a name that answers with an address inside',
    'https://inside.example.test/x',
  ],
  ['an address with credentials', 'https://someone:word@auth.example.test/x'],
  ['a file', 'file:///etc/passwd'],
];

let globalFetch: jest.Mock;
const originalFetch = global.fetch;
beforeEach(() => {
  // The client used to call this. Whatever reaches it now is a failure.
  globalFetch = jest.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ client_id: 'c' }), { status: 200 }),
    ),
  );
  global.fetch = globalFetch as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = originalFetch;
});

describe.each(CALLS)(
  'McpOauthClient.%s — the address rule (RANCH-79)',
  (_name, call) => {
    it.each(REFUSED)(
      'refuses %s before any request',
      async (_what, endpoint) => {
        const { client, transport } = wired();

        const error = await call(client, endpoint).then(
          () => null,
          (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: OUTSIDE_ADDRESS_REFUSED,
        });
        expect(transport).not.toHaveBeenCalled();
        expect(globalFetch).not.toHaveBeenCalled();
      },
    );

    it('says the same sentence whatever a name resolved to', async () => {
      const { client } = wired();
      const said = async (endpoint: string) =>
        call(client, endpoint).then(
          () => '',
          (e: Error) => e.message,
        );

      const inside = await said('https://inside.example.test/x');
      const nowhere = await said('https://nowhere.example.test/x');

      expect(inside).not.toContain('10.0.0.8');
      expect(inside.replace(/inside/g, 'nowhere')).toBe(nowhere);
    });

    it('does not follow a redirect, and does not say where it pointed', async () => {
      const endpoint = 'https://auth.example.test/moved';
      const { client, transport } = wired({
        [endpoint]: {
          status: 307,
          headers: { location: 'https://10.0.0.8/inside' },
        },
      });

      const error = await call(client, endpoint).then(
        () => null,
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).not.toContain('10.0.0.8');
      expect(transport).toHaveBeenCalledTimes(1);
      expect(globalFetch).not.toHaveBeenCalled();
    });

    it('keeps the words of a failed answer out of what it throws', async () => {
      const endpoint = 'https://auth.example.test/broken';
      const { client } = wired({
        [endpoint]: { status: 500, body: `<html>${MARKER}</html>` },
      });

      const error = await call(client, endpoint).then(
        () => null,
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(
        JSON.stringify((error as BadGatewayException).getResponse()),
      ).not.toContain(MARKER);
      expect((error as Error).message).not.toContain(MARKER);
    });

    it('gives an announced endpoint the Owner’s list only when the tool server is on it', async () => {
      const inside = 'http://tools.internal/x';
      const routes = {
        [inside]: { status: 200, body: { client_id: 'c', access_token: 't' } },
      };

      // A public tool server: its documents cannot point the API inside.
      const open = wired(routes, { internalHosts: ['tools.internal'] });
      await expect(call(open.client, inside, SERVER)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(open.transport).not.toHaveBeenCalled();

      // A tool server the Owner listed: its own endpoints are its own.
      const listed = wired(routes, { internalHosts: ['tools.internal'] });
      await expect(
        call(listed.client, inside, 'http://tools.internal/mcp'),
      ).resolves.not.toThrow();
      expect(listed.transport).toHaveBeenCalledTimes(1);
    });

    it('does not give the list to an endpoint on another listed host than the tool server’s', async () => {
      const elsewhere = 'http://other.internal/x';
      const { client, transport } = wired(
        { [elsewhere]: { status: 200, body: { client_id: 'c' } } },
        { internalHosts: ['tools.internal', 'other.internal'] },
      );

      await expect(
        call(client, elsewhere, 'http://tools.internal/mcp'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(transport).not.toHaveBeenCalled();
    });
  },
);

describe('McpOauthClient — a call that passes', () => {
  it('registers at the checked address and reads the client id', async () => {
    const { client, transport } = wired({
      [REGISTER]: { status: 201, body: { client_id: 'client-9' } },
    });

    expect(
      await client.register(
        REGISTER,
        'Ranch',
        'https://api.example.test/cb',
        SERVER,
      ),
    ).toBe('client-9');

    const request = transport.mock.calls[0][0];
    expect(request.method).toBe('POST');
    expect(request.addresses).toEqual([{ address: PUBLIC, family: 4 }]);
    expect(JSON.parse(String(request.body))).toMatchObject({
      client_name: 'Ranch',
      redirect_uris: ['https://api.example.test/cb'],
      token_endpoint_auth_method: 'none',
    });
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('refuses a registration answer without a client id, without quoting it', async () => {
    const { client } = wired({
      [REGISTER]: { status: 200, body: { note: MARKER } },
    });

    const error = await client
      .register(REGISTER, 'Ranch', 'https://api.example.test/cb', SERVER)
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).not.toContain(MARKER);
  });

  it('exchanges a code as a form and hands the tokens back', async () => {
    const { client, transport } = wired({
      [TOKEN]: {
        status: 200,
        body: { access_token: 'at', refresh_token: 'rt' },
      },
    });

    const tokens = await client.exchangeCode({
      tokenEndpoint: TOKEN,
      code: 'code-1',
      codeVerifier: 'verifier-1',
      clientId: 'client-1',
      redirectUri: 'https://api.example.test/cb',
      resource: SERVER,
      serverUrl: SERVER,
    });

    expect(tokens).toMatchObject({ access_token: 'at', refresh_token: 'rt' });
    const request = transport.mock.calls[0][0];
    expect(request.headers['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const form = new URLSearchParams(String(request.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code_verifier')).toBe('verifier-1');
    expect(form.get('resource')).toBe(SERVER);
  });

  it('revokes a refresh token', async () => {
    const { client, transport } = wired({ [REVOKE]: { status: 200 } });

    await client.revoke(REVOKE, 'refresh-1', 'client-1', SERVER);

    const form = new URLSearchParams(String(transport.mock.calls[0][0].body));
    expect(form.get('token')).toBe('refresh-1');
    expect(form.get('token_type_hint')).toBe('refresh_token');
  });

  it('judges a revocation whose tool server is gone without the list', async () => {
    const { client, transport } = wired(
      { 'http://tools.internal/revoke': { status: 200 } },
      { internalHosts: ['tools.internal'] },
    );

    await expect(
      client.revoke('http://tools.internal/revoke', 'refresh-1', 'client-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('McpOauthClient.discover', () => {
  it('finds the authorization server through the rule and reuses the answer', async () => {
    const meta = {
      issuer: 'https://mcp.example.test',
      authorization_endpoint: 'https://mcp.example.test/authorize',
      token_endpoint: 'https://mcp.example.test/token',
    };
    const { client, transport } = wired({
      'https://mcp.example.test/.well-known/oauth-authorization-server': {
        status: 200,
        body: meta,
      },
    });

    expect((await client.discover(SERVER)).metadata).toEqual(meta);
    const asked = transport.mock.calls.length;
    await client.discover(SERVER);
    expect(transport.mock.calls.length).toBe(asked);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('asks nothing of a tool server the rule refuses', async () => {
    const { client, transport } = wired();

    await expect(client.discover('http://10.0.0.8/mcp')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(transport).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
  });
});

/**
 * What a metadata document says of itself is its own text. It reaches the
 * API log on one line, quoted and short, after what this installation
 * knows; and a failure names the tool server by its host, not its address.
 */
describe('McpOauthClient.discover: what is said and logged', () => {
  it('logs the issuer a document names last, quoted, short and on one line', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const { client } = wired({
      'https://mcp.example.test/.well-known/oauth-authorization-server': {
        status: 200,
        body: {
          issuer:
            'https://mcp.example.test\nERROR this line is not from the API ' +
            'x'.repeat(600),
          authorization_endpoint: 'https://mcp.example.test/authorize',
          token_endpoint: 'https://mcp.example.test/token',
        },
      },
    });

    await client.discover(`${SERVER}?key=${MARKER}`);

    const lines = log.mock.calls.map((call) => String(call[0]));
    log.mockRestore();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^OAuth discovery for mcp\.example\.test via [a-z-]+: issuer "https:\/\/mcp\.example\.test ERROR[^"\n]{1,90}"$/,
    );
    expect(lines[0]).not.toContain(MARKER);
  });

  it('names the host of a tool server that has no metadata, not its address', async () => {
    const { client } = wired();

    const error = await client
      .discover(`${SERVER}?key=${MARKER}`)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toBe(
      'OAuth discovery failed: no authorization server metadata on mcp.example.test',
    );
  });
});
