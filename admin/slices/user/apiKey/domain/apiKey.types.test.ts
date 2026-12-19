import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ApiKeyScopeTypes,
  OWNER_ONLY_API_KEY_SCOPES,
  offeredApiKeyScopes,
} from './apiKey.types';

const ALL = [
  ApiKeyScopeTypes.EmbedMint,
  ApiKeyScopeTypes.EmbedMintAdmin,
  ApiKeyScopeTypes.EventsWrite,
  ApiKeyScopeTypes.Admin,
];

describe('OWNER_ONLY_API_KEY_SCOPES', () => {
  test('are the scopes the API issues for the Owner only', () => {
    const apiTypes = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../../api/src/slices/user/apiKey/domain/apiKey.types.ts',
      ),
      'utf8',
    );
    const start = apiTypes.indexOf('export const OWNER_ONLY_API_KEY_SCOPES');
    expect(start > -1).toBe(true);
    const list = apiTypes.slice(start, apiTypes.indexOf('];', start));
    const members = [...list.matchAll(/ApiKeyScopeTypes\.(\w+),/g)].map((m) => m[1] as string);
    expect(members.length > 0).toBe(true);
    const scopes = members.map(
      (member) => (ApiKeyScopeTypes as Record<string, ApiKeyScopeTypes>)[member],
    );
    expect([...OWNER_ONLY_API_KEY_SCOPES]).toEqual(scopes as ApiKeyScopeTypes[]);
  });
});

describe('offeredApiKeyScopes', () => {
  test('the Owner is offered every scope', () => {
    expect(offeredApiKeyScopes('Owner', ALL)).toEqual(ALL);
  });

  test('an Admin is offered the scopes that are not an administrator’s', () => {
    expect(offeredApiKeyScopes('Admin', ALL)).toEqual([
      ApiKeyScopeTypes.EmbedMint,
      ApiKeyScopeTypes.EventsWrite,
    ]);
  });

  test('a viewer whose role is not known is offered no more than an Admin', () => {
    expect(offeredApiKeyScopes(undefined, ALL)).toEqual([
      ApiKeyScopeTypes.EmbedMint,
      ApiKeyScopeTypes.EventsWrite,
    ]);
  });
});
