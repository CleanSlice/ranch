import { describe, expect, test } from 'bun:test';
import { AgentChannelRefusal } from '../domain/agentChannel.types';
import messages from '../i18n/locales/en.json';
import { MESSENGERS } from './messengers';
import { MESSENGER_COPY, answersKey, refusalSaid, willAnswerKey } from './messengerCopy';

// The keys this file names are chosen in script, where `i18n:check` does not
// look: here they are held against the slice's English file.
const defined = (key: string) =>
  key.startsWith('channel.') && key.slice('channel.'.length) in messages.channel;

describe('who the bot answers, as keys (RANCH-126)', () => {
  test('each rule has its words on the row', () => {
    for (const rule of ['everyone', 'let_in', 'other'] as const) {
      expect(defined(answersKey({ rule }))).toBe(true);
    }
  });

  test('a messenger’s step names the rule in force', () => {
    expect(willAnswerKey({ rule: 'let_in' })).toBe('channel.will_answer_let_in');
    expect(willAnswerKey({ rule: 'other', runtimeName: 'pairing' })).toBe(
      'channel.will_answer_other',
    );
  });

  test('and an operator’s choice that waits, since the bot starts with that restart', () => {
    expect(willAnswerKey({ rule: 'let_in', chosen: 'everyone' })).toBe(
      'channel.will_answer_everyone',
    );
    expect(defined(willAnswerKey({ rule: 'other', chosen: 'let_in' }))).toBe(true);
  });
});

describe('a refusal, as it is told (RANCH-126)', () => {
  const FALLBACK = 'channel.save_failed';

  test('each code of a refused save has a sentence of this console', () => {
    for (const code of [
      'CHANNEL_TOKEN_SHAPE',
      'CHANNEL_TOKEN_REFUSED',
      'CHANNEL_BOT_IN_USE',
      'CHANNEL_CHECK_UNREACHABLE',
      'RATE_LIMITED',
    ]) {
      const said = refusalSaid(new AgentChannelRefusal('The server’s sentence.', code, 400), FALLBACK);
      expect(said.message).toBe('');
      expect(defined(said.key ?? '')).toBe(true);
    }
  });

  test('anything else is shown as the server sent it', () => {
    expect(
      refusalSaid(new AgentChannelRefusal('Agent not found', null, 404), FALLBACK),
    ).toEqual({ key: null, message: 'Agent not found' });
    expect(
      refusalSaid(new AgentChannelRefusal('A new reason.', 'CHANNEL_NEW_CODE', 400), FALLBACK),
    ).toEqual({ key: null, message: 'A new reason.' });
  });

  test('a request that got no answer is told in this console’s words', () => {
    expect(refusalSaid(new AgentChannelRefusal('', null, null), FALLBACK)).toEqual({
      key: FALLBACK,
      message: '',
    });
    expect(defined(FALLBACK)).toBe(true);
  });
});

describe('every messenger has its sentences', () => {
  test('one key per step of its guide, and each key is defined', () => {
    for (const messenger of MESSENGERS) {
      const copy = MESSENGER_COPY[messenger.type];
      expect(copy.guide.length).toBe(messenger.guideSteps);
      for (const key of [
        copy.summary,
        ...copy.guide,
        copy.guideLink,
        copy.fieldLabel,
        copy.fieldMisshaped,
      ]) {
        expect(defined(key)).toBe(true);
      }
    }
  });
});
