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

function makeHandler(agents: { id: string; name: string }[]) {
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
  };
  const agentGateway = { findById: jest.fn(() => Promise.resolve(null)) };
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

  return { handler, connect, registerAgent, unregisterAgent, report, tokenOf };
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
