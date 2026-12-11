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
});
