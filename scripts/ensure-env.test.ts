import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ensureEnv } from './ensure-env.mjs';

function withDir(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'ranch-env-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('ensureEnv (RANCH-30)', () => {
  test('a fresh clone gets .env from the example', () => {
    withDir((dir) => {
      writeFileSync(join(dir, '.env.example'), 'PORT=3333\n');
      expect(ensureEnv(dir)).toBe('created');
      expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('PORT=3333\n');
    });
  });

  test('an existing .env is never overwritten', () => {
    withDir((dir) => {
      writeFileSync(join(dir, '.env.example'), 'PORT=3333\n');
      writeFileSync(join(dir, '.env'), 'PORT=4000\n');
      expect(ensureEnv(dir)).toBe('kept');
      expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('PORT=4000\n');
    });
  });

  test('no example: nothing is created, and it says so', () => {
    withDir((dir) => {
      expect(ensureEnv(dir)).toBe('no-example');
    });
  });
});

// The example's signing secret is printed in a public repository. A fresh
// clone gets one of its own instead, so a quick install never signs tokens
// with a value anyone can read.
describe('ensureEnv writes a signing secret of its own (RANCH-79)', () => {
  const EXAMPLE = [
    '# local defaults',
    'PORT=3333',
    'JWT_SECRET=value-printed-in-the-example',
    'JWT_EXPIRES_IN=15m',
    '',
  ].join('\n');

  const secretOf = (text: string) =>
    text
      .split('\n')
      .find((line) => line.startsWith('JWT_SECRET='))
      ?.slice('JWT_SECRET='.length);

  test('the created .env holds a generated JWT_SECRET, not the example’s', () => {
    withDir((dir) => {
      writeFileSync(join(dir, '.env.example'), EXAMPLE);
      expect(ensureEnv(dir)).toBe('created');
      const secret = secretOf(readFileSync(join(dir, '.env'), 'utf8'));
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  test('every other line is copied as it is', () => {
    withDir((dir) => {
      writeFileSync(join(dir, '.env.example'), EXAMPLE);
      ensureEnv(dir);
      const created = readFileSync(join(dir, '.env'), 'utf8').split('\n');
      const example = EXAMPLE.split('\n');
      expect(created.length).toBe(example.length);
      expect(created.filter((line) => !line.startsWith('JWT_SECRET='))).toEqual(
        example.filter((line) => !line.startsWith('JWT_SECRET=')),
      );
    });
  });

  test('two fresh clones get two different secrets', () => {
    const secrets: (string | undefined)[] = [];
    for (let i = 0; i < 2; i += 1) {
      withDir((dir) => {
        writeFileSync(join(dir, '.env.example'), EXAMPLE);
        ensureEnv(dir);
        secrets.push(secretOf(readFileSync(join(dir, '.env'), 'utf8')));
      });
    }
    expect(secrets[0]).toBeDefined();
    expect(secrets[0]).not.toBe(secrets[1]);
  });

  test('Windows line endings are kept', () => {
    withDir((dir) => {
      writeFileSync(
        join(dir, '.env.example'),
        'PORT=3333\r\nJWT_SECRET=value-printed-in-the-example\r\nJWT_EXPIRES_IN=15m\r\n',
      );
      ensureEnv(dir);
      expect(readFileSync(join(dir, '.env'), 'utf8')).toMatch(
        /^PORT=3333\r\nJWT_SECRET=[0-9a-f]{64}\r\nJWT_EXPIRES_IN=15m\r\n$/,
      );
    });
  });

  test('a commented-out or differently named line is left alone', () => {
    withDir((dir) => {
      const example = '# JWT_SECRET=example\nMY_JWT_SECRET=keep\nPORT=1\n';
      writeFileSync(join(dir, '.env.example'), example);
      ensureEnv(dir);
      expect(readFileSync(join(dir, '.env'), 'utf8')).toBe(example);
    });
  });

  test('an existing .env keeps its secret', () => {
    withDir((dir) => {
      writeFileSync(join(dir, '.env.example'), EXAMPLE);
      writeFileSync(join(dir, '.env'), 'JWT_SECRET=mine\n');
      expect(ensureEnv(dir)).toBe('kept');
      expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('JWT_SECRET=mine\n');
    });
  });
});
