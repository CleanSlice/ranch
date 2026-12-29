import { describe, expect, test } from 'bun:test';
import { adminIdsToSend } from './adminIdsToSend';

describe('what a save sends as Admin chat IDs (RANCH-126)', () => {
  describe('on an edit', () => {
    test('an untouched field is left out: somebody else’s change stays', () => {
      expect(adminIdsToSend('42,43', '42,43')).toBe(undefined);
      expect(adminIdsToSend('', '')).toBe(undefined);
    });

    test('a changed field is sent', () => {
      expect(adminIdsToSend('42,43,44', '42,43')).toBe('42,43,44');
      expect(adminIdsToSend('42', '')).toBe('42');
    });

    test('an emptied field is sent as empty, which clears the stored ids', () => {
      expect(adminIdsToSend('', '42,43')).toBe('');
      expect(adminIdsToSend('   ', '42,43')).toBe('');
    });

    test('a space around what was loaded is no change', () => {
      expect(adminIdsToSend(' 42,43 ', '42,43')).toBe(undefined);
    });
  });

  describe('on an add', () => {
    test('an empty field is left out', () => {
      expect(adminIdsToSend('', '')).toBe(undefined);
      expect(adminIdsToSend('  ', '')).toBe(undefined);
    });

    test('a typed value is sent, without the space around it', () => {
      expect(adminIdsToSend(' 42, 43 ', '')).toBe('42, 43');
    });

    test('the ids kept from a removed bot, shown and untouched, are left out: the API keeps them', () => {
      expect(adminIdsToSend('42,43', '42,43')).toBe(undefined);
    });

    test('kept ids that were changed or emptied are sent: what is applied is what is shown', () => {
      expect(adminIdsToSend('42', '42,43')).toBe('42');
      expect(adminIdsToSend('', '42,43')).toBe('');
    });
  });
});
