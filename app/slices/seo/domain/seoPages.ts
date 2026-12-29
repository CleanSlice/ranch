import type { LanguageCode } from '../../setup/i18n/locales';
import { BLOG_ARTICLES, articlePath } from '../../blog/domain/articles';
import type { ISeoPage, SeoTranslate } from './seo.types';

/**
 * The public surface: the pages a search engine may index and a messenger may
 * preview. Everything that is not listed here is answered with `noindex`:
 * the sign-in forms, a shared chat, the console behind the login.
 *
 * A new public page is one entry here plus its two strings in `en.json`; the
 * head, the sitemap and the tab title all read this list. The blog's articles
 * come from the blog's own list.
 */
export const SEO_PAGES: ISeoPage[] = [
  {
    path: '/',
    titleKey: 'seo.home_title',
    descriptionKey: 'seo.home_description',
    schema: 'product',
  },
  {
    path: '/install',
    titleKey: 'seo.install_title',
    descriptionKey: 'seo.install_description',
    schema: 'breadcrumb',
    crumbKey: 'seo.install_crumb',
  },
  {
    path: '/blog',
    titleKey: 'seo.blog_title',
    descriptionKey: 'seo.blog_description',
    schema: 'breadcrumb',
    crumbKey: 'blog.title',
  },
  ...BLOG_ARTICLES.map(
    (article): ISeoPage => ({ path: articlePath(article.slug), schema: 'article', article }),
  ),
];

/** The page's title and description in one language; `t` is that language's. */
export function seoText(
  page: ISeoPage,
  language: LanguageCode,
  t: SeoTranslate,
): { title: string; description: string } {
  if (page.schema === 'article') {
    return { title: page.article.title[language], description: page.article.summary[language] };
  }
  return { title: t(page.titleKey), description: t(page.descriptionKey) };
}

/** `/install/?x=1#top` and `/install` are the same page. */
export function normalizePath(path: string): string {
  const cut = path.search(/[?#]/);
  const bare = (cut === -1 ? path : path.slice(0, cut)).replace(/\/+$/, '');
  return bare === '' ? '/' : bare;
}

export function findSeoPage(path: string): ISeoPage | null {
  const normalized = normalizePath(path);
  return SEO_PAGES.find((page) => page.path === normalized) ?? null;
}
