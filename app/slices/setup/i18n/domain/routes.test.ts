import { describe, expect, test } from 'bun:test';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SEO_PAGES } from '../../../seo/domain/seoPages';
import { APP_ROUTES, matchRoute } from './routes';

const SLICES = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Every `pages/**.vue` under the slices, as the pattern Nuxt routes it to. */
function pagePatterns(): string[] {
  const found: string[] = [];
  const walk = (dir: string, inPages: string | null) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full, inPages ?? (entry === 'pages' ? full : null));
      } else if (inPages && entry.endsWith('.vue')) {
        const rel = relative(inPages, full).replace(/\\/g, '/').replace(/\.vue$/, '');
        const segments = rel
          .split('/')
          .filter((s) => s !== 'index')
          .map((s) => s.replace(/^\[(.+)\]$/, ':$1'));
        found.push(`/${segments.join('/')}`);
      }
    }
  };
  walk(SLICES, null);
  return found;
}

describe('route manifest', () => {
  test('has exactly one entry for every page file', () => {
    const pages = pagePatterns().sort();
    const manifest = APP_ROUTES.map((r) => r.pattern).sort();
    expect(manifest).toEqual(pages);
  });

  test('has no duplicate patterns', () => {
    const patterns = APP_ROUTES.map((r) => r.pattern);
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  test('renders every public page on the server', () => {
    for (const page of SEO_PAGES) {
      expect(matchRoute(page.path)?.render).toBe('server');
    }
  });

  test('keeps server and client pages under different first segments', () => {
    // routeRules turn rendering off per first segment (`/agents/**`); a server
    // page under the same segment would be switched off with it.
    const first = (p: string) => p.split('/')[1] ?? '';
    const client = new Set(
      APP_ROUTES.filter((r) => r.render === 'client').map((r) => first(r.pattern)),
    );
    for (const route of APP_ROUTES.filter((r) => r.render === 'server')) {
      expect(client.has(first(route.pattern))).toBe(false);
    }
  });

  test('matches static segments exactly and parameters by position', () => {
    expect(matchRoute('/')?.pattern).toBe('/');
    expect(matchRoute('/agents/create')?.pattern).toBe('/agents/create');
    expect(matchRoute('/agents/abc')?.pattern).toBe('/agents/:id');
    expect(matchRoute('/chats/abc')?.access).toBe('signed-in');
    expect(matchRoute('/share')?.access).toBe('visitor');
    expect(matchRoute('/agents/abc/extra')).toBe(null);
    expect(matchRoute('/Install')).toBe(null);
    expect(matchRoute('/nope')).toBe(null);
  });
});
