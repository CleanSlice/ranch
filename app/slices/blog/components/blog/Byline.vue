<script setup lang="ts">
import type { IBlogArticle } from '#blog/domain/articles';

defineProps<{ article: IBlogArticle }>();
const format = useFormat();
</script>

<template>
  <span class="blog-byline">
    <span class="blog-byline__topic">{{ $t(article.topicKey) }}</span>
    <time :datetime="article.publishedAt.slice(0, 10)">{{ format.longDate(article.publishedAt) }}</time>
    <slot />
  </span>
</template>

<style scoped>
.blog-byline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem 1.125rem;
  font-size: 0.9375rem;
  color: var(--land-text-2);
}
.blog-byline__topic {
  color: var(--land-orange);
}
</style>
