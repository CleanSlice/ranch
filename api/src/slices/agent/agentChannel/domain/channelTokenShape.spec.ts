import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHANNEL_TOKEN_PATTERN,
  isChannelTokenShape,
} from './channelTokenShape';

const FILLER = 'A'.repeat(35);

describe('the shape of a bot token', () => {
  it.each([
    ['the length Telegram issues today', `123456789:${FILLER}`],
    ['thirty after the colon', `123456:${'a'.repeat(30)}`],
    ['128 after the colon', `123456:${'a'.repeat(128)}`],
    ['six digits before the colon', `123456:${FILLER}`],
    ['sixteen digits before the colon', `${'1'.repeat(16)}:${FILLER}`],
    ['hyphens and underscores', `987654321:AAAA-BBBB_CCCC-DDDD_EEEE-FFFF_0123`],
  ])('accepts %s', (_what, token) => {
    expect(isChannelTokenShape(token)).toBe(true);
  });

  it.each([
    ['nothing', ''],
    ['a half-pasted token', `123456789:${'A'.repeat(29)}`],
    ['129 after the colon', `123456:${'a'.repeat(129)}`],
    ['no colon', `123456789${FILLER}`],
    ['letters before the colon', `bot123:${FILLER}`],
    ['nothing before the colon', `:${FILLER}`],
    ['five digits before the colon', `12345:${FILLER}`],
    ['seventeen digits before the colon', `${'1'.repeat(17)}:${FILLER}`],
    ['a space around it', ` 123456789:${FILLER}`],
    ['a line break after it', `123456789:${FILLER}\n`],
    ['the word bot in front, as the address has it', `bot123456789:${FILLER}`],
    ['a path', `123456789:${'A'.repeat(30)}/../getMe`],
    ['a second colon', `123456789:${FILLER}:more`],
  ])('refuses %s', (_what, token) => {
    expect(isChannelTokenShape(token)).toBe(false);
  });

  it.each([[undefined], [null], [123456789], [{}], [[`1:${FILLER}`]]])(
    'refuses what is not text: %p',
    (value) => {
      expect(isChannelTokenShape(value)).toBe(false);
    },
  );

  it('is anchored at both ends, so a token inside other text is not one', () => {
    expect(CHANNEL_TOKEN_PATTERN.source.startsWith('^')).toBe(true);
    expect(CHANNEL_TOKEN_PATTERN.source.endsWith('$')).toBe(true);
    expect(CHANNEL_TOKEN_PATTERN.flags).toBe('');
  });

  it('imports nothing: the consoles hold the same text', () => {
    const source = readFileSync(
      join(__dirname, 'channelTokenShape.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/^\s*import\s|\brequire\(|\bfrom\s+['"]/m);
  });
});
