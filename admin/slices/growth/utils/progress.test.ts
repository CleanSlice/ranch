import { describe, expect, test } from 'bun:test';
import { barPercent, gapLabel, signed, toneOf, weekDiffLabel } from './progress';

describe('progress helpers (RANCH-89)', () => {
  test('the bar is a share of the target, kept inside 0–100', () => {
    expect(barPercent(190, 1000)).toBe(19);
    expect(barPercent(1200, 1000)).toBe(100);
    expect(barPercent(null, 1000)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });

  test('a change carries its sign', () => {
    expect(signed(140)).toBe('+140');
    expect(signed(-1200)).toBe('−1,200');
    expect(signed(0)).toBe('0');
  });

  test('the headline pill and the week line, as the design words them', () => {
    expect(gapLabel(40)).toBe('+40 ahead of plan');
    expect(gapLabel(-12)).toBe('12 behind plan');
    expect(gapLabel(0)).toBe('On plan');
    expect(weekDiffLabel(20)).toBe('+20 over');
    expect(weekDiffLabel(-3)).toBe('3 under');
  });

  test('tone follows the sign', () => {
    expect(toneOf(3)).toBe('good');
    expect(toneOf(-1)).toBe('bad');
    expect(toneOf(null)).toBe('neutral');
  });
});
