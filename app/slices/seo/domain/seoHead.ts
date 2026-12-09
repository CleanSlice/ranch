import type { ISeoHead, ISeoHeadInput, ISeoPage, SeoAttrs, SeoTranslate } from './seo.types';
import { SEO_PAGES, findSeoPage } from './seoPages';

/** The link preview: 1200x630, the size every messenger and network accepts. */
export const SEO_IMAGE = { path: '/og-image.jpg', width: 1200, height: 630 };
/** The square mark search engines show next to the site's name. */
export const SEO_LOGO = { path: '/logo-512.png', size: 512 };
export const SEO_REPOSITORY = 'https://github.com/CleanSlice/ranch';
/**
 * What people also call the product. It goes into the structured data only,
 * as `alternateName`: a search engine reads it when it picks the site's name
 * and matches a query, and the visible title stays the product's own name.
 */
export const SEO_ALTERNATE_NAME = 'Ranch AI';

const NOINDEX = 'noindex, nofollow';
const INDEX = 'index, follow, max-image-preview:large';

/**
 * The address the install is published under, as an origin with no trailing
 * slash, or '' when the setting is empty or is not an http(s) address. An
 * empty answer means "do not advertise this install": see `buildSeoHead`.
 */
export function normalizeSiteUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    return new URL(trimmed).origin;
  } catch {
    return '';
  }
}

/**
 * A Search Console ownership code, or '' for anything that does not look like
 * one. The code goes into an attribute, so only its own alphabet is let
 * through.
 */
export function normalizeVerificationCode(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{8,128}$/.test(trimmed) ? trimmed : '';
}

export function absoluteUrl(siteUrl: string, path: string): string {
  return path === '/' ? `${siteUrl}/` : `${siteUrl}${path}`;
}

/** Looks a dotted key up in a locale file; a missing key comes back as is. */
export function createTranslator(messages: Record<string, unknown>): SeoTranslate {
  return (key) => {
    let node: unknown = messages;
    for (const part of key.split('.')) {
      if (typeof node !== 'object' || node === null) return key;
      node = (node as Record<string, unknown>)[part];
    }
    return typeof node === 'string' ? node : key;
  };
}

function productSchema(siteUrl: string, description: string, name: string) {
  const home = absoluteUrl(siteUrl, '/');
  const organization = `${home}#organization`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organization,
        name,
        alternateName: SEO_ALTERNATE_NAME,
        url: home,
        logo: {
          '@type': 'ImageObject',
          url: `${siteUrl}${SEO_LOGO.path}`,
          width: SEO_LOGO.size,
          height: SEO_LOGO.size,
        },
        sameAs: [SEO_REPOSITORY],
      },
      {
        '@type': 'WebSite',
        '@id': `${home}#website`,
        name,
        alternateName: SEO_ALTERNATE_NAME,
        url: home,
        inLanguage: 'en',
        publisher: { '@id': organization },
      },
      {
        // No `offers` and no rating: the licence is proprietary and nobody
        // has rated it, and structured data must not claim what is not so.
        '@type': 'SoftwareApplication',
        name,
        alternateName: SEO_ALTERNATE_NAME,
        description,
        url: home,
        image: `${siteUrl}${SEO_IMAGE.path}`,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Kubernetes',
        publisher: { '@id': organization },
      },
    ],
  };
}

function breadcrumbSchema(siteUrl: string, page: ISeoPage, t: SeoTranslate) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t('app_name'), item: absoluteUrl(siteUrl, '/') },
      {
        '@type': 'ListItem',
        position: 2,
        name: t(page.crumbKey ?? page.titleKey),
        item: absoluteUrl(siteUrl, page.path),
      },
    ],
  };
}

/**
 * The head of one page.
 *
 * Three cases, decided by a rule and nothing else:
 *  - not a public page: `noindex`, and no description to show in a result;
 *  - a public page of an install with no published address: its title and
 *    description, but still `noindex`. A private install runs the same
 *    landing, and it must not compete with the real site in search;
 *  - a public page of a published install: canonical, link preview and
 *    structured data, all with absolute addresses, because messengers do not
 *    resolve relative ones.
 */
export function buildSeoHead(input: ISeoHeadInput): ISeoHead {
  const page = findSeoPage(input.path);
  if (!page) {
    return { meta: [{ name: 'robots', content: NOINDEX }], link: [], jsonLd: [] };
  }

  const { t } = input;
  const title = t(page.titleKey);
  const description = t(page.descriptionKey);
  const siteUrl = normalizeSiteUrl(input.siteUrl);
  if (!siteUrl) {
    return {
      title,
      meta: [
        { name: 'description', content: description },
        { name: 'robots', content: NOINDEX },
      ],
      link: [],
      jsonLd: [],
    };
  }

  const url = absoluteUrl(siteUrl, page.path);
  const image = `${siteUrl}${SEO_IMAGE.path}`;
  const imageAlt = t('seo.image_alt');
  const name = t('app_name');
  const meta: SeoAttrs[] = [
    { name: 'description', content: description },
    { name: 'robots', content: INDEX },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: name },
    { property: 'og:locale', content: 'en_US' },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:url', content: url },
    { property: 'og:image', content: image },
    { property: 'og:image:width', content: String(SEO_IMAGE.width) },
    { property: 'og:image:height', content: String(SEO_IMAGE.height) },
    { property: 'og:image:alt', content: imageAlt },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description },
    { name: 'twitter:image', content: image },
    { name: 'twitter:image:alt', content: imageAlt },
  ];

  // Proof to Search Console that whoever holds the code owns this site. Only
  // on a published install, and only from that install's own setting: the
  // image is the same everywhere, and a code baked into it would let its
  // holder claim every install's address.
  const verification = normalizeVerificationCode(input.googleSiteVerification);
  if (verification) meta.push({ name: 'google-site-verification', content: verification });

  return {
    title,
    meta,
    link: [{ rel: 'canonical', href: url }],
    jsonLd: [
      page.schema === 'product'
        ? productSchema(siteUrl, description, name)
        : breadcrumbSchema(siteUrl, page, t),
    ],
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTag(tag: string, attrs: SeoAttrs): string {
  const pairs = Object.entries(attrs).map(([key, value]) => `${key}="${escapeHtml(value)}"`);
  return `<${tag} ${pairs.join(' ')}>`;
}

/**
 * The head as HTML, for the server to put into the page it sends. JSON-LD is
 * a script body, where entities are not decoded, so `<` is written as a
 * unicode escape instead: that is what keeps a `</script>` inside a string
 * from closing the block.
 */
export function renderSeoHead(head: ISeoHead): string {
  const parts: string[] = [];
  if (head.title) parts.push(`<title>${escapeHtml(head.title)}</title>`);
  for (const attrs of head.meta) parts.push(renderTag('meta', attrs));
  for (const attrs of head.link) parts.push(renderTag('link', attrs));
  for (const data of head.jsonLd) {
    const json = JSON.stringify(data).replace(/</g, '\\u003c');
    parts.push(`<script type="application/ld+json">${json}</script>`);
  }
  return parts.join('\n');
}

/**
 * A published install lets crawlers in and names its sitemap. Private routes
 * are not listed as disallowed on purpose: a crawler that may not fetch a page
 * never sees its `noindex`, and a shared link could then be indexed by address
 * alone. An install with no published address keeps crawlers out entirely.
 */
export function buildRobotsTxt(rawSiteUrl: unknown): string {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  if (!siteUrl) return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

/** The public pages, or null when the install has no published address. */
export function buildSitemapXml(rawSiteUrl: unknown): string | null {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  if (!siteUrl) return null;
  const urls = SEO_PAGES.map(
    (page) => `  <url><loc>${escapeHtml(absoluteUrl(siteUrl, page.path))}</loc></url>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
