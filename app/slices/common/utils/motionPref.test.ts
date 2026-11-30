import { describe, expect, test } from 'bun:test';
import { MOTION_KEY, motionState, storedMotion, toggledMotion } from './motionPref';

describe('what was stored', () => {
  test('a choice is read back', () => {
    expect(storedMotion('on')).toBe('on');
    expect(storedMotion('off')).toBe('off');
  });

  test('nothing, or something this console never wrote, is no choice', () => {
    expect(storedMotion(null)).toBe(null);
    expect(storedMotion(undefined)).toBe(null);
    expect(storedMotion('')).toBe(null);
    expect(storedMotion('paused')).toBe(null);
  });
});

describe('whether indicators may move', () => {
  test('with no choice made, the system decides', () => {
    expect(motionState(null, false)).toBe('on');
    expect(motionState(null, true)).toBe('off');
  });

  test('a choice wins over the system, either way', () => {
    expect(motionState('off', false)).toBe('off');
    expect(motionState('on', true)).toBe('on');
  });
});

describe('the switch', () => {
  test('sets the other state', () => {
    expect(toggledMotion('on')).toBe('off');
    expect(toggledMotion('off')).toBe('on');
  });
});

test('the key names no agent and no account', () => {
  expect(MOTION_KEY).toBe('ui:motion');
});
