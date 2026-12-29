<script setup lang="ts">
import { BLOG_ARTICLES, articleCover, articlePath } from '#blog/domain/articles';

const { locale } = useI18n();
const [lead, ...rest] = BLOG_ARTICLES;
</script>

<template>
  <section class="blog-list land-wrap" aria-labelledby="blog-title">
    <h1 id="blog-title" class="blog-list__title">{{ $t('blog.title') }}</h1>
    <p class="blog-list__lede">{{ $t('blog.lede') }}</p>

    <NuxtLinkLocale v-if="lead" :to="articlePath(lead.slug)" class="blog-lead">
      <div class="blog-lead__text">
        <BlogByline :article="lead" />
        <h2 class="blog-lead__title">{{ lead.title[locale] }}</h2>
        <p class="blog-lead__summary">{{ lead.summary[locale] }}</p>
        <span class="blog-lead__go">
          {{ $t('blog.read') }}
          <Icon name="arrow-right" :size="17" aria-hidden="true" />
        </span>
      </div>
      <div class="blog-lead__cover">
        <img :src="articleCover(lead.slug)" alt="" width="300" height="168" />
      </div>
    </NuxtLinkLocale>

    <NuxtLinkLocale
      v-for="article in rest"
      :key="article.slug"
      :to="articlePath(article.slug)"
      class="blog-row"
    >
      <BlogByline class="blog-row__meta" :article="article" />
      <div>
        <h2 class="blog-row__title">{{ article.title[locale] }}</h2>
        <p class="blog-row__summary">{{ article.summary[locale] }}</p>
      </div>
      <img :src="articleCover(article.slug)" alt="" width="300" height="168" loading="lazy" />
    </NuxtLinkLocale>
  </section>
</template>

<style scoped>
.blog-list {
  padding-bottom: clamp(4rem, 8vw, 7rem);
  padding-top: clamp(7rem, 10vw, 8.875rem);
}
.blog-list__title,
.blog-lead__title {
  font-family: var(--land-display);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.14;
  margin: 0;
  text-wrap: balance;
}
.blog-list__title {
  font-size: clamp(1.875rem, 3.7vw, 3.125rem);
}
.blog-list__lede {
  margin: 1.125rem 0 2.5rem;
  max-width: 43rem;
  font-size: clamp(1.125rem, 1.6vw, 1.3125rem);
  line-height: 1.55;
  color: #d9d1de;
}
.blog-lead,
.blog-row {
  color: inherit;
  text-decoration: none;
}
.blog-lead:focus-visible,
.blog-row:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 3px;
}
.blog-lead {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.11);
  border-radius: 1.375rem;
  background: var(--land-bg-2);
}
.blog-lead__text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 2.5rem;
}
.blog-lead__title {
  margin-top: 1.125rem;
  font-size: clamp(1.375rem, 2.1vw, 1.875rem);
}
.blog-lead__title,
.blog-row__title {
  overflow-wrap: break-word;
  transition: color 0.25s;
}
.blog-lead:hover .blog-lead__title,
.blog-row:hover .blog-row__title {
  color: #f9b386;
}
.blog-lead__summary {
  margin: 1rem 0 1.75rem;
  color: #d9d1de;
  line-height: 1.6;
}
.blog-lead__go {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: auto;
  font-weight: 500;
}
.blog-lead__go :deep(svg) {
  transition: transform 0.35s var(--land-ease);
}
.blog-lead:hover .blog-lead__go :deep(svg) {
  transform: translateX(5px);
}
.blog-lead__cover {
  display: grid;
  place-items: center;
  padding: 1.5rem;
  background: var(--land-surface);
  border-left: 1px solid var(--land-border);
}
.blog-lead__cover img {
  width: 100%;
  height: auto;
}
.blog-row {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) 300px;
  gap: 2.5rem;
  align-items: center;
  padding: 1.75rem 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}
.blog-row__title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: 600;
  line-height: 1.3;
}
.blog-row__summary {
  margin: 0.5rem 0 0;
  color: #d9d1de;
  line-height: 1.6;
}
.blog-row img {
  width: 100%;
  height: auto;
  border: 1px solid var(--land-border);
  border-radius: 1rem;
  background: var(--land-surface);
}
@media (max-width: 899px) {
  .blog-lead {
    grid-template-columns: minmax(0, 1fr);
  }
  .blog-lead__text {
    padding: 1.625rem 1.375rem 1.5rem;
  }
  .blog-lead__cover {
    border-left: 0;
    border-top: 1px solid var(--land-border);
  }
  .blog-row {
    grid-template-columns: minmax(0, 1fr) 132px;
    gap: 0.5rem 1.125rem;
  }
  .blog-row__meta {
    grid-column: 1 / -1;
  }
  .blog-row__title {
    font-size: 1.125rem;
  }
  .blog-row__summary {
    display: none;
  }
}
</style>
