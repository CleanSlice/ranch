import { describe, expect, test } from 'bun:test';
import { MEDIA_FILES, byteRange } from './byteRange';

describe('byteRange', () => {
  test('no header, or one this does not serve: the whole file', () => {
    expect(byteRange(null, 100)).toBe(null);
    expect(byteRange(undefined, 100)).toBe(null);
    expect(byteRange('', 100)).toBe(null);
    expect(byteRange('items=0-10', 100)).toBe(null);
    expect(byteRange('bytes=0-10, 20-30', 100)).toBe(null);
    expect(byteRange('bytes=-', 100)).toBe(null);
    expect(byteRange('bytes=50-10', 100)).toBe(null);
  });

  test('the probe Safari sends first: the first two bytes', () => {
    expect(byteRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 });
  });

  test('from a byte to the end', () => {
    expect(byteRange('bytes=40-', 100)).toEqual({ start: 40, end: 99 });
  });

  test('a last byte past the end is the end', () => {
    expect(byteRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
  });

  test('the last bytes', () => {
    expect(byteRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(byteRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
  });

  test('a piece past the end cannot be served', () => {
    expect(byteRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(byteRange('bytes=-0', 100)).toBe('unsatisfiable');
    expect(byteRange('bytes=0-1', 0)).toBe('unsatisfiable');
  });
});

describe('MEDIA_FILES', () => {
  test('only files under the landing folder, by plain names', () => {
    for (const [name, entry] of Object.entries(MEDIA_FILES)) {
      expect(/^[a-z0-9-]+\.(mp4|webm)$/.test(name)).toBe(true);
      expect(entry.file).toBe(`/landing/${name}`);
    }
  });
});
