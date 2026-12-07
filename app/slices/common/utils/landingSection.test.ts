import { describe, expect, test } from 'bun:test';
import { READING_LINE, sectionAtLine, type ISectionBox } from './landingSection';

const SCREEN = 1000;
const LINE = SCREEN * READING_LINE;

/** Three sections one after another, with the page scrolled by `y`. */
function page(y: number): ISectionBox[] {
  return [
    { id: 'how', top: 900 - y, bottom: 1700 - y },
    { id: 'platform', top: 1700 - y, bottom: 2600 - y },
    { id: 'infrastructure', top: 2600 - y, bottom: 3300 - y },
  ];
}

describe('the section being read', () => {
  test('none at the top of the page, over the hero', () => {
    expect(sectionAtLine(page(0), SCREEN)).toBe(null);
  });

  test('none while the first section is only coming into view', () => {
    expect(sectionAtLine(page(900 - LINE - 1), SCREEN)).toBe(null);
  });

  test('the first one once its top reaches the reading line', () => {
    expect(sectionAtLine(page(900 - LINE), SCREEN)).toBe('how');
  });

  test('a section that was just scrolled to with its top at the top of the screen', () => {
    expect(sectionAtLine(page(1700), SCREEN)).toBe('platform');
  });

  test('where two sections meet at the line, the one just entered', () => {
    expect(sectionAtLine(page(1700 - LINE), SCREEN)).toBe('platform');
  });

  test('each section in turn while the page scrolls down', () => {
    const seen: (string | null)[] = [];
    for (let y = 0; y <= 3400; y += 50) {
      const now = sectionAtLine(page(y), SCREEN);
      if (seen[seen.length - 1] !== now) seen.push(now);
    }
    expect(seen).toEqual([null, 'how', 'platform', 'infrastructure', null]);
  });

  test('none below the last section', () => {
    expect(sectionAtLine(page(3300), SCREEN)).toBe(null);
  });

  test('scrolling back up to the hero clears it again', () => {
    expect(sectionAtLine(page(1000), SCREEN)).toBe('how');
    expect(sectionAtLine(page(0), SCREEN)).toBe(null);
  });

  test('none when the page has no such sections', () => {
    expect(sectionAtLine([], SCREEN)).toBe(null);
  });
});
