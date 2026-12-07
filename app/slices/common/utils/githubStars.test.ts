import { describe, expect, test } from 'bun:test';

import {
  cachedStarsValue,
  DOCS_URL,
  readCachedStars,
  repoLink,
  starCountFrom,
  STARS_CACHE_MS,
} from './githubStars';

describe('the star count out of GitHub’s answer', () => {
  test('a repository answer carries it', () => {
    expect(starCountFrom({ stargazers_count: 128, name: 'ranch' })).toBe(128);
    expect(starCountFrom({ stargazers_count: 0 })).toBe(0);
  });

  test('anything else is no count, not zero', () => {
    expect(starCountFrom(null)).toBe(null);
    expect(starCountFrom('rate limited')).toBe(null);
    expect(starCountFrom({ message: 'API rate limit exceeded' })).toBe(null);
    expect(starCountFrom({ stargazers_count: '128' })).toBe(null);
    expect(starCountFrom({ stargazers_count: -1 })).toBe(null);
    expect(starCountFrom({ stargazers_count: Number.NaN })).toBe(null);
  });
});

describe('a count kept in the browser', () => {
  const now = 1_765_000_000_000;

  test('is reused inside the hour', () => {
    const raw = cachedStarsValue(42, now);
    expect(readCachedStars(raw, now)).toBe(42);
    expect(readCachedStars(raw, now + STARS_CACHE_MS - 1)).toBe(42);
  });

  test('is dropped once the hour is over', () => {
    const raw = cachedStarsValue(42, now);
    expect(readCachedStars(raw, now + STARS_CACHE_MS)).toBe(null);
  });

  test('is dropped when the clock went backwards or the entry is not ours', () => {
    expect(readCachedStars(cachedStarsValue(42, now), now - 1)).toBe(null);
    expect(readCachedStars(null, now)).toBe(null);
    expect(readCachedStars('not json', now)).toBe(null);
    expect(readCachedStars('{"count":"42","at":1}', now)).toBe(null);
    expect(readCachedStars('[]', now)).toBe(null);
  });
});

describe('links to the repository', () => {
  test('say which part of the site the visitor clicked', () => {
    expect(repoLink('hero')).toBe(
      'https://github.com/CleanSlice/ranch?utm_source=site&utm_medium=hero',
    );
    expect(repoLink('header')).toBe(
      'https://github.com/CleanSlice/ranch?utm_source=site&utm_medium=header',
    );
  });

  test('Docs leads to the guides', () => {
    expect(DOCS_URL).toBe('https://github.com/CleanSlice/ranch/tree/main/docs/guides');
  });
});
