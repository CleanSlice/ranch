import * as argon2 from '@node-rs/argon2';
import * as bcrypt from 'bcrypt';
import {
  PASSWORD_HASH_PARAMS,
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
} from './passwordHash';

/**
 * How a password is stored (RANCH-79): argon2id, with the parameters this
 * file reads back from the stored string. A hash made the older way (bcrypt)
 * is still checked the older way, and is the one thing `passwordNeedsRehash`
 * exists to point at.
 */

const PASSWORD = 'correct horse battery';

/** What an account created before this change carries. */
const olderHash = (plain: string): Promise<string> => bcrypt.hash(plain, 4);

describe('hashPassword', () => {
  it('stores argon2id with 19 MiB, 2 passes and 1 lane', async () => {
    const stored = await hashPassword(PASSWORD);

    expect(PASSWORD_HASH_PARAMS).toEqual({
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('salts: the same password is never stored twice the same way', async () => {
    const [a, b] = await Promise.all([
      hashPassword(PASSWORD),
      hashPassword(PASSWORD),
    ]);

    expect(a).not.toBe(b);
    expect(a).not.toContain(PASSWORD);
  });
});

describe('verifyPassword', () => {
  it('accepts the password a new hash was made from and no other', async () => {
    const stored = await hashPassword(PASSWORD);

    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
    expect(await verifyPassword(`${PASSWORD} `, stored)).toBe(false);
    expect(await verifyPassword('', stored)).toBe(false);
  });

  it('checks a hash made the older way the older way', async () => {
    const stored = await olderHash(PASSWORD);
    expect(stored).toMatch(/^\$2b\$/);

    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
    expect(await verifyPassword('another password', stored)).toBe(false);
  });

  it('accepts the $2a$ spelling of an older hash as it always did', async () => {
    const stored = `$2a$${(await olderHash(PASSWORD)).slice(4)}`;

    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
    expect(await verifyPassword('another password', stored)).toBe(false);
  });

  it.each([
    ['an empty value', ''],
    ['a value that is no hash', 'correct horse battery'],
    ['a cut argon2id string', '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA'],
    ['an argon2id prefix and nothing else', '$argon2id$'],
  ])('refuses %s without throwing', async (_what, stored) => {
    expect(await verifyPassword(PASSWORD, stored)).toBe(false);
  });
});

describe('passwordNeedsRehash', () => {
  it('is false for a hash made with the current parameters', async () => {
    expect(passwordNeedsRehash(await hashPassword(PASSWORD))).toBe(false);
  });

  it('is true for a hash made the older way', async () => {
    expect(passwordNeedsRehash(await olderHash(PASSWORD))).toBe(true);
  });

  it.each([
    ['less memory', { memoryCost: 8192 }],
    ['fewer passes', { timeCost: 1 }],
  ])('is true for argon2id with %s than now', async (_what, weaker) => {
    const stored = await argon2.hash(PASSWORD, {
      ...PASSWORD_HASH_PARAMS,
      ...weaker,
    });
    expect(stored).toMatch(/^\$argon2id\$/);

    expect(passwordNeedsRehash(stored)).toBe(true);
    // Weaker is still the owner's password: it signs in, then is rewritten.
    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
  });

  it('is false for argon2id with more than now: nothing is ever weakened', async () => {
    const stored = await argon2.hash(PASSWORD, {
      ...PASSWORD_HASH_PARAMS,
      memoryCost: PASSWORD_HASH_PARAMS.memoryCost * 2,
      timeCost: PASSWORD_HASH_PARAMS.timeCost + 1,
    });

    expect(passwordNeedsRehash(stored)).toBe(false);
  });

  it('is true for another argon2 variant', async () => {
    const stored = await argon2.hash(PASSWORD, {
      ...PASSWORD_HASH_PARAMS,
      algorithm: 1, // Argon2i
    });
    expect(stored).toMatch(/^\$argon2i\$/);

    expect(passwordNeedsRehash(stored)).toBe(true);
    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
  });
});

describe('the cost of one sign-in', () => {
  // The parameters are a price paid at every sign-in. A second is the bound
  // the change was accepted under; the real figure is tens of milliseconds.
  it('checks a current hash in under a second', async () => {
    const stored = await hashPassword(PASSWORD);

    const started = performance.now();
    await verifyPassword(PASSWORD, stored);

    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('checks an older hash and makes its replacement in under a second', async () => {
    // Cost 10 is what accounts created before this change were stored with.
    const stored = await bcrypt.hash(PASSWORD, 10);

    const started = performance.now();
    await verifyPassword(PASSWORD, stored);
    await hashPassword(PASSWORD);

    expect(performance.now() - started).toBeLessThan(1000);
  });
});
