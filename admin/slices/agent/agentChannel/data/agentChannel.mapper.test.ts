import { describe, expect, test } from 'bun:test';
import { AgentChannelMapper } from './agentChannel.mapper';

const mapper = new AgentChannelMapper();
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('AgentChannelMapper (CLEAN-275: the bot token is write-only)', () => {
  test('a channel says whether a token is stored, and carries none', () => {
    const [channel] = mapper.toList([
      { type: 'telegram', config: { botTokenSet: true, botName: 'docs_helper_bot', botToken: TOKEN } },
    ]);
    expect(channel.config).toEqual({ botTokenSet: true, botName: 'docs_helper_bot', adminIds: undefined });
  });

  test('an empty token is sent as none, so the stored one is kept', () => {
    const [kept, replaced] = mapper.toDtoList([
      { type: 'telegram', config: { botToken: '  ' } },
      { type: 'telegram', config: { botToken: ` ${TOKEN} ` } },
    ]);
    expect('botToken' in kept.config).toBe(false);
    expect(replaced.config.botToken).toBe(TOKEN);
  });
});

describe('AgentChannelMapper (RANCH-126: what a channel carries)', () => {
  test('a channel is its type and its config: a status an older API sent is not kept', () => {
    const [channel] = mapper.toList([
      {
        type: 'telegram',
        config: { botTokenSet: true, botName: 'docs_helper_bot', adminIds: '111,222' },
        connected: false,
        statusReason: 'Unauthorized',
        statusUpdatedAt: 1,
      },
    ]);
    expect(channel).toEqual({
      type: 'telegram',
      config: { botTokenSet: true, botName: 'docs_helper_bot', adminIds: '111,222' },
    });
  });

  test('admin chat ids: none keeps the stored ids, an empty string clears them', () => {
    const [kept, cleared, set] = mapper.toDtoList([
      { type: 'telegram', config: {} },
      { type: 'telegram', config: { adminIds: '' } },
      { type: 'telegram', config: { adminIds: '111,222' } },
    ]);
    // What goes over the wire: JSON drops a key that holds no value.
    expect(JSON.parse(JSON.stringify(kept))).toEqual({ type: 'telegram', config: {} });
    expect(cleared.config.adminIds).toBe('');
    expect(set.config.adminIds).toBe('111,222');
  });

  test('a request names no bot: the API takes the name from Telegram', () => {
    const [dto] = mapper.toDtoList([
      { type: 'telegram', config: { botToken: TOKEN, adminIds: '111' } },
    ]);
    expect(Object.keys(dto.config).sort()).toEqual(['adminIds', 'botToken']);
  });
});

describe('AgentChannelMapper (RANCH-126: the state read)', () => {
  test('a state word this console does not know reads as unchecked, never Connected', () => {
    const state = mapper.toState({
      channels: [{ type: 'telegram', state: 'paused', botName: 'docs_helper_bot' }],
      answers: { rule: 'let_in', alsoDecides: { shareLink: false, embed: false } },
    });
    expect(state.channels).toEqual([
      { type: 'telegram', state: 'unchecked', botName: 'docs_helper_bot' },
    ]);
  });

  test('a rule that is neither of the two reads as other, with its name', () => {
    expect(
      mapper.toAnswers({
        rule: 'other',
        runtimeName: 'allowlist',
        alsoDecides: { shareLink: true, embed: true },
      }),
    ).toEqual({
      rule: 'other',
      runtimeName: 'allowlist',
      chosen: undefined,
      alsoDecides: { shareLink: true, embed: true },
    });
    expect(mapper.toAnswers({ rule: 'whitelist' }).rule).toBe('other');
  });

  test('a choice that waits is kept only when it is one of the two', () => {
    expect(mapper.toAnswers({ rule: 'let_in', chosen: 'everyone' }).chosen).toBe('everyone');
    expect(mapper.toAnswers({ rule: 'let_in', chosen: 'nobody' }).chosen).toBe(undefined);
  });
});
