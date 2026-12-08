import { describe, expect, test } from 'bun:test';

import { resolveAddress, stripLocale, type AddressResolution } from './address';

// One case per row of specs/046-app-ssr-locale-routes/contracts/addresses.md.
const pass: AddressResolution = { kind: 'pass' };
const to = (location: string): AddressResolution => ({ kind: 'redirect', location, status: 301 });
const missing = (language: 'en' | 'ru'): AddressResolution => ({ kind: 'notFound', language });

const CASES: [string, AddressResolution][] = [
  // canonical
  ['/', pass],
  ['/ru', pass],
  ['/install', pass],
  ['/ru/install', pass],
  ['/login', pass],
  ['/register', pass],
  ['/ru/login', pass],
  ['/ru/register', pass],
  ['/agents', pass],
  ['/agents/abc', pass],
  ['/agents/create', pass],
  ['/chats', pass],
  ['/chats/abc', pass],
  ['/templates', pass],
  ['/profile', pass],
  ['/ru/agents', pass],
  ['/ru/chats/abc', pass],
  ['/share?token=t', pass],
  ['/ru/share?token=t', pass],
  ['/install?x=1', pass],

  // normalised: one 301, query kept
  ['/en', to('/')],
  ['/en/', to('/')],
  ['/en/install?x=1', to('/install?x=1')],
  ['/EN/install', to('/install')],
  ['/En/install', to('/install')],
  ['/install/', to('/install')],
  ['/ru/', to('/ru')],
  ['/ru/install/', to('/ru/install')],
  ['/RU/install', to('/ru/install')],
  ['/Ru/install/', to('/ru/install')],
  ['/EN/install/?a=b', to('/install?a=b')],
  ['//install', to('/install')],
  ['/install//', to('/install')],
  ['/agents/abc/', to('/agents/abc')],
  ['/RU', to('/ru')],

  // not found, never a redirect first
  ['/no-such-page', missing('en')],
  ['/install/extra', missing('en')],
  ['/ru/no-such-page', missing('ru')],
  ['/de', missing('en')],
  ['/de/install', missing('en')],
  ['/ru/ru/install', missing('ru')],
  ['/ru/en/install', missing('ru')],
  ['/en/en/install', missing('en')],
  ['/en/ru/install', missing('en')],
  ['/EN/no-such-page/', missing('en')],
  ['/Install', missing('en')],

  // untouched: files and framework paths
  ['/robots.txt', pass],
  ['/sitemap.xml', pass],
  ['/favicon.ico', pass],
  ['/favicon-96.png', pass],
  ['/apple-touch-icon.png', pass],
  ['/site.webmanifest', pass],
  ['/og-image.jpg', pass],
  ['/logo-512.png', pass],
  ['/google1234567890abcdef.html', pass],
  ['/_nuxt/entry.abc123.js', pass],
  ['/__nuxt_error?url=/x', pass],
  ['/_ipx/w_96/logo.png', pass],
  ['/_i18n/abc/en/messages.json', pass],
];

describe('resolveAddress', () => {
  for (const [request, expected] of CASES) {
    test(`${request} → ${expected.kind}${expected.kind === 'redirect' ? ` ${expected.location}` : ''}`, () => {
      expect(resolveAddress(request)).toEqual(expected);
    });
  }

  test('never redirects to an address that is not itself canonical', () => {
    for (const [request] of CASES) {
      const first = resolveAddress(request);
      if (first.kind === 'redirect') {
        expect(resolveAddress(first.location)).toEqual(pass);
      }
    }
  });
});

describe('stripLocale', () => {
  test('splits the language off the address', () => {
    expect(stripLocale('/ru/agents')).toEqual({ language: 'ru', path: '/agents' });
    expect(stripLocale('/agents')).toEqual({ language: 'en', path: '/agents' });
    expect(stripLocale('/ru')).toEqual({ language: 'ru', path: '/' });
    expect(stripLocale('/')).toEqual({ language: 'en', path: '/' });
    expect(stripLocale('/ru/share?token=t')).toEqual({ language: 'ru', path: '/share' });
    expect(stripLocale('/russia')).toEqual({ language: 'en', path: '/russia' });
  });
});
