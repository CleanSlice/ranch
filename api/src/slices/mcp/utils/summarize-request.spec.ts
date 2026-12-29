import { Logger } from '@nestjs/common';
import { createStreamableHttpController } from '../transport/streamable-http.controller.factory';
import { summarizeMcpRequest, UNKNOWN_REQUEST } from './summarize-request';

/**
 * The tool server's request log holds the method and the tool's name, and
 * nothing a caller typed. A `set_agent_channels` call carries a bot token in
 * its arguments, and every call from an agent runtime carries the acting
 * token of the person the turn is for (CLEAN-232); the streamable HTTP
 * controller logs each request at debug level.
 */

/** Made up, in the shape Telegram gives: a number, a colon, 35 characters. */
const BOT_TOKEN = `123456789:${'A'.repeat(35)}`;
const ACTING_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.acting-token-of-the-owner.signature';

const call = (name: unknown = 'set_agent_channels') => ({
  jsonrpc: '2.0',
  id: 7,
  method: 'tools/call',
  params: {
    name,
    arguments: {
      id: 'agent-1',
      channels: [{ type: 'telegram', config: { botToken: BOT_TOKEN } }],
    },
    _meta: {
      'ranch/actor': { kind: 'person', token: ACTING_TOKEN },
      progressToken: 'p-1',
    },
  },
});

describe('summarizeMcpRequest', () => {
  it('a tool call is its method and the name of the tool, no argument', () => {
    expect(summarizeMcpRequest(call())).toBe('tools/call set_agent_channels');
  });

  it('any other request is its method', () => {
    expect(
      summarizeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    ).toBe('tools/list');
    expect(
      summarizeMcpRequest({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: { name: 'not-a-tool' },
      }),
    ).toBe('notifications/initialized');
  });

  it('a batch is each of its entries', () => {
    const batch = [
      call(),
      { jsonrpc: '2.0', id: 8, method: 'tools/list', params: {} },
      call('delete_agent'),
      'not json-rpc',
    ];

    expect(summarizeMcpRequest(batch)).toBe(
      `tools/call set_agent_channels, tools/list, tools/call delete_agent, ${UNKNOWN_REQUEST}`,
    );
  });

  it('a body that is not JSON-RPC is one fixed word', () => {
    for (const body of [
      null,
      undefined,
      'not json-rpc',
      42,
      [],
      {},
      { jsonrpc: '2.0', id: 1, result: { text: BOT_TOKEN } },
      { method: 7 },
      { method: BOT_TOKEN },
      { method: 'tools/list\nforged line' },
      { method: 'x'.repeat(129) },
    ]) {
      expect(summarizeMcpRequest(body)).toBe(UNKNOWN_REQUEST);
    }
  });

  it('a tool call without a name it can write says so', () => {
    expect(summarizeMcpRequest({ method: 'tools/call' })).toBe('tools/call');
    for (const name of [null, 7, BOT_TOKEN, { nested: BOT_TOKEN }]) {
      expect(summarizeMcpRequest(call(name))).toBe(
        `tools/call ${UNKNOWN_REQUEST}`,
      );
    }
  });
});

describe('the streamable HTTP controller logs no token', () => {
  const body = call();

  function controller(statelessMode: boolean) {
    const Controller = createStreamableHttpController('mcp/mcp', '');
    const instance = new Controller(
      { name: 'ranch', version: '1', streamableHttp: { statelessMode } },
      'module-id',
      {} as never,
      {} as never,
    );
    // Stop before any transport work: only the logging is under test.
    const stop = new Error('stop here');
    instance.createStatelessServer = () => Promise.reject(stop);
    return { instance, stop };
  }

  const logged = (spy: jest.SpyInstance): string =>
    spy.mock.calls
      .map((args) => args.map((a) => JSON.stringify(a) ?? '').join(' '))
      .join('\n');

  const holdsNoToken = (lines: string) => {
    expect(lines).toContain('tools/call set_agent_channels');
    expect(lines).not.toContain(BOT_TOKEN);
    expect(lines).not.toContain(ACTING_TOKEN);
    expect(lines).not.toContain('agent-1');
  };

  let debug: jest.SpyInstance;
  beforeEach(() => {
    debug = jest
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('stateless: the line is the summary', async () => {
    const { instance, stop } = controller(true);

    await expect(
      instance.handleStatelessRequest({ url: '/mcp/mcp' }, {} as never, body),
    ).rejects.toBe(stop);

    const lines = logged(debug);
    expect(lines).toContain('Handling stateless MCP request');
    holdsNoToken(lines);
  });

  it('stateful: the same', async () => {
    const { instance } = controller(false);
    const res = { status: () => ({ json: () => undefined }) };

    // No session id and not an initialize request: answered 400, after the
    // request has been logged.
    await instance.handleStatefulRequest(
      { url: '/mcp/mcp', headers: {} } as never,
      res as never,
      body,
    );

    const lines = logged(debug);
    expect(lines).toContain('Handling stateful MCP request');
    holdsNoToken(lines);
  });

  it('the entry point: the same', async () => {
    const { instance } = controller(true);
    const req = { url: '/mcp/mcp', headers: {}, method: 'POST' };
    const res = {
      headersSent: true,
      status: () => res,
      json: () => res,
      on: () => undefined,
    };

    await instance
      .handlePostRequest(req, res, body, 'team')
      .catch(() => undefined);

    const lines = logged(debug);
    expect(lines).toContain('Received MCP request:');
    holdsNoToken(lines);
  });
});
