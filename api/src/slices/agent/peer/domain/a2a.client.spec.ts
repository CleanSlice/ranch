import { Readable } from 'node:stream';
import {
  outsideAddressServiceFor,
  type OutsideAddressService,
} from '#/setup/outsideAddress';
import { A2aClient } from './a2a.client';
import { DelegationErrorCodes, PeerCardUnreachableError } from './peer.types';
import { A2aTaskStates, type IA2aSendMessageParams } from './a2a.types';
import { A2aDialects } from './a2a.legacy';

/**
 * The outbound edge. Its whole job is to turn somebody else's failure into a
 * code this product can put in front of a person, so each case pins one
 * translation: a dead host, a revoked credential, a peer that answered
 * something other than a task.
 */
const card = {
  name: 'Support Bot',
  description: 'Answers order questions.',
  version: '1',
  supportedInterfaces: [
    {
      url: 'https://api.test/a2a/agents/b',
      protocolBinding: 'JSONRPC',
      protocolVersion: '1.0',
    },
  ],
  capabilities: {},
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [],
};

const task = {
  id: 't1',
  contextId: 'ctx-1',
  status: { state: A2aTaskStates.Completed, timestamp: '2026-09-14T10:00:00Z' },
  artifacts: [{ artifactId: 'reply', parts: [{ text: 'the answer' }] }],
  history: [],
};

function respond(options: {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
  jsonThrows?: boolean;
  location?: string;
}) {
  const status = options.status ?? 200;
  return {
    ok: options.ok ?? (status >= 200 && status < 300),
    status,
    type: 'basic',
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'location' ? (options.location ?? null) : null,
    },
    json: async () => {
      if (options.jsonThrows) throw new Error('not json');
      return options.json;
    },
    text: async () => options.text ?? '',
  } as unknown as Response;
}

const params: IA2aSendMessageParams = {
  message: {
    messageId: 'm1',
    role: 'ROLE_USER',
    parts: [{ text: 'What is the return window?' }],
  },
};

/**
 * The client over a stubbed fetch: these cases are about what the client
 * makes of an answer. The address rule has its own cases at the end, over
 * the real service.
 */
const over = (fetchMock: jest.Mock) =>
  ({ fetch: fetchMock }) as unknown as OutsideAddressService;

const CARD_URL = 'https://api.test/a2a/agents/b/.well-known/agent-card.json';
const RPC_URL = 'https://api.test/a2a/agents/b';
const TOKEN = 'ap_' + 'x'.repeat(43);

describe('A2aClient.fetchCard', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('reads a card with the credential issued for that connection', async () => {
    fetchMock.mockResolvedValue(respond({ json: card }));

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).resolves.toEqual(card);
    expect(fetchMock).toHaveBeenCalledWith(
      CARD_URL,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${TOKEN}` }),
        // Redirects are an SSRF-guard bypass: never followed, only reported.
        redirect: 'manual',
      }),
    );
  });

  it('refuses a redirecting card and names where it points, without going there', async () => {
    fetchMock.mockResolvedValue(
      respond({
        status: 301,
        location: 'https://agent.example/.well-known/agent-card.json',
      }),
    );

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringContaining(
        'redirects to https://agent.example/.well-known/agent-card.json',
      ),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports an unreachable host in words an operator can act on', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toBeInstanceOf(PeerCardUnreachableError);
  });

  it('sends no Authorization header at all without a credential (CLEAN-95)', async () => {
    fetchMock.mockResolvedValue(respond({ json: card }));

    await new A2aClient(over(fetchMock)).fetchCard(CARD_URL);

    const headers = fetchMock.mock.calls[0][1].headers as Record<
      string,
      string
    >;
    expect(headers).not.toHaveProperty('Authorization');
  });

  it('marks not-a-card answers as invalid, not unreachable (CLEAN-95)', async () => {
    fetchMock.mockResolvedValue(respond({ json: { hello: 'world' } }));

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('names a timeout as a timeout rather than an abort', async () => {
    const timeout = Object.assign(new Error('aborted'), {
      name: 'TimeoutError',
    });
    fetchMock.mockRejectedValue(timeout);

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toThrow(/did not answer in time/);
  });

  it('carries the status through when the card route refuses', async () => {
    fetchMock.mockResolvedValue(
      respond({ status: 401, text: 'A2A_UNAUTHORIZED' }),
    );

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('refuses a body that is not JSON', async () => {
    fetchMock.mockResolvedValue(respond({ jsonThrows: true }));

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toThrow(/not valid JSON/);
  });

  it('refuses a document that parses but is not an agent card', async () => {
    fetchMock.mockResolvedValue(respond({ json: { hello: 'world' } }));

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/not an agent card/),
    });
  });

  it('reads a pre-1.0 card into the 1.0 shape, keeping the version it declared', async () => {
    // The shape most a2a-samples still serve: version at the top level, a
    // single `url`, no supportedInterfaces (CLEAN-114).
    fetchMock.mockResolvedValue(
      respond({
        json: {
          protocolVersion: '0.3.0',
          name: 'Legacy Agent',
          description: 'x',
          url: 'https://legacy.example/',
          preferredTransport: 'JSONRPC',
          version: '1.0.0',
          capabilities: {},
          defaultInputModes: ['text'],
          defaultOutputModes: ['text'],
          skills: [],
        },
      }),
    );

    const card = await new A2aClient(over(fetchMock)).fetchCard(
      CARD_URL,
      TOKEN,
    );

    expect(card.name).toBe('Legacy Agent');
    expect(card.supportedInterfaces).toEqual([
      {
        url: 'https://legacy.example/',
        protocolBinding: 'JSONRPC',
        protocolVersion: '0.3.0',
      },
    ]);
  });

  it('takes a version-less card with a url as the old dialect', async () => {
    // Hand-written cards skip protocolVersion entirely. Refusing them would
    // refuse the very agents this was built for (CLEAN-114).
    fetchMock.mockResolvedValue(
      respond({
        json: {
          name: 'Handmade Agent',
          description: 'x',
          url: 'https://handmade.example/a2a',
          version: '1.0.0',
          skills: [{ id: 's', name: 's', description: 'd', tags: [] }],
        },
      }),
    );

    const card = await new A2aClient(over(fetchMock)).fetchCard(
      CARD_URL,
      TOKEN,
    );

    expect(card.supportedInterfaces).toEqual([
      {
        url: 'https://handmade.example/a2a',
        protocolBinding: 'JSONRPC',
        protocolVersion: '0.3',
      },
    ]);
  });

  it('puts a JSON-RPC additional interface ahead of a preferred gRPC one', async () => {
    fetchMock.mockResolvedValue(
      respond({
        json: {
          protocolVersion: '0.3.0',
          name: 'Grpc First',
          description: 'x',
          url: 'https://legacy.example/grpc',
          preferredTransport: 'GRPC',
          additionalInterfaces: [
            { url: 'https://legacy.example/rpc', transport: 'JSONRPC' },
          ],
          version: '1.0.0',
          skills: [],
        },
      }),
    );

    const card = await new A2aClient(over(fetchMock)).fetchCard(
      CARD_URL,
      TOKEN,
    );

    expect(card.supportedInterfaces[0]).toEqual({
      url: 'https://legacy.example/rpc',
      protocolBinding: 'JSONRPC',
      protocolVersion: '0.3.0',
    });
  });

  it('refuses a pre-1.0 card that names no address', async () => {
    fetchMock.mockResolvedValue(
      respond({
        json: {
          protocolVersion: '0.3.0',
          name: 'Addressless',
          description: 'x',
          version: '1.0.0',
          skills: [],
        },
      }),
    );

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: 'This card declares A2A 0.3.0 but names no address to call',
    });
  });

  it('refuses a card with no way to reach the agent', async () => {
    fetchMock.mockResolvedValue(
      respond({ json: { ...card, supportedInterfaces: [] } }),
    );

    await expect(
      new A2aClient(over(fetchMock)).fetchCard(CARD_URL, TOKEN),
    ).rejects.toThrow(/not an agent card/);
  });
});

describe('A2aClient.sendMessage', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('sends a JSON-RPC SendMessage with the version header and the credential', async () => {
    fetchMock.mockResolvedValue(respond({ json: { result: { task } } }));

    await new A2aClient(over(fetchMock)).sendMessage(
      RPC_URL,
      TOKEN,
      params,
      1000,
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(RPC_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'A2A-Version': '1.0',
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      jsonrpc: '2.0',
      method: 'SendMessage',
      params,
    });
  });

  it('returns the finished task', async () => {
    fetchMock.mockResolvedValue(respond({ json: { result: { task } } }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).resolves.toEqual({ task });
  });

  it('calls a 0.3 peer by its own method name, and sends no version header', async () => {
    fetchMock.mockResolvedValue(
      respond({
        json: {
          result: {
            kind: 'message',
            messageId: 'm-9',
            role: 'agent',
            parts: [{ kind: 'text', text: 'the old answer' }],
          },
        },
      }),
    );

    const reply = await new A2aClient(over(fetchMock)).sendMessage(
      RPC_URL,
      TOKEN,
      params,
      1000,
      A2aDialects.Legacy,
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).not.toHaveProperty('A2A-Version');
    expect(JSON.parse(init.body as string)).toMatchObject({
      method: 'message/send',
      params: { message: { kind: 'message', role: 'user' } },
    });
    // The caller reads 1.0 shapes whichever dialect answered (CLEAN-114).
    expect(reply).toMatchObject({
      message: { role: 'ROLE_AGENT', parts: [{ text: 'the old answer' }] },
    });
  });

  it('reports a 0.3 peer that answers with neither a task nor a message', async () => {
    fetchMock.mockResolvedValue(respond({ json: { result: { huh: true } } }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(
        RPC_URL,
        TOKEN,
        params,
        1000,
        A2aDialects.Legacy,
      ),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Error,
      message: 'answered with neither a task nor a message',
    });
  });

  it('calls a revoked credential what it is', async () => {
    fetchMock.mockResolvedValue(respond({ status: 401 }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.Unauthorized });
  });

  it('treats a forbidden answer the same way', async () => {
    fetchMock.mockResolvedValue(respond({ status: 403 }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.Unauthorized });
  });

  it('reports a server error as unreachable, with what it said', async () => {
    fetchMock.mockResolvedValue(
      respond({ status: 500, text: 'Internal Server Error' }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Unreachable,
      message: expect.stringContaining('500'),
    });
  });

  it('passes on the reason a peer gives in a JSON-RPC error sent with a 4xx status', async () => {
    // Real public agents do this: the request arrived, the peer refused it and
    // said why. That is an answer from the peer, not a network problem.
    fetchMock.mockResolvedValue(
      respond({
        status: 400,
        text: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: 'Send a structured DataPart' },
        }),
      }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Error,
      message: 'Send a structured DataPart',
    });
  });

  it('reports a redirecting peer as unreachable, with the target, and does not follow it', async () => {
    fetchMock.mockResolvedValue(
      respond({ status: 302, location: 'http://10.0.0.1/rpc' }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Unreachable,
      message:
        'redirects to http://10.0.0.1/rpc, and redirects are not followed',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a 4xx without a JSON-RPC error as unreachable', async () => {
    fetchMock.mockResolvedValue(
      respond({ status: 404, text: '<html>Not Found</html>' }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Unreachable,
      message: expect.stringContaining('404'),
    });
  });

  it('reports a network failure as unreachable', async () => {
    fetchMock.mockRejectedValue(new Error('socket hang up'));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.Unreachable });
  });

  it('passes a protocol error through with its own message', async () => {
    fetchMock.mockResolvedValue(
      respond({
        json: {
          error: { code: -32004, message: 'This agent does not support X' },
        },
      }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Error,
      message: 'This agent does not support X',
    });
  });

  it('accepts a plain message reply — the spec allows it and most public agents use it', async () => {
    const message = {
      messageId: 'm-reply',
      role: 'ROLE_AGENT',
      parts: [{ text: 'Hello from a message' }],
    };
    fetchMock.mockResolvedValue(respond({ json: { result: { message } } }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).resolves.toEqual({ message });
  });

  it('refuses a result that is neither a task nor a message', async () => {
    fetchMock.mockResolvedValue(respond({ json: { result: { hello: 1 } } }));

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({
      code: DelegationErrorCodes.Error,
      message: 'answered with neither a task nor a message',
    });
  });

  it('refuses a message without parts, which carries no reply at all', async () => {
    fetchMock.mockResolvedValue(
      respond({ json: { result: { message: { messageId: 'm' } } } }),
    );

    await expect(
      new A2aClient(over(fetchMock)).sendMessage(RPC_URL, TOKEN, params, 1000),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.Error });
  });

  it('waits longer than the peer own limit, so its stated timeout wins', async () => {
    fetchMock.mockResolvedValue(respond({ json: { result: { task } } }));
    const spy = jest.spyOn(AbortSignal, 'timeout');

    await new A2aClient(over(fetchMock)).sendMessage(
      RPC_URL,
      TOKEN,
      params,
      120_000,
    );

    expect(spy).toHaveBeenCalledWith(125_000);
    spy.mockRestore();
  });
});

/**
 * The address a card names is remote content, and the address a person
 * pastes is a person's: both are called under the outside-address rule
 * (RANCH-79), and the rule sits where the request is made, so no caller of
 * this client can dial around it. The rule's own cases are in
 * `setup/outsideAddress/outsideAddress.spec.ts`; these hold the client to it.
 */
describe('the address rule on a peer call (RANCH-79)', () => {
  const PUBLIC = '93.184.216.34';
  let globalFetch: jest.Mock;

  beforeEach(() => {
    globalFetch = jest.fn();
    global.fetch = globalFetch as unknown as typeof fetch;
  });

  /** Names that resolve, and a transport that answers a task to anybody. */
  function wired(
    policy: { internalHosts?: string[]; runFromSource?: boolean } = {},
    names: Record<string, string> = { 'peer.example.com': PUBLIC },
  ) {
    const transport = jest.fn(async (..._args: unknown[]) => ({
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'application/json']] as [string, string][],
      body: Readable.from([Buffer.from(JSON.stringify({ result: { task } }))]),
    }));
    const service = outsideAddressServiceFor(policy, {
      lookup: (host) =>
        names[host]
          ? Promise.resolve([{ address: names[host], family: 4 }])
          : Promise.reject(new Error('ENOTFOUND')),
      transport,
    });
    return { client: new A2aClient(service), transport };
  }

  it.each([
    ['file:///etc/passwd'],
    ['data:application/json,{}'],
    ['ftp://peer.example.com/a2a'],
    ['http://peer.example.com/a2a'],
    ['https://169.254.169.254/latest/meta-data'],
    ['https://someone:word@peer.example.com/a2a'],
  ])('sendMessage refuses %s before any request', async (url) => {
    const { client, transport } = wired();

    await expect(
      client.sendMessage(url, TOKEN, params, 1000),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.AddressRefused });
    expect(transport).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['file:///etc/passwd'],
    ['http://peer.example.com/.well-known/agent-card.json'],
    ['https://10.0.0.5/.well-known/agent-card.json'],
  ])('fetchCard refuses %s before any request', async (url) => {
    const { client, transport } = wired();

    await expect(client.fetchCard(url, TOKEN)).rejects.toMatchObject({
      name: 'PeerCardUnreachableError',
      kind: 'invalid',
    });
    expect(transport).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('A2A_ALLOW_PRIVATE_PEERS changes nothing', async () => {
    process.env.A2A_ALLOW_PRIVATE_PEERS = 'true';
    try {
      const { client, transport } = wired();
      await expect(
        client.sendMessage(
          'http://127.0.0.1:4444/a2a/agents/mock-1',
          TOKEN,
          params,
          1000,
        ),
      ).rejects.toMatchObject({ code: DelegationErrorCodes.AddressRefused });
      await expect(
        client.fetchCard('http://localhost:4444/a2a/agents/mock-1'),
      ).rejects.toMatchObject({ kind: 'invalid' });
      expect(transport).not.toHaveBeenCalled();
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      delete process.env.A2A_ALLOW_PRIVATE_PEERS;
    }
  });

  it('does not say what a name resolved to', async () => {
    const { client } = wired({}, { 'inside.example.com': '10.42.7.19' });

    const refusal = await client
      .fetchCard('https://inside.example.com/.well-known/agent-card.json')
      .catch((e: Error) => e);
    expect((refusal as Error).message).not.toContain('10.42.7.19');
    const nowhere = await client
      .fetchCard('https://inside.example.com/.well-known/agent-card.json')
      .catch((e: Error) => e);
    expect((nowhere as Error).message).toBe((refusal as Error).message);
  });

  it('calls a public https peer at the address that was checked', async () => {
    const { client, transport } = wired();

    await client.sendMessage(
      'https://peer.example.com/a2a/agents/x',
      TOKEN,
      params,
      1000,
    );

    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      addresses: [{ address: PUBLIC, family: 4 }],
    });
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('calls a host the Owner listed, over plain http and on a private address', async () => {
    const { client, transport } = wired(
      { internalHosts: ['agents.corp.example.com'] },
      { 'agents.corp.example.com': '10.0.0.9' },
    );

    await client.sendMessage(
      'http://agents.corp.example.com/a2a/agents/x',
      TOKEN,
      params,
      1000,
    );

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('makes the request without the list when told the address came out of a card', async () => {
    const { client, transport } = wired(
      { internalHosts: ['agents.corp.example.com'] },
      { 'agents.corp.example.com': '10.0.0.9' },
    );

    await expect(
      client.sendMessage(
        'http://agents.corp.example.com/a2a/agents/x',
        TOKEN,
        params,
        1000,
        A2aDialects.V1,
        { withoutList: true },
      ),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.AddressRefused });
    await expect(
      client.fetchCard('http://agents.corp.example.com/card', TOKEN, {
        withoutList: true,
      }),
    ).rejects.toBeInstanceOf(PeerCardUnreachableError);

    expect(transport).not.toHaveBeenCalled();
  });

  it('a run from source calls a mock peer on the developer’s machine', async () => {
    const { client, transport } = wired(
      { runFromSource: true },
      { localhost: '127.0.0.1' },
    );

    await client.sendMessage(
      'http://localhost:4444/a2a/agents/mock-1',
      TOKEN,
      params,
      1000,
    );

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('calls an agent of this installation at this API’s own address, whatever that address is', async () => {
    // The caller built the address from this API's own base (an Owner-only
    // setting or the environment), and says so: that host is the
    // installation's own for this call, and for nothing else.
    const { client, transport } = wired(
      {},
      { 'ranch-api.platform.svc': '10.43.0.12' },
    );

    await client.sendMessage(
      'http://ranch-api.platform.svc:3000/a2a/agents/b',
      TOKEN,
      params,
      1000,
      A2aDialects.V1,
      { installationOwn: true },
    );
    expect(transport).toHaveBeenCalledTimes(1);

    await expect(
      client.sendMessage(
        'http://ranch-api.platform.svc:3000/a2a/agents/b',
        TOKEN,
        params,
        1000,
      ),
    ).rejects.toMatchObject({ code: DelegationErrorCodes.AddressRefused });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
