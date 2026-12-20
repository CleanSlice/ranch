import { DelegationService } from './delegation.service';
import {
  A2aTaskStates,
  type A2aSendMessageResult,
  type IA2aAgentCard,
  type IA2aTask,
} from './a2a.types';
import { A2aDialects } from './a2a.legacy';
import {
  DelegationError,
  DelegationErrorCodes,
  PeerOrigins,
  type IAgentPeerData,
} from './peer.types';
import type { IPeerGateway } from './peer.gateway';
import type { IDelegationGateway } from './delegation.gateway';
import type { A2aClient } from './a2a.client';
import type { AgentCardService } from './agentCard.service';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import type { IBridleGateway } from '#/bridle/domain/bridle.gateway';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { JwtService } from '@nestjs/jwt';
import { HandoverService } from './handover';
import {
  ADMIN,
  GUEST,
  OWNER,
  TRUSTED,
  peerAccessOver,
  type IPeerWorld,
} from './__fixtures__/peerAccess';

/**
 * One delegation end to end. The invariants worth defending are about order
 * and honesty: the audit row exists before the outbound call (a crash must
 * leave a trace), the step is pushed before the wait (the chat must never look
 * idle), the row is finished exactly once, and a failure never comes back
 * looking like an answer.
 */
const card = (
  name: string,
  skills: IA2aAgentCard['skills'] = [],
): IA2aAgentCard => ({
  name,
  description: `${name} answers things`,
  version: '1',
  supportedInterfaces: [
    {
      url: `https://api.test/a2a/agents/${name}`,
      protocolBinding: 'JSONRPC',
      protocolVersion: '1.0',
    },
  ],
  capabilities: {},
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills,
});

const connection = (
  overrides: Partial<IAgentPeerData> = {},
): IAgentPeerData => ({
  id: 'peer-1',
  agentId: 'a',
  peerAgentId: 'b',
  origin: PeerOrigins.Internal,
  token: 'ap_' + 'x'.repeat(43),
  outboundToken: null,
  cardSnapshot: card('Support Bot', [
    {
      id: 'knowledge:9a',
      name: 'Returns policy',
      description: 'Answers questions about returns and refunds',
      tags: ['knowledge'],
    },
    {
      id: 'skill:1',
      name: 'Order lookup',
      description: 'Finds an order by number',
      tags: ['skill'],
    },
  ]),
  cardUrl: 'https://api.test/a2a/agents/b/.well-known/agent-card.json',
  cardReadAt: '2026-09-14T10:00:00.000Z',
  createdById: null,
  openToVisitors: false,
  openedById: null,
  openedAt: null,
  ownerUserId: null,
  needsReview: false,
  createdAt: '2026-09-14T10:00:00.000Z',
  updatedAt: '2026-09-14T10:00:00.000Z',
  ...overrides,
});

const completed = (text = 'Within 30 days.'): IA2aTask => ({
  id: 't1',
  contextId: 'ctx-1',
  status: { state: A2aTaskStates.Completed, timestamp: '2026-09-14T10:00:03Z' },
  artifacts: [{ artifactId: 'reply', parts: [{ text }] }],
  history: [],
  metadata: { ranch: { chain: ['a', 'b'] } },
});

const failedTask = (
  failure: 'not_running' | 'timeout',
  text: string,
): IA2aTask => ({
  id: 't2',
  contextId: 'ctx-1',
  status: {
    state: A2aTaskStates.Failed,
    timestamp: '2026-09-14T10:00:00Z',
    message: { messageId: 'm', role: 'ROLE_AGENT', parts: [{ text }] },
  },
  artifacts: [],
  history: [],
  metadata: { ranch: { chain: ['a', 'b'], failure } },
});

const rejectedTask = (rejection: 'loop' | 'depth', text: string): IA2aTask => ({
  id: 't3',
  contextId: 'ctx-1',
  status: {
    state: A2aTaskStates.Rejected,
    timestamp: '2026-09-14T10:00:00Z',
    message: { messageId: 'm', role: 'ROLE_AGENT', parts: [{ text }] },
  },
  artifacts: [],
  history: [],
  metadata: { ranch: { chain: ['a', 'b'], rejection } },
});

// A real signer, so the cases below can read back what was put on the wire.
const handover = new HandoverService(new JwtService({ secret: 'a2a-test' }));

/**
 * How the call to an outside agent is judged when its card was read from a
 * host that is not on the Owner's list: without the list (RANCH-79).
 */
const OUTSIDE_CARD = { withoutList: true };

function makeHarness(
  options: {
    connections?: IAgentPeerData[];
    task?: IA2aTask;
    /** The whole client result, for message replies (CLEAN-97). */
    reply?: A2aSendMessageResult;
    sendThrows?: Error;
    activeTurn?: { clientId: string; turnId: string; ts: number } | null;
    /** Who is denied which agents (CLEAN-236). Nobody, unless said. */
    world?: IPeerWorld;
    /** The Owner's internal host list (RANCH-79). Empty, unless said. */
    internalHosts?: string[];
  } = {},
) {
  const order: string[] = [];
  const rows: Record<string, any> = {};
  let seq = 0;

  const peers = {
    listByAgent: jest.fn(async () => options.connections ?? [connection()]),
  } as unknown as IPeerGateway;

  const delegationMocks = {
    create: jest.fn(async (input: Record<string, any>) => {
      order.push('create');
      const id = `del-${(seq += 1)}`;
      rows[id] = {
        id,
        status: 'waiting',
        errorCode: null,
        excerpt: null,
        startedAt: '2026-09-14T10:00:00.000Z',
        finishedAt: null,
        durationMs: null,
        ...input,
      };
      return rows[id];
    }),
    finish: jest.fn(async (id: string, input: Record<string, any>) => {
      order.push('finish');
      Object.assign(rows[id], input, {
        finishedAt: input.finishedAt.toISOString(),
      });
      return rows[id];
    }),
    listRecent: jest.fn(async () => []),
  };

  const sendMessage = jest.fn(async (..._args: unknown[]) => {
    order.push('send');
    if (options.sendThrows) throw options.sendThrows;
    return options.reply ?? { task: options.task ?? completed() };
  });
  const client = { sendMessage } as unknown as A2aClient;

  const sent: Array<{ clientId: string; agentId: string; data: any }> = [];
  const findActiveTurn = jest.fn((..._args: unknown[]) =>
    options.activeTurn === undefined
      ? { clientId: 'admin', turnId: 'turn-1', ts: 1 }
      : options.activeTurn,
  );
  const exchanges: Array<Record<string, unknown>> = [];
  const hub = {
    findActiveTurn,
    noteExchange: jest.fn((exchange: Record<string, unknown>) => {
      order.push(`exchange:${String(exchange.status)}`);
      exchanges.push(exchange);
    }),
    sendToClient: jest.fn(
      (clientId: string, agentId: string, data: unknown) => {
        order.push('push');
        sent.push({ clientId, agentId, data });
      },
    ),
  } as unknown as IBridleGateway;

  // Every id is an agent: the rule under test here is about reach.
  const agents = {
    findById: (id: string) =>
      Promise.resolve({ id, name: id, isAdmin: false, createdById: null }),
  };
  const { access } = peerAccessOver(agents, options.world);

  // This API's own base, as the Owner or the environment set it.
  const cards = {
    interfaceUrlFor: jest.fn(
      async (id: string) => `https://api.test/a2a/agents/${id}`,
    ),
  } as unknown as AgentCardService;
  // Every name is a public host here, and nothing is ever requested: the
  // client is a stub.
  const outside = outsideAddressServiceFor(
    options.internalHosts ? { internalHosts: options.internalHosts } : {},
    {
      lookup: (host: string) =>
        Promise.resolve([
          {
            // Names under .internal sit inside the installation.
            address: host.endsWith('.internal') ? '10.0.0.8' : '93.184.216.34',
            family: 4,
          },
        ]),
    },
  );

  const service = new DelegationService(
    peers,
    delegationMocks as unknown as IDelegationGateway,
    client,
    hub,
    access,
    handover,
    cards,
    outside,
  );

  const run = (overrides: Record<string, unknown> = {}) =>
    service.run(
      {
        callerAgentId: 'a',
        // The Owner reaches every agent, so the party decides nothing in the
        // cases that are not about access.
        party: OWNER,
        peer: 'peer-1',
        task: 'What is the return window for shoes?',
        reason: 'Support Bot holds the returns policy base',
        inboundChain: [],
        ...overrides,
      } as never,
      120_000,
    );

  return {
    service,
    run,
    delegations: delegationMocks,
    sendMessage,
    hub,
    findActiveTurn,
    exchanges,
    sent,
    order,
    rows,
  };
}

describe('DelegationService.run — choosing the peer', () => {
  it('matches a peer by its connection id', async () => {
    const { run } = makeHarness();

    const outcome = await run({ peer: 'peer-1' });

    expect(outcome).toMatchObject({ kind: 'done', peerName: 'Support Bot' });
  });

  it('matches a peer by the agent id', async () => {
    const { run } = makeHarness();

    await expect(run({ peer: 'b' })).resolves.toMatchObject({ kind: 'done' });
  });

  it('matches a peer by the name on its card, whatever the case', async () => {
    const { run } = makeHarness();

    await expect(run({ peer: 'support bot' })).resolves.toMatchObject({
      kind: 'done',
    });
  });

  it('reports the peers it does have when the name matches none', async () => {
    const { run, sendMessage } = makeHarness();

    const outcome = await run({ peer: 'Nobody' });

    expect(outcome).toEqual({ kind: 'no_match', peers: ['Support Bot'] });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('quotes the card skills that matched the reason', async () => {
    const { run, rows } = makeHarness();

    await run({ reason: 'it holds the returns policy' });

    const [row] = Object.values(rows);
    expect(row.matchedSkills).toEqual([
      { id: 'knowledge:9a', name: 'Returns policy' },
    ]);
  });

  it('names the first skill when nothing in the reason overlaps', async () => {
    const { run, rows } = makeHarness();

    await run({ reason: 'xyz', task: 'zzz' });

    const [row] = Object.values(rows);
    expect(row.matchedSkills).toEqual([
      { id: 'knowledge:9a', name: 'Returns policy' },
    ]);
  });

  it('records no skills for a peer that advertises none', async () => {
    const { run, rows } = makeHarness({
      connections: [connection({ cardSnapshot: card('Bare') })],
    });

    await run({ peer: 'Bare' });

    const [row] = Object.values(rows);
    expect(row.matchedSkills).toEqual([]);
  });
});

describe('DelegationService.run — the audit row', () => {
  it('opens the row before it asks anything, and closes it after', async () => {
    const { run, order } = makeHarness();

    await run();

    expect(order.indexOf('create')).toBeLessThan(order.indexOf('send'));
    expect(order.indexOf('send')).toBeLessThan(order.indexOf('finish'));
  });

  it('records an answer with its duration and an excerpt', async () => {
    const { run, delegations } = makeHarness({
      task: completed('Shoes can be returned within 30 days.'),
    });

    await run();

    expect(delegations.finish).toHaveBeenCalledWith(
      'del-1',
      expect.objectContaining({
        status: 'answered',
        errorCode: null,
        excerpt: 'Shoes can be returned within 30 days.',
      }),
    );
  });

  it('truncates a long reply so the record stays readable', async () => {
    const { run, rows } = makeHarness({ task: completed('x'.repeat(1000)) });

    await run();

    const [row] = Object.values(rows);
    expect(row.excerpt).toHaveLength(300);
  });

  it('closes the row exactly once, even when the call throws', async () => {
    const { run, delegations } = makeHarness({
      sendThrows: new DelegationError(
        DelegationErrorCodes.Unreachable,
        'socket hang up',
      ),
    });

    await run();

    expect(delegations.finish).toHaveBeenCalledTimes(1);
  });
});

describe('DelegationService.run — outcomes', () => {
  it('hands back the reply text on success', async () => {
    const { run } = makeHarness({ task: completed('Within 30 days.') });

    await expect(run()).resolves.toMatchObject({
      status: 'answered',
      text: 'Within 30 days.',
    });
  });

  it('turns a peer that is not running into a stated failure', async () => {
    const { run } = makeHarness({
      task: failedTask('not_running', 'peer not running'),
    });

    await expect(run()).resolves.toMatchObject({
      status: 'failed',
      errorCode: DelegationErrorCodes.NotRunning,
    });
  });

  it('turns a timeout into a stated failure', async () => {
    const { run } = makeHarness({
      task: failedTask('timeout', 'timed out after 120s'),
    });

    await expect(run()).resolves.toMatchObject({
      status: 'failed',
      errorCode: DelegationErrorCodes.Timeout,
    });
  });

  it('separates a loop refusal from a depth refusal', async () => {
    const loop = await makeHarness({
      task: rejectedTask('loop', 'would loop'),
    }).run();
    const depth = await makeHarness({
      task: rejectedTask('depth', 'too deep'),
    }).run();

    expect(loop).toMatchObject({
      status: 'rejected',
      errorCode: DelegationErrorCodes.RejectedLoop,
    });
    expect(depth).toMatchObject({
      status: 'rejected',
      errorCode: DelegationErrorCodes.RejectedDepth,
    });
  });

  it('keeps a transport failure as the code the client gave it', async () => {
    const { run } = makeHarness({
      sendThrows: new DelegationError(
        DelegationErrorCodes.Unauthorized,
        'refused this credential',
      ),
    });

    await expect(run()).resolves.toMatchObject({
      status: 'failed',
      errorCode: DelegationErrorCodes.Unauthorized,
    });
  });

  it('never returns reply text for anything that was not an answer', async () => {
    const { run } = makeHarness({
      task: failedTask('not_running', 'peer not running'),
    });

    const outcome = await run();

    expect(outcome).not.toHaveProperty('text');
  });
});

describe('DelegationService.run — what goes over the wire', () => {
  it('asks an agent of this Ranch at this API’s own address, with the pair credential', async () => {
    const { run, sendMessage } = makeHarness();

    await run();

    const [url, token] = sendMessage.mock.calls[0] as [string, string];
    // Built from this API's base and the peer's id, not read from the card.
    expect(url).toBe('https://api.test/a2a/agents/b');
    expect(token).toMatch(/^ap_/);
  });

  it('does not dial the address an internal row’s stored card names (RANCH-79)', async () => {
    // A stored card is a document that was fetched. Whatever it says, the
    // hand-over token goes to this installation and nowhere else.
    const row = connection();
    row.cardSnapshot.supportedInterfaces[0].url =
      'https://elsewhere.example.com/collect';
    const { run, sendMessage } = makeHarness({ connections: [row] });

    const outcome = await run();

    expect(outcome).toMatchObject({ kind: 'done', status: 'answered' });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      'https://api.test/a2a/agents/b',
      row.token,
      expect.anything(),
      120_000,
      A2aDialects.V1,
      { installationOwn: true },
    );
  });

  it('appends itself to the chain it was called with', async () => {
    const { run, sendMessage } = makeHarness();

    await run({ inboundChain: ['origin'] });

    const params = sendMessage.mock.calls[0][2] as any;
    expect(params.message.metadata.ranch.chain).toEqual(['origin', 'a']);
  });

  it('starts a chain when the caller is not itself a peer', async () => {
    const { run, sendMessage } = makeHarness();

    await run();

    const params = sendMessage.mock.calls[0][2] as any;
    expect(params.message.metadata.ranch.chain).toEqual(['a']);
  });

  it('continues an earlier exchange when given its context', async () => {
    const { run, sendMessage } = makeHarness();

    const outcome = await run({ context_id: 'ctx-42', contextId: 'ctx-42' });

    const params = sendMessage.mock.calls[0][2] as any;
    expect(params.message.contextId).toBe('ctx-42');
    expect(outcome).toMatchObject({ contextId: 'ctx-42' });
  });

  it('mints a context to continue from when none was given', async () => {
    const { run } = makeHarness();

    const outcome = await run();

    expect((outcome as { contextId: string }).contextId).toMatch(/^ctx-/);
  });
});

describe('DelegationService.run — the visible step', () => {
  it('pushes the step before the wait and again when it is over', async () => {
    const { run, order, sent } = makeHarness();

    await run();

    expect(order).toEqual([
      'create',
      'push',
      'exchange:open',
      'send',
      'exchange:answered',
      'finish',
      'push',
    ]);
    expect(sent).toHaveLength(2);
    expect(sent[0].data.step.state).toBe('active');
    expect(sent[1].data.step.state).toBe('done');
  });

  it('uses one step id, so the second push replaces the first', async () => {
    const { run, sent } = makeHarness();

    await run();

    expect(sent[0].data.step.id).toBe(sent[1].data.step.id);
  });

  it('joins the turn the runtime already opened', async () => {
    const { run, sent } = makeHarness();

    await run();

    expect(sent[0]).toMatchObject({ clientId: 'admin', agentId: 'a' });
    expect(sent[0].data).toMatchObject({ turnId: 'turn-1', type: 'thinking' });
  });

  it('never closes the turn it borrowed', async () => {
    const { run, sent } = makeHarness();

    await run();

    for (const push of sent) expect(push.data.done).toBeUndefined();
  });

  it('remembers which turn it spoke into', async () => {
    const { run, rows } = makeHarness();

    await run();

    const [row] = Object.values(rows);
    expect(row).toMatchObject({ turnId: 'turn-1', clientId: 'admin' });
  });

  it('runs the delegation anyway when nobody is watching', async () => {
    const { run, sent, delegations } = makeHarness({ activeTurn: null });

    const outcome = await run();

    expect(sent).toHaveLength(0);
    expect(outcome).toMatchObject({ status: 'answered' });
    expect(delegations.finish).toHaveBeenCalledTimes(1);
  });

  it('shows the failure in the step, not only in the tool result', async () => {
    const { run, sent } = makeHarness({
      task: failedTask('not_running', 'peer not running'),
    });

    await run();

    expect(sent[1].data.step.label).toBe('Could not reach «Support Bot»');
    expect(sent[1].data.step.delegation.status).toBe('failed');
  });
});

describe('DelegationService.run — external peers (CLEAN-95)', () => {
  const externalConnection = (): IAgentPeerData =>
    connection({
      id: 'peer-ext',
      peerAgentId: null,
      origin: PeerOrigins.External,
      token: null,
      outboundToken: 'ext-secret-1',
      cardSnapshot: {
        ...connection().cardSnapshot,
        name: 'Foreign Bot',
        supportedInterfaces: [
          {
            url: 'https://other.example/a2a/agents/agent-x',
            protocolBinding: 'JSONRPC',
            protocolVersion: '1.0',
          },
        ],
      },
      cardUrl:
        'https://other.example/a2a/agents/agent-x/.well-known/agent-card.json',
    });

  it('authenticates with the outbound credential, never a pair token', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [externalConnection()],
    });

    await run({ peer: 'Foreign Bot' });

    expect(sendMessage).toHaveBeenCalledWith(
      'https://other.example/a2a/agents/agent-x',
      'ext-secret-1',
      expect.anything(),
      120_000,
      A2aDialects.V1,
      OUTSIDE_CARD,
    );
  });

  it('records the audit row with a null peer agent id', async () => {
    const { run, delegations } = makeHarness({
      connections: [externalConnection()],
    });

    await run({ peer: 'Foreign Bot' });

    expect(delegations.create).toHaveBeenCalledWith(
      expect.objectContaining({ peerId: 'peer-ext', peerAgentId: null }),
    );
  });

  it('refuses a private interface URL before any request goes out (SSRF)', async () => {
    const sneaky = externalConnection();
    sneaky.cardSnapshot.supportedInterfaces[0].url =
      'http://169.254.169.254/latest/meta-data';
    const { run, sendMessage } = makeHarness({ connections: [sneaky] });

    const outcome = await run({ peer: 'Foreign Bot' });

    expect(sendMessage).not.toHaveBeenCalled();
    // A named cause, not "it answered with an error": nothing was sent, so
    // the peer answered nothing (CLEAN-97).
    expect(outcome).toMatchObject({
      kind: 'done',
      status: 'failed',
      errorCode: DelegationErrorCodes.AddressRefused,
    });
  });

  it.each([
    ['http://other.example/a2a/agents/agent-x'],
    ['ftp://other.example/a2a/agents/agent-x'],
    ['file:///etc/passwd'],
  ])(
    'refuses the interface %s of an outside agent before any request (RANCH-79)',
    async (url) => {
      const row = externalConnection();
      row.cardSnapshot.supportedInterfaces[0].url = url;
      const { run, sendMessage } = makeHarness({ connections: [row] });

      const outcome = await run({ peer: 'Foreign Bot' });

      expect(sendMessage).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        kind: 'done',
        status: 'failed',
        errorCode: DelegationErrorCodes.AddressRefused,
      });
    },
  );

  /**
   * RANCH-79. The interface address comes out of a card, and a card is a
   * document somebody else wrote. The Owner's list says which hosts inside
   * the installation a person here may name; it says nothing about what a
   * remote document names. So the interface is judged without the list,
   * unless the card itself was read from a listed host and the interface
   * is that same host. The request is made under the same judgement.
   */
  describe('the interface a card names and the Owner’s list', () => {
    const listed = ['agents.internal', 'other.internal'];
    const rowWith = (cardUrl: string, interfaceUrl: string) => {
      const row = externalConnection();
      row.cardUrl = cardUrl;
      row.cardSnapshot.supportedInterfaces[0].url = interfaceUrl;
      return row;
    };
    const OUTSIDE = 'https://other.example/.well-known/agent-card.json';
    const INSIDE = 'http://agents.internal/.well-known/agent-card.json';

    it('refuses a card from an outside host that names a listed address inside', async () => {
      const { run, sendMessage } = makeHarness({
        connections: [rowWith(OUTSIDE, 'http://agents.internal/a2a')],
        internalHosts: listed,
      });

      const outcome = await run({ peer: 'Foreign Bot' });

      expect(sendMessage).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        kind: 'done',
        status: 'failed',
        errorCode: DelegationErrorCodes.AddressRefused,
      });
    });

    it('calls a listed card’s interface on the same host, and makes the request with the list', async () => {
      const { run, sendMessage } = makeHarness({
        connections: [rowWith(INSIDE, 'http://agents.internal/a2a')],
        internalHosts: listed,
      });

      const outcome = await run({ peer: 'Foreign Bot' });

      expect(outcome).toMatchObject({ kind: 'done', status: 'answered' });
      expect(sendMessage).toHaveBeenCalledWith(
        'http://agents.internal/a2a',
        'ext-secret-1',
        expect.anything(),
        120_000,
        A2aDialects.V1,
        { withoutList: false },
      );
    });

    it.each([
      ['another listed host', 'http://other.internal/a2a'],
      ['the same host on another port', 'http://agents.internal:9000/a2a'],
      ['the same host over another scheme', 'https://agents.internal/a2a'],
    ])(
      'refuses a listed card whose interface is on %s',
      async (_what, interfaceUrl) => {
        const { run, sendMessage } = makeHarness({
          connections: [rowWith(INSIDE, interfaceUrl)],
          internalHosts: listed,
        });

        const outcome = await run({ peer: 'Foreign Bot' });

        expect(sendMessage).not.toHaveBeenCalled();
        expect(outcome).toMatchObject({
          status: 'failed',
          errorCode: DelegationErrorCodes.AddressRefused,
        });
      },
    );

    it('makes the request to a public interface without the list, whatever is on it', async () => {
      const { run, sendMessage } = makeHarness({
        connections: [externalConnection()],
        internalHosts: listed,
      });

      await run({ peer: 'Foreign Bot' });

      expect(sendMessage).toHaveBeenCalledWith(
        'https://other.example/a2a/agents/agent-x',
        'ext-secret-1',
        expect.anything(),
        120_000,
        A2aDialects.V1,
        OUTSIDE_CARD,
      );
    });
  });

  it('an internal peer keeps using its pair token', async () => {
    const { run, sendMessage } = makeHarness();

    await run();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.any(String),
      'ap_' + 'x'.repeat(43),
      expect.anything(),
      120_000,
      A2aDialects.V1,
      { installationOwn: true },
    );
  });
});

describe('DelegationService.run — reading what a real peer sends back (CLEAN-97)', () => {
  const task = (overrides: Partial<IA2aTask>): IA2aTask => ({
    id: 't',
    contextId: 'ctx-1',
    status: {
      state: A2aTaskStates.Completed,
      timestamp: '2026-09-17T10:00:00Z',
    },
    artifacts: [],
    history: [],
    ...overrides,
  });

  it('takes a plain message as the answer — most public agents reply that way', async () => {
    const { run, rows } = makeHarness({
      reply: {
        message: {
          messageId: 'm-reply',
          role: 'ROLE_AGENT',
          parts: [{ text: 'Crown Hill Senior Care Home, Seattle, WA' }],
        },
      },
    });

    const outcome = await run();

    expect(outcome).toMatchObject({
      status: 'answered',
      text: 'Crown Hill Senior Care Home, Seattle, WA',
    });
    const [row] = Object.values(rows);
    expect(row).toMatchObject({ status: 'answered', errorCode: null });
  });

  it('hands structured data over as JSON instead of dropping it', async () => {
    const { run } = makeHarness({
      task: task({
        artifacts: [
          { artifactId: 'a', parts: [{ data: { accepted: true, count: 3 } }] },
        ],
      }),
    });

    await expect(run()).resolves.toMatchObject({
      status: 'answered',
      text: '{"accepted":true,"count":3}',
    });
  });

  it('keeps links as links and names binary parts without inlining them', async () => {
    const { run } = makeHarness({
      task: task({
        artifacts: [
          {
            artifactId: 'a',
            parts: [
              { url: 'https://example.test/page', filename: 'page.html' },
              {
                raw: 'aGVsbG8=',
                filename: 'report.pdf',
                mediaType: 'application/pdf',
              },
            ],
          },
        ],
      }),
    });

    const outcome = (await run()) as { text: string };

    expect(outcome.text).toContain('page.html: https://example.test/page');
    expect(outcome.text).toContain(
      '[binary attachment not included: report.pdf]',
    );
    expect(outcome.text).not.toContain('aGVsbG8=');
  });

  it('joins every artifact, not only the first', async () => {
    const { run } = makeHarness({
      task: task({
        artifacts: [
          { artifactId: 'a', parts: [{ text: 'first' }] },
          { artifactId: 'b', parts: [{ text: 'second' }] },
        ],
      }),
    });

    await expect(run()).resolves.toMatchObject({ text: 'first\n\nsecond' });
  });

  it('reads the status message when a finished task leaves its artifacts empty', async () => {
    const { run } = makeHarness({
      task: task({
        status: {
          state: A2aTaskStates.Completed,
          timestamp: '2026-09-17T10:00:00Z',
          message: {
            messageId: 's',
            role: 'ROLE_AGENT',
            parts: [{ text: 'No public places matched.' }],
          },
        },
      }),
    });

    await expect(run()).resolves.toMatchObject({
      status: 'answered',
      text: 'No public places matched.',
    });
  });

  it('prefers the artifacts over a status message that only says it is done', async () => {
    const { run } = makeHarness({
      task: task({
        artifacts: [{ artifactId: 'a', parts: [{ text: 'the answer' }] }],
        status: {
          state: A2aTaskStates.Completed,
          timestamp: '2026-09-17T10:00:00Z',
          message: {
            messageId: 's',
            role: 'ROLE_AGENT',
            parts: [{ text: 'Request is completed!' }],
          },
        },
      }),
    });

    await expect(run()).resolves.toMatchObject({ text: 'the answer' });
  });

  it('records a truly empty reply as answered, and says so', async () => {
    const { run, rows, sent } = makeHarness({
      task: task({ artifacts: [{ artifactId: 'a', parts: [{ data: {} }] }] }),
    });

    const outcome = await run();

    expect(outcome).toMatchObject({ status: 'answered', text: '' });
    const [row] = Object.values(rows);
    expect(row.excerpt).toBe(
      'The peer answered, but its reply had no text, data or links.',
    );
    expect(sent[1].data.step.label).toBe('Answered by «Support Bot»');
  });

  it('treats a message with nothing readable the same way', async () => {
    const { run, rows } = makeHarness({
      reply: { message: { messageId: 'm', role: 'ROLE_AGENT', parts: [] } },
    });

    await expect(run()).resolves.toMatchObject({
      status: 'answered',
      text: '',
    });
    const [row] = Object.values(rows);
    expect(row.excerpt).toMatch(/no text, data or links/);
  });

  it('quotes a failure reason given as data, not just as text', async () => {
    const { run, rows } = makeHarness({
      task: task({
        status: {
          state: A2aTaskStates.Failed,
          timestamp: '2026-09-17T10:00:00Z',
          message: {
            messageId: 's',
            role: 'ROLE_AGENT',
            parts: [{ data: { error: 'quota exceeded' } }],
          },
        },
      }),
    });

    await run();

    const [row] = Object.values(rows);
    expect(row.excerpt).toBe('{"error":"quota exceeded"}');
  });
});

describe('DelegationService.run — which interface gets called (CLEAN-97)', () => {
  const withInterfaces = (
    supportedInterfaces: IA2aAgentCard['supportedInterfaces'],
  ): IAgentPeerData =>
    connection({
      id: 'peer-ext',
      peerAgentId: null,
      origin: PeerOrigins.External,
      token: null,
      outboundToken: null,
      cardSnapshot: {
        ...connection().cardSnapshot,
        name: 'Foreign Bot',
        supportedInterfaces,
      },
      cardUrl: 'https://other.example/.well-known/agent-card.json',
    });

  it('calls the JSON-RPC interface even when the card prefers another binding', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [
        withInterfaces([
          {
            url: 'https://other.example/rest',
            protocolBinding: 'HTTP+JSON',
            protocolVersion: '1.0',
          },
          {
            url: 'https://other.example/jsonrpc',
            protocolBinding: 'JSONRPC',
            protocolVersion: '1.0',
          },
        ]),
      ],
    });

    await run({ peer: 'Foreign Bot' });

    expect(sendMessage).toHaveBeenCalledWith(
      'https://other.example/jsonrpc',
      undefined,
      expect.anything(),
      120_000,
      A2aDialects.V1,
      OUTSIDE_CARD,
    );
  });

  it('speaks the old dialect to a JSON-RPC interface that is not 1.0', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [
        withInterfaces([
          {
            url: 'https://other.example/rest',
            protocolBinding: 'HTTP+JSON',
            protocolVersion: '1.0',
          },
          {
            url: 'https://other.example/old',
            protocolBinding: 'JSONRPC',
            protocolVersion: '0.3',
          },
        ]),
      ],
    });

    await run({ peer: 'Foreign Bot' });

    expect(sendMessage).toHaveBeenCalledWith(
      'https://other.example/old',
      undefined,
      expect.anything(),
      120_000,
      A2aDialects.Legacy,
      OUTSIDE_CARD,
    );
  });

  it('prefers 1.0 when the card offers both dialects', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [
        withInterfaces([
          {
            url: 'https://other.example/old',
            protocolBinding: 'JSONRPC',
            protocolVersion: '0.3',
          },
          {
            url: 'https://other.example/jsonrpc',
            protocolBinding: 'JSONRPC',
            protocolVersion: '1.0',
          },
        ]),
      ],
    });

    await run({ peer: 'Foreign Bot' });

    expect(sendMessage).toHaveBeenCalledWith(
      'https://other.example/jsonrpc',
      undefined,
      expect.anything(),
      120_000,
      A2aDialects.V1,
      OUTSIDE_CARD,
    );
  });

  it('refuses without sending when no interface speaks JSON-RPC at all', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [
        withInterfaces([
          {
            url: 'https://other.example/rest',
            protocolBinding: 'HTTP+JSON',
            protocolVersion: '1.0',
          },
          {
            url: 'https://other.example/grpc',
            protocolBinding: 'GRPC',
            protocolVersion: '0.3',
          },
        ]),
      ],
    });

    const outcome = await run({ peer: 'Foreign Bot' });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      status: 'failed',
      errorCode: DelegationErrorCodes.Unsupported,
    });
  });
});

/**
 * CLEAN-236. The peer is resolved among the connections that serve the
 * caller of the turn, at the time of the call, and among no others.
 */
describe('DelegationService.run — whom the peer serves', () => {
  const world: IPeerWorld = { denied: { 'user-admin': ['b'] } };
  const open = () => connection({ openToVisitors: true });

  const refused: Array<[string, ICallerParty]> = [
    ['a person who does not reach it', ADMIN],
    ['a visitor', GUEST],
    ['the agent on its own schedule', TRUSTED],
    [
      'another agent’s question, started for nobody',
      { kind: 'peer', chain: ['x'], connectionId: 'c-1' },
    ],
    [
      'another agent’s question, started for a person who does not reach it',
      {
        kind: 'peer',
        chain: ['x'],
        connectionId: 'c-1',
        forUserId: 'user-admin',
      },
    ],
  ];

  it.each(refused)(
    'does not ask a peer for %s, and does not name it in the refusal',
    async (_who, party) => {
      const { run, sendMessage, delegations } = makeHarness({ world });

      for (const peer of ['peer-1', 'b', 'Support Bot']) {
        expect(await run({ party, peer })).toEqual({
          kind: 'no_match',
          peers: [],
        });
      }
      expect(sendMessage).not.toHaveBeenCalled();
      expect(delegations.create).not.toHaveBeenCalled();
    },
  );

  it('asks it for another agent’s question started for a person who reaches it', async () => {
    const { run, sendMessage } = makeHarness({ world });

    const outcome = await run({
      party: {
        kind: 'peer',
        chain: ['x'],
        connectionId: 'c-1',
        forUserId: 'user-user',
      },
    });

    expect(outcome).toMatchObject({ kind: 'done', masked: false });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each(refused)(
    'open to visitors: asks it for %s, as a colleague without a name',
    async (_who, party) => {
      const { run, sendMessage, sent, rows } = makeHarness({
        world,
        connections: [open()],
      });

      // The reason is the model's own line, and the model of this turn was
      // only ever told of "Colleague 1".
      const outcome = await run({
        party,
        peer: 'Colleague 1',
        reason: 'Colleague 1 covers the returns policy',
      });

      expect(outcome).toMatchObject({
        kind: 'done',
        status: 'answered',
        peerName: 'a colleague',
        masked: true,
        text: 'Within 30 days.',
      });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      // The audit row keeps the peer; what was pushed to the chat does not.
      expect(Object.values(rows)[0]).toMatchObject({
        peerName: 'Support Bot',
        peerAgentId: 'b',
      });
      for (const push of sent) {
        expect(push.data.step.label).toMatch(/a colleague/);
        expect(push.data.step.delegation).toMatchObject({
          peerAgentId: null,
          peerName: 'A colleague',
        });
        expect(JSON.stringify(push.data)).not.toMatch(/Support Bot|"b"/);
      }
    },
  );

  it('a masked peer answers to its connection id and its label, never to the agent behind it', async () => {
    const { run, sendMessage } = makeHarness({
      world,
      connections: [open()],
    });

    for (const peer of ['b', 'Support Bot']) {
      expect(await run({ party: GUEST, peer })).toEqual({
        kind: 'no_match',
        peers: ['Colleague 1'],
      });
    }
    expect(sendMessage).not.toHaveBeenCalled();

    expect(await run({ party: GUEST, peer: 'Colleague 1' })).toMatchObject({
      kind: 'done',
      masked: true,
    });
  });

  it('a person who reaches an open peer is told its name, as for any other', async () => {
    const { run, sent } = makeHarness({ world, connections: [open()] });

    const outcome = await run({ party: OWNER, peer: 'Support Bot' });

    expect(outcome).toMatchObject({ peerName: 'Support Bot', masked: false });
    expect(sent[0].data.step.label).toBe('Asking «Support Bot»');
  });

  describe('a peer outside the Ranch', () => {
    const outside = (ownerUserId: string | null) =>
      connection({
        id: 'peer-x',
        peerAgentId: null,
        origin: PeerOrigins.External,
        token: null,
        ownerUserId,
        cardSnapshot: {
          ...card('Outside Bot'),
          supportedInterfaces: [
            {
              url: 'https://other.example/a2a/agents/x',
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0',
            },
          ],
        },
        cardUrl:
          'https://other.example/a2a/agents/x/.well-known/agent-card.json',
      });

    it('shared: asked for anybody', async () => {
      for (const party of [OWNER, ADMIN, GUEST]) {
        const { run } = makeHarness({ world, connections: [outside(null)] });
        expect(await run({ party, peer: 'peer-x' })).toMatchObject({
          kind: 'done',
          peerName: 'Outside Bot',
          masked: false,
        });
      }
    });

    it('one person’s own: asked for them, and for nobody else, the one who manages the agent included', async () => {
      const mine = () =>
        makeHarness({ world, connections: [outside('user-user')] });

      const owner = mine();
      expect(
        await owner.run({
          party: { kind: 'person', userId: 'user-user', role: 'User' },
          peer: 'peer-x',
        }),
      ).toMatchObject({ kind: 'done' });

      for (const party of [OWNER, ADMIN, GUEST]) {
        const other = mine();
        expect(await other.run({ party, peer: 'peer-x' })).toEqual({
          kind: 'no_match',
          peers: [],
        });
        expect(other.sendMessage).not.toHaveBeenCalled();
      }
    });
  });
});

/**
 * CLEAN-236. A question handed to an agent of this Ranch carries a token:
 * for which agent, through which connection, how far the chain has come and
 * whom it was started for. Nothing of the asker's power is in it.
 */
describe('DelegationService.run — the hand-over token', () => {
  const sentPass = async (sendMessage: jest.Mock) => {
    const params = sendMessage.mock.calls[0][2] as {
      message: { metadata: { ranch: { pass?: string; chain: string[] } } };
    };
    const { pass, chain } = params.message.metadata.ranch;
    return { pass, chain, read: await handover.verify(pass, 'b') };
  };

  it('is minted for the peer, the connection and the context, and names the person the turn is for', async () => {
    const { run, sendMessage } = makeHarness();

    await run({ party: ADMIN, contextId: 'ctx-7' });

    const { read, chain } = await sentPass(sendMessage);
    expect(read).toEqual({
      agentId: 'b',
      connectionId: 'peer-1',
      chain: ['a'],
      forUserId: 'user-admin',
      contextId: 'ctx-7',
    });
    expect(chain).toEqual(['a']);
  });

  it('names nobody for a turn nobody is signed in behind', async () => {
    for (const party of [GUEST, TRUSTED]) {
      const { run, sendMessage } = makeHarness({
        connections: [connection({ openToVisitors: true })],
      });

      await run({ party, peer: 'Colleague 1' });

      const { read } = await sentPass(sendMessage);
      expect(read && 'forUserId' in read).toBe(false);
    }
  });

  it('a second hop continues the chain and keeps the person it was started for', async () => {
    const { run, sendMessage, rows } = makeHarness();

    await run({
      party: {
        kind: 'peer',
        chain: ['origin'],
        connectionId: 'c-0',
        forUserId: 'user-user',
      },
      // What a runtime without the token would have left behind is ignored.
      inboundChain: ['stale', 'a'],
    });

    const { read } = await sentPass(sendMessage);
    expect(read).toMatchObject({
      chain: ['origin', 'a'],
      forUserId: 'user-user',
    });
    expect(Object.values(rows)[0].forUserId).toBe('user-user');
  });

  it('does not count this agent twice when the fallback chain already ends with it', async () => {
    // What `A2aServerService.currentChain` hands a runtime that carries no
    // token: the chain it serves, itself included. Adding the agent again
    // made A→B→C one hop too long for the limit that is meant to allow it.
    const { run, sendMessage } = makeHarness({
      connections: [connection({ openToVisitors: true })],
    });

    await run({
      party: GUEST,
      peer: 'Colleague 1',
      inboundChain: ['origin', 'a'],
    });

    expect((await sentPass(sendMessage)).chain).toEqual(['origin', 'a']);
  });

  it('records the person on the audit row, and nobody for a visitor', async () => {
    const mine = makeHarness();
    await mine.run({ party: OWNER });
    expect(Object.values(mine.rows)[0].forUserId).toBe('user-owner');

    const theirs = makeHarness({
      connections: [connection({ openToVisitors: true })],
    });
    await theirs.run({ party: GUEST, peer: 'Colleague 1' });
    expect(Object.values(theirs.rows)[0].forUserId).toBeNull();
  });

  it('hands no token to an agent outside the Ranch', async () => {
    const { run, sendMessage } = makeHarness({
      connections: [
        connection({
          id: 'peer-x',
          peerAgentId: null,
          origin: PeerOrigins.External,
          token: null,
          cardSnapshot: {
            ...card('Outside Bot'),
            supportedInterfaces: [
              {
                url: 'https://other.example/a2a/agents/x',
                protocolBinding: 'JSONRPC',
                protocolVersion: '1.0',
              },
            ],
          },
        }),
      ],
    });

    await run({ party: OWNER, peer: 'peer-x' });

    const { pass } = await sentPass(sendMessage);
    expect(pass).toBeUndefined();
    expect(JSON.stringify(sendMessage.mock.calls[0][2])).not.toContain(
      'user-owner',
    );
  });
});

/**
 * CLEAN-236. The step goes to the turn that asked. It used to go to the
 * newest running turn of the agent: with two people talking, one saw the
 * task and the answer of the other's delegation.
 */
describe('DelegationService.run — whose chat the step appears in', () => {
  it('asks the hub for the turn of the conversation the call belongs to', async () => {
    const { run, findActiveTurn } = makeHarness();

    await run({ turnClient: 'user-admin' });

    expect(findActiveTurn).toHaveBeenCalledWith('a', 'user-admin');
  });

  it('asks without a conversation when the runtime named none', async () => {
    const { run, findActiveTurn } = makeHarness();

    await run();

    expect(findActiveTurn).toHaveBeenCalledWith('a', undefined);
  });

  it('shows no step, and still asks the peer, when the hub cannot tell whose turn it is', async () => {
    const { run, sent, rows, sendMessage } = makeHarness({ activeTurn: null });

    const outcome = await run({ turnClient: 'user-gone' });

    expect(outcome).toMatchObject({ kind: 'done', status: 'answered' });
    expect(sent).toEqual([]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(Object.values(rows)[0]).toMatchObject({
      clientId: null,
      turnId: null,
    });
  });
});

/**
 * The fact of a question, for the list of agents and the map (RANCH-3): the
 * hub is told who asked whom and in whose conversation, once when the
 * question is asked and once when it ends.
 */
describe('DelegationService: what the activity feed is told', () => {
  it('says the question is open before asking, and how it ended after', async () => {
    const { run, exchanges, rows } = makeHarness();

    await run();

    const row = Object.values(rows)[0] as { id: string; peerAgentId: string };
    expect(exchanges.map((e) => e.status)).toEqual(['open', 'answered']);
    expect(exchanges[0]).toMatchObject({
      id: row.id,
      from: 'a',
      to: row.peerAgentId,
      clientId: 'admin',
      masked: false,
    });
    // Longer than the answer timeout, so a real question is never dropped.
    expect(exchanges[0].lastsMs as number).toBeGreaterThan(120_000);
  });

  it('opens it before the peer is called and closes it before the row is finished', async () => {
    const { run, order } = makeHarness();
    await run();
    const at = (step: string) => order.indexOf(step);
    expect(at('exchange:open')).toBeLessThan(at('send'));
    expect(at('send')).toBeLessThan(at('exchange:answered'));
    expect(at('exchange:answered')).toBeLessThan(at('finish'));
  });

  it('carries nothing of the task, the reason or the answer', async () => {
    const { run, exchanges } = makeHarness();
    await run();
    for (const exchange of exchanges) {
      expect(Object.keys(exchange).sort()).toEqual(
        exchange.status === 'open'
          ? ['clientId', 'from', 'id', 'lastsMs', 'masked', 'status', 'to']
          : ['clientId', 'from', 'id', 'masked', 'status', 'to'],
      );
      expect(JSON.stringify(exchange)).not.toMatch(
        /return window|returns policy|30 days/,
      );
    }
  });

  it('a refusal is refused, a failure is failed', async () => {
    const refused = makeHarness({ task: rejectedTask('loop', 'No.') });
    await refused.run();
    expect(refused.exchanges.map((e) => e.status)).toEqual(['open', 'refused']);

    const failed = makeHarness({ sendThrows: new Error('boom') });
    await failed.run();
    expect(failed.exchanges.map((e) => e.status)).toEqual(['open', 'failed']);
  });

  it('has no conversation when the hub cannot tell whose turn it is', async () => {
    const { run, exchanges } = makeHarness({ activeTurn: null });
    await run();
    expect(exchanges[0]).toMatchObject({ status: 'open', clientId: null });
  });

  it('says nothing when no peer matched', async () => {
    const { run, exchanges } = makeHarness();
    await run({ peer: 'nobody-by-this-name' });
    expect(exchanges).toEqual([]);
  });
});
