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

/** What the gateway answers as the agent's admin chat ids when the state read does `read`. */
async function adminIdsWhen(read: () => Promise<unknown>) {
  const real = AgentsService.getAgentChannelState;
  AgentsService.getAgentChannelState = read as unknown as typeof real;
  try {
    return await new AgentChannelGateway().fetchAdminIds('docs-helper');
  } finally {
    AgentsService.getAgentChannelState = real;
  }
}

describe('AgentChannelGateway: the admin chat ids the API holds (RANCH-126)', () => {
  test('are read from the state, with no bot connected too', async () => {
    const state = { channels: [], adminIds: '42,43' };
    expect(await adminIdsWhen(async () => ({ data: { data: state } }))).toBe('42,43');
  });

  test('none kept is none', async () => {
    expect(await adminIdsWhen(async () => ({ data: { data: { channels: [] } } }))).toBe(undefined);
  });

  test('a refused read answers none: the form still opens', async () => {
    const refused = { error: { message: 'Forbidden' }, response: { status: 403 } };
    expect(await adminIdsWhen(async () => refused)).toBe(undefined);
  });

  test('a read that failed answers none too', async () => {
    const failed = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await adminIdsWhen(failed)).toBe(undefined);
  });
});
