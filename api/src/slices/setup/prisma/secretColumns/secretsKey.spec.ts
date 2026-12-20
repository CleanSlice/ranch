import { randomBytes } from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import {
  PRINTED_SECRETS_KEYS,
  SECRETS_KEY_SETTING,
  SecretsKeyRefusal,
  resolveSecretsKey,
} from './secretsKey';

const RELEASED = { RANCH_VERSION: '0.3.184' };
/** Private means printed nowhere, this file included: made at run time. */
const PRIVATE = randomBytes(32);

const refusalOf = (env: Record<string, string | undefined>): Error => {
  try {
    resolveSecretsKey(env);
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected a refusal');
};

describe('resolveSecretsKey', () => {
  it('names the setting', () => {
    expect(SECRETS_KEY_SETTING).toBe('RANCH_SECRETS_KEY');
  });

  it.each([
    ['missing', {}],
    ['undefined', { RANCH_SECRETS_KEY: undefined }],
    ['empty', { RANCH_SECRETS_KEY: '' }],
    ['blank', { RANCH_SECRETS_KEY: '  \n' }],
  ])(
    'holds no key and refuses nothing when the setting is %s, in either build',
    (_case, env) => {
      expect(resolveSecretsKey(env)).toEqual({ key: null, warnings: [] });
      expect(resolveSecretsKey({ ...RELEASED, ...env })).toEqual({
        key: null,
        warnings: [],
      });
    },
  );

  it.each([
    ['base64', PRIVATE.toString('base64')],
    ['base64 without padding', PRIVATE.toString('base64').replace(/=+$/, '')],
    ['base64url', PRIVATE.toString('base64url')],
    [
      'base64 with a line end, as a file gives it',
      `${PRIVATE.toString('base64')}\n`,
    ],
  ])('reads 32 bytes given as %s', (_case, value) => {
    for (const build of [{}, RELEASED]) {
      const { key, warnings } = resolveSecretsKey({
        ...build,
        RANCH_SECRETS_KEY: value,
      });
      expect(key?.bytes.equals(PRIVATE)).toBe(true);
      expect(key?.version).toBe(1);
      expect(warnings).toEqual([]);
    }
  });

  it.each([
    ['16 bytes', randomBytes(16).toString('base64')],
    ['33 bytes', randomBytes(33).toString('base64')],
    [
      '64 hex characters, which is not base64 of 32 bytes',
      randomBytes(32).toString('hex'),
    ],
    ['text that is not base64', 'not a key at all!'],
    [
      'base64 with something after it',
      `${randomBytes(32).toString('base64')} extra`,
    ],
  ])(
    'refuses %s in either build, naming the setting and not the value',
    (_case, value) => {
      for (const build of [{}, RELEASED]) {
        const refusal = refusalOf({ ...build, RANCH_SECRETS_KEY: value });
        expect(refusal).toBeInstanceOf(SecretsKeyRefusal);
        expect(refusal.message).toContain('RANCH_SECRETS_KEY');
        expect(refusal.message).toContain('openssl rand -base64 32');
        expect(refusal.message).not.toContain(value);
        expect(refusal.message).not.toContain('\n');
      }
    },
  );

  describe('a value printed in the repository', () => {
    it('is on the list at least once', () => {
      expect(PRINTED_SECRETS_KEYS.length).toBeGreaterThan(0);
      for (const printed of PRINTED_SECRETS_KEYS) {
        expect(Buffer.from(printed.value, 'base64').length).toBe(32);
        expect(printed.where.trim()).not.toBe('');
      }
    });

    it.each(PRINTED_SECRETS_KEYS.map((printed) => [printed.value]))(
      'is refused by a released build: %s',
      (value) => {
        const refusal = refusalOf({ ...RELEASED, RANCH_SECRETS_KEY: value });
        expect(refusal).toBeInstanceOf(SecretsKeyRefusal);
        expect(refusal.message).toContain('RANCH_SECRETS_KEY');
        expect(refusal.message).toContain('printed');
        expect(refusal.message).not.toContain(value);
        expect(refusal.message).not.toContain('\n');
      },
    );

    it('is refused in any spelling of the same bytes', () => {
      const bytes = Buffer.from(PRINTED_SECRETS_KEYS[0].value, 'base64');
      for (const value of [
        bytes.toString('base64url'),
        bytes.toString('base64').replace(/=+$/, ''),
        ` ${bytes.toString('base64')}\n`,
      ]) {
        expect(
          refusalOf({ ...RELEASED, RANCH_SECRETS_KEY: value }),
        ).toBeInstanceOf(SecretsKeyRefusal);
      }
    });

    it.each(PRINTED_SECRETS_KEYS.map((printed) => [printed.value]))(
      'is taken by a run from source, with a warning that names the setting: %s',
      (value) => {
        const { key, warnings } = resolveSecretsKey({
          RANCH_SECRETS_KEY: value,
        });
        expect(key?.bytes.length).toBe(32);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('RANCH_SECRETS_KEY');
        expect(warnings[0]).not.toContain(value);
      },
    );
  });
});

// ── No recipe, doc or example gives the key a value nobody listed ──────

const ROOT = join(__dirname, '..', '..', '..', '..', '..', '..');
const SCANNED = [
  'api/.env.example',
  'api/docker-compose.yml',
  'Makefile',
  'README.md',
  'k8s',
  'terraform',
  'docs',
  'scripts',
  '.github',
];
const SKIPPED = new Set(['node_modules', '.terraform', '.git']);

function textFiles(path: string): string[] {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return [];
  }
  if (stat.isFile()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
    SKIPPED.has(entry.name) ? [] : textFiles(join(path, entry.name)),
  );
}

describe('the key in recipes, docs and examples', () => {
  it('is never spelled out, unless the value is on the printed list', () => {
    const printed = new Set(
      PRINTED_SECRETS_KEYS.map((p) =>
        Buffer.from(p.value, 'base64').toString('hex'),
      ),
    );
    // 43 or 44 characters of either base64 alphabet: what 32 bytes look like.
    const KEY_SHAPED =
      /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{43}=?(?![A-Za-z0-9+/_=-])/g;
    const found: string[] = [];
    for (const path of SCANNED.flatMap((p) => textFiles(join(ROOT, p)))) {
      let text: string;
      try {
        text = readFileSync(path, 'utf8');
      } catch {
        continue;
      }
      text.split(/\r?\n/).forEach((line, index) => {
        if (!/RANCH_SECRETS_KEY|secrets_key/i.test(line)) return;
        for (const match of line.match(KEY_SHAPED) ?? []) {
          const bytes = Buffer.from(match, 'base64');
          if (bytes.length !== 32 || printed.has(bytes.toString('hex')))
            continue;
          found.push(
            `${relative(ROOT, path).split(sep).join('/')}:${index + 1}`,
          );
        }
      });
    }
    // A line named here gives RANCH_SECRETS_KEY a value. Take the value out
    // (say how to generate one instead), or add it to PRINTED_SECRETS_KEYS so
    // that a released build refuses to start on it.
    expect(found).toEqual([]);
  });
});
