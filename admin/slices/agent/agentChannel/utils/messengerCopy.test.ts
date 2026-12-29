import { describe, expect, test } from 'bun:test';
import { answerChangeWords, answersWords, willAnswerWords } from './messengerCopy';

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
