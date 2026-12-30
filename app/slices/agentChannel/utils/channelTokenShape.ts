/**
 * The shape of a Telegram bot token: the bot's number, a colon, then 30 to
 * 128 letters, digits, hyphens or underscores. Telegram issues 35 after
 * the colon today and documents no length; 30 leaves room for a shorter one
 * and still refuses a half-pasted token, and 128 leaves room for a longer
 * one and keeps a pasted megabyte out of an address. The number has eight to
 * ten digits today; six to sixteen is what the error-report mask looks for
 * (`sentry.rules.ts`), so nothing that is stored escapes it.
 *
 * This file has no imports: the consoles hold the same text, and a test
 * compares the copies.
 */
export const CHANNEL_TOKEN_PATTERN = /^\d{6,16}:[A-Za-z0-9_-]{30,128}$/;

/**
 * Whether `value` is shaped like a bot token. It says nothing about whether
 * Telegram accepts it: that is asked of Telegram, by the API.
 */
export function isChannelTokenShape(value: unknown): boolean {
  return typeof value === 'string' && CHANNEL_TOKEN_PATTERN.test(value);
}
