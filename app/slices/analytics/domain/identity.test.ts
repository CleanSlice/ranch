import { describe, expect, test } from 'bun:test';
import { identityAction } from './identity';

describe('identityAction', () => {
  test('without consent nobody is identified', () => {
    expect(identityAction(null, 'a', 'unset')).toBe('none');
    expect(identityAction('a', null, 'declined')).toBe('none');
    expect(identityAction('a', 'b', 'declined')).toBe('none');
  });

  test('with consent', () => {
    expect(identityAction(null, 'a', 'accepted')).toBe('identify');
    expect(identityAction('a', null, 'accepted')).toBe('reset');
    expect(identityAction('a', 'b', 'accepted')).toBe('reset-identify');
    expect(identityAction('a', 'a', 'accepted')).toBe('none');
    expect(identityAction(null, null, 'accepted')).toBe('none');
  });
});
