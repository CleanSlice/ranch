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
