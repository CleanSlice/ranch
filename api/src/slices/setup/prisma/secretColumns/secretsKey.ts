import { isReleasedBuild } from '../../releasedBuild';
import { SECRETS_KEY_VERSION, type ISecretsKey } from './secretEnvelope';

/**
 * The key stored secrets are sealed with (RANCH-79, K3).
 *
 * `RANCH_SECRETS_KEY` is 32 random bytes in base64
 * (`openssl rand -base64 32`). It is opt-in: an installation that sets none
 * starts and keeps every stored secret as it is. Once a start has sealed
 * the database with a key, that key is the only thing that reads the stored
 * secrets back, so it is kept, and backed up somewhere the database backup
 * is not: a backup of both in one place protects nothing, and a lost key is
 * every stored secret lost.
 */
export const SECRETS_KEY_SETTING = 'RANCH_SECRETS_KEY';

/**
 * Every value this repository prints, or has printed, in the place of the
 * key. A released build refuses to start on any of them: a key that can be
 * read here seals nothing. A run from source takes it with a warning.
 *
 * Compared by the bytes, so every spelling of a value is the same value.
 * When a recipe, a doc or a test puts a literal where the key goes, the
 * literal is added here in the same change (`secretsKey.spec.ts` reads the
 * recipes and docs and fails on one that is not). No recipe prints one
 * today, which is why terraform checks the form of its `secrets_key` and
 * carries no copy of this list.
 */
export const PRINTED_SECRETS_KEYS: ReadonlyArray<{
  value: string;
  where: string;
}> = [
  {
    value: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    where:
      'thirty-two zero bytes: what an example or a test writes when it needs ' +
      'something of the right length',
  },
  {
    value: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
    where:
      'the characters 0123456789abcdef twice: the made-up key of ' +
      'scripts/unsealSecrets/run.spec.ts and of worked examples',
  },
];

const HOW_TO_MAKE_ONE =
  'A key is 32 random bytes in base64 (openssl rand -base64 32); keep a copy ' +
  'where the database backup is not ' +
  '(docs/operations/sealed-secrets.md).';

/** Thrown when `RANCH_SECRETS_KEY` is set to something no start may run on. */
export class SecretsKeyRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretsKeyRefusal';
  }
}

export interface ISecretsKeySetting {
  /** Null: no key is set, nothing is sealed and nothing sealed is opened. */
  key: ISecretsKey | null;
  /** For the log. Each names the setting and never its value. */
  warnings: string[];
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function decode(text: string): Buffer | null {
  if (BASE64.test(text)) return Buffer.from(text, 'base64');
  if (BASE64URL.test(text)) return Buffer.from(text, 'base64url');
  return null;
}

/**
 * The key this process may seal and open with, none, or a refusal.
 *
 * | `RANCH_SECRETS_KEY`   | run from source         | released build |
 * |-----------------------|-------------------------|----------------|
 * | missing or blank      | no key                  | no key         |
 * | not 32 bytes, base64  | refuses                 | refuses        |
 * | a printed value       | that key, with warning  | refuses        |
 * | private               | that key                | that key       |
 *
 * A value that is not a key refuses in both builds: taking it for "no key"
 * would leave an operator who has just set one with a database they believe
 * is sealed. Whether the database is sealed, and whether this is its key, is
 * asked of the database by the start check (`startChecks/sealedState`).
 * Pure: it reads `env` and nothing else, and the caller logs.
 */
export function resolveSecretsKey(env: {
  RANCH_SECRETS_KEY?: string | undefined;
  RANCH_VERSION?: string | undefined;
}): ISecretsKeySetting {
  const text = (env.RANCH_SECRETS_KEY ?? '').trim();
  if (!text) return { key: null, warnings: [] };

  const bytes = decode(text);
  if (!bytes || bytes.length !== 32) {
    throw new SecretsKeyRefusal(
      `${SECRETS_KEY_SETTING} is set, and it is not a key. ${HOW_TO_MAKE_ONE} If this database was sealed, set the key it was sealed with; if it never was, leave the variable out to start as before.`,
    );
  }

  const printed = PRINTED_SECRETS_KEYS.some((known) =>
    Buffer.from(known.value, 'base64').equals(bytes),
  );
  if (printed && isReleasedBuild(env)) {
    throw new SecretsKeyRefusal(
      `${SECRETS_KEY_SETTING} is a value printed in the Ranch repository, so anyone can open what it seals, and a released build does not start on it. ${HOW_TO_MAKE_ONE}`,
    );
  }

  return {
    key: { version: SECRETS_KEY_VERSION, bytes },
    warnings: printed
      ? [
          `${SECRETS_KEY_SETTING} is a value printed in the repository. That is for a run from source only; a released build refuses to start on it.`,
        ]
      : [],
  };
}
