import { describe, expect, test } from 'bun:test';
import type { IAgentToolState } from '../domain/agent.types';
import { toolServersFor } from './toolServers';

const SINCE = '2026-12-29T10:00:00.000Z';

// What the agent store holds for an agent (RANCH-126): the API's answer.
const state: IAgentToolState = {
  phase: 'limited',
  since: SINCE,
  servers: [
    { id: 'mcp-ranch', name: 'Ranch', state: 'connected', since: SINCE, attempts: 0, lastError: null },
    { id: null, name: 'docs search', state: 'retrying', since: SINCE, attempts: 4, lastError: 'HTTP 503 from mcp.example.com' },
    { id: 'mcp-crm', name: 'CRM', state: 'refused', since: SINCE, attempts: 1, lastError: null },
  ],
};

describe('toolServersFor', () => {
  test('a state maps to one row per server, in its order: the name as received and the state', () => {
    expect(toolServersFor(state)).toEqual([
      { name: 'Ranch', state: 'connected' },
      { name: 'docs search', state: 'retrying' },
      { name: 'CRM', state: 'refused' },
    ]);
  });

  test('a row carries nothing else: no error text, no id', () => {
    const rows = toolServersFor(state);
    expect(JSON.stringify(rows).includes('HTTP')).toBe(false);
    expect(rows.map((row) => Object.keys(row))).toEqual([
      ['name', 'state'],
      ['name', 'state'],
      ['name', 'state'],
    ]);
  });

  test('no rows without a state', () => {
    expect(toolServersFor(undefined)).toEqual([]);
    expect(toolServersFor(null)).toEqual([]);
  });

  test('no rows for a report that names no server', () => {
    const ready: IAgentToolState = { ...state, phase: 'ready', servers: [] };
    expect(toolServersFor(ready)).toEqual([]);
  });
});
