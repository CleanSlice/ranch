import {
  DEFAULT_USER_AGENT_QUOTA,
  isValidQuota,
  overBy,
  quotaInForce,
} from './quotaRule';

describe('agent quota (RANCH-62)', () => {
  it('is 0 until the Owner sets the role’s number', () => {
    expect(DEFAULT_USER_AGENT_QUOTA).toBe(0);
    expect(quotaInForce(null, null)).toEqual({
      quota: 0,
      source: 'role',
      roleQuota: 0,
    });
  });

  it('follows the role, unless the account has its own', () => {
    expect(quotaInForce(undefined, 2)).toEqual({
      quota: 2,
      source: 'role',
      roleQuota: 2,
    });
    expect(quotaInForce(5, 2)).toEqual({
      quota: 5,
      source: 'user',
      roleQuota: 2,
    });
    expect(quotaInForce(0, 2)).toEqual({
      quota: 0,
      source: 'user',
      roleQuota: 2,
    });
  });

  it('says how far over a lowered quota an account is', () => {
    expect(overBy(3, 1)).toBe(2);
    expect(overBy(1, 3)).toBe(0);
  });

  it('takes whole numbers from 0 to 1000', () => {
    expect(isValidQuota(0)).toBe(true);
    expect(isValidQuota(1000)).toBe(true);
    expect(isValidQuota(1001)).toBe(false);
    expect(isValidQuota(-1)).toBe(false);
    expect(isValidQuota(1.5)).toBe(false);
    expect(isValidQuota('3')).toBe(false);
  });
});
