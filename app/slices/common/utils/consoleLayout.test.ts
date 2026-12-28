import { describe, expect, test } from 'bun:test';
import {
  defaultConsoleLayout,
  parseConsoleLayout,
  serialiseConsoleLayout,
} from './consoleLayout';

describe('what was stored', () => {
  test('nothing stored is nothing folded', () => {
    expect(parseConsoleLayout(null)).toEqual(defaultConsoleLayout());
    expect(parseConsoleLayout(undefined)).toEqual(defaultConsoleLayout());
    expect(parseConsoleLayout('')).toEqual(defaultConsoleLayout());
  });

  test('something unreadable, or not an object, is nothing folded', () => {
    expect(parseConsoleLayout('{not json')).toEqual(defaultConsoleLayout());
    expect(parseConsoleLayout('[true]')).toEqual(defaultConsoleLayout());
    expect(parseConsoleLayout('true')).toEqual(defaultConsoleLayout());
  });

  test('a partial choice keeps the rest unfolded, and only true folds', () => {
    expect(parseConsoleLayout('{"threads":true,"config":"yes"}')).toEqual({
      agents: false,
      threads: true,
      config: false,
    });
  });

  test('fields this console never wrote are left out', () => {
    expect(parseConsoleLayout('{"agents":true,"sidebar":true}')).toEqual({
      agents: true,
      threads: false,
      config: false,
    });
  });
});

describe('writing it back', () => {
  test('a choice survives the round trip', () => {
    const layout = { agents: true, threads: false, config: true };
    expect(parseConsoleLayout(serialiseConsoleLayout(layout))).toEqual(layout);
  });
});
