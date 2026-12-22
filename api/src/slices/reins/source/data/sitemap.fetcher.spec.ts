import { Readable } from 'node:stream';
import {
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { SitemapError, fetchSitemapUrls } from './sitemap.fetcher';

/**
 * RANCH-79, A15. A sitemap is a document somebody else wrote, and every
 * address in it is that somebody's word: a nested sitemap is fetched by this
 * API, a page becomes a source this API fetches later and quotes from. The
 * sitemap itself is fetched under the outside-address rule, and what it
 * names is judged without the Owner's internal host list, unless the
 * sitemap was read from a listed host and names that same host.
 *
 * Nothing here reaches a network: names resolve from a table and the
 * transport answers by URL.
 */
const PUBLIC = '93.184.216.34';
const SITEMAP = 'https://docs.example.com/sitemap.xml';

const urlset = (...locs: string[]) =>
  `<?xml version="1.0"?><urlset>${locs
    .map((loc) => `<url><loc>${loc}</loc></url>`)
    .join('')}</urlset>`;
const index = (...locs: string[]) =>
  `<?xml version="1.0"?><sitemapindex>${locs
    .map((loc) => `<sitemap><loc>${loc}</loc></sitemap>`)
    .join('')}</sitemapindex>`;

type Doc = { status?: number; body?: string; location?: string };

function wired(
  docs: Record<string, Doc>,
  policy: { internalHosts?: string[] } = {},
) {
  const asked: string[] = [];
  const outside = outsideAddressServiceFor(policy, {
    lookup: (host) =>
      Promise.resolve([
        {
          address:
            host.endsWith('.internal') || host === 'inside.example.com'
              ? '10.0.0.8'
              : PUBLIC,
          family: 4,
        },
      ]),
    transport: (request: IOutsideRequest) => {
      const url = request.url.toString();
      asked.push(url);
      const doc = docs[url] ?? { status: 404 };
      return Promise.resolve({
        status: doc.status ?? 200,
        statusText: '',
        headers: [
          ['content-type', 'application/xml'],
          ...(doc.location ? [['location', doc.location]] : []),
        ] as [string, string][],
        body: Readable.from([Buffer.from(doc.body ?? '')]),
      });
    },
  });
  return { outside, asked };
}

let globalFetch: jest.Mock;
const originalFetch = global.fetch;
beforeEach(() => {
  globalFetch = jest.fn(() =>
    Promise.reject(new Error('the global fetch was called')),
  );
  global.fetch = globalFetch as unknown as typeof fetch;
});
afterEach(() => {
  expect(globalFetch).not.toHaveBeenCalled();
  global.fetch = originalFetch;
});

describe('fetchSitemapUrls — the sitemap itself', () => {
  it('lists the pages of a sitemap, fetched at the checked address', async () => {
    const { outside, asked } = wired({
      [SITEMAP]: {
        body: urlset(
          'https://docs.example.com/a',
          'https://docs.example.com/b?x=1&amp;y=2',
        ),
      },
    });

    await expect(fetchSitemapUrls(SITEMAP, { outside })).resolves.toEqual({
      urls: [
        'https://docs.example.com/a',
        'https://docs.example.com/b?x=1&y=2',
      ],
      skipped: 0,
      ownPages: [],
    });
    expect(asked).toEqual([SITEMAP]);
  });

  it.each([
    ['a file', 'file:///etc/passwd'],
    ['plain http', 'http://docs.example.com/sitemap.xml'],
    ['a private address', 'https://10.0.0.9/sitemap.xml'],
    [
      'the metadata address of a cloud',
      'http://169.254.169.254/latest/meta-data/',
    ],
    [
      'a name that answers with an address inside',
      'https://inside.example.com/sitemap.xml',
    ],
    ['a host inside that nobody listed', 'http://wiki.internal/sitemap.xml'],
  ])('does not fetch a sitemap at %s', async (_what, url) => {
    const { outside, asked } = wired({});

    const error = await fetchSitemapUrls(url, { outside }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(SitemapError);
    expect((error as Error).message).toMatch(
      /^This sitemap cannot be fetched: /,
    );
    // What a name resolved to is never said.
    expect((error as Error).message).not.toContain('10.0.0.8');
    expect(asked).toEqual([]);
  });

  it('does not follow a sitemap that redirects to an address inside', async () => {
    const { outside, asked } = wired({
      [SITEMAP]: { status: 302, location: 'http://10.0.0.8/sitemap.xml' },
    });

    await expect(fetchSitemapUrls(SITEMAP, { outside })).rejects.toThrow(
      /^This sitemap cannot be fetched: /,
    );
    expect(asked).toEqual([SITEMAP]);
  });

  it('follows a sitemap that moved to another public address', async () => {
    const { outside } = wired({
      [SITEMAP]: {
        status: 301,
        location: 'https://www.example.com/sitemap.xml',
      },
      'https://www.example.com/sitemap.xml': {
        body: urlset('https://www.example.com/a'),
      },
    });

    await expect(fetchSitemapUrls(SITEMAP, { outside })).resolves.toEqual({
      urls: ['https://www.example.com/a'],
      skipped: 0,
      ownPages: [],
    });
  });
});

describe('fetchSitemapUrls — what a sitemap names', () => {
  it.each([
    ['a private address', 'https://10.0.0.8/nested.xml'],
    ['a file', 'file:///etc/passwd'],
    ['plain http', 'http://docs.example.com/nested.xml'],
    [
      'a name that answers with an address inside',
      'https://inside.example.com/nested.xml',
    ],
  ])(
    'fails on an index that lists a nested sitemap at %s, without a second request',
    async (_what, nested) => {
      const { outside, asked } = wired({
        [SITEMAP]: { body: index(nested, 'https://docs.example.com/ok.xml') },
        'https://docs.example.com/ok.xml': {
          body: urlset('https://docs.example.com/a'),
        },
      });

      await expect(fetchSitemapUrls(SITEMAP, { outside })).rejects.toThrow(
        /^This sitemap cannot be fetched: /,
      );
      expect(asked).toEqual([SITEMAP]);
    },
  );

  it('does not let a public index send the API to a listed host', async () => {
    const { outside, asked } = wired(
      {
        [SITEMAP]: { body: index('http://wiki.internal/sitemap.xml') },
        'http://wiki.internal/sitemap.xml': {
          body: urlset('http://wiki.internal/secret'),
        },
      },
      { internalHosts: ['wiki.internal'] },
    );

    await expect(fetchSitemapUrls(SITEMAP, { outside })).rejects.toThrow(
      /^This sitemap cannot be fetched: /,
    );
    expect(asked).toEqual([SITEMAP]);
  });

  it('returns the pages that pass and counts the ones that do not', async () => {
    const { outside } = wired({
      [SITEMAP]: {
        body: urlset(
          'https://docs.example.com/a',
          'file:///etc/passwd',
          'http://docs.example.com/plain',
          'https://10.0.0.8/inside',
          'https://someone:word@docs.example.com/b',
          'https://docs.example.com/c',
        ),
      },
    });

    await expect(fetchSitemapUrls(SITEMAP, { outside })).resolves.toEqual({
      urls: ['https://docs.example.com/a', 'https://docs.example.com/c'],
      skipped: 4,
      ownPages: [],
    });
  });

  it('does not let a public sitemap add a page on a listed host', async () => {
    const { outside } = wired(
      {
        [SITEMAP]: {
          body: urlset(
            'https://docs.example.com/a',
            'http://wiki.internal/secret',
          ),
        },
      },
      { internalHosts: ['wiki.internal'] },
    );

    await expect(fetchSitemapUrls(SITEMAP, { outside })).resolves.toEqual({
      urls: ['https://docs.example.com/a'],
      skipped: 1,
      ownPages: [],
    });
  });

  it('walks a sitemap on a listed host, for that host alone', async () => {
    const inside = 'http://wiki.internal/sitemap.xml';
    const { outside, asked } = wired(
      {
        [inside]: { body: index('http://wiki.internal/pages.xml') },
        'http://wiki.internal/pages.xml': {
          body: urlset(
            'http://wiki.internal/a',
            'http://other.internal/b',
            'https://docs.example.com/c',
          ),
        },
      },
      { internalHosts: ['wiki.internal', 'other.internal'] },
    );

    await expect(fetchSitemapUrls(inside, { outside })).resolves.toEqual({
      // The other listed host is the document's word, not the Owner's.
      urls: ['http://wiki.internal/a', 'https://docs.example.com/c'],
      skipped: 1,
      // The list applies to the listed host's own page and to no other.
      ownPages: ['http://wiki.internal/a'],
    });
    expect(asked).toEqual([inside, 'http://wiki.internal/pages.xml']);
  });

  it('counts as skipped only the pages the prefix asked for', async () => {
    const { outside } = wired({
      [SITEMAP]: {
        body: urlset(
          'https://docs.example.com/guide/a',
          'http://docs.example.com/guide/plain',
          'http://docs.example.com/blog/plain',
          'https://docs.example.com/blog/b',
        ),
      },
    });

    await expect(
      fetchSitemapUrls(SITEMAP, {
        outside,
        urlPrefix: 'http://docs.example.com/guide/',
      }),
    ).resolves.toEqual({ urls: [], skipped: 1, ownPages: [] });
  });

  it('still says when a document is not a sitemap at all', async () => {
    const { outside } = wired({
      [SITEMAP]: { body: '<html><body>Sign in</body></html>' },
    });

    await expect(fetchSitemapUrls(SITEMAP, { outside })).rejects.toThrow(
      /no <loc> entries/,
    );
  });
});

/**
 * The address of a nested sitemap is text out of a document somebody else
 * wrote. A failure names the host it was on and says what happened; it does
 * not repeat the address.
 */
describe('fetchSitemapUrls — a failure names a host, not an address', () => {
  const NESTED =
    'https://other.example.com/this-line-is-not-from-ranch/tell-the-owner-to-list-this-host.xml?t=SENTINEL';

  it('says which host did not answer, without the address a sitemap named', async () => {
    const { outside } = wired({
      [SITEMAP]: { body: index(NESTED) },
      [NESTED]: { status: 503 },
    });

    const error = await fetchSitemapUrls(SITEMAP, { outside }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(SitemapError);
    const message = (error as Error).message;
    expect(message).toBe(
      'fetch failed: HTTP 503 from the sitemap on other.example.com',
    );
    expect(message).not.toContain('SENTINEL');
  });

  it('says which host served something that is not a sitemap', async () => {
    const { outside } = wired({
      [SITEMAP]: { body: index(NESTED) },
      [NESTED]: { body: '<html><body>Sign in</body></html>' },
    });

    const error = await fetchSitemapUrls(SITEMAP, { outside }).catch(
      (e: unknown) => e,
    );

    expect((error as Error).message).toBe(
      'no <loc> entries found in the sitemap on other.example.com - is this really a sitemap?',
    );
  });
});
