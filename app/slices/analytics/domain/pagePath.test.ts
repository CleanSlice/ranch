import { describe, expect, test } from 'bun:test';
import { pageViewProps } from './pagePath';

const ORIGIN = 'https://ranch.example.com';

const route = (name: string | null, pattern: string | null, query: Record<string, unknown> = {}) => ({
  name,
  matched: pattern === null ? [] : [{ path: pattern }],
  query,
});

describe('pageViewProps', () => {
  test('the pattern, never the real id', () => {
    const p = pageViewProps(route('agents-id', '/agents/:id()'), ORIGIN);
    expect(p.$pathname).toBe('/agents/:id');
    expect(p.$current_url).toBe(`${ORIGIN}/agents/:id`);
    expect(p.route).toBe('agents-id');
    expect(p.locale).toBe('en');
  });

  test('language prefix becomes locale', () => {
    const p = pageViewProps(route('chats-id___ru', '/ru/chats/:id()'), ORIGIN);
    expect(p.$pathname).toBe('/chats/:id');
    expect(p.locale).toBe('ru');
    expect(p.route).toBe('chats-id');
    expect(p.$current_url).toBe(`${ORIGIN}/ru/chats/:id`);
  });

  test('the root of a language', () => {
    expect(pageViewProps(route('index___ru', '/ru'), ORIGIN).$pathname).toBe('/');
    expect(pageViewProps(route('index', '/'), ORIGIN).$pathname).toBe('/');
  });

  test('no match is unknown', () => {
    const p = pageViewProps(route(null, null), ORIGIN);
    expect(p.$pathname).toBe('/:unknown');
    expect(p.route).toBe('unknown');
  });

  test('campaign tags are kept, everything else in the query dropped', () => {
    const p = pageViewProps(
      route('index', '/', { utm_source: 'news', utm_campaign: ['q4'], ref: 'x', token: 'secret' }),
      ORIGIN,
    );
    expect(p.utm_source).toBe('news');
    expect(p.utm_campaign).toBe('q4');
    expect(p.$current_url).toBe(`${ORIGIN}/?utm_source=news&utm_campaign=q4`);
    expect(JSON.stringify(p).includes('secret')).toBe(false);
    expect(JSON.stringify(p).includes('ref')).toBe(false);
  });

  test('a share link leaves no token', () => {
    const p = pageViewProps(route('share', '/share', { token: 'abc123' }), ORIGIN);
    expect(p.$pathname).toBe('/share');
    expect(JSON.stringify(p).includes('abc123')).toBe(false);
  });

  test('catch-all patterns are named, not filled', () => {
    expect(pageViewProps(route('slug', '/:slug(.*)*'), ORIGIN).$pathname).toBe('/:slug');
  });
});
