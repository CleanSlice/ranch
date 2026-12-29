import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * What a bot token looks like is decided by the api, which refuses a save
 * that is not shaped like one, and read by a console's form before it sends
 * anything (RANCH-126). Projects that cannot import from each other, one
 * rule: a copy that differs lets the form offer a save the api refuses, or
 * hold back one it would take.
 */
const root = resolve(import.meta.dir, '..');
const API = 'api/src/slices/agent/agentChannel/domain/channelTokenShape.ts';
const COPIES = ['admin/slices/agent/agentChannel/utils/channelTokenShape.ts'];

const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

describe('the shape of a bot token', () => {
  test('the api and every console copy carry the same text', () => {
    for (const copy of COPIES) expect(read(copy)).toBe(read(API));
  });

  test('the shape imports nothing', () => {
    expect(/^\s*import\s/m.test(read(API))).toBe(false);
  });
});
