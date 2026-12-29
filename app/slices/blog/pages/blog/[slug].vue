<template>
  <div ref="pageEl" class="landing-page">
    <BlogArticleProvider :article="article" />
    <LandingCtaProvider />
  </div>
</template>

<script setup lang="ts">
import { findArticle } from '#blog/domain/articles';

definePageMeta({ layout: 'landing' });

const found = findArticle(String(useRoute().params.slug));
// The route manifest lets any `/blog/<word>` through; only the list knows
// which of them are articles.
if (!found) throw createError({ statusCode: 404, statusMessage: 'Not Found', fatal: true });
const article = found;

const pageEl = ref<HTMLElement | null>(null);
useReveal(pageEl);
</script>
