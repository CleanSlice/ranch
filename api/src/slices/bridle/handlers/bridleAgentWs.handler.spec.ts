import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Socket } from 'socket.io';
import type { PrismaService } from '#/setup/prisma/prisma.service';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import {
  agentBearer,
  makeActingParty,
} from '#/user/auth/domain/__fixtures__/actingParty';
import { AgentServiceCheck } from '../guards/agentService.check';
import { BridleAgentWsHandler } from './bridleAgentWs.handler';

/**
 * The handshake of `/ws/agent` (RANCH-79, A8, step A): the socket that then
 * *is* an agent on the hub. It asks the same check as the service routes.
 *
 * A runtime from before the change sends `auth: { apiKey, agentId }` and
 * must keep connecting. One that also sends `auth.token`, its agent's own
 * token, is the agent of that token, whatever `agentId` says.
 */

const HUB_KEY = 'hub-key-of-this-installation';

function makeHandler(
  agents: { id: string; name: string }[],
  // The capabilities the agents' rows hold before the socket connects.
  held: string[] = [],
) {
  const acting = makeActingParty();
  const rows = new Map(agents.map((a) => [a.id, a]));
  const prisma = {
    agent: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(rows.get(where.id) ?? null),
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
  const registerAgent = jest.fn();
  const unregisterAgent = jest.fn();
  const hub = {
    registerAgent,
    unregisterAgent,
    setDebug: jest.fn(),
    isAgentSocket: jest.fn(() => true),
    setAgentCapabilities: jest.fn(),
    answerMessengerMessage: jest.fn(),
  };
  const agentGateway = {
    findById: jest.fn((id: string) =>
      Promise.resolve(
        rows.has(id)
          ? { id, debugEnabled: false, runtimeCapabilities: held }
          : null,
      ),
    ),
    setRuntimeCapabilities: jest.fn(() => Promise.resolve()),
  };
  const handler = new BridleAgentWsHandler(
    hub as never,
    check as never,
    agentGateway as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const tokenOf = (agentId: string, isAdmin = false) =>
    acting.jwt.sign(agentBearer(agentId, isAdmin), { expiresIn: '1h' });

  const connect = (
    auth: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    const emit = jest.fn();
    const disconnect = jest.fn();
    const client = {
      id: 'socket-1',
      handshake: { auth, headers },
      data: {} as Record<string, unknown>,
      emit,
      disconnect,
    } as unknown as Socket;
    void handler.handleConnection(client);
    return { client, emit, disconnect };
  };

  return {
    handler,
    connect,
    registerAgent,
    unregisterAgent,
    report,
    tokenOf,
    hub,
    agentGateway,
  };
}

/** Everything the handshake left running in the background has finished. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

const linesOf = (report: StartReportService) =>
  report.read().lines.map((line) => `${line.kind}: ${line.name}`);

describe('agent socket — the handshake', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('a runtime from before the change: the key and the id', () => {
    it('is on the hub as the agent it names, at once, as before', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { client, disconnect } = h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-a',
      });

      // Before anything else can arrive on the socket: no waiting.
      expect(h.registerAgent).toHaveBeenCalledWith(
        'agent-a',
        'socket-1',
        expect.any(Function),
      );
      expect(client.data.agentId).toBe('agent-a');
      expect(disconnect).not.toHaveBeenCalled();
    });

    it('still connects under the old name of the field', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      h.connect({ apiKey: HUB_KEY, botId: 'agent-a' });

      expect(h.registerAgent).toHaveBeenCalledWith(
        'agent-a',
        'socket-1',
        expect.any(Function),
      );
    });

    it('is named in the start report, once for all its reconnects', async () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      for (let i = 0; i < 30; i += 1) {
        h.connect({ apiKey: HUB_KEY, agentId: 'agent-a' });
      }
      await settled();

      expect(linesOf(h.report)).toEqual([
        'hub_key_alone: agent agent-a, "Docs Helper"',
      ]);
    });

    it('is refused without the key, and with a key that names no agent', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const wrongKey = h.connect({ apiKey: 'another', agentId: 'agent-a' });
      const noKey = h.connect({ agentId: 'agent-a' });
      const noAgent = h.connect({ apiKey: HUB_KEY });

      expect(wrongKey.disconnect).toHaveBeenCalled();
      expect(noKey.disconnect).toHaveBeenCalled();
      expect(noAgent.disconnect).toHaveBeenCalled();
      expect(h.registerAgent).not.toHaveBeenCalled();
    });
  });

  describe('a runtime that sends its agent’s own token', () => {
    it('is on the hub as the agent of the token, and nothing is reported', async () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { client, disconnect } = h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-a',
        token: h.tokenOf('agent-a'),
      });
      await settled();

      expect(h.registerAgent).toHaveBeenCalledWith(
        'agent-a',
        'socket-1',
        expect.any(Function),
      );
      expect(client.data.agentId).toBe('agent-a');
      expect(disconnect).not.toHaveBeenCalled();
      expect(h.report.read().lines).toEqual([]);
    });

    it('is refused when the handshake names another agent', async () => {
      const h = makeHandler([
        { id: 'agent-a', name: 'Docs Helper' },
        { id: 'agent-b', name: 'Bakery' },
      ]);

      const { client, emit, disconnect } = h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-b',
        token: h.tokenOf('agent-a'),
      });
      await settled();

      // Not agent-b, and not agent-a either: the socket is not on the hub.
      expect(h.registerAgent).not.toHaveBeenCalled();
      expect(client.data.agentId).toBeUndefined();
      expect(disconnect).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith('bridle_error', {
        code: 'AGENT_NOT_YOURS',
        message:
          'This call names another agent than the one its token belongs to. A runtime acts for its own agent only.',
      });
    });

    it('is refused when the token does not check out, whatever agent the handshake names', async () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { client, emit, disconnect } = h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-a',
        token: 'not-a-token-of-this-installation',
      });
      await settled();

      // Not on the hub on the key alone: the token it sent is what counts.
      expect(h.registerAgent).not.toHaveBeenCalled();
      expect(client.data.agentId).toBeUndefined();
      expect(disconnect).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith(
        'bridle_error',
        expect.objectContaining({ code: 'AGENT_TOKEN_REFUSED' }),
      );
      expect(linesOf(h.report)).toEqual([]);
    });

    it('the same under the old name of the field', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { disconnect } = h.connect({
        apiKey: HUB_KEY,
        botId: 'agent-b',
        token: h.tokenOf('agent-a'),
      });

      expect(h.registerAgent).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
    });

    it('needs no id beside the token', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      h.connect({ apiKey: HUB_KEY, token: h.tokenOf('agent-a') });

      expect(h.registerAgent).toHaveBeenCalledWith(
        'agent-a',
        'socket-1',
        expect.any(Function),
      );
    });

    it('may send the token as an Authorization header of the handshake', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { disconnect } = h.connect(
        { apiKey: HUB_KEY, agentId: 'agent-b' },
        { authorization: `Bearer ${h.tokenOf('agent-a')}` },
      );

      expect(h.registerAgent).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
    });

    it('is taken off the hub when its agent turns out to be gone', async () => {
      const h = makeHandler([]);

      const { client, emit, disconnect } = h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-deleted',
        token: h.tokenOf('agent-deleted'),
      });
      await settled();

      expect(h.unregisterAgent).toHaveBeenCalledWith(
        'agent-deleted',
        'socket-1',
      );
      expect(client.data.agentId).toBeUndefined();
      expect(disconnect).toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith('bridle_error', {
        code: 'AGENT_GONE',
        message: 'This token belongs to an agent that no longer exists.',
      });
    });

    it('still needs the key', () => {
      const h = makeHandler([{ id: 'agent-a', name: 'Docs Helper' }]);

      const { disconnect } = h.connect({
        agentId: 'agent-a',
        token: h.tokenOf('agent-a'),
      });

      expect(h.registerAgent).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
    });
  });
});

/**
 * RANCH-126: each side says what it can do
 * (specs/055-agent-connections/contracts/runtime.md, section 1). The runtime
 * names its capabilities in `auth.capabilities`; the hub keeps the names it
 * knows, on its registration of the socket and on the agent, and says its
 * own back in `welcome`. All of it only for a socket that proved itself with
 * the agent's own token.
 */
describe('agent socket — what each side can do', () => {
  const AGENTS = [{ id: 'agent-a', name: 'Docs Helper' }];
  const WELCOME = ['welcome', { capabilities: ['messenger_message'] }];
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const withToken = (
    h: ReturnType<typeof makeHandler>,
    capabilities?: unknown,
  ) =>
    h.connect({
      apiKey: HUB_KEY,
      agentId: 'agent-a',
      token: h.tokenOf('agent-a'),
      ...(capabilities === undefined ? {} : { capabilities }),
    });

  describe('a socket with the agent’s own token', () => {
    it('has the names Ranch knows kept on the hub and on the agent, and is told the hub’s own', async () => {
      const h = makeHandler(AGENTS);

      const { client, emit } = withToken(h, [
        'messenger_access',
        'something_newer',
        'messenger_access',
        7,
      ]);
      // Nothing before the agent is confirmed.
      expect(emit).not.toHaveBeenCalled();
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
      await settled();

      expect(h.hub.setAgentCapabilities.mock.calls).toEqual([
        ['agent-a', 'socket-1', ['messenger_access']],
      ]);
      expect(h.agentGateway.setRuntimeCapabilities.mock.calls).toEqual([
        ['agent-a', ['messenger_access']],
      ]);
      expect(emit.mock.calls).toEqual([WELCOME]);
      // One read of the row, for the debug flag and for this.
      expect(h.agentGateway.findById).toHaveBeenCalledTimes(1);
      expect(client.data.agentId).toBe('agent-a');
    });

    it('is told on every connection, and the row is written only when it differs', async () => {
      const h = makeHandler(AGENTS, ['messenger_access']);

      const first = withToken(h, ['messenger_access']);
      const second = withToken(h, ['messenger_access']);
      await settled();

      expect(first.emit.mock.calls).toEqual([WELCOME]);
      expect(second.emit.mock.calls).toEqual([WELCOME]);
      expect(h.hub.setAgentCapabilities).toHaveBeenCalledTimes(2);
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });

    it.each([[undefined], ['messenger_access'], [{ messenger_access: true }]])(
      'that names nothing Ranch can read (%p) is still told, and promises nothing: the row is emptied',
      async (capabilities) => {
        const h = makeHandler(AGENTS, ['messenger_access']);

        const { emit } = withToken(h, capabilities);
        await settled();

        expect(emit.mock.calls).toEqual([WELCOME]);
        expect(h.hub.setAgentCapabilities.mock.calls).toEqual([
          ['agent-a', 'socket-1', []],
        ]);
        expect(h.agentGateway.setRuntimeCapabilities.mock.calls).toEqual([
          ['agent-a', []],
        ]);
      },
    );

    it('whose agent is gone is told nothing, and nothing is kept', async () => {
      const h = makeHandler([]);

      const { emit, disconnect } = h.connect({
        apiKey: HUB_KEY,
        token: h.tokenOf('agent-deleted'),
        capabilities: ['messenger_access'],
      });
      await settled();

      expect(disconnect).toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalledWith('welcome', expect.anything());
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });

    it('keeps its place when the row cannot be written: the failure is logged', async () => {
      const h = makeHandler(AGENTS);
      h.agentGateway.setRuntimeCapabilities.mockRejectedValue(
        new Error('the database is away'),
      );

      const { emit, disconnect } = withToken(h, ['messenger_access']);
      await settled();

      expect(emit.mock.calls).toEqual([WELCOME]);
      expect(disconnect).not.toHaveBeenCalled();
      expect(h.unregisterAgent).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Runtime capabilities not kept for agent-a: the database is away',
      );
    });

    it('is told the hub’s own even when the row cannot be read', async () => {
      const h = makeHandler(AGENTS);
      h.agentGateway.findById.mockRejectedValue(new Error('no database'));

      const { emit, disconnect } = withToken(h, ['messenger_access']);
      await settled();

      expect(emit.mock.calls).toEqual([WELCOME]);
      expect(h.hub.setAgentCapabilities).toHaveBeenCalledTimes(1);
      expect(disconnect).not.toHaveBeenCalled();
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });

    it('gets what it named back with its place, when the hub lost its registration, and is not told twice', async () => {
      const h = makeHandler(AGENTS, ['messenger_access']);
      const { client, emit } = withToken(h, ['messenger_access']);
      await settled();
      // The hub lost it: not its socket when asked, its socket again once
      // it is registered.
      h.hub.isAgentSocket.mockReturnValueOnce(false);

      h.handler.handlePing(client);
      await settled();

      expect(h.registerAgent).toHaveBeenCalledTimes(2);
      expect(h.hub.setAgentCapabilities.mock.calls).toEqual([
        ['agent-a', 'socket-1', ['messenger_access']],
        ['agent-a', 'socket-1', ['messenger_access']],
      ]);
      expect(emit.mock.calls.filter(([event]) => event === 'welcome')).toEqual([
        WELCOME,
      ]);
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });

    it('that lost its place while it was being confirmed is told, and kept on the agent, when it has it back', async () => {
      // Another socket of the agent took the registration during the wait
      // (a restart's overlap, or a socket on the hub key alone that names
      // this agent and emptied its row). Without this the runtime would
      // never be told the hub answers, and would answer messengers without
      // asking for as long as it stayed connected.
      const h = makeHandler(AGENTS, []);
      h.hub.isAgentSocket
        .mockReturnValueOnce(false) // when its confirm resolved
        .mockReturnValueOnce(false); // when its next event arrived

      const { client, emit } = withToken(h, ['messenger_access']);
      await settled();
      expect(emit).not.toHaveBeenCalled();
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();

      h.handler.handlePing(client);
      await settled();

      expect(h.registerAgent).toHaveBeenCalledTimes(2);
      expect(h.hub.setAgentCapabilities.mock.calls).toEqual([
        ['agent-a', 'socket-1', ['messenger_access']],
      ]);
      expect(emit.mock.calls.filter(([event]) => event === 'welcome')).toEqual([
        WELCOME,
      ]);
      expect(h.agentGateway.setRuntimeCapabilities.mock.calls).toEqual([
        ['agent-a', ['messenger_access']],
      ]);
    });

    it('that comes back before it was confirmed settles nothing early', async () => {
      const h = makeHandler(AGENTS);
      h.hub.isAgentSocket.mockReturnValueOnce(false);

      const { client, emit } = withToken(h, ['messenger_access']);
      // Its first event, in the same turn as the handshake.
      h.handler.handlePing(client);

      expect(emit.mock.calls.filter(([event]) => event === 'welcome')).toEqual(
        [],
      );
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
      await settled();
      expect(emit.mock.calls.filter(([event]) => event === 'welcome')).toEqual([
        WELCOME,
      ]);
    });
  });

  describe('a socket on the shared hub key alone', () => {
    const onKeyAlone = (h: ReturnType<typeof makeHandler>) =>
      h.connect({
        apiKey: HUB_KEY,
        agentId: 'agent-a',
        capabilities: ['messenger_access'],
      });

    it('is told nothing, and nothing is taken from it, whatever it names', async () => {
      const h = makeHandler(AGENTS);

      const { client, emit, disconnect } = onKeyAlone(h);
      await settled();

      expect(emit).not.toHaveBeenCalled();
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
      expect(disconnect).not.toHaveBeenCalled();

      // And nothing comes back with its place either.
      h.hub.isAgentSocket.mockReturnValueOnce(false);
      h.handler.handlePing(client);
      await settled();
      expect(h.registerAgent).toHaveBeenCalledTimes(2);
      expect(emit).not.toHaveBeenCalledWith('welcome', expect.anything());
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
    });

    it('empties what a runtime with a token left on the agent: this one cannot keep that promise', async () => {
      const h = makeHandler(AGENTS, ['messenger_access']);

      const { emit } = onKeyAlone(h);
      await settled();

      expect(h.agentGateway.setRuntimeCapabilities.mock.calls).toEqual([
        ['agent-a', []],
      ]);
      expect(emit).not.toHaveBeenCalled();
    });
  });

  describe('a socket that is no longer the agent’s current one', () => {
    it('is told nothing and changes nothing', async () => {
      const h = makeHandler(AGENTS);
      h.hub.isAgentSocket.mockReturnValue(false);

      const { emit } = withToken(h, ['messenger_access']);
      await settled();

      expect(emit).not.toHaveBeenCalled();
      expect(h.hub.setAgentCapabilities).not.toHaveBeenCalled();
      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });

    it('does not write the row when it was replaced while the row was read', async () => {
      const h = makeHandler(AGENTS);
      h.hub.isAgentSocket.mockReturnValueOnce(true).mockReturnValue(false);

      withToken(h, ['messenger_access']);
      await settled();

      expect(h.agentGateway.setRuntimeCapabilities).not.toHaveBeenCalled();
    });
  });
});

/**
 * RANCH-126: the runtime asks before it answers a messenger message
 * (contracts/runtime.md, section 2). The handler adds one thing to the
 * hub's answer: whose socket asked.
 */
describe('agent socket — messenger_message', () => {
  const FRAME = { channel: 'telegram', from: '42', open: false };

  function asking(data: Record<string, unknown> = { agentId: 'agent-1' }) {
    const h = makeHandler([]);
    const client = { id: 'socket-1', data } as unknown as Socket;
    return { ...h, client };
  }

  it('asks the hub about the agent the socket belongs to, whatever the frame names, and its answer is the acknowledgement', async () => {
    const { handler, hub, client } = asking();
    const answer = { admitted: false, line: 'Later.', retryAfterMs: 1000 };
    hub.answerMessengerMessage.mockResolvedValue(answer);
    const frame = { ...FRAME, agentId: 'someone-else' };

    // What a handler returns is what Nest acknowledges with.
    await expect(handler.handleMessengerMessage(client, frame)).resolves.toBe(
      answer,
    );
    expect(hub.answerMessengerMessage.mock.calls).toEqual([
      ['agent-1', 'socket-1', frame],
    ]);
  });

  it('acknowledges nothing when the hub has no answer for this socket', async () => {
    const { handler, hub, client } = asking();
    hub.answerMessengerMessage.mockResolvedValue(null);

    // Nest drops null and undefined: no acknowledgement leaves.
    await expect(
      handler.handleMessengerMessage(client, FRAME),
    ).resolves.toBeNull();
  });

  it('does not put a socket back on the hub for asking', async () => {
    const { handler, hub, registerAgent, client } = asking({
      agentId: 'agent-1',
      send: jest.fn(),
    });
    hub.isAgentSocket.mockReturnValue(false);
    hub.answerMessengerMessage.mockResolvedValue(null);

    await handler.handleMessengerMessage(client, FRAME);

    expect(registerAgent).not.toHaveBeenCalled();
  });

  it('does not ask for a socket that never said which agent it is', () => {
    const { handler, hub, client } = asking({});

    expect(handler.handleMessengerMessage(client, FRAME)).toBeUndefined();
    expect(hub.answerMessengerMessage).not.toHaveBeenCalled();
  });
});
