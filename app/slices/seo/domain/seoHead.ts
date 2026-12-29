import { LANGUAGE_CODES, SOURCE_LOCALE, type LanguageCode } from '../../setup/i18n/locales';
import { localizedPath, stripLocale } from '../../setup/i18n/domain/address';
import type {
  ISeoArticlePage,
  ISeoHead,
  ISeoHeadInput,
  ISeoPage,
  SeoAttrs,
  SeoTranslate,
} from './seo.types';
import { SEO_PAGES, findSeoPage, seoText } from './seoPages';

/** `og:locale` wants a territory; one per shipped language. */
const OG_LOCALE: Record<LanguageCode, string> = { en: 'en_US', ru: 'ru_RU' };

/** A public page's address in one language, absolute. */
function pageUrl(siteUrl: string, language: LanguageCode, path: string): string {
  return absoluteUrl(siteUrl, localizedPath(language, path));
}

/**
 * The page in every language, plus the default for a reader whose language
 * the site does not ship (RANCH-46). The same list goes into the head and the
 * sitemap, so the two cannot disagree.
 */
function languageAlternates(siteUrl: string, path: string): SeoAttrs[] {
  return [
    ...LANGUAGE_CODES.map((code) => ({
      rel: 'alternate',
      hreflang: code,
      href: pageUrl(siteUrl, code, path),
    })),
    { rel: 'alternate', hreflang: 'x-default', href: pageUrl(siteUrl, SOURCE_LOCALE, path) },
  ];
}

/** The link preview: 1200x630, the size every messenger and network accepts. */
export const SEO_IMAGE = { path: '/og-image.jpg', width: 1200, height: 630 };
/** The square mark search engines show next to the site's name. */
export const SEO_LOGO = { path: '/logo-512.png', size: 512 };
export const SEO_REPOSITORY = 'https://github.com/CleanSlice/ranch';
/** The core's licence (`LICENSE`, `docs/adr/open-core-licence.md`). */
export const SEO_LICENSE = 'https://www.apache.org/licenses/LICENSE-2.0';
/**
 * What people also call the product. It goes into the structured data only,
 * as `alternateName`: a search engine reads it when it picks the site's name
 * and matches a query, and the visible title stays the product's own name.
 */
export const SEO_ALTERNATE_NAME = 'Ranch AI';
/**
 * Ranch in plain Markdown for AI assistants (RANCH-77, `aiSheet.ts`). Here
 * and not there because the home page's head names it, and `aiSheet.ts`
 * already reads this module.
 */
export const AI_SHEET_PATH = '/ai.md';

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
 * A Search Console or Bing Webmaster Tools ownership code, or '' for anything
 * that does not look like one. The code goes into an attribute, so only its
 * own alphabet is let through.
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

function productSchema(
  siteUrl: string,
  description: string,
  name: string,
  language: LanguageCode,
) {
  // The organization is one, whatever the language; the site's home is the
  // one in the page's language.
  const root = absoluteUrl(siteUrl, '/');
  const organization = `${root}#organization`;
  const home = pageUrl(siteUrl, language, '/');
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organization,
        name,
        alternateName: SEO_ALTERNATE_NAME,
        url: root,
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
        inLanguage: language,
        publisher: { '@id': organization },
      },
      {
        // The core is Apache-2.0 and free to use (RANCH-76). Still no
        // `offers` and no rating: a price of 0 would also cover `ee/`, which
        // is under a commercial licence, nobody has rated it, and structured
        // data must not claim what is not so.
        '@type': 'SoftwareApplication',
        name,
        alternateName: SEO_ALTERNATE_NAME,
        description,
        url: home,
        image: `${siteUrl}${SEO_IMAGE.path}`,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Kubernetes',
        license: SEO_LICENSE,
        isAccessibleForFree: true,
        publisher: { '@id': organization },
      },
    ],
  };
}

function breadcrumbSchema(
  siteUrl: string,
  page: ISeoPage,
  t: SeoTranslate,
  language: LanguageCode,
) {
  const trail = [{ name: t('app_name'), path: '/' }];
  if (page.schema === 'article') {
    trail.push(
      { name: t('blog.title'), path: '/blog' },
      { name: page.article.title[language], path: page.path },
    );
  } else {
    trail.push({ name: t(page.crumbKey ?? page.titleKey), path: page.path });
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: pageUrl(siteUrl, language, crumb.path),
    })),
  };
}

/** The author is the team, as the page says: an organization and not a person. */
function articleSchema(
  siteUrl: string,
  { article, path }: ISeoArticlePage,
  t: SeoTranslate,
  language: LanguageCode,
) {
  const root = absoluteUrl(siteUrl, '/');
  const team = {
    '@type': 'Organization',
    '@id': `${root}#organization`,
    name: t('app_name'),
    url: root,
  };
  const url = pageUrl(siteUrl, language, path);
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: article.title[language],
    description: article.summary[language],
    datePublished: article.publishedAt,
    inLanguage: language,
    url,
    mainEntityOfPage: url,
    image: `${siteUrl}${SEO_IMAGE.path}`,
    author: team,
    publisher: team,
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
 *
 * The language comes from the address (`/ru/install` is Russian), and `t`
 * must be the translator of that language. The canonical is the address the
 * page was served on, and every language version is named next to it
 * (RANCH-46).
 */
export function buildSeoHead(input: ISeoHeadInput): ISeoHead {
  const { language, path } = stripLocale(input.path);
  const page = findSeoPage(path);
  if (!page) {
    return { meta: [{ name: 'robots', content: NOINDEX }], link: [], jsonLd: [] };
  }

  const { t } = input;
  const { title, description } = seoText(page, language, t);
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

  const url = pageUrl(siteUrl, language, page.path);
  const image = `${siteUrl}${SEO_IMAGE.path}`;
  const imageAlt = t('seo.image_alt');
  const name = t('app_name');
  const meta: SeoAttrs[] = [
    { name: 'description', content: description },
    { name: 'robots', content: INDEX },
    { property: 'og:type', content: page.schema === 'article' ? 'article' : 'website' },
    ...(page.schema === 'article'
      ? [{ property: 'article:published_time', content: page.article.publishedAt }]
      : []),
    { property: 'og:site_name', content: name },
    { property: 'og:locale', content: OG_LOCALE[language] },
    ...LANGUAGE_CODES.filter((code) => code !== language).map((code) => ({
      property: 'og:locale:alternate',
      content: OG_LOCALE[code],
    })),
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
  // The same proof for Bing Webmaster Tools (RANCH-59), under the same rule.
  const bing = normalizeVerificationCode(input.bingSiteVerification);
  if (bing) meta.push({ name: 'msvalidate.01', content: bing });

  return {
    title,
    meta,
    link: [
      { rel: 'canonical', href: url },
      ...languageAlternates(siteUrl, page.path),
      // The home page names its plain Markdown version, so an assistant that
      // reads the head finds it without guessing an address (RANCH-77).
      ...(page.path === '/'
        ? [{ rel: 'alternate', type: 'text/markdown', href: absoluteUrl(siteUrl, AI_SHEET_PATH) }]
        : []),
    ],
    jsonLd: [
      page.schema === 'product'
        ? productSchema(siteUrl, description, name, language)
        : breadcrumbSchema(siteUrl, page, t, language),
      ...(page.schema === 'article' ? [articleSchema(siteUrl, page, t, language)] : []),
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

/**
 * The public pages in every language, or null when the install has no
 * published address. Each entry names its language versions, the same list
 * the page's head carries.
 */
export function buildSitemapXml(rawSiteUrl: unknown): string | null {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  if (!siteUrl) return null;
  const urls = SEO_PAGES.flatMap((page) => {
    const links = languageAlternates(siteUrl, page.path).map(
      (link) =>
        `    <xhtml:link rel="alternate" hreflang="${link.hreflang}" href="${escapeHtml(link.href!)}"/>`,
    );
    return LANGUAGE_CODES.map((code) =>
      [
        '  <url>',
        `    <loc>${escapeHtml(pageUrl(siteUrl, code, page.path))}</loc>`,
        ...links,
        '  </url>',
      ].join('\n'),
    );
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
