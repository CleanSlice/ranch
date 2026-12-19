import type { JwtModuleOptions } from '@nestjs/jwt';
import { resolveSigningSecret } from '#/setup/startChecks/signingSecret';

/** The one algorithm Ranch signs with and accepts. */
export const RANCH_JWT_ALGORITHM = 'HS256';

/** What a module may add: its expiry and the like, never the algorithm. */
export type RanchJwtSignOptionTypes = Omit<
  NonNullable<JwtModuleOptions['signOptions']>,
  'algorithm'
>;

/** `ConfigService`, or anything that answers for a variable by name. */
export interface ISigningConfig {
  get(key: string): unknown;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * The options of every token module (RANCH-79). A module registers with
 *
 *   JwtModule.registerAsync({
 *     imports: [ConfigModule],
 *     inject: [ConfigService],
 *     useFactory: (config: ConfigService) =>
 *       ranchJwtOptions(config, { expiresIn: '24h' }),
 *   })
 *
 * and states nothing else, so that two things are decided once:
 *
 * - **The secret.** `resolveSigningSecret` gives the configured one, the
 *   development value in a run from source, and throws in a released build
 *   that has none or a printed one. `main.ts` asks the same function before
 *   the module graph is built and stops with one readable line; the throw
 *   here holds for anything else that builds the graph.
 * - **The algorithm.** Tokens are signed HS256 and a check accepts HS256
 *   only. Without `verifyOptions.algorithms` the library accepts every HMAC
 *   variant for a string secret; naming one means a token's own header never
 *   chooses how it is checked. No call site passes options that widen this.
 *
 * The expiry stays the module's: console sessions, open links and extension
 * tokens live for different times. A plain function on purpose, so a spec
 * can build a `JwtService` from the same options.
 * `ranchJwtOptions.scan.spec.ts` fails on a registration that does not come
 * through here.
 */
export function ranchJwtOptions(
  config: ISigningConfig,
  signOptions: RanchJwtSignOptionTypes = {},
): JwtModuleOptions {
  const { secret } = resolveSigningSecret({
    JWT_SECRET: text(config.get('JWT_SECRET')),
    RANCH_VERSION: text(config.get('RANCH_VERSION')),
  });
  return {
    secret,
    signOptions: { ...signOptions, algorithm: RANCH_JWT_ALGORITHM },
    verifyOptions: { algorithms: [RANCH_JWT_ALGORITHM] },
  };
}
