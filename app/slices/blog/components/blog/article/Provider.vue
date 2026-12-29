<script setup lang="ts">
import { BLOG_ARTICLES, articleCover, articlePath, type IBlogArticle } from '#blog/domain/articles';
import type { IRenderedArticle } from '#blog/domain/render';

const props = defineProps<{ article: IBlogArticle }>();

const { locale } = useI18n();
const { copied, failed, copy } = useCopyText();
const copyKey = computed(() =>
  failed.value ? 'blog.copy_failed' : copied.value ? 'blog.copied' : 'blog.copy_link',
);

const { data: body, error } = useAsyncData(
  `blog:${props.article.slug}:${locale.value}`,
  () =>
    $fetch<IRenderedArticle>(`/_blog/${props.article.slug}`, { query: { lang: locale.value } }),
);

const others = BLOG_ARTICLES.filter((a) => a.slug !== props.article.slug).slice(0, 2);

/** The page's own address, without the section or the campaign it was opened with. */
function onCopy() {
  void copy(window.location.origin + window.location.pathname);
}
</script>

<template>
  <div class="blog-article land-wrap">
    <div class="blog-article__grid">
      <header class="blog-article__head">
        <NuxtLinkLocale to="/blog" class="blog-article__back">
          <Icon name="arrow-left" :size="17" aria-hidden="true" />
          {{ $t('blog.all') }}
        </NuxtLinkLocale>
        <h1 class="blog-article__title">{{ article.title[locale] }}</h1>
        <p class="blog-article__summary">{{ article.summary[locale] }}</p>
        <BlogByline :article="article" class="blog-article__byline">
          <span>{{ $t('blog.author') }}</span>
          <button type="button" class="blog-article__copy" @click="onCopy">
            <Icon name="link-2" :size="17" aria-hidden="true" />
            <span role="status">{{ $t(copyKey) }}</span>
          </button>
        </BlogByline>
      </header>

      <p v-if="error" class="blog-article__body" role="alert">{{ $t('blog.load_failed') }}</p>
      <template v-else-if="body">
        <nav class="blog-article__toc" :aria-label="$t('blog.contents')">
          <div class="blog-article__toc-title">{{ $t('blog.in_article') }}</div>
          <a v-for="item in body.headings" :key="item.id" :href="`#${item.id}`">{{ item.text }}</a>
        </nav>
        <!-- eslint-disable-next-line vue/no-v-html -- a file of this repository, see `renderArticle` -->
        <article class="blog-article__body blog-prose" v-html="body.html" />
      </template>
      <div v-else class="blog-article__body blog-article__loading" aria-busy="true" />
    </div>

    <section v-if="others.length" class="blog-next" aria-labelledby="blog-next-title">
      <h2 id="blog-next-title" class="blog-next__heading">{{ $t('blog.next') }}</h2>
      <div class="blog-next__grid">
        <NuxtLinkLocale
          v-for="other in others"
          :key="other.slug"
          :to="articlePath(other.slug)"
          class="blog-next__card"
        >
          <img :src="articleCover(other.slug)" alt="" width="300" height="168" loading="lazy" />
          <span class="blog-next__text">
            <BlogByline :article="other" />
            <h3>{{ other.title[locale] }}</h3>
          </span>
        </NuxtLinkLocale>
      </div>
    </section>
  </div>
</template>

<style scoped>
.blog-article {
  padding-bottom: clamp(4rem, 8vw, 7rem);
  padding-top: clamp(7rem, 10vw, 8.875rem);
}
.blog-article a:focus-visible,
.blog-article button:focus-visible,
.blog-prose :deep(a:focus-visible),
.blog-prose :deep(pre:focus-visible) {
  outline: 2px solid var(--land-orange);
  outline-offset: 3px;
}
/* The contents stand left of the text; the head and the text share a column. */
.blog-article__grid {
  display: grid;
  grid-template-columns: 210px minmax(0, 690px);
  column-gap: 4.5rem;
  row-gap: 2.25rem;
  justify-content: center;
  align-items: start;
}
.blog-article__head,
.blog-article__body {
  grid-column: 2;
  min-width: 0;
}
/* Keeps what follows below the screen while the text is on its way. */
.blog-article__loading {
  min-height: 100vh;
}
.blog-article__back {
  display: inline-flex;
  align-items: center;
  gap: 0.5625rem;
  height: 2.75rem;
  color: #c9c0d0;
  font-weight: 500;
  text-decoration: none;
}
.blog-article__back:hover {
  color: var(--land-text);
}
.blog-article__title {
  margin: 1.125rem 0 0;
  font-family: var(--land-display);
  font-size: clamp(1.75rem, 3.2vw, 2.75rem);
  font-weight: 700;
  line-height: 1.14;
  letter-spacing: -0.02em;
  text-wrap: balance;
  overflow-wrap: break-word;
}
.blog-article__summary {
  margin: 1.375rem 0 0;
  font-size: clamp(1.125rem, 1.6vw, 1.3125rem);
  line-height: 1.55;
  color: #d9d1de;
}
.blog-article__byline {
  margin-top: 1.625rem;
  padding-bottom: 1.375rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}
.blog-article__copy {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  height: 2.75rem;
  margin-left: auto;
  padding: 0 1rem;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  background: none;
  color: var(--land-text);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.blog-article__copy:hover {
  border-color: rgba(255, 255, 255, 0.34);
}
.blog-article__toc {
  position: sticky;
  top: 6rem;
  grid-column: 1;
  max-height: calc(100vh - 8rem);
  overflow-y: auto;
  font-size: 0.9375rem;
}
.blog-article__toc-title {
  margin-bottom: 0.5rem;
  color: var(--land-text-2);
}
.blog-article__toc a {
  display: flex;
  align-items: center;
  min-height: 2.25rem;
  padding: 0.25rem 0;
  line-height: 1.35;
  color: #d9d1de;
  text-decoration: none;
}
.blog-article__toc a:hover {
  color: #f9b386;
}
/* Inside the box: the list scrolls, and would cut an outline drawn outside. */
.blog-article__toc a:focus-visible {
  outline-offset: -2px;
}

.blog-prose {
  font-size: 1.125rem;
  line-height: 1.7;
  color: #d9d1de;
}
.blog-prose :deep(p),
.blog-prose :deep(ul),
.blog-prose :deep(ol) {
  margin: 0 0 1.125rem;
}
.blog-prose :deep(ul),
.blog-prose :deep(ol) {
  padding-left: 1.375rem;
  list-style: disc;
}
.blog-prose :deep(ol) {
  list-style: decimal;
}
.blog-prose :deep(li) {
  margin: 0.375rem 0;
}
.blog-prose :deep(h2) {
  margin: 3.25rem 0 0.875rem;
  font-size: 1.625rem;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.01em;
  color: var(--land-text);
  scroll-margin-top: 6.25rem;
}
.blog-prose :deep(h3) {
  margin: 2rem 0 0.625rem;
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--land-text);
}
.blog-prose :deep(strong) {
  font-weight: 600;
  color: var(--land-text);
}
.blog-prose :deep(a) {
  color: #f9b386;
  text-decoration: underline;
  text-decoration-color: rgba(249, 179, 134, 0.45);
  text-underline-offset: 0.2em;
  overflow-wrap: anywhere;
}
.blog-prose :deep(a:hover) {
  text-decoration-color: currentColor;
}
.blog-prose :deep(:not(pre) > code) {
  padding: 0.12em 0.36em;
  border-radius: 0.375rem;
  background: #2b2032;
  color: var(--land-text);
  font-family: var(--land-mono);
  font-size: 0.86em;
  overflow-wrap: anywhere;
}
.blog-prose :deep(pre) {
  margin: 1.75rem 0 2.125rem;
  padding: 1.375rem 1.5rem;
  overflow-x: auto;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 1.375rem;
  background: var(--land-bg-2);
  color: #e9e2ee;
  font-family: var(--land-mono);
  font-size: 0.875rem;
  line-height: 1.65;
  tab-size: 2;
}
.blog-prose :deep(pre code) {
  font: inherit;
}
/* A drawing made of characters needs one font for all of them, and Geist Mono
   has no box-drawing ones: a system face keeps its lines joined. */
.blog-prose :deep(pre[data-lang='text']) {
  font-family: ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace;
  font-size: 0.8125rem;
  line-height: 1.4;
}

.blog-next {
  margin-top: 6rem;
  padding-top: 2rem;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}
.blog-next__heading {
  margin: 0 0 1.375rem;
  font-size: 1.375rem;
  font-weight: 600;
}
.blog-next__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.25rem;
}
.blog-next__card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1.375rem;
  padding: 1.25rem;
  border: 1px solid rgba(255, 255, 255, 0.11);
  border-radius: 1.375rem;
  background: var(--land-bg-2);
  color: inherit;
  text-decoration: none;
}
.blog-next__card img {
  flex: 1 1 200px;
  max-width: 230px;
  height: auto;
  border: 1px solid var(--land-border);
  border-radius: 1rem;
  background: var(--land-surface);
}
.blog-next__text {
  flex: 1 1 200px;
}
.blog-next__card h3 {
  margin: 0.5rem 0 0;
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.3;
  transition: color 0.25s;
}
.blog-next__card:hover h3 {
  color: #f9b386;
}

@media (max-width: 899px) {
  .blog-article__grid,
  .blog-next__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .blog-article__grid {
    row-gap: 1.75rem;
  }
  .blog-article__head,
  .blog-article__body {
    grid-column: 1;
  }
  .blog-article__toc {
    position: static;
    max-height: none;
  }
  .blog-prose {
    font-size: 1.0625rem;
  }
  .blog-prose :deep(h2) {
    margin-top: 2.5rem;
    font-size: 1.4375rem;
  }
  .blog-prose :deep(pre) {
    padding: 1.125rem;
    font-size: 0.8125rem;
  }
}
</style>
