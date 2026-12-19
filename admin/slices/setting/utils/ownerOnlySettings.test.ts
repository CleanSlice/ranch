import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OWNER_ONLY_SETTING_GROUPS,
  OWNER_ONLY_SETTING_KEYS,
  isOwnerOnlySetting,
  settingLockedFor,
} from './ownerOnlySettings';
import { STORAGE_FIELDS } from './storageFields';

const apiTable = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../api/src/slices/setting/domain/ownerOnlySettings.ts',
  ),
  'utf8',
);

/** The body of one exported or local constant of the API's file. */
function bodyOf(declaration: string, closing: string): string {
  const start = apiTable.indexOf(declaration);
  expect(start > -1).toBe(true);
  const end = apiTable.indexOf(closing, start);
  expect(end > start).toBe(true);
  return apiTable.slice(start, end);
}

describe('the console’s list of Owner-only settings', () => {
  test('is the API’s table, key for key', () => {
    const entries = bodyOf('const OWNER_ONLY_ENTRIES', '\n};');
    const keys = [...entries.matchAll(/^ {2}'([a-z_]+\.[a-z0-9_]+)': \{/gm)].map((m) => m[1]);
    expect(keys.length > 0).toBe(true);
    expect([...OWNER_ONLY_SETTING_KEYS]).toEqual(keys as string[]);
  });

  test('has the API’s Owner-only groups', () => {
    const groups = bodyOf('export const OWNER_ONLY_SETTING_GROUPS', ';');
    const names = [...groups.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...OWNER_ONLY_SETTING_GROUPS]).toEqual(names as string[]);
  });
});

describe('isOwnerOnlySetting', () => {
  test('a listed key and a key of a listed group', () => {
    expect(isOwnerOnlySetting('auth', 'registration_enabled')).toBe(true);
    expect(isOwnerOnlySetting('integrations', 's3_bucket')).toBe(true);
    expect(isOwnerOnlySetting('rancher', 'seeded_hash')).toBe(true);
    expect(isOwnerOnlySetting(' Integrations ', 'S3_BUCKET')).toBe(true);
  });

  test('not what an Admin still writes', () => {
    expect(isOwnerOnlySetting('integrations', 'bridle_api_key')).toBe(false);
    expect(isOwnerOnlySetting('knowledge', 'api_key')).toBe(false);
    expect(isOwnerOnlySetting('knowledge', 'enabled')).toBe(false);
    expect(isOwnerOnlySetting('integrations', 'github_token')).toBe(false);
  });

  test('every storage setting of the Storage page and of setup', () => {
    expect(STORAGE_FIELDS.every((f) => isOwnerOnlySetting(f.group, f.name))).toBe(true);
  });
});

describe('settingLockedFor', () => {
  test('never for the Owner', () => {
    expect(settingLockedFor('Owner', 'integrations', 's3_bucket')).toBe(false);
    expect(settingLockedFor('Owner', 'auth', 'registration_enabled')).toBe(false);
  });

  test('for an Admin, and for a viewer whose role is not known', () => {
    expect(settingLockedFor('Admin', 'integrations', 's3_bucket')).toBe(true);
    expect(settingLockedFor(undefined, 'integrations', 's3_bucket')).toBe(true);
    expect(settingLockedFor(null, 'auth', 'registration_enabled')).toBe(true);
  });

  test('an Admin’s own settings stay open', () => {
    expect(settingLockedFor('Admin', 'integrations', 'bridle_api_key')).toBe(false);
    expect(settingLockedFor('Admin', 'knowledge', 'api_key')).toBe(false);
  });
});
