import { describe, expect, test } from 'bun:test';
import { AgentsService } from '#api';
import { AgentChannelRefusal } from '../domain/agentChannel.types';
import { AgentChannelGateway } from './agentChannel.gateway';

// The real shape, made of filler.
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** What a save answered with `res` throws, as the window reads it; null for a success. */
async function refusal(res: unknown) {
  const real = AgentsService.setAgentChannels;
  AgentsService.setAgentChannels = (async () => res) as unknown as typeof real;
  try {
    await new AgentChannelGateway().setForAgent('agent-bakery', [
      { type: 'telegram', config: { botToken: TOKEN } },
    ]);
    return null;
  } catch (err) {
    const e = err as AgentChannelRefusal;
    return { is: e instanceof AgentChannelRefusal, code: e.code, status: e.status, message: e.message };
  } finally {
    AgentsService.setAgentChannels = real;
  }
}

// The generated client never throws: unchecked, a refused save would read as
// saved. Twin of the admin console's test of the same name.
describe('AgentChannelGateway: a refused save (RANCH-126)', () => {
  test('throws with the code, the status and the sentence the API sent', async () => {
    const body = { code: 'CHANNEL_TOKEN_REFUSED', message: 'Telegram does not accept this token.' };
    expect(await refusal({ error: body, response: { status: 400 } })).toEqual({
      is: true,
      code: 'CHANNEL_TOKEN_REFUSED',
      status: 400,
      message: 'Telegram does not accept this token.',
    });
  });

  test('an agent that is no longer this account’s to manage is told by its status', async () => {
    const answered = await refusal({ error: { message: 'Agent not found' }, response: { status: 404 } });
    expect(answered).toEqual({ is: true, code: null, status: 404, message: 'Agent not found' });
  });

  test('a request that got no answer is a failure too, with nothing to quote', async () => {
    expect(await refusal({ error: {} })).toEqual({ is: true, code: null, status: null, message: '' });
  });

  test('a success passes', async () => {
    const saved = [{ type: 'telegram', config: { botTokenSet: true, botName: 'docs_helper_bot' } }];
    expect(await refusal({ data: { data: saved } })).toBe(null);
  });
});

describe('AgentChannelGateway: a read that failed (RANCH-126)', () => {
  test('throws: it is not a read that found nothing connected', async () => {
    const real = AgentsService.getAgentChannels;
    AgentsService.getAgentChannels = (async () => ({
      error: { message: 'Agent not found' },
      response: { status: 404 },
    })) as unknown as typeof real;
    let thrown: unknown = null;
    try {
      await new AgentChannelGateway().fetchForAgent('agent-bakery');
    } catch (err) {
      thrown = err;
    } finally {
      AgentsService.getAgentChannels = real;
    }
    expect(thrown instanceof AgentChannelRefusal).toBe(true);
    expect((thrown as AgentChannelRefusal).status).toBe(404);
  });
});
