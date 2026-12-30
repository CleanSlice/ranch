import { createHash } from 'crypto';
import type { IInfraConfigGateway } from '#/setting/domain/infraConfig.gateway';
import type { OutsideAddressService } from '#/setup/outsideAddress';
import type { McpConnectionService } from '../domain/mcpConnection.service';
import { ClientSignInService } from './clientSignIn.service';
import { SignInTokenError } from './clientSignIn.types';

/**
 * Browser sign-in for an MCP client (RANCH-123). What matters: a person is
 * only ever sent to an address the client described itself, a code works
 * once and only for the client that holds the other half of the pair, and
 * what comes out is an ordinary connection of the account.
 */
const CLIENT = 'https://client.example.com/oauth/client.json';
const WEB_BACK = 'https://client.example.com/callback';
const LOCAL_BACK = 'http://localhost:8787/callback';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

const request = (over: Record<string, unknown> = {}) => ({
  clientId: CLIENT,
  redirectUri: WEB_BACK,
  codeChallenge: CHALLENGE,
  codeChallengeMethod: 'S256',
  state: 'state-1',
  resource: 'https://api.example.com/mcp/mcp',
  responseType: 'code',
  ...over,
});

function harness(
  options: {
    api?: string | null;
    document?: unknown;
    owned?: number;
    fetchFails?: boolean;
  } = {},
) {
  process.env.PUBLIC_APP_URL = 'https://ranch.example.com';
  const document =
    options.document === undefined
      ? {
          client_id: CLIENT,
          client_name: 'Docs Helper',
          redirect_uris: [WEB_BACK, LOCAL_BACK],
        }
      : options.document;
  const fetch = jest.fn(() =>
    options.fetchFails
      ? Promise.reject(new Error('refused'))
      : Promise.resolve({ status: 200, json: () => Promise.resolve(document) }),
  );
  const create = jest.fn(() =>
    Promise.resolve({ key: 'rmc_made', connection: {} }),
  );
  const service = new ClientSignInService(
    {
      countOwn: () => Promise.resolve(options.owned ?? 0),
      create,
    } as unknown as McpConnectionService,
    {
      getConfiguredApiPublicUrl: () =>
        Promise.resolve(
          options.api === undefined ? 'https://api.example.com' : options.api,
        ),
    } as unknown as IInfraConfigGateway,
    { fetch } as unknown as OutsideAddressService,
  );
  return { service, fetch, create };
}

const PERSON = { userId: 'user-1', sessionId: 'session-1' };

async function agreed(service: ClientSignInService, over = {}) {
  const outcome = await service.decide(PERSON, request(over), {
    allow: true,
    days: 30,
  });
  if (!('redirectTo' in outcome)) throw new Error('not a redirect');
  return new URL(outcome.redirectTo);
}

const exchangeBody = (code: string, over: Record<string, unknown> = {}) => ({
  grant_type: 'authorization_code',
  code,
  code_verifier: VERIFIER,
  client_id: CLIENT,
  redirect_uri: WEB_BACK,
  ...over,
});

describe('browser sign-in for an MCP client (RANCH-123)', () => {
  afterAll(() => {
    delete process.env.PUBLIC_APP_URL;
  });

  it('is off, and says nothing to clients, until the installation names its public addresses', async () => {
    const { service, fetch } = harness({ api: null });
    expect(await service.resourceMetadata()).toBeNull();
    expect(await service.serverMetadata()).toBeNull();
    expect((await service.inspect(request())).status).toBe('off');
    expect(service.challenge()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('tells a client where to sign in: the consent page, the exchange, and that it names itself by an address', async () => {
    const { service } = harness();
    expect(await service.resourceMetadata()).toEqual(
      expect.objectContaining({
        resource: 'https://api.example.com/mcp/mcp',
        authorization_servers: ['https://api.example.com'],
      }),
    );
    expect(await service.serverMetadata()).toEqual(
      expect.objectContaining({
        issuer: 'https://api.example.com',
        authorization_endpoint: 'https://ranch.example.com/connect/authorize',
        token_endpoint: 'https://api.example.com/oauth/token',
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: true,
      }),
    );
    service.challenge();
    await new Promise((done) => setImmediate(done));
    expect(service.challenge()).toBe(
      'Bearer resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp/mcp"',
    );
  });

  it('a client sent back to its own site is marked checked; one sent back to this computer is not', async () => {
    const { service } = harness();
    expect((await service.inspect(request())).client).toEqual({
      name: 'Docs Helper',
      host: 'client.example.com',
      redirectUri: WEB_BACK,
      verified: true,
      local: false,
    });
    expect(
      (await service.inspect(request({ redirectUri: LOCAL_BACK }))).client,
    ).toEqual(expect.objectContaining({ verified: false, local: true }));
  });

  it.each([
    [
      'an address that is not https',
      { clientId: 'http://client.example.com/c.json' },
      undefined,
    ],
    [
      'an address with no path',
      { clientId: 'https://client.example.com/' },
      undefined,
    ],
    [
      'a description of another address',
      {},
      {
        client_id: 'https://other.example.com/c.json',
        client_name: 'x',
        redirect_uris: [WEB_BACK],
      },
    ],
    [
      'a description with no name',
      {},
      { client_id: CLIENT, redirect_uris: [WEB_BACK] },
    ],
  ])('a client known by %s is not a client', async (_what, over, document) => {
    const { service } = harness({ document });
    const inspection = await service.inspect(request(over));
    expect(inspection.status).toBe('bad_client');
    expect(inspection.client).toBeNull();
  });

  it('a description that cannot be read is not a client, and is not read again for a while', async () => {
    const { service, fetch } = harness({ fetchFails: true });
    expect((await service.inspect(request())).status).toBe('bad_client');
    expect((await service.inspect(request())).status).toBe('bad_client');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a return address the client did not describe stops the sign-in, and nobody is sent there', async () => {
    const { service } = harness();
    const stray = 'https://client-login.example.com/callback';
    const inspection = await service.inspect(request({ redirectUri: stray }));
    expect(inspection.status).toBe('bad_redirect');
    expect(inspection.requested).toBe(stray);
    expect(inspection.described).toBe(WEB_BACK);
    const outcome = await service.decide(
      PERSON,
      request({ redirectUri: stray }),
      {
        allow: true,
      },
    );
    expect(outcome).toEqual({
      inspection: expect.objectContaining({
        status: 'bad_redirect',
      }) as unknown,
    });
  });

  it.each([
    ['a script', 'javascript:alert(1)//'],
    ['a data address', 'data:text/html,x'],
    ['plain http on another machine', 'http://client.example.com/callback'],
    ['a scheme no application owns', 'cursor://callback'],
  ])(
    'a client that describes %s as its return address is never sent there',
    async (_what, stray) => {
      const { service, fetch } = harness({
        document: {
          client_id: CLIENT,
          client_name: 'Docs Helper',
          redirect_uris: [stray, WEB_BACK],
        },
      });
      const inspection = await service.inspect(request({ redirectUri: stray }));
      expect(inspection.status).toBe('bad_redirect');
      expect(inspection.described).toBe(WEB_BACK);
      expect(
        await service.decide(PERSON, request({ redirectUri: stray }), {
          allow: true,
        }),
      ).not.toHaveProperty('redirectTo');
      // Read from public addresses only, whatever the Owner's list says.
      expect(fetch).toHaveBeenCalledWith(
        CLIENT,
        expect.objectContaining({ withoutList: true, redirect: 'manual' }),
      );
    },
  );

  it('a program on this computer may come back on any port, and only there', async () => {
    const { service } = harness({
      document: {
        client_id: CLIENT,
        client_name: 'Docs Helper',
        redirect_uris: ['http://localhost/callback', WEB_BACK],
      },
    });
    const status = async (redirectUri: string) =>
      (await service.inspect(request({ redirectUri }))).status;
    expect(await status('http://localhost:54321/callback')).toBe('ok');
    expect(await status('http://localhost:54321/elsewhere')).toBe(
      'bad_redirect',
    );
    expect(await status('http://127.0.0.1:54321/callback')).toBe(
      'bad_redirect',
    );
    expect(await status(WEB_BACK.replace('.com', '.com:8443'))).toBe(
      'bad_redirect',
    );
  });

  it('an application’s own scheme is this computer, like a local port', async () => {
    const own = 'com.example.app:/callback';
    const { service } = harness({
      document: {
        client_id: CLIENT,
        client_name: 'Docs Helper',
        redirect_uris: [own],
      },
    });
    expect(
      (await service.inspect(request({ redirectUri: own }))).client,
    ).toEqual(expect.objectContaining({ verified: false, local: true }));
  });

  it.each([
    ['no challenge', { codeChallenge: '' }],
    ['a plain challenge', { codeChallengeMethod: 'plain' }],
    [
      'another server as the resource',
      { resource: 'https://elsewhere.example.com/mcp' },
    ],
  ])('a request with %s is not one to ask about', async (_what, over) => {
    const { service } = harness();
    expect((await service.inspect(request(over))).status).toBe('expired');
  });

  it('a yes sends the person back with a code, and the code becomes an ordinary connection once', async () => {
    const { service, create } = harness();
    const back = await agreed(service);
    expect(back.origin + back.pathname).toBe(WEB_BACK);
    expect(back.searchParams.get('state')).toBe('state-1');
    expect(back.searchParams.get('iss')).toBe('https://api.example.com');
    const code = back.searchParams.get('code') ?? '';
    expect(code.length).toBeGreaterThan(30);

    expect(await service.exchange(exchangeBody(code))).toEqual({
      access_token: 'rmc_made',
      token_type: 'Bearer',
      expires_in: 30 * 24 * 60 * 60,
    });
    expect(create).toHaveBeenCalledWith(
      'user-1',
      { label: 'Docs Helper', days: 30 },
      expect.any(Date),
      'session-1',
      { kind: 'browser', clientHost: 'client.example.com' },
    );
    await expect(service.exchange(exchangeBody(code))).rejects.toThrow(
      SignInTokenError,
    );
    expect(create).toHaveBeenCalledTimes(1);
    // And the page opened again from the history asks nobody a second time.
    expect((await service.inspect(request())).status).toBe('expired');
  });

  it.each([
    ['the wrong secret half', { code_verifier: 'w'.repeat(64) }],
    ['another client', { client_id: 'https://other.example.com/c.json' }],
    ['another return address', { redirect_uri: LOCAL_BACK }],
  ])(
    'a code presented with %s makes nothing, and is spent',
    async (_what, over) => {
      const { service, create } = harness();
      const code = (await agreed(service)).searchParams.get('code') ?? '';
      await expect(service.exchange(exchangeBody(code, over))).rejects.toThrow(
        'The code is unknown, used, expired, or not this client’s.',
      );
      await expect(service.exchange(exchangeBody(code))).rejects.toThrow(
        SignInTokenError,
      );
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('a code is dead after a minute', async () => {
    const { service, create } = harness();
    const code = (await agreed(service)).searchParams.get('code') ?? '';
    await expect(
      service.exchange(exchangeBody(code), Date.now() + 61_000),
    ).rejects.toThrow(SignInTokenError);
    expect(create).not.toHaveBeenCalled();
  });

  it('a no sends the person back with the refusal and no code', async () => {
    const { service } = harness();
    const outcome = await service.decide(PERSON, request(), { allow: false });
    if (!('redirectTo' in outcome)) throw new Error('not a redirect');
    const back = new URL(outcome.redirectTo);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('code')).toBeNull();
    expect(back.searchParams.get('state')).toBe('state-1');
  });

  it('an account that holds as many connections as it may is told so, and no code is made', async () => {
    const { service } = harness({ owned: 20 });
    expect(await service.decide(PERSON, request(), { allow: true })).toEqual({
      limit: true,
    });
    // Not answered: after removing one the same page goes on.
    expect((await service.inspect(request())).status).toBe('ok');
  });

  it('only the code exchange is offered', async () => {
    const { service } = harness();
    await expect(
      service.exchange({ grant_type: 'refresh_token' }),
    ).rejects.toThrow('Only authorization_code is offered.');
  });
});
