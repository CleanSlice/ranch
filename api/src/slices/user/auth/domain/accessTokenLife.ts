/**
 * How long a console access token lives, in milliseconds, as the signer
 * reads `JWT_EXPIRES_IN` (RANCH-79).
 *
 * The value goes to the token library as a string, and the library reads a
 * string with the `ms` grammar: `15m`, `7d`, `1w`, `2 days`, `36h`, and a
 * bare number as milliseconds. This reads the same grammar, so that whoever
 * needs the real life of a token (the memory of ended sessions, which must
 * outlast every token of a session it ended) gets what the signer will do
 * and not a guess. One installation runs on 7 days where the default is 15
 * minutes: the difference is the whole point.
 *
 * `null` for a value the grammar does not take. The signer refuses such a
 * value too, so no token is issued under it; the caller decides what to
 * assume.
 */
export const DEFAULT_ACCESS_TOKEN_LIFE = '15m';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const YEAR = 365.25 * DAY;

const TIMESPAN =
  /^(-?(?:\d+)?\.?\d+) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i;

function unitMs(unit: string): number {
  switch (unit) {
    case 'years':
    case 'year':
    case 'yrs':
    case 'yr':
    case 'y':
      return YEAR;
    case 'weeks':
    case 'week':
    case 'w':
      return WEEK;
    case 'days':
    case 'day':
    case 'd':
      return DAY;
    case 'hours':
    case 'hour':
    case 'hrs':
    case 'hr':
    case 'h':
      return HOUR;
    case 'minutes':
    case 'minute':
    case 'mins':
    case 'min':
    case 'm':
      return MINUTE;
    case 'seconds':
    case 'second':
    case 'secs':
    case 'sec':
    case 's':
      return SECOND;
    default:
      return 1;
  }
}

/** A timespan in the signer's grammar, in milliseconds; null when it is none. */
export function timespanMs(value: string): number | null {
  const text = String(value);
  if (text.length === 0 || text.length > 100) return null;
  const match = TIMESPAN.exec(text);
  if (!match) return null;
  const amount = parseFloat(match[1]);
  const ms = amount * unitMs((match[2] ?? 'ms').toLowerCase());
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * The life of an access token under this configuration: `JWT_EXPIRES_IN`,
 * or 15 minutes when it is not set. Null when it is set to something the
 * signer cannot read.
 */
export function accessTokenLifeMs(
  configured: string | null | undefined,
): number | null {
  const raw = typeof configured === 'string' ? configured.trim() : '';
  return timespanMs(raw === '' ? DEFAULT_ACCESS_TOKEN_LIFE : raw);
}
