import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Which stored bytes a browser may show is decided by the api, by the type
 * it sends them under, and again by each console, which turns an answer into
 * a blob address that keeps the type and drops every other header
 * (RANCH-79). Three projects that cannot import from each other, one list: a
 * console whose list is wider than the api's opens what the api meant to be
 * a download.
 */
const root = resolve(import.meta.dir, '..');
const API = 'api/src/slices/setup/browserContent/browserContent.ts';
const ADMIN = 'admin/slices/bridle/utils/viewableTypes.ts';
const APP = 'app/slices/bridle/utils/viewableTypes.ts';

const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

/** The quoted types of the list whose declaration starts with `marker`. */
function typesAfter(text: string, marker: string): string[] {
  const at = text.indexOf(marker);
  if (at < 0) return [];
  // The list opens at the first bracket that is followed by a quoted type,
  // which steps over the `[]` of a `string[]` annotation.
  const rest = text.slice(at);
  const open = rest.search(/\[\s*'/);
  if (open < 0) return [];
  const body = rest.slice(open, rest.indexOf(']', open));
  return [...body.matchAll(/'([a-z]+\/[a-z0-9.+-]+)'/g)].map((m) => m[1]);
}

describe('viewable types', () => {
  test('admin and app carry the same text', () => {
    expect(read(APP)).toBe(read(ADMIN));
  });

  test('the console list imports nothing', () => {
    expect(/^\s*import\s/m.test(read(ADMIN))).toBe(false);
  });

  test('the consoles show exactly what the api sends under its own type', () => {
    const api = typesAfter(read(API), 'export const INLINE_SAFE_TYPES');
    const consoleText = read(ADMIN);
    const document =
      /export const VIEWABLE_DOCUMENT_TYPE = '([^']+)'/.exec(consoleText)?.[1];
    const shown = [
      document,
      ...typesAfter(consoleText, 'export const VIEWABLE_IMAGE_TYPES'),
      ...typesAfter(consoleText, 'export const VIEWABLE_TEXT_TYPES'),
    ];
    expect(api.length).toBe(8);
    expect([...shown].sort()).toEqual([...api].sort());
  });
});
