import { randomBytes } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import {
  DEVELOPMENT_SIGNING_SECRET,
  SigningSecretRefusal,
} from '#/setup/startChecks/signingSecret';
import { RANCH_JWT_ALGORITHM, ranchJwtOptions } from './ranchJwtOptions';

/** Private means printed nowhere, this file included. */
const SECRET = randomBytes(24).toString('hex');

const config = (values: Record<string, string | undefined>) => ({
  get: (key: string) => values[key],
});

const base64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

const headerOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()) as {
    alg: string;
  };

describe('ranchJwtOptions', () => {
  it('pins the secret and one algorithm, for signing and for checking', () => {
    expect(ranchJwtOptions(config({ JWT_SECRET: SECRET }))).toEqual({
      secret: SECRET,
      signOptions: { algorithm: 'HS256' },
      verifyOptions: { algorithms: ['HS256'] },
    });
    expect(RANCH_JWT_ALGORITHM).toBe('HS256');
  });

  it('keeps the expiry a module asks for', () => {
    const options = ranchJwtOptions(config({ JWT_SECRET: SECRET }), {
      expiresIn: '24h',
    });
    expect(options.signOptions).toEqual({
      expiresIn: '24h',
      algorithm: 'HS256',
    });
  });

  it('does not let a module’s sign options move the algorithm', () => {
    const options = ranchJwtOptions(config({ JWT_SECRET: SECRET }), {
      expiresIn: '24h',
      algorithm: 'HS512',
    } as never);
    expect(options.signOptions?.algorithm).toBe('HS256');
  });

  it('signs with the development value in a run from source that has no secret', () => {
    expect(ranchJwtOptions(config({})).secret).toBe(DEVELOPMENT_SIGNING_SECRET);
  });

  it('refuses in a released build without a private secret, whatever built the module graph', () => {
    expect(() => ranchJwtOptions(config({ RANCH_VERSION: '0.3.171' }))).toThrow(
      SigningSecretRefusal,
    );
    expect(() =>
      ranchJwtOptions(
        config({
          RANCH_VERSION: '0.3.171',
          JWT_SECRET: DEVELOPMENT_SIGNING_SECRET,
        }),
      ),
    ).toThrow(SigningSecretRefusal);
  });

  describe('a token service built from the options', () => {
    const jwt = new JwtService(
      ranchJwtOptions(config({ JWT_SECRET: SECRET }), { expiresIn: '15m' }),
    );

    it('signs HS256 and accepts its own token', () => {
      const token = jwt.sign({ sub: 'user-1' });
      expect(headerOf(token).alg).toBe('HS256');
      expect(jwt.verify<{ sub: string }>(token).sub).toBe('user-1');
    });

    it.each(['HS384', 'HS512'] as const)(
      'refuses a token signed %s with the same secret',
      (algorithm) => {
        const other = new JwtService({
          secret: SECRET,
          signOptions: { algorithm },
        });
        const token = other.sign({ sub: 'user-1' });
        expect(headerOf(token).alg).toBe(algorithm);
        // The token is good in every other respect: a service that names no
        // algorithm takes it.
        expect(
          new JwtService({ secret: SECRET }).verify<{ sub: string }>(token).sub,
        ).toBe('user-1');

        expect(() => jwt.verify(token)).toThrow('invalid algorithm');
      },
    );

    it('refuses a token that names no signing method (alg: none)', () => {
      const unsigned = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({
        sub: 'user-1',
        exp: Math.floor(Date.now() / 1000) + 600,
      })}.`;
      expect(() => jwt.verify(unsigned)).toThrow();
    });

    it('refuses a token signed with another secret', () => {
      const forged = new JwtService({
        secret: randomBytes(24).toString('hex'),
      }).sign({ sub: 'user-1' });
      expect(() => jwt.verify(forged)).toThrow('invalid signature');
    });

    it('a call that only sets an expiry still signs HS256', async () => {
      const token = await jwt.signAsync({ sub: 'agent:a' }, { expiresIn: 60 });
      expect(headerOf(token).alg).toBe('HS256');
      await expect(jwt.verifyAsync(token)).resolves.toMatchObject({
        sub: 'agent:a',
      });
    });
  });
});
