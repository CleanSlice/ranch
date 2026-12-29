import { describe, expect, test } from 'bun:test';
import blogMessages from '../../blog/i18n/locales/en.json';
import blogMessagesRu from '../../blog/i18n/locales/ru.json';
import { BLOG_ARTICLES } from '../../blog/domain/articles';
import commonMessages from '../../common/i18n/locales/en.json';
import commonMessagesRu from '../../common/i18n/locales/ru.json';
import seoMessages from '../i18n/locales/en.json';
import seoMessagesRu from '../i18n/locales/ru.json';
import {
  buildRobotsTxt,
  buildSeoHead,
  buildSitemapXml,
  createTranslator,
  normalizeSiteUrl,
  normalizeVerificationCode,
  renderSeoHead,
} from './seoHead';
import { SEO_PAGES, findSeoPage, normalizePath, seoText } from './seoPages';
import type { ISeoHead } from './seo.types';

const t = createTranslator({ ...commonMessages, ...blogMessages, ...seoMessages });
const tRu = createTranslator({ ...commonMessagesRu, ...blogMessagesRu, ...seoMessagesRu });
const SITE = 'https://ranch.example.com';

/** The language links every public page carries: contracts/head.md. */
function alternates(enPath: string, ruPath: string) {
  return [
    { rel: 'alternate', hreflang: 'en', href: `${SITE}${enPath}` },
    { rel: 'alternate', hreflang: 'ru', href: `${SITE}${ruPath}` },
    { rel: 'alternate', hreflang: 'x-default', href: `${SITE}${enPath}` },
  ];
}

function metaContent(head: ISeoHead, key: string): string | null {
  const tag = head.meta.find((m) => m.name === key || m.property === key);
  return tag ? tag.content! : null;
}

describe('seoPages', () => {
  test('a query, a hash and a trailing slash do not make another page', () => {
    expect(normalizePath('/install/?brand=orbit#top')).toBe('/install');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('')).toBe('/');
    expect(findSeoPage('/install/')!.path).toBe('/install');
    expect(findSeoPage('/?brand=orbit')!.path).toBe('/');
  });

  test('only the listed pages are public', () => {
    for (const path of ['/login', '/register', '/share', '/agents', '/agents/1', '/installer', '/blog/nope']) {
      expect(findSeoPage(path)).toBe(null);
    }
  });

  test('every public page has its strings in en.json, within the lengths a result shows', () => {
    for (const page of SEO_PAGES) {
      const { title, description } = seoText(page, 'en', t);
      expect(title.startsWith('seo.')).toBe(false);
      expect(description.startsWith('seo.')).toBe(false);
      expect(title.length >= 30 && title.length <= 60).toBe(true);
      expect(description.length >= 120 && description.length <= 160).toBe(true);
    }
  });
});

describe('normalizeSiteUrl', () => {
  test('keeps the origin and drops the rest', () => {
    expect(normalizeSiteUrl('https://ranch.example.com/')).toBe(SITE);
    expect(normalizeSiteUrl('  https://ranch.example.com/landing?x=1 ')).toBe(SITE);
  });

  test('anything that is not an http(s) address is no address', () => {
    for (const value of ['', 'ranch.example.com', 'javascript:alert(1)', undefined, null, 42]) {
      expect(normalizeSiteUrl(value)).toBe('');
    }
  });
});

describe('buildSeoHead', () => {
  test('a private route is noindex and says nothing else', () => {
    const head = buildSeoHead({ path: '/share?token=abc', siteUrl: SITE, t });
    expect(head.title).toBe(undefined);
    expect(head.meta).toEqual([{ name: 'robots', content: 'noindex, nofollow' }]);
    expect(head.link).toEqual([]);
    expect(head.jsonLd).toEqual([]);
  });

  test('an install with no published address is not advertised', () => {
    const head = buildSeoHead({ path: '/', siteUrl: '', t });
    expect(head.title).toBe(t('seo.home_title'));
    expect(metaContent(head, 'description')).toBe(t('seo.home_description'));
    expect(metaContent(head, 'robots')).toBe('noindex, nofollow');
    expect(metaContent(head, 'og:image')).toBe(null);
    expect(head.link).toEqual([]);
    expect(head.jsonLd).toEqual([]);
  });

  test('the home page of a published install carries absolute addresses', () => {
    const head = buildSeoHead({ path: '/', siteUrl: `${SITE}/`, t });
    expect(metaContent(head, 'robots')).toBe('index, follow, max-image-preview:large');
    expect(head.link).toEqual([
      { rel: 'canonical', href: `${SITE}/` },
      ...alternates('/', '/ru'),
      { rel: 'alternate', type: 'text/markdown', href: `${SITE}/ai.md` },
    ]);
    expect(metaContent(head, 'og:url')).toBe(`${SITE}/`);
    expect(metaContent(head, 'og:locale')).toBe('en_US');
    expect(metaContent(head, 'og:image')).toBe(`${SITE}/og-image.jpg`);
    expect(metaContent(head, 'twitter:image')).toBe(`${SITE}/og-image.jpg`);
    expect(metaContent(head, 'twitter:card')).toBe('summary_large_image');
    expect(metaContent(head, 'og:title')).toBe(t('seo.home_title'));

    const graph = (head.jsonLd[0] as { '@graph': { '@type': string }[] })['@graph'];
    expect(graph.map((node) => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
    ]);
  });

  test('the alternate name is in the structured data and not in the visible head', () => {
    const head = buildSeoHead({ path: '/', siteUrl: SITE, t });
    const graph = (head.jsonLd[0] as { '@graph': { alternateName?: string }[] })['@graph'];
    expect(graph.map((node) => node.alternateName)).toEqual(['Ranch AI', 'Ranch AI', 'Ranch AI']);
    expect(String(head.title).includes('Ranch AI')).toBe(false);
    expect(metaContent(head, 'og:site_name')).toBe(t('app_name'));
  });

  test('the product schema claims no price and no rating', () => {
    const head = buildSeoHead({ path: '/', siteUrl: SITE, t });
    const json = JSON.stringify(head.jsonLd);
    expect(json.includes('offers')).toBe(false);
    expect(json.includes('aggregateRating')).toBe(false);
  });

  test('the product schema names the core licence and says it is free to use', () => {
    const head = buildSeoHead({ path: '/', siteUrl: SITE, t });
    const graph = (head.jsonLd[0] as { '@graph': Record<string, unknown>[] })['@graph'];
    const app = graph.find((node) => node['@type'] === 'SoftwareApplication')!;
    expect(app.license).toBe('https://www.apache.org/licenses/LICENSE-2.0');
    expect(app.isAccessibleForFree).toBe(true);
  });

  test('the install page is its own canonical with a breadcrumb back home', () => {
    const head = buildSeoHead({ path: '/install/', siteUrl: SITE, t });
    expect(head.title).toBe(t('seo.install_title'));
    expect(head.link).toEqual([
      { rel: 'canonical', href: `${SITE}/install` },
      ...alternates('/install', '/ru/install'),
    ]);
    const crumbs = (head.jsonLd[0] as { itemListElement: { name: string; item: string }[] })
      .itemListElement;
    expect(crumbs.map((c) => c.item)).toEqual([`${SITE}/`, `${SITE}/install`]);
    expect(crumbs.map((c) => c.name)).toEqual(['Ranch', 'Install']);
  });
});

describe('buildSeoHead in Russian (RANCH-46)', () => {
  test('the Russian install guide is its own canonical, in Russian', () => {
    const head = buildSeoHead({ path: '/ru/install', siteUrl: SITE, t: tRu });
    expect(head.title).toBe(tRu('seo.install_title'));
    expect(head.title === t('seo.install_title')).toBe(false);
    expect(metaContent(head, 'description')).toBe(tRu('seo.install_description'));
    expect(head.link).toEqual([
      { rel: 'canonical', href: `${SITE}/ru/install` },
      ...alternates('/install', '/ru/install'),
    ]);
    expect(metaContent(head, 'og:url')).toBe(`${SITE}/ru/install`);
    expect(metaContent(head, 'og:locale')).toBe('ru_RU');
    expect(metaContent(head, 'og:locale:alternate')).toBe('en_US');
    const crumbs = (head.jsonLd[0] as { itemListElement: { item: string }[] }).itemListElement;
    expect(crumbs.map((c) => c.item)).toEqual([`${SITE}/ru`, `${SITE}/ru/install`]);
  });

  test('the Russian landing lives at /ru', () => {
    const head = buildSeoHead({ path: '/ru', siteUrl: SITE, t: tRu });
    expect(head.link[0]).toEqual({ rel: 'canonical', href: `${SITE}/ru` });
    // The Markdown version is one, in English, whatever the landing's language.
    expect(head.link.slice(1)).toEqual([
      ...alternates('/', '/ru'),
      { rel: 'alternate', type: 'text/markdown', href: `${SITE}/ai.md` },
    ]);
    const graph = (head.jsonLd[0] as { '@graph': { '@type': string; inLanguage?: string }[] })[
      '@graph'
    ];
    expect(graph.find((n) => n['@type'] === 'WebSite')?.inLanguage).toBe('ru');
  });

  test('a private route and an unpublished install stay noindex in Russian', () => {
    const hidden = buildSeoHead({ path: '/ru/agents', siteUrl: SITE, t: tRu });
    expect(hidden.meta).toEqual([{ name: 'robots', content: 'noindex, nofollow' }]);
    expect(hidden.link).toEqual([]);
    const unpublished = buildSeoHead({ path: '/ru/install', siteUrl: '', t: tRu });
    expect(metaContent(unpublished, 'robots')).toBe('noindex, nofollow');
    expect(unpublished.link).toEqual([]);
  });
});

describe('a blog article (RANCH-140)', () => {
  const article = BLOG_ARTICLES[0]!;

  test('has its own title, address and date, in the language of the address', () => {
    const head = buildSeoHead({ path: `/ru/blog/${article.slug}`, siteUrl: SITE, t: tRu });
    expect(head.title).toBe(article.title.ru);
    expect(metaContent(head, 'description')).toBe(article.summary.ru);
    expect(metaContent(head, 'og:type')).toBe('article');
    expect(metaContent(head, 'article:published_time')).toBe(article.publishedAt);
    expect(head.link).toEqual([
      { rel: 'canonical', href: `${SITE}/ru/blog/${article.slug}` },
      ...alternates(`/blog/${article.slug}`, `/ru/blog/${article.slug}`),
    ]);
  });

  test('is a post under the blog in the structured data', () => {
    const head = buildSeoHead({ path: `/blog/${article.slug}`, siteUrl: SITE, t });
    const crumbs = (head.jsonLd[0] as { itemListElement: { name: string }[] }).itemListElement;
    expect(crumbs.map((c) => c.name)).toEqual(['Ranch', 'Blog', article.title.en]);
    const post = head.jsonLd[1] as Record<string, unknown>;
    expect(post['@type']).toBe('BlogPosting');
    expect(post.headline).toBe(article.title.en);
  });
});

describe('Search Console ownership code', () => {
  const CODE = 'Abc123_def-456GHIjkl789';
  const KEY = 'google-site-verification';

  test('is written into the public pages of a published install', () => {
    for (const path of ['/', '/install']) {
      const head = buildSeoHead({ path, siteUrl: SITE, googleSiteVerification: CODE, t });
      expect(metaContent(head, KEY)).toBe(CODE);
    }
  });

  test('is absent with no code, on a private route and on an unpublished install', () => {
    expect(metaContent(buildSeoHead({ path: '/', siteUrl: SITE, t }), KEY)).toBe(null);
    expect(
      metaContent(buildSeoHead({ path: '/login', siteUrl: SITE, googleSiteVerification: CODE, t }), KEY),
    ).toBe(null);
    expect(
      metaContent(buildSeoHead({ path: '/', siteUrl: '', googleSiteVerification: CODE, t }), KEY),
    ).toBe(null);
  });

  test('the Bing code follows the same rule, under its own tag', () => {
    const BING = '0123456789ABCDEF0123456789ABCDEF';
    const BING_KEY = 'msvalidate.01';
    for (const path of ['/', '/install']) {
      const head = buildSeoHead({ path, siteUrl: SITE, bingSiteVerification: BING, t });
      expect(metaContent(head, BING_KEY)).toBe(BING);
      expect(metaContent(head, KEY)).toBe(null);
    }
    expect(metaContent(buildSeoHead({ path: '/', siteUrl: SITE, t }), BING_KEY)).toBe(null);
    expect(
      metaContent(buildSeoHead({ path: '/login', siteUrl: SITE, bingSiteVerification: BING, t }), BING_KEY),
    ).toBe(null);
    expect(
      metaContent(buildSeoHead({ path: '/', siteUrl: '', bingSiteVerification: BING, t }), BING_KEY),
    ).toBe(null);
  });

  test('anything outside the code alphabet is no code', () => {
    expect(normalizeVerificationCode(` ${CODE} `)).toBe(CODE);
    for (const value of ['', 'short', 'a"><script>alert(1)</script>', 'has space inside it', undefined, 42]) {
      expect(normalizeVerificationCode(value)).toBe('');
    }
  });
});

describe('renderSeoHead', () => {
  test('escapes what a string could break out with', () => {
    const html = renderSeoHead({
      title: 'A & B <b>',
      meta: [{ name: 'description', content: 'say "hi" <now>' }],
      link: [],
      jsonLd: [{ name: '</script><script>alert(1)</script>' }],
    });
    expect(html.includes('<title>A &amp; B &lt;b&gt;</title>')).toBe(true);
    expect(html.includes('content="say &quot;hi&quot; &lt;now&gt;"')).toBe(true);
    expect(html.split('</script>').length).toBe(2);
    expect(html.includes('\\u003c/script>')).toBe(true);
  });

  test('writes each kind of tag once, in a stable order', () => {
    const html = renderSeoHead(buildSeoHead({ path: '/', siteUrl: SITE, t }));
    expect(html.split('<title>').length).toBe(2);
    expect(html.split('rel="canonical"').length).toBe(2);
    expect(html.split('name="description"').length).toBe(2);
    expect(html.split('application/ld+json').length).toBe(2);
    expect(html.startsWith('<title>')).toBe(true);
  });
});

describe('robots.txt and sitemap.xml', () => {
  test('a published install lets crawlers in and names the sitemap', () => {
    expect(buildRobotsTxt(SITE)).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`,
    );
  });

  test('an install with no published address keeps crawlers out', () => {
    expect(buildRobotsTxt('')).toBe('User-agent: *\nDisallow: /\n');
    expect(buildSitemapXml('')).toBe(null);
  });

  test('the sitemap lists exactly the public pages, in every language', () => {
    const xml = buildSitemapXml(SITE)!;
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const paths = ['/install', '/blog', ...BLOG_ARTICLES.map((a) => `/blog/${a.slug}`)];
    expect(locs).toEqual([
      `${SITE}/`,
      `${SITE}/ru`,
      ...paths.flatMap((path) => [`${SITE}${path}`, `${SITE}/ru${path}`]),
    ]);
  });

  test('every sitemap entry names its language versions', () => {
    const xml = buildSitemapXml(SITE)!;
    expect(xml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"')).toBe(true);
    const entries = xml.split('<url>').slice(1);
    expect(entries.length).toBe(SEO_PAGES.length * 2);
    for (const entry of entries) {
      expect(entry.split('<xhtml:link').length - 1).toBe(3);
      expect(entry.includes('hreflang="x-default"')).toBe(true);
    }
    expect(
      entries[3]!.includes(`<xhtml:link rel="alternate" hreflang="en" href="${SITE}/install"/>`),
    ).toBe(true);
  });
});
