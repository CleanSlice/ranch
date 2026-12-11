import { describe, expect, test } from 'bun:test';
import { launchOrbitBox } from './launchOrbitBox';

// RANCH-70: the create page moves its preview to where the first launch
// screen draws the orbit.
describe('launchOrbitBox', () => {
  test('at 1440 × 900 under a 56 px bar: centred in the left column, 560 px', () => {
    // Container 1180 from x = 130; left column 648 from x = 162.
    expect(launchOrbitBox(1440, 900, 56)).toEqual({ cx: 486, cy: 478, size: 560 });
  });

  test('narrower than the container: the column, and the orbit, shrink', () => {
    // Column 1024 - 64 - 48 - 420 = 492, from x = 32.
    expect(launchOrbitBox(1024, 768, 56)).toEqual({ cx: 278, cy: 412, size: 492 });
  });

  test('never a negative size', () => {
    expect(launchOrbitBox(400, 800, 0).size).toBe(0);
  });
});
