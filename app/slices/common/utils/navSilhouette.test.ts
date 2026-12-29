import { describe, expect, test } from 'bun:test';
import { approach, menuLeft, navSilhouette } from './navSilhouette';

const pill = { width: 440, height: 52, panel: 320 };

describe('navSilhouette', () => {
  test('a closed menu is the pill itself', () => {
    expect(navSilhouette({ ...pill, left: 0, drop: 0 })).toBe(
      'M26 0H414A26 26 0 0 1 440 26V26A26 26 0 0 1 414 52H320A0 0 0 0 0 320 52V52A0 0 0 0 1 320 52H26A26 26 0 0 1 0 26V26A26 26 0 0 1 26 0Z',
    );
  });

  test('flush with an end the side runs on, away from it the corner is hollow', () => {
    const first = navSilhouette({ ...pill, left: 0, drop: 200 });
    expect(first.includes('A26 26 0 0 0 320 78')).toBe(true);
    expect(first.endsWith('H26A26 26 0 0 1 0 226V26A26 26 0 0 1 26 0Z')).toBe(true);
    const last = navSilhouette({ ...pill, left: 120, drop: 200 });
    expect(last.includes('H414A26 26 0 0 1 440 26V226A26 26 0 0 1 414 252')).toBe(true);
    expect(last.includes('A26 26 0 0 0 94 52')).toBe(true);
  });

  test('no frame of a journey breaks the outline', () => {
    for (let left = 0; left <= 120; left += 0.5) {
      for (const drop of [0.4, 3, 20, 60, 220]) {
        const path = navSilhouette({ ...pill, left, drop });
        expect(/NaN|A-|Infinity/.test(path)).toBe(false);
      }
    }
  });
});

test('a menu starts at its button and never passes the end of the pill', () => {
  expect(menuLeft(7, 320, 440)).toBe(0);
  expect(menuLeft(100, 320, 440)).toBe(120);
  expect(menuLeft(60, 320, 440)).toBe(60);
  expect(menuLeft(300, 320, 440)).toBe(120);
  expect(menuLeft(60, 320, 300)).toBe(0);
});

test('an approach arrives, and does not depend on the frame rate', () => {
  const run = (step: number, ms: number) => {
    let value = 0;
    for (let t = 0; t < ms; t += step) value = approach(value, 300, step);
    return value;
  };
  expect(run(16, 640)).toBe(300);
  expect(Math.abs(run(8, 96) - run(16, 96)) < 0.01).toBe(true);
});
