import { Logger } from '@nestjs/common';
import { BridleGateway } from './bridle.gateway';
import { BridlePartTypes } from '../domain/bridle.types';
import type { ConsoleReachService } from '../domain/consoleReach.service';
import { limitFallbackLine, visitorLimitLine } from '../domain/limitLine';
import {
  AgentLimitService,
  IAgentLimitGateway,
  IAgentLimits,
} from '#/agent/limit/domain';

/**
 * RANCH-126: the hub's half of
 * specs/055-agent-connections/contracts/runtime.md, sections 2 and 6, with a
 * real limiter behind it. The runtime asks before it answers a message from
 * a messenger; the hub says whether it may, and counts it.
 */

type Event = Record<string, unknown>;

const CANNOT_ANSWER = {
  admitted: false,
  line: 'This agent cannot answer right now. Try again in a minute.',
};
const ENDED = {
  admitted: false,
  ended: true,
  line: 'Your access to this agent has ended.',
};

const limits = (l: Partial<IAgentLimits>): IAgentLimits => ({
  perMinute: null,
  perHour: null,
  perDay: null,
  ...l,
});

const AGENT = { id: 'agent-1', isPublic: false };

interface IHubOptions {
  /** The setting `integrations.visitor_messages_per_day`, as stored. */
  cap?: string;
  agentLimits?: Partial<IAgentLimits>;
  /** Whether the account named in `by` reaches the agent. */
  reaches?: boolean;
}

async function makeHub(options: IHubOptions = {}) {
  const store: IAgentLimitGateway = {
    findAll: () => Promise.resolve([]),
    upsert: () => Promise.resolve(),
    remove: () => Promise.resolve(),
    addMinutes: () => Promise.resolve(),
    minutes: () => Promise.resolve([]),
    pruneBefore: () => Promise.resolve(),
    rebuildMissingDays: () => Promise.resolve(0),
    pruneDaysBefore: () => Promise.resolve(),
    findDays: () => Promise.resolve([]),
    firstDayAt: () => Promise.resolve(null),
  };
  const settings = {
    findByKey: () => Promise.resolve({ value: options.cap ?? '' }),
  };
  const limiter = new AgentLimitService(store, undefined, settings as never);
  await limiter.refreshVisitors();
  if (options.agentLimits) {
    await limiter.setLimits(AGENT.id, limits(options.agentLimits), null);
  }
  const reach = {
    admitsAccount: jest.fn(() => Promise.resolve(options.reaches ?? true)),
  };
  const gateway = new BridleGateway(
    limiter,
    reach as unknown as ConsoleReachService,
  );
  const toAgent: Event[] = [];
  gateway.registerAgent(AGENT.id, 'agent-socket', (data) => {
    toAgent.push(data as Event);
  });
  // The socket proved itself with the agent's own token.
  gateway.setAgentCapabilities(AGENT.id, 'agent-socket', ['messenger_access']);
  const ask = (frame: unknown, socketId = 'agent-socket') =>
    gateway.answerMessengerMessage(AGENT.id, socketId, frame);
  /** Requests the limiter took and refused in the last hour, for the agent. */
  const counted = async () => {
    const { series, refused } = await limiter.snapshot(AGENT);
    return {
      accepted: series.reduce((sum, minute) => sum + minute.accepted, 0),
      refused: refused.lastHour,
    };
  };
  return { gateway, limiter, reach, toAgent, ask, counted };
}

/** A chat a bot administrator let in. */
const LET_IN = { channel: 'telegram', from: '5550001234', open: false };
/** A chat answered only because the agent answers everyone. */
const OPEN = { ...LET_IN, open: true };
/** A chat a person Ranch signed in confirmed as their own. */
const CONFIRMED = { ...LET_IN, by: 'user-4f2a' };

/** The wait a refusal carried, for the sentence that is made of it. */
const waitOf = (answer: unknown) =>
  (answer as { retryAfterMs: number }).retryAfterMs;

let logged: jest.SpyInstance[];

beforeEach(() => {
  logged = (['warn', 'log', 'debug'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => {}),
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('BridleGateway — messenger_message: who is answered at all', () => {
  it('the agent’s current socket, once it proved itself with the agent’s own token', async () => {
    const { ask, counted } = await makeHub();

    expect(await ask(LET_IN)).toEqual({ admitted: true });
    expect(await counted()).toEqual({ accepted: 1, refused: 0 });
  });

  it('a runtime that named nothing beside its token is answered too', async () => {
    const { gateway, ask } = await makeHub();
    gateway.setAgentCapabilities(AGENT.id, 'agent-socket', []);

    expect(await ask(LET_IN)).toEqual({ admitted: true });
  });

  it('not a socket admitted on the shared hub key alone: no answer, and nothing counted', async () => {
    const { gateway, ask, counted, reach } = await makeHub();
    // A new registration: nothing is noted for it.
    gateway.registerAgent(AGENT.id, 'key-alone-socket', () => undefined);

    expect(await ask(CONFIRMED, 'key-alone-socket')).toBeNull();
    expect(reach.admitsAccount).not.toHaveBeenCalled();
    expect(await counted()).toEqual({ accepted: 0, refused: 0 });
  });

  it('not a socket that is no longer the agent’s current one, and not one of an agent that is away', async () => {
    const { gateway, ask, counted } = await makeHub();
    gateway.registerAgent(AGENT.id, 'newer-socket', () => undefined);
    gateway.setAgentCapabilities(AGENT.id, 'newer-socket', []);

    expect(await ask(LET_IN, 'agent-socket')).toBeNull();
    // Noting a socket that is not the current one changes nothing either.
    gateway.setAgentCapabilities(AGENT.id, 'agent-socket', []);
    expect(await ask(LET_IN, 'agent-socket')).toBeNull();

    gateway.unregisterAgent(AGENT.id, 'newer-socket');
    expect(await ask(LET_IN, 'newer-socket')).toBeNull();
    expect(await counted()).toEqual({ accepted: 0, refused: 0 });
  });
});

describe('BridleGateway — messenger_message: the account that confirmed the chat', () => {
  it('is asked about, for the agent of the socket, and admits when it still reaches the agent', async () => {
    const { ask, reach } = await makeHub({ reaches: true });

    expect(await ask({ ...CONFIRMED, agentId: 'agent-2' })).toEqual({
      admitted: true,
    });
    expect(reach.admitsAccount.mock.calls).toEqual([['user-4f2a', 'agent-1']]);
  });

  it('ends the chat when it no longer does, and that message costs nobody anything', async () => {
    const { ask, counted, limiter } = await makeHub({
      reaches: false,
      cap: '1',
    });

    expect(await ask({ ...CONFIRMED, open: true })).toEqual(ENDED);
    expect(await counted()).toEqual({ accepted: 0, refused: 0 });
    expect(
      limiter.checkVisitor(AGENT.id, { channel: 'telegram', from: LET_IN.from })
        .admitted,
    ).toBe(true);
  });

  it.each([
    ['a chat a bot administrator let in', LET_IN],
    ['a chat the agent answers as it answers everyone', OPEN],
    ['an account spelled null', { ...LET_IN, by: null }],
  ])('nobody’s reach is asked for %s', async (_what, frame) => {
    const { ask, reach } = await makeHub({ reaches: false });

    expect(await ask(frame)).toEqual({ admitted: true });
    expect(reach.admitsAccount).not.toHaveBeenCalled();
  });
});

describe('BridleGateway — messenger_message: the day of one visitor, under a rule that answers everyone', () => {
  it('refuses the person past their day, in the words a visitor of a console gets', async () => {
    const { ask, counted } = await makeHub({ cap: '2' });

    expect(await ask(OPEN)).toEqual({ admitted: true });
    expect(await ask(OPEN)).toEqual({ admitted: true });
    const refused = await ask(OPEN);

    expect(refused).toEqual({
      admitted: false,
      line: "You have used today's messages for this chat. Try again in about 24 hours.",
      retryAfterMs: expect.any(Number) as unknown,
      window: 'visitor',
    });
    expect(refused).toMatchObject({
      line: visitorLimitLine(waitOf(refused)),
    });
    // Refused before the agent's own allowance is asked: it is not spent.
    expect(await counted()).toEqual({ accepted: 2, refused: 0 });
  });

  it('counts the person who wrote, on that messenger: another member of the group and another messenger have their own day', async () => {
    const { ask } = await makeHub({ cap: '1' });

    expect(await ask(OPEN)).toEqual({ admitted: true });
    expect(await ask(OPEN)).toMatchObject({ window: 'visitor' });
    expect(await ask({ ...OPEN, from: '5550009999' })).toEqual({
      admitted: true,
    });
    expect(await ask({ ...OPEN, channel: 'slack' })).toEqual({
      admitted: true,
    });
  });

  it('is not asked of a chat that was let in: a person is not stopped at thirty a day on their own bot', async () => {
    const { ask } = await makeHub({ cap: '1' });

    for (const frame of [LET_IN, LET_IN, CONFIRMED, CONFIRMED]) {
      expect(await ask(frame)).toEqual({ admitted: true });
    }
    // And those messages were nobody's day.
    expect(await ask(OPEN)).toEqual({ admitted: true });
  });

  it('counts only what was admitted: a message the agent’s own limit refuses costs the person nothing', async () => {
    const { ask, limiter } = await makeHub({
      cap: '2',
      agentLimits: { perMinute: 1 },
    });
    expect(await ask(OPEN)).toEqual({ admitted: true });
    expect(await ask(OPEN)).toMatchObject({ window: 'minute' });

    await limiter.setLimits(AGENT.id, null, null);

    // One message of the day is used, not two.
    expect(await ask(OPEN)).toEqual({ admitted: true });
    expect(await ask(OPEN)).toMatchObject({ window: 'visitor' });
  });

  it('refuses nobody when the installation switched the allowance off', async () => {
    const { ask } = await makeHub({ cap: '0' });

    for (let i = 0; i < 5; i += 1) {
      expect(await ask(OPEN)).toEqual({ admitted: true });
    }
  });
});

describe('BridleGateway — messenger_message: the agent’s limits, and the count', () => {
  it('refuses past the agent’s limit with the wait, in the words a console visitor gets', async () => {
    const { ask, counted } = await makeHub({ agentLimits: { perMinute: 2 } });

    expect(await ask(LET_IN)).toEqual({ admitted: true });
    expect(await ask(CONFIRMED)).toEqual({ admitted: true });
    const refused = await ask(LET_IN);

    // A minute to wait, give or take the milliseconds this test took.
    expect(refused).toEqual({
      admitted: false,
      line: limitFallbackLine(waitOf(refused)),
      retryAfterMs: expect.any(Number) as unknown,
      window: 'minute',
    });
    expect(refused).toMatchObject({
      line: expect.stringMatching(
        /^This agent has reached its message limit\. Try again in about /,
      ) as unknown,
    });
    expect(await counted()).toEqual({ accepted: 2, refused: 1 });
  });

  it('is one allowance with the agent’s console visitors, in both directions', async () => {
    const { gateway, ask } = await makeHub({ agentLimits: { perMinute: 2 } });
    const fromConsole = () =>
      gateway.sendToAgent('v1', AGENT.id, 'hi', [
        { type: BridlePartTypes.Text, text: 'hi' },
      ]).status;

    expect(await ask(LET_IN)).toEqual({ admitted: true });
    expect(fromConsole()).toBe('accepted');

    expect(fromConsole()).toBe('rejected');
    expect(await ask(LET_IN)).toMatchObject({ window: 'minute' });
  });

  it('counts every admitted message for an agent with no limits, so its load figures hold messengers too', async () => {
    const { ask, counted } = await makeHub();

    for (const frame of [LET_IN, OPEN, CONFIRMED]) await ask(frame);

    expect(await counted()).toEqual({ accepted: 3, refused: 0 });
  });
});

describe('BridleGateway — messenger_message: the hub fails closed', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'telegram'],
    ['a list', [LET_IN]],
    ['an empty frame', {}],
    ['no channel', { from: '42', open: false }],
    ['the console’s own channel', { ...LET_IN, channel: 'bridle' }],
    ['a channel that is not a lower-case name', { ...LET_IN, channel: 'Tg' }],
    ['a channel with a line break', { ...LET_IN, channel: 'tele\ngram' }],
    ['a channel that is too long', { ...LET_IN, channel: 'a'.repeat(33) }],
    ['no sender', { channel: 'telegram', open: false }],
    ['a sender that is a number', { ...LET_IN, from: 42 }],
    ['an empty sender', { ...LET_IN, from: '' }],
    ['a sender with a space', { ...LET_IN, from: '42 43' }],
    ['a sender with a line break', { ...LET_IN, from: '42\n43' }],
    ['a sender that is too long', { ...LET_IN, from: '4'.repeat(65) }],
    ['no word on the rule', { channel: 'telegram', from: '42' }],
    ['a rule that is not a boolean', { ...LET_IN, open: 'true' }],
    ['an account that is not text', { ...LET_IN, by: 7 }],
    ['an empty account', { ...LET_IN, by: '' }],
    ['an account that is too long', { ...LET_IN, by: 'u'.repeat(65) }],
  ])(
    'a frame that is not the contract’s is refused and costs nothing: %s',
    async (_what, frame) => {
      const { ask, counted, reach } = await makeHub();

      expect(await ask(frame)).toEqual(CANNOT_ANSWER);
      expect(reach.admitsAccount).not.toHaveBeenCalled();
      expect(await counted()).toEqual({ accepted: 0, refused: 0 });
    },
  );

  it('a reach that cannot be read is no admission, and is not the end of the chat either', async () => {
    const { ask, counted, reach } = await makeHub();
    reach.admitsAccount.mockRejectedValue(
      new Error('no row for user-4f2a in the database'),
    );

    expect(await ask({ ...CONFIRMED, open: true })).toEqual(CANNOT_ANSWER);
    expect(await counted()).toEqual({ accepted: 0, refused: 0 });
  });

  it('a limiter that fails is no admission', async () => {
    const { ask, limiter } = await makeHub();
    jest.spyOn(limiter, 'check').mockImplementation(() => {
      throw new Error('out of memory');
    });

    expect(await ask(OPEN)).toEqual(CANNOT_ANSWER);
  });

  it('a hub built without the reach service refuses the question that needs it', async () => {
    const gateway = new BridleGateway();
    gateway.registerAgent(AGENT.id, 'agent-socket', () => undefined);
    gateway.setAgentCapabilities(AGENT.id, 'agent-socket', []);
    const ask = (frame: unknown) =>
      gateway.answerMessengerMessage(AGENT.id, 'agent-socket', frame);

    expect(await ask(CONFIRMED)).toEqual(CANNOT_ANSWER);
    // Without a limiter nothing is refused for a limit, as on a console.
    expect(await ask(OPEN)).toEqual({ admitted: true });
  });

  it('names neither the person’s number nor the account in any log line', async () => {
    const hub = await makeHub({ cap: '1', agentLimits: { perMinute: 2 } });
    const lines = () =>
      logged
        .flatMap((spy) => spy.mock.calls as unknown[][])
        .map((call) => String(call[0]))
        .join('\n');

    await hub.ask({ ...CONFIRMED, open: true });
    await hub.ask({ ...CONFIRMED, open: true });
    await hub.ask({ ...CONFIRMED, open: true });
    await hub.ask({ ...CONFIRMED, channel: 'bridle' });
    hub.reach.admitsAccount.mockResolvedValueOnce(false);
    await hub.ask(CONFIRMED);
    hub.reach.admitsAccount.mockRejectedValue(
      new Error(`no row for ${CONFIRMED.by}, asked by ${LET_IN.from}`),
    );
    await hub.ask(CONFIRMED);

    // The two refusals the hub does log are there, by the agent alone.
    expect(lines()).toContain('not shaped like one: agentId=agent-1');
    expect(lines()).toContain('could not be answered');
    expect(lines()).not.toContain(LET_IN.from);
    expect(lines()).not.toContain(CONFIRMED.by);
  });
});

describe('BridleGateway — channels_saved', () => {
  const saved = (events: Event[]) =>
    events.filter((event) => event.type === 'channels_saved');

  it('tells the agent’s current socket, when its runtime named messenger_access beside its own token', async () => {
    const { gateway, toAgent } = await makeHub();

    expect(gateway.notifyChannelsSaved(AGENT.id)).toBe(true);
    expect(saved(toAgent)).toEqual([{ type: 'channels_saved' }]);
  });

  it('tells nobody else: a runtime that did not name it, a socket on the hub key alone, an agent that is away', async () => {
    const { gateway, toAgent } = await makeHub();

    gateway.setAgentCapabilities(AGENT.id, 'agent-socket', []);
    expect(gateway.notifyChannelsSaved(AGENT.id)).toBe(false);

    // The runtime restarted on an older image: a new socket, on the key alone.
    gateway.registerAgent(AGENT.id, 'key-alone-socket', (data) => {
      toAgent.push(data as Event);
    });
    expect(gateway.notifyChannelsSaved(AGENT.id)).toBe(false);

    gateway.unregisterAgent(AGENT.id, 'key-alone-socket');
    expect(gateway.notifyChannelsSaved(AGENT.id)).toBe(false);
    expect(gateway.notifyChannelsSaved('agent-nobody')).toBe(false);

    expect(saved(toAgent)).toEqual([]);
  });
});
