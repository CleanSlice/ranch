import { describe, expect, test } from 'bun:test';
import { AgentAccessKindTypes } from '../domain/user.types';
import { isLimitedAdmin } from './viewer';

const row = (kind: AgentAccessKindTypes | null) => ({
  agentAccess: kind === null ? null : { kind, needsReview: false },
});
const admin = { id: 'u-admin', role: 'Admin' };

describe('isLimitedAdmin (RANCH-8)', () => {
  test('an Admin limited to some agents, to none, or with denied agents', () => {
    expect(isLimitedAdmin(admin, row(AgentAccessKindTypes.Only))).toBe(true);
    expect(isLimitedAdmin(admin, row(AgentAccessKindTypes.None))).toBe(true);
    expect(isLimitedAdmin(admin, row(AgentAccessKindTypes.AllExcept))).toBe(true);
  });

  test('not an Admin with no lists', () => {
    expect(isLimitedAdmin(admin, row(AgentAccessKindTypes.All))).toBe(false);
  });

  test('not the Owner or a User, whatever their row says', () => {
    expect(isLimitedAdmin({ id: 'o', role: 'Owner' }, row(AgentAccessKindTypes.Only))).toBe(false);
    expect(isLimitedAdmin({ id: 'u', role: 'User' }, row(AgentAccessKindTypes.Only))).toBe(false);
  });

  test('nothing is said while the viewer or their row is not known', () => {
    expect(isLimitedAdmin(null, row(AgentAccessKindTypes.Only))).toBe(false);
    expect(isLimitedAdmin(admin, undefined)).toBe(false);
    expect(isLimitedAdmin(admin, row(null))).toBe(false);
  });
});
