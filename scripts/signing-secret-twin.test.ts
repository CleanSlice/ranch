import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The values this repository prints where the signing secret goes are refused
 * twice (RANCH-79): by the API at start, and by terraform at plan, before
 * anything is applied. Terraform cannot import the API's list, so it carries a
 * copy. A value added to one and not the other is a secret that terraform
 * applies and the API then refuses to start on.
 */
const root = resolve(import.meta.dir, '..');
const API = 'api/src/slices/setup/startChecks/signingSecret.ts';
const TERRAFORM = 'terraform/modules/apps/main.tf';

const read = (path: string) =>
  readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

function apiValues(): string[] {
  const source = read(API);
  const development = /DEVELOPMENT_SIGNING_SECRET = '([^']+)'/.exec(source);
  if (!development) throw new Error(`no development value in ${API}`);
  const list = source.slice(source.indexOf('PRINTED_SIGNING_SECRETS'));
  const values = [...list.matchAll(/^\s*value: (?:'([^']+)'|(\w+)),$/gm)].map(
    (match) => match[1] ?? development[1],
  );
  return values;
}

function terraformValues(): string[] {
  const source = read(TERRAFORM);
  const start = source.indexOf('!contains([');
  if (start < 0) throw new Error(`no printed-values list in ${TERRAFORM}`);
  const list = source.slice(start, source.indexOf(']', start));
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

describe('printed signing secrets', () => {
  test('the api names at least the development value', () => {
    expect(apiValues()).toContain('dev-secret-change-me');
    expect(apiValues().length).toBeGreaterThan(1);
  });

  test('terraform refuses the same values as the api', () => {
    expect(terraformValues().sort()).toEqual(apiValues().sort());
  });
});
