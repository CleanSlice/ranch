import { Readable } from 'node:stream';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { probeTransport } from './mcpProbe.connector';

/**
 * RANCH-79. The SDK's transports open their own connections, so the probe
 * cannot make them at the address it checked. What it can do, and what this
 * holds it to: no request of a handshake follows a redirect, and the one
 * stream that can go through the rule's fetch does.
 *
 * The SDK is 1.10.0 here and takes no fetch for its streamable transport.
 * These cases look at the transport's own fields on purpose: when an
 * upgrade renames them the cases fail, and that is the moment to hand the
 * transport the rule's fetch instead (later versions accept one).
 */
const PUBLIC = '93.184.216.34';
const TARGET = new URL('https://mcp.example.test/mcp');
const HEADERS = { 'X-Token': 'SENTINEL-HEADER' };

type Inside = {
  _requestInit?: RequestInit;
  _startOrAuthSse?: (options: unknown) => Promise<void>;
  _eventSourceInit?: {
    fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  };
};

function rule(status = 200, headers: [string, string][] = []) {
  const transport = jest.fn((_request: IOutsideRequest) =>
    Promise.resolve({
      status,
      statusText: '',
      headers: [['content-type', 'text/event-stream'], ...headers] as [
        string,
        string,
      ][],
      body: Readable.from([Buffer.from('')]),
    }),
  );
  const outside = outsideAddressServiceFor(
    {},
    {
      lookup: () => Promise.resolve([{ address: PUBLIC, family: 4 }]),
      transport,
    },
  );
  return { outside, transport };
}

let globalFetch: jest.Mock;
const originalFetch = global.fetch;
beforeEach(() => {
  globalFetch = jest.fn(() =>
    Promise.reject(new Error('the global fetch was called')),
  );
  global.fetch = globalFetch as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = originalFetch;
});

describe('probeTransport — streamable HTTP', () => {
  it('still stands on the SDK fields this relies on', () => {
    const plain = new StreamableHTTPClientTransport(
      TARGET,
    ) as unknown as Inside;
    expect(typeof plain._startOrAuthSse).toBe('function');
    expect('_requestInit' in plain).toBe(true);
  });

  it('sends the credential and refuses a redirect on every request it shapes', () => {
    const wire = probeTransport(
      TARGET,
      'streamableHttp',
      HEADERS,
      rule().outside,
    ) as unknown as Inside;

    expect(wire._requestInit).toMatchObject({
      headers: HEADERS,
      redirect: 'error',
    });
  });

  it('never opens the listening stream, the one request that would follow a redirect', async () => {
    const wire = probeTransport(
      TARGET,
      'streamableHttp',
      HEADERS,
      rule().outside,
    ) as unknown as Inside;

    await wire._startOrAuthSse?.({ resumptionToken: undefined });

    expect(globalFetch).not.toHaveBeenCalled();
  });
});

describe('probeTransport — SSE', () => {
  it('refuses a redirect on the requests it posts', () => {
    const wire = probeTransport(
      TARGET,
      'sse',
      HEADERS,
      rule().outside,
    ) as unknown as Inside;

    expect(wire._requestInit).toMatchObject({
      headers: HEADERS,
      redirect: 'error',
    });
  });

  it('opens its stream through the rule: at the checked address, with the credential', async () => {
    const { outside, transport } = rule();
    const wire = probeTransport(
      TARGET,
      'sse',
      HEADERS,
      outside,
    ) as unknown as Inside;

    const res = await wire._eventSourceInit!.fetch!(TARGET.href, {
      headers: { Accept: 'text/event-stream' },
    });

    expect(res.status).toBe(200);
    const request = transport.mock.calls[0][0];
    expect(request.addresses).toEqual([{ address: PUBLIC, family: 4 }]);
    expect(request.headers).toMatchObject({
      accept: 'text/event-stream',
      'x-token': 'SENTINEL-HEADER',
    });
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('hands a redirect of the stream back instead of following it', async () => {
    const { outside, transport } = rule(307, [
      ['location', 'http://10.0.0.8/inside'],
    ]);
    const wire = probeTransport(
      TARGET,
      'sse',
      HEADERS,
      outside,
    ) as unknown as Inside;

    const res = await wire._eventSourceInit!.fetch!(TARGET.href, {
      redirect: 'follow',
    });

    expect(res.status).toBe(307);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
