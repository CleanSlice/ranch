import { describe, expect, test } from 'bun:test';
import { agentQuotaOverLine, parseAgentQuota, roleOfferDiffs } from './agentQuota';

describe('parseAgentQuota', () => {
  test('a whole number from 0 to 1000, nothing else', () => {
    expect(parseAgentQuota('0')).toBe(0);
    expect(parseAgentQuota(' 12 ')).toBe(12);
    expect(parseAgentQuota(1000)).toBe(1000);
    expect(parseAgentQuota('1001')).toBe(null);
    expect(parseAgentQuota('-1')).toBe(null);
    expect(parseAgentQuota('2.5')).toBe(null);
    expect(parseAgentQuota('')).toBe(null);
  });
});

describe('quota words', () => {
  test('the over-quota line of contracts/ui.md', () => {
    expect(agentQuotaOverLine('Ann', 2, '2')).toBe(
      'Ann has 2 agents more than this. None are stopped; they cannot create another.',
    );
    expect(agentQuotaOverLine('Ann', 1, '1')).toBe(
      'Ann has 1 agent more than this. None are stopped; they cannot create another.',
    );
  });

  test('what differs from the role', () => {
    expect(roleOfferDiffs({ id: 'u', name: '', email: '', quota: 5, added: 1, removed: 2 })).toEqual([
      'quota 5',
      '+1 template',
      '−2 templates',
    ]);
    expect(roleOfferDiffs({ id: 'u', name: '', email: '', quota: null, added: 0, removed: 0 })).toEqual([]);
  });
});
