import { describe, expect, test } from 'bun:test';
import { McpServerMapper } from './mcpServer.mapper';

const mapper = new McpServerMapper();

describe('McpServerMapper (CLEAN-275: the credential is write-only)', () => {
  test('a server says whether a credential is stored, and carries none', () => {
    const entity = mapper.toEntity({
      id: 's1',
      authType: 'bearer',
      authValueSet: true,
      oauthClientIdSet: false,
      authValue: 'ghp_leaked',
    });
    expect(entity?.authValueSet).toBe(true);
    expect(entity?.oauthClientIdSet).toBe(false);
    expect(entity && 'authValue' in entity).toBe(false);
  });

  test('an update keeps (omitted or empty), clears (null) or replaces (string)', () => {
    expect(mapper.toUpdateDto({ name: 'x' }).authValue).toBe(undefined);
    expect(mapper.toUpdateDto({ authValue: '' }).authValue).toBe(undefined);
    expect(mapper.toUpdateDto({ authValue: null }).authValue).toBe(null);
    expect(mapper.toUpdateDto({ authValue: 'new' }).authValue).toBe('new');
  });
});
