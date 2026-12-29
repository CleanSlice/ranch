import type { LanguageCode } from '../../setup/i18n/locales';

export interface IBlogArticle {
  /** The address, `/blog/<slug>`, and the name of its files. Never changes once published. */
  slug: string;
  /** Noon UTC, so that it is the same calendar day in every reader's zone. */
  publishedAt: string;
  /** Key of the topic's name in this slice's locale files. */
  topicKey: string;
  title: Record<LanguageCode, string>;
  /** Under the title, in the list, and in search results and link previews. */
  summary: Record<LanguageCode, string>;
}

/**
 * Every article, the newest first. To add one:
 *   1. `content/<slug>.<language>.md` for each language, without the title;
 *   2. its picture, `app/public/blog-covers/<slug>.svg`, 300 by 168;
 *   3. an entry here. The pages, the sitemap and the head read this list.
 *
 * The texts are the author's in each language, not translations of a source,
 * so they live here and not in `en.json`.
 */
export const BLOG_ARTICLES: readonly IBlogArticle[] = [
  {
    slug: 'argo-workflows-pods',
    publishedAt: '2026-12-29T12:00:00Z',
    topicKey: 'blog.topic_engineering',
    title: {
      en: 'How we run AI agents as Kubernetes pods with Argo Workflows',
      ru: 'Как мы запускаем AI-агентов как поды в Kubernetes через Argo Workflows',
    },
    summary: {
      en: 'In Ranch every agent is its own pod, started by an Argo Workflow built in code. The manifest, the CPU requests, the probes, and the mistakes we fixed.',
      ru: 'В Ranch каждый агент работает в своём поде, а запускает его Argo Workflow, собранный в коде. Манифест, запросы CPU, проверки и ошибки, которые мы исправили.',
    },
  },
];

export function findArticle(slug: string): IBlogArticle | null {
  return BLOG_ARTICLES.find((article) => article.slug === slug) ?? null;
}

export const articlePath = (slug: string): string => `/blog/${slug}`;
// Not `/blog/…`: a folder named like the page makes a static server send `/blog` to `/blog/`.
export const articleCover = (slug: string): string => `/blog-covers/${slug}.svg`;
