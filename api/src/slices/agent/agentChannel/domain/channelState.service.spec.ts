import type { AgentStatusTypes } from '#/agent/agent/domain';
import type { IAgentChannelGateway } from './agentChannel.gateway';
import type { IAgentAnswers, ITelegramFileEntry } from './agentChannel.types';
import type { AnswerRuleService } from './answerRule.service';
import type { ChannelCheckService, IChannelLook } from './channelCheck.service';
import { ChannelStateService } from './channelState.service';

/**
 * The five states in their order (research R9), and that the read only
 * reads: the gateway here has no method that writes.
 */
const TOKEN = `123456789:${'A'.repeat(35)}`;

const STARTED = new Date('2026-12-29T10:00:00.000Z');
const BEFORE_START = '2026-12-29T09:00:00.000Z';
const AFTER_START = '2026-12-29T11:00:00.000Z';

const OPERATOR = { accountKey: 'user-admin', isOperator: true };
const CREATOR = { accountKey: 'user-creator', isOperator: false };

const ACCEPTED: IChannelLook = {
  answer: 'accepted',
  username: 'docs_helper_bot',
};
const REFUSED: IChannelLook = { answer: 'refused' };
const UNCHECKED: IChannelLook = { answer: 'unchecked' };

const agent = (
  status: AgentStatusTypes = 'running',
  lastDeployStartedAt: Date | null = STARTED,
) => ({ id: 'agent-a', status, lastDeployStartedAt, isPublic: false });

// Who the agent answers is the rule service's to read; here it is passed on.
const ANSWERS: IAgentAnswers = {
  rule: 'let_in',
  alsoDecides: { shareLink: false, embed: false },
};

function harness(telegram?: ITelegramFileEntry, look: IChannelLook = ACCEPTED) {
  // Reads only: a state read that tried to save would fail on a missing method.
  const channels = {
    getStored: jest.fn().mockResolvedValue(telegram ? { telegram } : {}),
  };
  const check = { look: jest.fn().mockResolvedValue(look) };
  const answerRule = { read: jest.fn().mockResolvedValue(ANSWERS) };
  const service = new ChannelStateService(
    channels as unknown as IAgentChannelGateway,
    check as unknown as ChannelCheckService,
    answerRule as unknown as AnswerRuleService,
  );
  return { service, channels, check, answerRule };
}

const connected = (more: ITelegramFileEntry = {}): ITelegramFileEntry => ({
  botToken: TOKEN,
  botName: 'stored_name_bot',
  savedAt: BEFORE_START,
  ...more,
});

describe('ChannelStateService: what a connection is', () => {
  it('connected: Telegram accepts the token and the running agent started after the save', async () => {
    const { service, check } = harness(connected());

    expect(await service.read(agent(), OPERATOR)).toEqual({
      channels: [
        { type: 'telegram', state: 'connected', botName: 'docs_helper_bot' },
      ],
      answers: ANSWERS,
    });
    // Asked once, for the person the read is made for.
    expect(check.look.mock.calls).toEqual([
      [TOKEN, { accountKey: 'user-admin', agentId: 'agent-a' }],
    ]);
  });

  it('the name is the one Telegram gives now, not the stored one', async () => {
    const { service } = harness(connected());
    const [channel] = (await service.read(agent(), OPERATOR)).channels;

    expect(channel.botName).toBe('docs_helper_bot');
  });

  it.each([
    ['running', BEFORE_START],
    ['stopped', BEFORE_START],
    ['deploying', AFTER_START],
    ['failed', AFTER_START],
  ] as const)(
    'refused comes first: the agent %s, saved at %s',
    async (status, savedAt) => {
      const { service } = harness(connected({ savedAt }), REFUSED);

      expect((await service.read(agent(status), OPERATOR)).channels).toEqual([
        { type: 'telegram', state: 'refused' },
      ]);
    },
  );

  it.each([['stopped'], ['failed']] as const)(
    'stopped: the agent is %s, whatever the save says',
    async (status) => {
      for (const savedAt of [BEFORE_START, AFTER_START]) {
        const { service } = harness(connected({ savedAt }));
        const [channel] = (await service.read(agent(status), OPERATOR))
          .channels;
        expect(channel.state).toBe('stopped');
      }
    },
  );

  it('stopped comes before unchecked', async () => {
    const { service } = harness(connected(), UNCHECKED);

    expect((await service.read(agent('stopped'), OPERATOR)).channels).toEqual([
      { type: 'telegram', state: 'stopped' },
    ]);
  });

  it.each([['deploying'], ['pending']] as const)(
    'waiting: the agent is %s',
    async (status) => {
      const { service } = harness(connected());
      const [channel] = (await service.read(agent(status), OPERATOR)).channels;

      expect(channel.state).toBe('waiting');
    },
  );

  it('waiting: saved after the agent’s last start', async () => {
    const { service } = harness(connected({ savedAt: AFTER_START }));

    expect((await service.read(agent(), OPERATOR)).channels).toEqual([
      { type: 'telegram', state: 'waiting', botName: 'docs_helper_bot' },
    ]);
  });

  it('waiting: saved, and the agent has no start on record', async () => {
    const { service } = harness(connected());
    const [channel] = (await service.read(agent('running', null), OPERATOR))
      .channels;

    expect(channel.state).toBe('waiting');
  });

  it('waiting comes before unchecked', async () => {
    const { service } = harness(connected({ savedAt: AFTER_START }), UNCHECKED);
    const [channel] = (await service.read(agent(), OPERATOR)).channels;

    expect(channel.state).toBe('waiting');
  });

  it('unchecked: Telegram could not be asked, or the cap was reached; no name is answered', async () => {
    const { service } = harness(connected(), UNCHECKED);

    expect((await service.read(agent(), OPERATOR)).channels).toEqual([
      { type: 'telegram', state: 'unchecked' },
    ]);
  });

  it('a connection saved before the time was kept reads by Telegram’s answer alone', async () => {
    const { service } = harness({ botToken: TOKEN });
    const [channel] = (await service.read(agent(), OPERATOR)).channels;

    expect(channel.state).toBe('connected');
  });

  it('the unreachable agent is neither stopped nor starting', async () => {
    const { service } = harness(connected());
    const [channel] = (await service.read(agent('unreachable'), OPERATOR))
      .channels;

    expect(channel.state).toBe('connected');
  });
});

describe('ChannelStateService: a disconnected bot', () => {
  const removed = (savedAt: string): ITelegramFileEntry => ({
    removed: true,
    adminIds: '42',
    savedAt,
  });

  it('not yet taken by the agent, it is waiting, without a name, and Telegram is not asked', async () => {
    const { service, check } = harness(removed(AFTER_START));

    expect((await service.read(agent(), CREATOR)).channels).toEqual([
      { type: 'telegram', state: 'waiting' },
    ]);
    expect(check.look).not.toHaveBeenCalled();
  });

  it('taken by a start after it, it is not listed', async () => {
    const { service } = harness(removed(BEFORE_START));

    expect((await service.read(agent(), CREATOR)).channels).toEqual([]);
    // A start that is under way began after the disconnect: it took it.
    expect((await service.read(agent('deploying'), CREATOR)).channels).toEqual(
      [],
    );
  });

  it.each([['stopped'], ['failed']] as const)(
    'on an agent that is %s nothing answers, so nothing is listed',
    async (status) => {
      const { service } = harness(removed(AFTER_START));

      expect((await service.read(agent(status), CREATOR)).channels).toEqual([]);
    },
  );

  it('a disconnect from before the time was kept is not listed', async () => {
    const { service } = harness({ removed: true });

    expect((await service.read(agent(), OPERATOR)).channels).toEqual([]);
  });
});

describe('ChannelStateService: admin chat ids', () => {
  it('an operator reads them beside a connected bot', async () => {
    const { service } = harness({ botToken: TOKEN, adminIds: '42,43' });

    expect((await service.read(agent(), OPERATOR)).adminIds).toBe('42,43');
  });

  it('and with no bot connected too: the ids of the next connect', async () => {
    const { service } = harness({
      removed: true,
      adminIds: '42',
      savedAt: BEFORE_START,
    });

    expect(await service.read(agent(), OPERATOR)).toEqual({
      channels: [],
      adminIds: '42',
      answers: ANSWERS,
    });
  });

  it('a caller who is not an operator reads none, in any state', async () => {
    for (const stored of [
      { botToken: TOKEN, adminIds: '42' },
      { removed: true, adminIds: '42', savedAt: AFTER_START },
    ]) {
      const { service } = harness(stored);
      const answer = await service.read(agent(), CREATOR);

      expect(answer).not.toHaveProperty('adminIds');
      expect(JSON.stringify(answer)).not.toContain('42');
    }
  });
});

describe('ChannelStateService: who the agent answers', () => {
  const WAITING: IAgentAnswers = {
    rule: 'let_in',
    chosen: 'everyone',
    alsoDecides: { shareLink: true, embed: false },
  };

  it('answers rule, chosen and alsoDecides as the rule service reads them, about this agent', async () => {
    const { service, answerRule } = harness(connected());
    answerRule.read.mockResolvedValue(WAITING);

    expect((await service.read(agent(), OPERATOR)).answers).toEqual(WAITING);
    expect(answerRule.read.mock.calls).toEqual([[agent()]]);
  });

  it('the agent’s creator reads it too, and with no bot connected', async () => {
    const { service, answerRule } = harness();
    answerRule.read.mockResolvedValue(WAITING);

    expect(await service.read(agent(), CREATOR)).toEqual({
      channels: [],
      answers: WAITING,
    });
  });
});

describe('ChannelStateService: what it leaves alone', () => {
  it('answers an agent with nothing stored with an empty list, and asks nobody', async () => {
    const { service, check } = harness();

    expect(await service.read(agent(), OPERATOR)).toEqual({
      channels: [],
      answers: ANSWERS,
    });
    expect(check.look).not.toHaveBeenCalled();
  });

  it('reads the stored channels once and writes nothing', async () => {
    const { service, channels } = harness(connected());

    await service.read(agent(), OPERATOR);

    expect(channels.getStored.mock.calls).toEqual([['agent-a']]);
    expect(Object.keys(channels)).toEqual(['getStored']);
  });

  it('never answers the token', async () => {
    for (const look of [ACCEPTED, REFUSED, UNCHECKED]) {
      const { service } = harness(connected({ adminIds: '42' }), look);

      expect(
        JSON.stringify(await service.read(agent(), OPERATOR)),
      ).not.toContain(TOKEN);
    }
  });
});
