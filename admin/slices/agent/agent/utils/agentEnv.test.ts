import { describe, expect, test } from 'bun:test';
import { decodeRuntimeServers } from './agentEnv';

const encode = (v: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))));

describe('decodeRuntimeServers', () => {
  test('lists each server with whether it holds a credential, never one', () => {
    const servers = decodeRuntimeServers(
      encode([
        { id: 'mcp-gh', name: 'GitHub', url: 'https://gh/mcp', authType: 'bearer', authValueSet: true },
        { id: 'mcp-docs', name: 'Dokumente ü', url: 'https://docs/mcp', authType: 'none', authValueSet: false },
      ]),
    );
    expect(servers).toEqual([
      { name: 'GitHub', url: 'https://gh/mcp', authType: 'bearer', authValueSet: true },
      { name: 'Dokumente ü', url: 'https://docs/mcp', authType: 'none', authValueSet: false },
    ]);
  });

  test('a value that is not a list of servers is not read', () => {
    expect(decodeRuntimeServers(null)).toBe(null);
    expect(decodeRuntimeServers('')).toBe(null);
    expect(decodeRuntimeServers('%%%not base64')).toBe(null);
    expect(decodeRuntimeServers(encode({ name: 'x' }))).toBe(null);
  });
});
