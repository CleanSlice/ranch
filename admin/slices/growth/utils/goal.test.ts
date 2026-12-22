import { describe, expect, test } from 'bun:test';
import { goalProblems, timeZoneOptions } from './goal';

const ZONES = ['UTC', 'Europe/Kyiv'];
const ok = { startDate: '2026-12-01', endDate: '2027-02-28', target: 1000, timeZone: 'Europe/Kyiv' };

describe('the goal form (RANCH-89)', () => {
  test('a whole goal has no problems', () => {
    expect(goalProblems(ok, ZONES)).toEqual([]);
  });

  test('each rule says what to fix', () => {
    expect(goalProblems({ ...ok, endDate: '2026-11-01' }, ZONES)).toEqual([
      'The end date must be after the start date.',
    ]);
    expect(goalProblems({ ...ok, target: 0 }, ZONES).length).toBe(1);
    expect(goalProblems({ ...ok, target: 1.5 }, ZONES).length).toBe(1);
    expect(goalProblems({ ...ok, timeZone: 'Mars/Base' }, ZONES).length).toBe(1);
  });

  test('UTC comes first in the zone list', () => {
    expect(timeZoneOptions()[0]).toBe('UTC');
  });
});
