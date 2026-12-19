import { describe, expect, it } from 'bun:test';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_SURFACES,
  sessionCookieName,
} from '../../api/src/slices/user/session/domain/session.types';
import {
  RANCH_SESSION_COOKIE_NAMES,
  connectOffer,
  consolesOf,
  deriveApiUrl,
  namesUncheckedRanch,
  readSiteCookies,
  trustedApiFor,
  withoutRanchCookies,
} from './ranch.js';

/**
 * The popup's rules, without a browser (RANCH-79).
 *
 * Two of them are about what a page may make the extension do. A hand-over
 * is a site's sign-in: the person's own Ranch sign-in never rides along,
 * wherever the tab is. And a page gets the one-click Connect card only when
 * its address is one a Ranch's API address derives, never because of what
 * the page says about itself.
 */

const API = 'https://api.ranch.example.com';

/** A cookie as `chrome.cookies.getAll` hands it over. */
function jarCookie(
  name: string,
  domain: string,
  extra: Record<string, unknown> = {},
) {
  return {
    name,
    value: `value-of-${name}`,
    domain,
    hostOnly: !domain.startsWith('.'),
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    session: true,
    ...extra,
  };
}

/** `chrome.cookies.getAll({ domain })`: the domain and everything under it. */
function jar(cookies: ReturnType<typeof jarCookie>[]) {
  return ({ domain }: { domain: string }) =>
    Promise.resolve(
      cookies.filter((c) => {
        const d = c.domain.replace(/^\./, '');
        return d === domain || d.endsWith(`.${domain}`);
      }),
    );
}

describe('the session cookie names', () => {
  it('are every name the API issues, so neither side learns one the other lacks', () => {
    expect([...RANCH_SESSION_COOKIE_NAMES].sort()).toEqual(
      [LEGACY_SESSION_COOKIE_NAME, ...SESSION_SURFACES.map(sessionCookieName)].sort(),
    );
  });
});

describe('withoutRanchCookies', () => {
  const site = { name: 'sessionid', domain: '.example.com' };

  it('leaves out every cookie of the API host, whatever its name', () => {
    const kept = withoutRanchCookies(
      [
        site,
        { name: 'csrf', domain: 'api.ranch.example.com' },
        { name: 'lb', domain: '.api.ranch.example.com' },
        { name: 'upper', domain: 'API.Ranch.Example.com' },
      ],
      API,
    );
    expect(kept).toEqual([site]);
  });

  it('leaves out Ranch’s session cookies by name, whatever their domain', () => {
    const kept = withoutRanchCookies(
      [
        site,
        { name: 'ranch_session_app', domain: '.example.com' },
        { name: 'ranch_session_admin', domain: 'elsewhere.example.net' },
        { name: 'ranch_session', domain: 'example.com' },
      ],
      API,
    );
    expect(kept).toEqual([site]);
  });

  it('keeps the site’s cookies: a parent domain, a look-alike name, a sibling host', () => {
    const cookies = [
      site,
      { name: 'ranch_session_token', domain: '.example.com' },
      { name: 'sid', domain: 'ranch.example.com' },
      { name: 'sid', domain: 'shop.api.ranch.example.com' },
    ];
    expect(withoutRanchCookies(cookies, API)).toEqual(cookies);
  });

  it('still leaves the session cookies out when the API address is unknown', () => {
    expect(
      withoutRanchCookies(
        [site, { name: 'ranch_session_app', domain: 'api.ranch.example.com' }],
        undefined,
      ),
    ).toEqual([site]);
  });
});

describe('readSiteCookies', () => {
  // The case the audit found: the tab is a parent domain of the API host, so
  // "the site's own subdomains" took in the API host and, with it, the
  // person's Ranch sign-in.
  const cookies = [
    jarCookie('sessionid', '.example.com'),
    jarCookie('cart', 'shop.example.com'),
    jarCookie('ranch_session_app', 'api.ranch.example.com', { path: '/auth' }),
    jarCookie('ranch_session_admin', 'api.ranch.example.com', { path: '/auth' }),
    jarCookie('csrf', 'api.ranch.example.com'),
    jarCookie('other', 'unrelated.example.net'),
  ];

  it('hands over the site’s cookies without the API host’s and Ranch’s own', async () => {
    const read = await readSiteCookies('https://example.com/account', API, jar(cookies));

    expect(read.host).toBe('example.com');
    expect(read.cookies.map((c) => `${c.name}@${c.domain}`).sort()).toEqual([
      'cart@shop.example.com',
      'sessionid@.example.com',
    ]);
    expect(read.leftOut).toBe(3);
  });

  it('the list it returns is the one that is counted, shown and sent', async () => {
    const read = await readSiteCookies('https://example.com/', API, jar(cookies));
    for (const c of read.cookies) {
      expect(RANCH_SESSION_COOKIE_NAMES.has(c.name)).toBe(false);
      expect(c.domain.replace(/^\./, '')).not.toBe('api.ranch.example.com');
    }
  });

  it('leaves nothing out on a site that has nothing to do with the Ranch', async () => {
    const read = await readSiteCookies(
      'https://unrelated.example.net/',
      API,
      jar(cookies),
    );
    expect(read.cookies.map((c) => c.name)).toEqual(['other']);
    expect(read.leftOut).toBe(0);
  });

  it('reads nothing from a tab that is not a website', async () => {
    const asked: string[] = [];
    const getAll = (q: { domain: string }) => {
      asked.push(q.domain);
      return Promise.resolve([]);
    };
    for (const url of [undefined, '', 'chrome://extensions', 'not a url']) {
      expect(await readSiteCookies(url, API, getAll)).toEqual({
        host: null,
        cookies: [],
        leftOut: 0,
      });
    }
    expect(asked).toEqual([]);
  });
});

describe('connectOffer: which page gets the one-click card', () => {
  const meta = (apiUrl: string | null, console: string | null = null) => ({
    apiUrl,
    console,
  });

  it('offers the two addresses the API’s own address derives', () => {
    expect(connectOffer('https://ranch.example.com/agents', meta(API, 'app'))).toEqual({
      apiUrl: API,
      console: 'app',
      consoleUrl: 'https://ranch.example.com',
      consoles: {
        app: 'https://ranch.example.com',
        admin: 'https://admin.ranch.example.com',
      },
    });
    expect(
      connectOffer('https://admin.ranch.example.com/', meta(API, 'admin')),
    ).toMatchObject({ console: 'admin', consoleUrl: 'https://admin.ranch.example.com' });
  });

  it('takes the console from the address, never from what the page calls itself', () => {
    expect(
      connectOffer('https://admin.ranch.example.com/', meta(API, 'app')),
    ).toMatchObject({ console: 'admin' });
    expect(connectOffer('https://ranch.example.com/', meta(API, 'admin'))).toMatchObject({
      console: 'app',
    });
    expect(connectOffer('https://ranch.example.com/', meta(API, null))).toMatchObject({
      console: 'app',
    });
  });

  it('offers nothing to a sibling host that carries the tags', () => {
    // Same parent domain, so the old "same site" check passed it.
    expect(trustedApiFor('https://files.ranch.example.com', API)).toBe(true);
    for (const page of [
      'https://files.ranch.example.com/shared/page.html',
      'https://example.com/',
      'https://www.ranch.example.com/',
      'https://app.ranch.example.com/',
      'https://api.ranch.example.com/docs',
    ]) {
      expect(connectOffer(page, meta(API, 'admin'))).toBeNull();
    }
  });

  it('offers nothing when the address differs by scheme or port', () => {
    expect(connectOffer('http://ranch.example.com/', meta(API))).toBeNull();
    expect(connectOffer('https://ranch.example.com:8443/', meta(API))).toBeNull();
  });

  it('offers nothing for an API of another site, a plain-http one, or none', () => {
    expect(
      connectOffer('https://ranch.example.com/', meta('https://api.ranch.example.net')),
    ).toBeNull();
    expect(
      connectOffer('http://ranch.example.com/', meta('http://api.ranch.example.com')),
    ).toBeNull();
    expect(connectOffer('https://ranch.example.com/', meta(null))).toBeNull();
    expect(connectOffer('https://ranch.example.com/', meta('not a url at all'))).toBeNull();
    expect(connectOffer('chrome://extensions', meta(API))).toBeNull();
    expect(connectOffer(undefined, meta(API))).toBeNull();
  });

  it('offers nothing where the API is not named api.<domain>, and says the page asked', () => {
    const page = 'https://ranch.example.com/';
    const named = meta('https://ranch-api.example.com', 'app');
    expect(connectOffer(page, named)).toBeNull();
    // The popup says to type the addresses, instead of a tip that would not work.
    expect(namesUncheckedRanch(page, named)).toBe(true);
    // Nothing to say on a page that names no API, or gets the card.
    expect(namesUncheckedRanch(page, meta(null))).toBe(false);
    expect(namesUncheckedRanch(page, meta(API, 'app'))).toBe(false);
  });

  it('keeps the local rule: a local console names its local API, the slot from the page', () => {
    expect(
      connectOffer('http://localhost:3001/agents', meta('http://localhost:3333', 'admin')),
    ).toEqual({
      apiUrl: 'http://localhost:3333',
      console: 'admin',
      consoleUrl: 'http://localhost:3001',
      consoles: { admin: 'http://localhost:3001' },
    });
    expect(
      connectOffer('http://localhost:3000/', meta('http://localhost:3333', null)),
    ).toMatchObject({ console: 'app', consoles: { app: 'http://localhost:3000' } });
  });

  it('never mixes a local page with a deployed API, or the other way round', () => {
    expect(connectOffer('http://localhost:3000/', meta(API, 'app'))).toBeNull();
    expect(
      connectOffer('https://ranch.example.com/', meta('http://localhost:3333', 'app')),
    ).toBeNull();
  });
});

describe('the addresses of one Ranch', () => {
  it('derives both consoles from the API address, and nothing for a local one', () => {
    expect(consolesOf(API)).toEqual({
      app: 'https://ranch.example.com',
      admin: 'https://admin.ranch.example.com',
    });
    expect(consolesOf('http://localhost:3333')).toEqual({});
    expect(consolesOf('https://ranch-api.example.com')).toEqual({});
  });

  it('derives the API address from either console', () => {
    expect(deriveApiUrl('https://ranch.example.com')).toBe(API);
    expect(deriveApiUrl('https://admin.ranch.example.com')).toBe(API);
    expect(deriveApiUrl('http://localhost:3000')).toBe('http://localhost:3000');
  });
});
