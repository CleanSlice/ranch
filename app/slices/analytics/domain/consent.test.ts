import { describe, expect, test } from 'bun:test';
import { CONSENT_VERSION, parseConsent, serializeConsent } from './consent';

describe('consent', () => {
  test('nothing usable reads as unset', () => {
    expect(parseConsent(null)).toBe('unset');
    expect(parseConsent('')).toBe('unset');
    expect(parseConsent('{not json')).toBe('unset');
    expect(parseConsent('"accepted"')).toBe('unset');
    expect(parseConsent(JSON.stringify({ choice: 'maybe', at: 'x', v: CONSENT_VERSION }))).toBe('unset');
  });

  test('an older version asks again', () => {
    expect(parseConsent(JSON.stringify({ choice: 'accepted', at: 'x', v: CONSENT_VERSION - 1 }))).toBe('unset');
  });

  test('a stored choice round-trips', () => {
    const now = new Date('2026-12-11T10:00:00+02:00');
    const raw = serializeConsent('declined', now);
    expect(JSON.parse(raw)).toEqual({ choice: 'declined', at: '2026-12-11T08:00:00.000Z', v: CONSENT_VERSION });
    expect(parseConsent(raw)).toBe('declined');
    expect(parseConsent(serializeConsent('accepted', now))).toBe('accepted');
  });
});
