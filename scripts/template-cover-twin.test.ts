import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * A template has one drawn cover in both consoles (RANCH-117). `admin` and
 * `app` cannot import from each other, so each carries a copy, and the use
 * cases are declared a third time by the API, which decides what is accepted.
 */
const root = resolve(import.meta.dir, '..');
const ADMIN = 'admin/slices/agent/template';
const APP = 'app/slices/template';
const API = 'api/src/slices/agent/template/domain/template.types.ts';
const COVER = 'utils/templateCover.ts';

const read = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

function useCases(path: string): string[] {
  const body = /export const TEMPLATE_USE_CASES = \[([^\]]*)\]/.exec(read(path))?.[1] ?? '';
  return [...body.matchAll(/'([a-z]+)'/g)].map((match) => match[1]!);
}

describe('template cover twins', () => {
  test.each([COVER, 'utils/templateCover.test.ts', 'components/template/Cover.vue'])(
    `${ADMIN} and ${APP} carry the same %s; when they differ, copy one over the other`,
    (file) => {
      expect(read(`${APP}/${file}`)).toBe(read(`${ADMIN}/${file}`));
    },
  );

  test('the cover depends on the template alone', () => {
    const source = read(`${ADMIN}/${COVER}`);
    expect(/^\s*import\s|Math\.random|\bDate\b/m.test(source)).toBe(false);
  });

  test('the use cases and their order are the API’s', () => {
    expect(useCases(API).length).toBe(10);
    expect(useCases(`${ADMIN}/${COVER}`)).toEqual(useCases(API));
  });
});
