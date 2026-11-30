import { describe, expect, test } from 'bun:test';
import { SettingMapper } from './setting.mapper';

const mapper = new SettingMapper();

describe('SettingMapper (CLEAN-275: a secret setting is write-only)', () => {
  test('a secret row carries whether it is set, never a value', () => {
    const row = mapper.toEntity({
      id: '1',
      group: 'integrations',
      name: 'github_pat',
      valueType: 'string',
      value: 'ghp_leaked',
      secret: true,
      set: true,
    });
    expect([row?.secret, row?.set, row?.value]).toEqual([true, true, null]);
  });

  test('a plain row keeps its value', () => {
    const row = mapper.toEntity({
      id: '2',
      group: 'integrations',
      name: 'github_username',
      valueType: 'string',
      value: 'cleanslice',
      secret: false,
      set: true,
    });
    expect([row?.secret, row?.set, row?.value]).toEqual([false, true, 'cleanslice']);
  });

  test('the GitHub check is read defensively', () => {
    expect(
      mapper.toGithubCheck({
        ok: true,
        status: 200,
        login: 'octo',
        scopes: ['repo', 3],
        rateLimit: { remaining: 4999, limit: 5000, resetAt: '2026-01-01T00:00:00Z' },
        usernameMatches: false,
      }),
    ).toEqual({
      ok: true,
      status: 200,
      login: 'octo',
      name: null,
      type: null,
      scopes: ['repo'],
      rateLimit: { remaining: 4999, limit: 5000, resetAt: '2026-01-01T00:00:00Z' },
      usernameMatches: false,
      error: null,
    });
    const empty = mapper.toGithubCheck(null);
    expect([empty.ok, empty.status, empty.rateLimit]).toEqual([false, 0, null]);
  });
});
