<template>
  <div ref="pageEl" class="landing-page">
    <LandingInstallProvider />
  </div>
</template>

<script setup lang="ts">
// How to run Ranch on your own machine: install the CLI, `ranch dev`, the
// admin panel, the console. Public, in the landing's visual world; each step
// reveals on scroll through the same observer as the landing page.
definePageMeta({ layout: 'landing' });

const { t } = useI18n();
useHead(() => ({
  title: t('install.meta_title'),
  meta: [{ name: 'description', content: t('install.meta_description') }],
}));

const pageEl = ref<HTMLElement | null>(null);
useReveal(pageEl);
</script>
