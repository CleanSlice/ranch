import { describe, expect, test } from 'bun:test';
import { agentMenuItems } from './agentMenu';

// RANCH-69: the menu on an orbit node offers what the sheet would.
const agent = (over: Partial<Parameters<typeof agentMenuItems>[1]> = {}) => ({
  isAdmin: false,
  createdByMe: false,
  pinned: false,
  status: 'running',
  ...over,
});

describe('agentMenuItems', () => {
  test('a User on an agent they created manages it, and may delete it', () => {
    expect(agentMenuItems('User', agent({ createdByMe: true }))).toEqual([
      'open',
      'pin',
      'stop',
      'restart',
      'identity',
      'delete',
    ]);
  });

  test('a User on somebody else’s agent opens and pins it, nothing more', () => {
    expect(agentMenuItems('User', agent({ pinned: true }))).toEqual(['open', 'unpin']);
  });

  test('a stopped or failed agent is started, not stopped or restarted', () => {
    for (const status of ['stopped', 'failed']) {
      expect(agentMenuItems('Admin', agent({ status }))).toEqual([
        'open',
        'pin',
        'start',
        'identity',
        'delete',
      ]);
    }
  });

  test('the Ranch assistant: no pin, and never a Personality or a delete', () => {
    expect(agentMenuItems('Owner', agent({ isAdmin: true }))).toEqual([
      'open',
      'stop',
      'restart',
    ]);
    expect(agentMenuItems('Admin', agent({ isAdmin: true }))).toEqual(['open']);
  });

  test('nobody signed in gets nothing but open and pin', () => {
    expect(agentMenuItems(null, agent({ createdByMe: true }))).toEqual(['open', 'pin']);
  });

  // RANCH-126: Connections, where connecting is offered.
  const named = { runtimeCapabilities: ['messenger_access'] };

  test('Connections come after Personality, for whoever manages the agent', () => {
    expect(agentMenuItems('User', agent({ ...named, createdByMe: true }))).toEqual([
      'open',
      'pin',
      'stop',
      'restart',
      'identity',
      'connections',
      'delete',
    ]);
    expect(agentMenuItems('Admin', agent({ ...named, status: 'stopped' }))).toEqual([
      'open',
      'pin',
      'start',
      'identity',
      'connections',
      'delete',
    ]);
  });

  test('no Connections on an agent the viewer does not manage', () => {
    expect(agentMenuItems('User', agent(named))).toEqual(['open', 'pin']);
  });

  test('no Connections on the Ranch assistant, for the Owner either', () => {
    expect(agentMenuItems('Owner', agent({ ...named, isAdmin: true }))).toEqual([
      'open',
      'stop',
      'restart',
    ]);
  });

  test('no Connections where the runtime did not name messenger_access', () => {
    expect(
      agentMenuItems('Owner', agent({ runtimeCapabilities: [] })).includes('connections'),
    ).toBe(false);
  });
});
