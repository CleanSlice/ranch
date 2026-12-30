import { describe, expect, test } from 'bun:test';
import { AgentsService } from '#api/data';
import { AgentChannelGateway } from './agentChannel.gateway';

const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** What a save answered with `res` throws, as the form reads it; null for a success. */
async function refusal(res: unknown) {
  const real = AgentsService.setAgentChannels;
  AgentsService.setAgentChannels = (async () => res) as unknown as typeof real;
  try {
    await new AgentChannelGateway().setForAgent('docs-helper', [
      { type: 'telegram', config: { botToken: TOKEN } },
    ]);
    return null;
  } catch (err) {
    const e = err as Error & { code?: string };
    return { code: e.code ?? null, message: e.message };
  } finally {
    AgentsService.setAgentChannels = real;
  }
}

describe('AgentChannelGateway: a refused save (RANCH-126)', () => {
  test('throws with the code and the sentence the API sent', async () => {
    const body = {
      code: 'CHANNEL_TOKEN_REFUSED',
      message: 'Telegram does not accept this token.',
    };
    expect(await refusal({ error: body, response: { status: 400 } })).toEqual(body);
  });

  test('a request that got no answer is a failure too', async () => {
    expect(await refusal({ error: {} })).toEqual({ code: null, message: 'Save failed' });
  });

  test('a success passes', async () => {
    const saved = [{ type: 'telegram', config: { botTokenSet: true, botName: 'docs_helper_bot' } }];
    expect(await refusal({ data: { data: saved } })).toBe(null);
  });
});

/** What the state read gives when the API answers `res`: the state, or the message it throws. */
async function stateWhen(res: unknown) {
  const real = AgentsService.getAgentChannelState;
  AgentsService.getAgentChannelState = (async () => res) as unknown as typeof real;
  try {
    return await new AgentChannelGateway().fetchState('docs-helper');
  } catch (err) {
    return (err as Error).message;
  } finally {
    AgentsService.getAgentChannelState = real;
  }
}

const ANSWERS = { rule: 'let_in', alsoDecides: { shareLink: true, embed: false } };

describe('AgentChannelGateway: the state read (RANCH-126)', () => {
  test('answers each connection’s state, the admin chat ids and who the agent answers', async () => {
    const state = {
      channels: [{ type: 'telegram', state: 'waiting', botName: 'docs_helper_bot' }],
      adminIds: '42,43',
      answers: ANSWERS,
    };
    expect(await stateWhen({ data: { data: state } })).toEqual({
      ...state,
      answers: { ...ANSWERS, runtimeName: undefined, chosen: undefined },
    });
  });

  test('the admin chat ids are there with no bot connected too', async () => {
    const read = await stateWhen({ data: { data: { channels: [], adminIds: '42,43', answers: ANSWERS } } });
    expect(typeof read === 'string' ? read : read.adminIds).toBe('42,43');
  });

  test('a read that failed throws: it is not a read that found nothing', async () => {
    const refused = { error: { message: 'Forbidden' }, response: { status: 403 } };
    expect(await stateWhen(refused)).toBe(
      'The state of the connections could not be loaded: Forbidden',
    );
  });
});

describe('AgentChannelGateway: who the agent answers (RANCH-126)', () => {
  /** What a choice answered with `res` gives: the answers, or the message it throws. */
  async function chosenWhen(res: unknown) {
    const real = AgentsService.setAgentAnswerRule;
    AgentsService.setAgentAnswerRule = (async () => res) as unknown as typeof real;
    try {
      return await new AgentChannelGateway().setAnswers('docs-helper', 'everyone');
    } catch (err) {
      return (err as Error).message;
    } finally {
      AgentsService.setAgentAnswerRule = real;
    }
  }

  test('a choice answers the rule with what waits for the next start', async () => {
    expect(await chosenWhen({ data: { data: { ...ANSWERS, chosen: 'everyone' } } })).toEqual({
      ...ANSWERS,
      runtimeName: undefined,
      chosen: 'everyone',
    });
  });

  test('a refused choice throws the sentence the API sent', async () => {
    const refused = { error: { message: 'Forbidden resource' }, response: { status: 403 } };
    expect(await chosenWhen(refused)).toBe('Forbidden resource');
  });
});
