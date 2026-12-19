import { randomBytes } from 'node:crypto';
import {
  DEVELOPMENT_SIGNING_SECRET,
  PRINTED_SIGNING_SECRETS,
  SIGNING_SECRET_ADVISED_LENGTH,
  SigningSecretRefusal,
  resolveSigningSecret,
} from './signingSecret';

const RELEASED = { RANCH_VERSION: '0.3.171' };
/**
 * Private means printed nowhere, this file included: made at run time, 48
 * characters.
 */
const PRIVATE = randomBytes(24).toString('hex');
const refusalOf = (env: Record<string, string | undefined>): Error => {
  try {
    resolveSigningSecret(env);
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected a refusal');
};

describe('resolveSigningSecret', () => {
  describe('a released build', () => {
    it.each([
      ['missing', {}],
      ['undefined', { JWT_SECRET: undefined }],
      ['empty', { JWT_SECRET: '' }],
      ['blank', { JWT_SECRET: '   ' }],
    ])('refuses to start when JWT_SECRET is %s', (_case, env) => {
      const refusal = refusalOf({ ...RELEASED, ...env });
      expect(refusal).toBeInstanceOf(SigningSecretRefusal);
      expect(refusal.message).toContain('JWT_SECRET');
      expect(refusal.message).toContain('openssl rand');
      expect(refusal.message).not.toContain('\n');
    });

    it.each(PRINTED_SIGNING_SECRETS.map((printed) => [printed.value]))(
      'refuses to start on a value printed in the repository: %s',
      (value) => {
        const refusal = refusalOf({ ...RELEASED, JWT_SECRET: value });
        expect(refusal).toBeInstanceOf(SigningSecretRefusal);
        expect(refusal.message).toContain('JWT_SECRET');
        expect(refusal.message).toContain('openssl rand');
        // The line goes to a log: it names the setting and never the value.
        expect(refusal.message).not.toContain(value);
        expect(refusal.message).not.toContain('\n');
      },
    );

    it('refuses a printed value with spaces around it', () => {
      expect(
        refusalOf({
          ...RELEASED,
          JWT_SECRET: ` ${DEVELOPMENT_SIGNING_SECRET}\n`,
        }),
      ).toBeInstanceOf(SigningSecretRefusal);
    });

    it('refuses the image built without a version too (RANCH_VERSION=dev)', () => {
      expect(refusalOf({ RANCH_VERSION: 'dev' })).toBeInstanceOf(
        SigningSecretRefusal,
      );
      expect(
        refusalOf({
          RANCH_VERSION: 'dev',
          JWT_SECRET: DEVELOPMENT_SIGNING_SECRET,
        }),
      ).toBeInstanceOf(SigningSecretRefusal);
    });

    it('starts on a private secret, as it is, with nothing to say', () => {
      expect(
        resolveSigningSecret({ ...RELEASED, JWT_SECRET: PRIVATE }),
      ).toEqual({ secret: PRIVATE, short: false, warnings: [] });
    });

    it('starts on a short private secret and says so once: length never refuses', () => {
      const short = randomBytes(6).toString('hex');
      expect(short.length).toBeLessThan(SIGNING_SECRET_ADVISED_LENGTH);

      const resolved = resolveSigningSecret({ ...RELEASED, JWT_SECRET: short });
      expect(resolved.secret).toBe(short);
      expect(resolved.short).toBe(true);
      expect(resolved.warnings).toHaveLength(1);
      expect(resolved.warnings[0]).toContain('JWT_SECRET');
      expect(resolved.warnings[0]).not.toContain(short);
    });

    it('does not trim a private secret: the tokens it signed must keep verifying', () => {
      const padded = ` ${PRIVATE} `;
      expect(
        resolveSigningSecret({ ...RELEASED, JWT_SECRET: padded }).secret,
      ).toBe(padded);
    });
  });

  describe('a run from source', () => {
    it.each([
      ['missing', {}],
      ['empty', { JWT_SECRET: '' }],
      ['blank', { JWT_SECRET: '  ' }],
      ['blank version', { RANCH_VERSION: ' ' }],
    ])(
      'signs with the development value and one warning when JWT_SECRET is %s',
      (_case, env) => {
        const resolved = resolveSigningSecret(env);
        expect(resolved.secret).toBe(DEVELOPMENT_SIGNING_SECRET);
        expect(resolved.short).toBe(false);
        expect(resolved.warnings).toHaveLength(1);
        expect(resolved.warnings[0]).toContain('JWT_SECRET');
        expect(resolved.warnings[0]).not.toContain(DEVELOPMENT_SIGNING_SECRET);
      },
    );

    it('keeps a printed value that was set, with one warning', () => {
      const resolved = resolveSigningSecret({
        JWT_SECRET: DEVELOPMENT_SIGNING_SECRET,
      });
      expect(resolved.secret).toBe(DEVELOPMENT_SIGNING_SECRET);
      expect(resolved.warnings).toHaveLength(1);
    });

    it('uses a private secret without a word', () => {
      expect(resolveSigningSecret({ JWT_SECRET: PRIVATE })).toEqual({
        secret: PRIVATE,
        short: false,
        warnings: [],
      });
    });
  });

  describe('the list of printed values', () => {
    it('holds the development value and says where each value is printed', () => {
      const values = PRINTED_SIGNING_SECRETS.map((printed) => printed.value);
      expect(values).toContain(DEVELOPMENT_SIGNING_SECRET);
      expect(new Set(values).size).toBe(values.length);
      for (const printed of PRINTED_SIGNING_SECRETS) {
        expect(printed.value.trim()).toBe(printed.value);
        expect(printed.where.length).toBeGreaterThan(10);
      }
    });
  });
});
