import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_KEY_PREFIX,
  MCP_CONNECTION_DEFAULT_DAYS,
  MCP_CONNECTION_LABEL_MAX,
  MCP_CONNECTION_TERMS_DAYS,
  isLocalServerUrl,
  isMcpConnectionExpired,
} from './mcpConnection.types';

describe('the rules the dialog offers', () => {
  const apiTypes = readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../../api/src/slices/user/mcpConnection/domain/mcpConnection.types.ts',
    ),
    'utf8',
  );
  /** What the API's file assigns to a constant, as written there. */
  const apiValue = (name: string): string => {
    const start = apiTypes.indexOf(`export const ${name}`);
    expect(start > -1).toBe(true);
    const line = apiTypes.slice(start, apiTypes.indexOf(';', start));
    return line.slice(line.lastIndexOf('=') + 1).trim();
  };

  test('are the API’s: the terms, the default, the label and the key’s start', () => {
    expect(JSON.parse(apiValue('MCP_CONNECTION_TERMS_DAYS'))).toEqual([
      ...MCP_CONNECTION_TERMS_DAYS,
    ]);
    expect(Number(apiValue('MCP_CONNECTION_DEFAULT_DAYS'))).toBe(
      MCP_CONNECTION_DEFAULT_DAYS,
    );
    expect(Number(apiValue('MCP_CONNECTION_LABEL_MAX'))).toBe(MCP_CONNECTION_LABEL_MAX);
    expect(apiValue('CLIENT_KEY_PREFIX')).toBe(`'${CLIENT_KEY_PREFIX}'`);
  });
});

describe('isMcpConnectionExpired', () => {
  const now = Date.parse('2026-12-28T10:00:00.000Z');

  test('a connection is expired from its end on, and not before', () => {
    expect(isMcpConnectionExpired({ expiresAt: '2026-12-28T09:59:59.000Z' }, now)).toBe(true);
    expect(isMcpConnectionExpired({ expiresAt: '2026-12-28T10:00:00.000Z' }, now)).toBe(true);
    expect(isMcpConnectionExpired({ expiresAt: '2026-12-28T10:00:01.000Z' }, now)).toBe(false);
  });

  test('an end that cannot be read is not called expired', () => {
    expect(isMcpConnectionExpired({ expiresAt: '' }, now)).toBe(false);
  });
});

describe('isLocalServerUrl', () => {
  test('an address of this machine is local, a public one is not', () => {
    expect(isLocalServerUrl('http://localhost:3333/mcp/mcp')).toBe(true);
    expect(isLocalServerUrl('http://127.0.0.1:3333/mcp/mcp')).toBe(true);
    expect(isLocalServerUrl('http://[::1]:3333/mcp/mcp')).toBe(true);
    expect(isLocalServerUrl('https://api.example.com/mcp/mcp')).toBe(false);
    expect(isLocalServerUrl('https://localhost.example.com/mcp/mcp')).toBe(false);
    expect(isLocalServerUrl('')).toBe(false);
  });
});
