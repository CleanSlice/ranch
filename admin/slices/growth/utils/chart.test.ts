import { describe, expect, test } from 'bun:test';
import { dateIndex, linePath, niceMax, ticks, tooltipSide } from './chart';

const MONDAYS = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'];

describe('chart geometry (RANCH-89)', () => {
  test('the axis top is a round number at or above the data', () => {
    expect(niceMax(1000)).toBe(1000);
    expect(niceMax(410)).toBe(500);
    expect(niceMax(48)).toBe(50);
    expect(niceMax(190)).toBe(200);
    expect(niceMax(0)).toBe(1);
    expect(ticks(1000)).toEqual([0, 250, 500, 750, 1000]);
  });

  test('a date sits inside its week, Sunday on the week itself', () => {
    expect(dateIndex('2026-12-27', MONDAYS)).toBe(3);
    expect(Math.round(dateIndex('2026-12-21', MONDAYS) * 7)).toBe(15);
    expect(Math.round(dateIndex('2026-12-24', MONDAYS) * 7)).toBe(18);
    expect(dateIndex('2026-11-01', MONDAYS)).toBe(0);
    expect(dateIndex('2027-03-01', MONDAYS)).toBe(3);
  });

  test('a path and a tooltip side', () => {
    expect(linePath([{ x: 0, y: 10 }, { x: 5, y: 2.25 }])).toBe('M0.0 10.0 L5.0 2.3');
    expect(tooltipSide(10, 100)).toBe('right');
    expect(tooltipSide(90, 100)).toBe('left');
  });
});
