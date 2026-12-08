import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Which page may talk to a public agent is decided by the api (CORS and the
 * socket handshake), typed in the admin console and read by the app's landing
 * page (RANCH-44). Three projects that cannot import from each other, one
 * rule: a copy that differs lets the console save what the api refuses.
 */
const root = resolve(import.meta.dir, '..');
const API = 'api/src/slices/agent/agent/domain/origin.ts';
const ADMIN = 'admin/slices/agent/agent/utils/origin.ts';
const APP = 'app/slices/agent/utils/origin.ts';

const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

describe('allowed origin rules', () => {
  test('api, admin and app carry the same text', () => {
    expect(read(ADMIN)).toBe(read(API));
    expect(read(APP)).toBe(read(API));
  });

  test('the rules import nothing', () => {
    expect(/^\s*import\s/m.test(read(API))).toBe(false);
  });
});
