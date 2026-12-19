import { isReleasedBuild } from '../releasedBuild';

/**
 * The signing secret of a run from source (RANCH-79).
 *
 * `JWT_SECRET` signs every token the API issues: console sessions, agent
 * service tokens, embed and extension tokens, open links. This value is in a
 * public repository, so whoever reads it can sign any of them. It exists so
 * that a checkout starts with no configuration, and it is spelled out in
 * this file only under `api/src` (`ranchJwtOptions.scan.spec.ts` holds that).
 * The recipes of a local run carry the same value so that the local browser
 * pool checks the links the local API signs: `api/.env.example` and
 * `api/docker-compose.yml`.
 */
export const DEVELOPMENT_SIGNING_SECRET = 'dev-secret-change-me';

/**
 * Every value this repository prints, or has printed, in the place of the
 * signing secret. A released build refuses to start on any of them: a value
 * that can be read here signs nothing anyone can trust, whatever its length.
 *
 * Why one list: the refusal is only as good as its memory. A value stays here
 * after the file that printed it changes, because the git history and every
 * fork still show it. When a recipe, a doc or a test puts a new literal where
 * `JWT_SECRET` goes, the literal is added here in the same change.
 */
export const PRINTED_SIGNING_SECRETS: ReadonlyArray<{
  value: string;
  where: string;
}> = [
  {
    value: DEVELOPMENT_SIGNING_SECRET,
    where:
      'the development value: api/.env.example, api/docker-compose.yml, ' +
      'k8s/browser-pool-image (README.md, verify-vnc.mjs), and until RANCH-79 ' +
      'the fallback of all five token modules',
  },
  {
    value: 'bridle-dev-secret',
    where:
      'an earlier fallback of the hub’s token module; still printed in ' +
      'specs/012-jwt-token-refresh/research.md and in the history',
  },
  {
    value: 'ranch-dev-secret',
    where:
      'an earlier fallback of the browser and integration token modules; ' +
      'still printed in specs/012-jwt-token-refresh/research.md and in the ' +
      'history',
  },
  {
    value: 'generate-with: openssl rand -hex 32',
    where:
      'the placeholder terraform.tfvars.example carried as jwt_secret until ' +
      'RANCH-79, which terraform applied as it stood',
  },
  {
    value: 'MARKER-281-jwt',
    where:
      'the JWT_SECRET of the fixture environment in ' +
      'paddock/evaluation/data/paddockRunner.sandbox.spec.ts',
  },
  {
    value: 'test',
    where: 'the secret several specs build their token service with',
  },
  {
    value: 'a2a-test',
    where: 'the secret the agent-to-agent specs build their token service with',
  },
  {
    value: 'handover-test-secret',
    where: 'agent/peer/domain/handover.spec.ts',
  },
  {
    value: 'acting-party-test-secret',
    where: 'user/auth/domain/__fixtures__/actingParty.ts',
  },
  {
    value: 'not-ours',
    where:
      'the foreign secret of a forged token in ' +
      'agent/peer/domain/a2a.server.service.spec.ts',
  },
  {
    value: 'not-the-api-secret',
    where:
      'the foreign secret of a forged token in ' +
      'user/auth/domain/actingToken.spec.ts',
  },
];

/**
 * Below this many characters a private secret is reported, and never
 * refused. A refused start is an outage for an installation that upgrades,
 * so only what makes the secret public refuses: missing, blank, or printed.
 * 32 characters is what `openssl rand -hex 16` gives; the recipes generate 64.
 */
export const SIGNING_SECRET_ADVISED_LENGTH = 32;

const HOW_TO_MAKE_ONE =
  'Generate a private one (openssl rand -hex 32), set it as JWT_SECRET for ' +
  'the API and for the browser pool, and start again. Tokens signed before ' +
  'the change stop working, so restart the agents after the API ' +
  '(docs/operations/secret-rotation.md, "The signing secret").';

/** Thrown for a released build that has no private signing secret. */
export class SigningSecretRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigningSecretRefusal';
  }
}

export interface ISigningSecret {
  /** What tokens are signed and checked with, exactly as it was set. */
  secret: string;
  /** A private secret shorter than `SIGNING_SECRET_ADVISED_LENGTH`. */
  short: boolean;
  /** For the log. Each names the setting and never its value. */
  warnings: string[];
}

function isPrinted(value: string): boolean {
  const trimmed = value.trim();
  return PRINTED_SIGNING_SECRETS.some((printed) => printed.value === trimmed);
}

/**
 * The signing secret this process may run on, or a refusal.
 *
 * | `JWT_SECRET`      | run from source            | released build |
 * |-------------------|----------------------------|----------------|
 * | missing or blank  | development value, warning | refuses        |
 * | a printed value   | that value, warning        | refuses        |
 * | private           | that value                 | that value     |
 *
 * A private value is used as it was set, spaces included, so the tokens it
 * has signed keep verifying; the browser pool reads the same variable
 * untouched. Pure: it reads `env` and nothing else, and the caller logs.
 */
export function resolveSigningSecret(env: {
  JWT_SECRET?: string | undefined;
  RANCH_VERSION?: string | undefined;
}): ISigningSecret {
  const value = env.JWT_SECRET ?? '';
  const released = isReleasedBuild(env);

  if (!value.trim()) {
    if (released) {
      throw new SigningSecretRefusal(
        `JWT_SECRET is not set, and a released build does not start without a private signing secret. ${HOW_TO_MAKE_ONE}`,
      );
    }
    return {
      secret: DEVELOPMENT_SIGNING_SECRET,
      short: false,
      warnings: [
        'JWT_SECRET is not set: tokens are signed with the development value printed in the repository. That is for a run from source only; a released build refuses to start without a private secret.',
      ],
    };
  }

  if (isPrinted(value)) {
    if (released) {
      throw new SigningSecretRefusal(
        `JWT_SECRET is a value printed in the Ranch repository, so anyone can sign tokens with it, and a released build does not start on it. ${HOW_TO_MAKE_ONE}`,
      );
    }
    return {
      secret: value,
      short: false,
      warnings: [
        'JWT_SECRET is a value printed in the repository. That is for a run from source only; a released build refuses to start on it.',
      ],
    };
  }

  const short = value.length < SIGNING_SECRET_ADVISED_LENGTH;
  return {
    secret: value,
    short,
    warnings: short
      ? [
          `JWT_SECRET is shorter than ${SIGNING_SECRET_ADVISED_LENGTH} characters. The API starts; replace it with a generated one (openssl rand -hex 32) when the tokens it signed can be re-issued.`,
        ]
      : [],
  };
}
