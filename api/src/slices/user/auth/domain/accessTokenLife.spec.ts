import { JwtService } from '@nestjs/jwt';
import { accessTokenLifeMs, timespanMs } from './accessTokenLife';

const MINUTE = 60_000;
const DAY = 86_400_000;

describe('accessTokenLifeMs — the life the signer gives a console token (RANCH-79)', () => {
  it('is 15 minutes when JWT_EXPIRES_IN is not set', () => {
    expect(accessTokenLifeMs(undefined)).toBe(15 * MINUTE);
    expect(accessTokenLifeMs(null)).toBe(15 * MINUTE);
    expect(accessTokenLifeMs('')).toBe(15 * MINUTE);
  });

  it('reads the value one installation runs on: 7 days', () => {
    expect(accessTokenLifeMs('7d')).toBe(7 * DAY);
  });

  it.each([
    ['15m', 15 * MINUTE],
    ['2h', 120 * MINUTE],
    ['90s', 90_000],
    ['1w', 7 * DAY],
    ['2 days', 2 * DAY],
    ['1 hour', 60 * MINUTE],
    ['36H', 36 * 60 * MINUTE],
    ['1.5h', 90 * MINUTE],
    ['1y', 365.25 * DAY],
    // A bare number in a string is milliseconds to the signer.
    ['60000', MINUTE],
  ])('reads %p as the signer does', (value, expected) => {
    expect(accessTokenLifeMs(value)).toBe(expected);
  });

  it.each(['soon', '7 fortnights', 'd7', '-1h', '0', '1h30m'])(
    'answers null for %p, which is no life at all',
    (value) => {
      expect(accessTokenLifeMs(value)).toBeNull();
    },
  );

  // The function exists to say what the signer will do. So ask the signer.
  it.each(['15m', '7d', '1w', '2 days', '36h', '45s'])(
    'agrees with the token library about %p',
    (value) => {
      const jwt = new JwtService({ secret: 'test' });
      const token = jwt.sign(
        { sub: 'user-1' },
        { expiresIn: value as `${number}d` },
      );
      const { iat, exp } = jwt.decode<{ iat: number; exp: number }>(token);

      expect((exp - iat) * 1000).toBe(timespanMs(value));
    },
  );
});
