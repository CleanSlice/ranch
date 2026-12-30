import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * What a bot token looks like is decided by the api, which refuses a save
 * that is not shaped like one, and read by a console's form before it sends
 * anything (RANCH-126). Projects that cannot import from each other, one
 * rule: a copy that differs lets the form offer a save the api refuses, or
 * hold back one it would take.
 *
 * The list of messengers is the consoles' alone: each draws one row and one
 * step per entry, and a copy that differs offers a messenger in one console
 * that the other does not know.
 */
const root = resolve(import.meta.dir, '..');
const API = 'api/src/slices/agent/agentChannel/domain/channelTokenShape.ts';
const COPIES = [
  'admin/slices/agent/agentChannel/utils/channelTokenShape.ts',
  'app/slices/agentChannel/utils/channelTokenShape.ts',
];
const MESSENGERS_ADMIN = 'admin/slices/agent/agentChannel/utils/messengers.ts';
const MESSENGERS_APP = 'app/slices/agentChannel/utils/messengers.ts';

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

describe('the list of messengers', () => {
  test('admin and app carry the same text', () => {
    expect(read(MESSENGERS_APP)).toBe(read(MESSENGERS_ADMIN));
  });

  test('the list imports nothing', () => {
    expect(/^\s*import\s/m.test(read(MESSENGERS_ADMIN))).toBe(false);
  });
});
