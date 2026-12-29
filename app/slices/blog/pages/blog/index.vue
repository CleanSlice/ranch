<template>
  <div ref="pageEl" class="landing-page">
    <BlogListProvider />
    <LandingCtaProvider />
  </div>
</template>

<script setup lang="ts">
// The blog's list (RANCH-140), in the landing's visual world.
// Its title and description are the `seo` slice's (`seoPages.ts`).
definePageMeta({ layout: 'landing' });

const pageEl = ref<HTMLElement | null>(null);
useReveal(pageEl);
</script>
