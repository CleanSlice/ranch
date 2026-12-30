import { describe, expect, test } from 'bun:test';

import { arcY, assistantReason, initials, satelliteAt, splitName, stopX, withAbout } from './wizard';

const OPEN = { canCreate: true, hasRoom: true, reason: null };

describe('who meets the assistant instead of making an agent', () => {
  test('nobody, while an agent can be made or nothing is known yet', () => {
    expect(assistantReason(OPEN)).toBe(null);
    expect(assistantReason(null)).toBe(null);
  });

  test('a full cluster', () => {
    expect(assistantReason({ ...OPEN, hasRoom: false })).toBe('no_room');
  });

  test('what the account may do comes before room', () => {
    expect(assistantReason({ canCreate: false, hasRoom: false, reason: 'quota_zero' })).toBe(
      'quota_zero',
    );
    expect(assistantReason({ canCreate: false, hasRoom: true, reason: null })).toBe('no_templates');
  });
});

describe('the arc', () => {
  test('five stops stand where the drawing has them', () => {
    expect([0, 1, 2, 3, 4].map((i) => stopX(i, 5))).toEqual([10, 30, 50, 70, 90]);
  });

  test('two stops take its ends', () => {
    expect([0, 1].map((i) => stopX(i, 2))).toEqual([10, 90]);
  });

  test('it is highest in the middle and even on both sides', () => {
    expect(arcY(50)).toBe(34);
    expect(arcY(10)).toBe(arcY(90));
  });
});

describe('names', () => {
  test('initials', () => {
    expect(initials('docs helper bot', '+')).toBe('DH');
    expect(initials(' bakery ', '+')).toBe('BA');
    expect(initials('  ', '+')).toBe('+');
    expect(initials('🚀 launch', '+')).toBe('🚀L');
  });

  test('a name given at sign-up is split at the first space', () => {
    expect(splitName('Alex')).toEqual({ first: 'Alex', last: '' });
    expect(splitName(' Alex  van der Berg ')).toEqual({ first: 'Alex', last: 'van der Berg' });
    expect(splitName('')).toEqual({ first: '', last: '' });
    expect(splitName('alex', 'alex@example.com')).toEqual({ first: '', last: '' });
    expect(splitName('Alex Morgan', 'alex@example.com')).toEqual({ first: 'Alex', last: 'Morgan' });
  });
});

test('the words about the person follow what the template wrote', () => {
  expect(withAbout('# Reader\n', ' Short answers. ')).toBe('# Reader\n\nShort answers.');
  expect(withAbout('', 'Short answers.')).toBe('Short answers.');
});

test('a single satellite stands where the first of several does', () => {
  expect(satelliteAt(0, 1)).toEqual(satelliteAt(0, 3));
});
