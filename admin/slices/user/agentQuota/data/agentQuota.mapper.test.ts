import { describe, expect, test } from 'bun:test';
import { AgentQuotaMapper } from './agentQuota.mapper';

const mapper = new AgentQuotaMapper();

describe('AgentQuotaMapper.toQuota', () => {
  test('reads the contract’s answer, keyed by the account it was asked for', () => {
    expect(
      mapper.toQuota('u1', { quota: 3, source: 'user', roleQuota: 2, owned: 4, over: 1, version: 'v1' }),
    ).toEqual({ userId: 'u1', quota: 3, source: 'user', roleQuota: 2, owned: 4, over: 1, version: 'v1' });
  });

  test('without a readable quota there is no answer', () => {
    expect(mapper.toQuota('u1', null)).toBe(null);
    expect(mapper.toQuota('u1', { source: 'role', owned: 1 })).toBe(null);
    expect(mapper.toQuota('u1', { quota: -1 })).toBe(null);
    expect(mapper.toQuota('u1', { quota: 2.5 })).toBe(null);
    expect(mapper.toQuota('u1', { quota: '3' })).toBe(null);
    expect(mapper.toQuota('', { quota: 3 })).toBe(null);
  });

  test('missing counts read as 0, an unknown source as the role, over from owned', () => {
    expect(mapper.toQuota('u1', { quota: 2, source: 'admin', owned: 5 })).toEqual({
      userId: 'u1',
      quota: 2,
      source: 'role',
      roleQuota: 0,
      owned: 5,
      over: 3,
      version: null,
    });
  });
});

describe('AgentQuotaMapper.toRoleOffer', () => {
  test('reads the offer and drops people without an id', () => {
    expect(
      mapper.toRoleOffer({
        quota: 2,
        version: 'v',
        templatesForUsers: 4,
        differing: [
          { id: 'u1', name: 'Ann', email: 'ann@example.com', quota: 5, added: 1, removed: 0 },
          { id: 'u2', name: 'Bob', email: 'bob@example.com', quota: null, added: 0, removed: 2 },
          { name: 'no id' },
        ],
      }),
    ).toEqual({
      quota: 2,
      version: 'v',
      templatesForUsers: 4,
      differing: [
        { id: 'u1', name: 'Ann', email: 'ann@example.com', quota: 5, added: 1, removed: 0 },
        { id: 'u2', name: 'Bob', email: 'bob@example.com', quota: null, added: 0, removed: 2 },
      ],
    });
  });

  test('without a readable quota there is no offer', () => {
    expect(mapper.toRoleOffer({ templatesForUsers: 4, differing: [] })).toBe(null);
    expect(mapper.toRoleOffer(undefined)).toBe(null);
  });
});
