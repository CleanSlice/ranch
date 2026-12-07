<template>
  <div ref="pageEl" class="landing-page">
    <LandingInstallProvider />
  </div>
</template>

<script setup lang="ts">
// How to run Ranch on your own machine: install the CLI, `ranch dev`, the
// admin panel, the console. Public, in the landing's visual world; each step
// reveals on scroll through the same observer as the landing page.
// Its title and description are the `seo` slice's (`seoPages.ts`).
definePageMeta({ layout: 'landing' });

const pageEl = ref<HTMLElement | null>(null);
useReveal(pageEl);
</script>
