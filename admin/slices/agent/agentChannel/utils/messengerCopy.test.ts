import { describe, expect, test } from 'bun:test';
import {
  answerChangeWords,
  answersWords,
  disconnectWords,
  letInHowWords,
  willAnswerWords,
} from './messengerCopy';

const NEITHER = { shareLink: false, embed: false };
const LINK = 'share link';
const EMBED = 'embed';

describe('what a change of rule says before it is confirmed (RANCH-126, FR-024)', () => {
  test('an agent with neither an embed nor a share link is told of neither', () => {
    for (const rule of ['everyone', 'let_in'] as const) {
      const said = answerChangeWords(rule, NEITHER);
      expect(said.includes(LINK)).toBe(false);
      expect(said.includes(EMBED)).toBe(false);
    }
  });

  test('"everyone" says what it opens, and names the embed and the share link the agent has', () => {
    expect(answerChangeWords('everyone', NEITHER).startsWith('Anyone who finds the bot can talk to the agent.')).toBe(true);
    expect(answerChangeWords('everyone', { shareLink: false, embed: true }).endsWith('Its embed starts answering everyone too.')).toBe(true);
    expect(answerChangeWords('everyone', { shareLink: true, embed: false }).includes('Its embed')).toBe(false);
    expect(answerChangeWords('everyone', { shareLink: true, embed: true }).endsWith('are answered as everyone else is.')).toBe(true);
  });

  test('"only people let in" puts an embed’s visitors to the code and promises a share link’s none', () => {
    expect(
      answerChangeWords('let_in', { shareLink: false, embed: true }).endsWith(
        "Visitors of the agent's embed will be asked for a code as well.",
      ),
    ).toBe(true);
    expect(
      answerChangeWords('let_in', { shareLink: true, embed: false }).endsWith(
        "Visitors of the agent's share link are still answered, as guests with fewer tools: the link is what lets them in.",
      ),
    ).toBe(true);
  });
});

describe('what is said only where the agent’s runtime named messenger_access (RANCH-126, FR-026, FR-027)', () => {
  const HOW = 'A person who writes gets a code. Send that code to the agent in its chat to let them in.';
  const DISCONNECT = 'The bot stops answering. Admin chat IDs are kept for the next connection.';

  test('an older runtime is promised neither: a code goes to an administrator, and a disconnect forgets nobody', () => {
    expect(letInHowWords(false)).toBe(HOW);
    expect(disconnectWords(false)).toBe(DISCONNECT);
  });

  test('the row adds that a person who uses the agent in Ranch confirms their own chat', () => {
    expect(letInHowWords(true)).toBe(
      `${HOW} People who use this agent in Ranch can confirm their own chat the same way.`,
    );
  });

  test('the disconnect adds that people let in over the bot need a new code, and who stays', () => {
    expect(disconnectWords(true)).toBe(
      `${DISCONNECT} People let in over this bot will need a new code. A chat let in before the agent's runtime noted where it wrote from stays let in: take it out in data/access.json.`,
    );
  });
});

describe('who the bot answers, in words (RANCH-126)', () => {
  const answers = (over: object) => ({ rule: 'let_in' as const, alsoDecides: NEITHER, ...over });

  test('the row says what the agent’s store says now', () => {
    expect(answersWords(answers({}))).toBe('Only people let in');
    expect(answersWords(answers({ rule: 'everyone', chosen: 'let_in' }))).toBe('Everyone who writes');
    expect(answersWords(answers({ rule: 'other', runtimeName: 'allowlist' }))).toBe(
      "Set from the agent's chat: allowlist. Left as it is until you choose.",
    );
  });

  test('the dialog names the rule the bot will start with: a choice that waits wins', () => {
    expect(willAnswerWords(answers({}))).toBe('This agent answers only people let in.');
    expect(willAnswerWords(answers({ chosen: 'everyone' }))).toBe('This agent answers everyone who writes.');
    expect(willAnswerWords(answers({ rule: 'other', runtimeName: 'allowlist' }))).toBe(
      "This agent's rule was set from its chat: allowlist.",
    );
  });
});
