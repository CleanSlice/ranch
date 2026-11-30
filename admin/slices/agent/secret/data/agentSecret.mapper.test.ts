import { describe, expect, test } from 'bun:test';
import { AgentSecretMapper } from './agentSecret.mapper';

describe('AgentSecretMapper (CLEAN-275: a secret value is write-only)', () => {
  test('entries carry name, whether set and when, never a value', () => {
    const list = new AgentSecretMapper().toListData({
      provider: 'aws',
      secrets: [{ name: 'ig:password', set: true, value: 'leaked', updatedAt: '2026-01-01' }],
    });
    expect(list).toEqual({
      provider: 'aws',
      secrets: [{ name: 'ig:password', set: true, updatedAt: '2026-01-01' }],
    });
  });
});
