import { describe, expect, test } from 'bun:test';
import { AgentChannelMapper } from './agentChannel.mapper';

const mapper = new AgentChannelMapper();

describe('AgentChannelMapper (CLEAN-275: the bot token is write-only)', () => {
  test('a channel says whether a token is stored, and carries none', () => {
    const [channel] = mapper.toList([
      { type: 'telegram', config: { botTokenSet: true, botName: 'bot', botToken: '123:leaked' } },
    ]);
    expect(channel.config).toEqual({ botTokenSet: true, botName: 'bot', adminIds: undefined });
  });

  test('an empty token is sent as none, so the stored one is kept', () => {
    const [kept, replaced] = mapper.toDtoList([
      { type: 'telegram', config: { botToken: '  ', botName: 'a' } },
      { type: 'telegram', config: { botToken: ' 123:new ' } },
    ]);
    expect('botToken' in kept.config).toBe(false);
    expect(replaced.config.botToken).toBe('123:new');
  });
});
