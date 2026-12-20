// @scope:api
// @slice:reins/source
// @layer:data
// @type:utility

// Walks a sitemap.xml (or sitemap-index) and returns the list of page URLs
// it covers. sitemapindex entries are fetched recursively up to MAX_DEPTH.
// We parse with a regex over <loc>…</loc> rather than a full XML parser
// because the sitemap protocol is very narrow (urlset / sitemapindex,
// <loc> always populated, no namespaces that matter for extraction) and
// avoiding a new dependency keeps the bundle slim. CDATA-wrapped URLs are
// uncommon for sitemaps and a no-op for this regex would be tolerable
// because filter / ingest will skip empty strings.
//
// A sitemap is a document somebody else wrote (RANCH-79). It is fetched
// through the outside-address rule, and every address it names is that
// somebody's word: a nested sitemap is requested by this API, a page becomes
// a source this API fetches later and quotes from. Both are judged without
// the Owner's internal host list, unless the sitemap the person named is
// itself on a listed host and the entry is on that same host
// (OutsideAddressService.announced). A nested sitemap that fails the rule
// fails the walk; a page that fails it is left out and counted.

import {
  OutsideAddressRefused,
  OutsideAnswerTooLarge,
  type OutsideAddressService,
  internalHostOf,
} from '#/setup/outsideAddress';
import {
  REMOTE_ANSWER_CHARS,
  quotedRemoteText,
  shownHost,
} from '#/setup/remoteText';

const SITEMAP_FETCH_TIMEOUT_MS = 10_000;
// Maximum nesting depth for sitemap-index recursion. 3 covers
// index → child-index → child-sitemap, which is deeper than any realistic
// site needs.
const MAX_DEPTH = 3;
// Hard cap to prevent an accidental crawl of a 100k-page site from queuing
// up tens of thousands of LightRAG ingests. Larger jobs should be split.
const MAX_URLS = 1_000;
// A sitemap moves like any page does; each hop is held to the rule again.
const SITEMAP_MAX_REDIRECTS = 3;
// The sitemap protocol's own limit for one uncompressed file.
const SITEMAP_MAX_BYTES = 50 * 1024 * 1024;

/** How a sitemap the rule refuses is reported to the person who named it. */
export const SITEMAP_REFUSED_PREFIX = 'This sitemap cannot be fetched: ';

/** The part of the outside-address rule a sitemap walk uses. */
export type SitemapAddresses = Pick<OutsideAddressService, 'fetch' | 'judgeOf'>;

export class SitemapError extends Error {
  constructor(
    message: string,
    /** The rule's refusal, when that is why the walk stopped. */
    readonly refused: OutsideAddressRefused | null = null,
  ) {
    super(message);
    this.name = 'SitemapError';
  }
}

export interface FetchSitemapOptions {
  urlPrefix?: string;
  /** The installation's outside-address rule. */
  outside: SitemapAddresses;
}

export interface ISitemapPages {
  urls: string[];
  /**
   * Pages the sitemap lists (and the prefix asked for) that the rule does
   * not accept as a source: not https, credentials in the address, a host
   * inside the installation. They are not stored.
   */
  skipped: number;
  /**
   * The pages among `urls` the Owner's internal host list applies to: the
   * sitemap the person named is on a listed host, and so is the page, the
   * same one. Every other page is this sitemap's word alone.
   */
  ownPages: string[];
}

export async function fetchSitemapUrls(
  sitemapUrl: string,
  options: FetchSitemapOptions,
): Promise<ISitemapPages> {
  const { outside } = options;
  const collected: string[] = [];
  const ownPages: string[] = [];
  let skipped = 0;
  // One reading of the Owner's list for the whole walk.
  const judge = await outside.judgeOf(sitemapUrl);
  const seenSitemaps = new Set<string>();

  async function walk(url: string, depth: number): Promise<void> {
    if (depth >= MAX_DEPTH) {
      throw new SitemapError(
        `sitemap nesting exceeds depth ${MAX_DEPTH} (at ${placeOf(url)})`,
      );
    }
    if (seenSitemaps.has(url)) return;
    seenSitemaps.add(url);

    // The address the person named is judged as they named it; one that a
    // sitemap named, as that sitemap's word.
    const xml = await fetchXml(outside, url, depth === 0 ? {} : judge.of(url));
    const locs = extractLocs(xml);

    if (isSitemapIndex(xml)) {
      for (const nested of locs) {
        if (collected.length >= MAX_URLS) return;
        await walk(nested, depth + 1);
      }
      return;
    }

    // Treat zero <loc> entries on a non-index document as a strong hint the
    // server returned HTML (SPA shell, login wall, captive portal) instead
    // of a real sitemap. Otherwise the user just sees "Added 0 of 0" with
    // no clue why.
    if (locs.length === 0) {
      throw new SitemapError(
        `no <loc> entries found in ${placeOf(url)} - is this really a sitemap?`,
      );
    }

    for (const pageUrl of locs) {
      if (collected.length >= MAX_URLS) return;
      if (options.urlPrefix && !pageUrl.startsWith(options.urlPrefix)) {
        continue;
      }
      // What can be told of a page without the network: it is fetched, and
      // held to the whole rule, only when the source is indexed.
      if (judge.shapeRefusal(pageUrl)) {
        skipped += 1;
        continue;
      }
      collected.push(pageUrl);
      if (!judge.of(pageUrl).withoutList) ownPages.push(pageUrl);
    }
  }

  await walk(sitemapUrl, 0);
  return { urls: collected, skipped, ownPages };
}

async function fetchXml(
  outside: SitemapAddresses,
  url: string,
  judged: { withoutList?: boolean },
): Promise<string> {
  try {
    const res = await outside.fetch(url, {
      ...judged,
      timeoutMs: SITEMAP_FETCH_TIMEOUT_MS,
      maxRedirects: SITEMAP_MAX_REDIRECTS,
      maxBytes: SITEMAP_MAX_BYTES,
      headers: { accept: 'application/xml, text/xml, */*' },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new SitemapError(
        `fetch failed: HTTP ${res.status} from ${placeOf(url)}`,
      );
    }
    return await res.text();
  } catch (e) {
    if (e instanceof SitemapError) throw e;
    if (e instanceof OutsideAddressRefused) {
      throw new SitemapError(`${SITEMAP_REFUSED_PREFIX}${e.message}`, e);
    }
    if (e instanceof OutsideAnswerTooLarge) {
      throw new SitemapError(
        `${SITEMAP_REFUSED_PREFIX}${placeOf(url)} is larger than a sitemap may be.`,
      );
    }
    // What went wrong on the way is the runtime's own text, but it can
    // quote the other side (a certificate's names): last, quoted, short.
    const said = quotedRemoteText(
      e instanceof Error ? e.message : String(e),
      REMOTE_ANSWER_CHARS,
    );
    throw new SitemapError(
      `fetch failed for ${placeOf(url)}${said ? `: ${said}` : ''}`,
    );
  }
}

/**
 * Where a sitemap is, for a message: its host. The address of a nested
 * sitemap is text out of a document somebody else wrote, and a message is
 * read by the person who added the sitemap and by the Ranch assistant, so
 * the address itself is not repeated in one.
 */
function placeOf(url: string): string {
  const host = internalHostOf(url);
  return host
    ? `the sitemap on ${shownHost(host)}`
    : 'a sitemap whose address is not a web address';
}

// A document is treated as a sitemap-index iff it contains a <sitemapindex>
// root element. Anything else (urlset, malformed, or just a different XML
// shape) is parsed as a flat list of <loc> entries pointing at pages.
function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex\b/i.test(xml);
}

function extractLocs(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc>\s*(?:<!\[CDATA\[([^\]]+)\]\]>|([^<]+))\s*<\/loc>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const raw = (m[1] ?? m[2] ?? '').trim();
    if (raw.length > 0) out.push(decodeXmlEntities(raw));
  }
  return out;
}

// The sitemap protocol mandates entity-escaping of `&`, `<`, `>`, `'`, `"`
// inside <loc>. Without this, a real URL like
// `https://example.com/a?x=1&y=2` arrives as `...&amp;y=2` and gets stored
// verbatim, breaking downstream fetches. `&amp;` is decoded last to avoid
// double-decoding chains like `&amp;lt;` -> `<`.
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}
